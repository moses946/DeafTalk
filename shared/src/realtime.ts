/**
 * One Sign-Speak realtime session over WebRTC (docs.sign-speak.com/guides/realtime).
 *
 * Up:   audio track (meeting audio, for asr) and video track (the Deaf user's camera, for slr)
 * Down: video track (the live avatar, slg) and events on the `sign-speak-events` data channel
 *
 * The browser talks to Sign-Speak directly with a one-session client secret minted by
 * our server, so the secret key never reaches the page.
 */

export type SessionState = 'off' | 'connecting' | 'waiting' | 'live' | 'ended' | 'error';

export interface SignSpeakEvent {
  type: string;
  [k: string]: any;
}

export interface MintedSession {
  client_secret: string;
  expires_at: number;
  ice_servers: RTCIceServer[];
}

export interface RealtimeHandlers {
  onEvent?: (e: SignSpeakEvent) => void;
  onState?: (s: SessionState, detail?: unknown) => void;
  onAvatar?: (stream: MediaStream) => void;
}

export interface StartOptions {
  /** Mints the client secret (our /api/session). */
  mint: () => Promise<MintedSession>;
  /** The Deaf user's camera. */
  videoTrack?: MediaStreamTrack | null;
  /** Meeting audio for captions. Without it asr is muted. */
  audioTrack?: MediaStreamTrack | null;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Create the peer connection (lets a page hook use the unhooked constructor). */
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
}

const DEFAULT_BASE = 'https://api.sign-speak.com';

export class RealtimeSession {
  state: SessionState = 'off';
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private callUrl: string | null = null;
  private secret: string | null = null;
  private audioTx: RTCRtpTransceiver | null = null;
  private videoTx: RTCRtpTransceiver | null = null;
  private queued: SignSpeakEvent[] = [];
  private base = DEFAULT_BASE;
  private f: typeof fetch = (...a) => fetch(...a);

  constructor(private h: RealtimeHandlers = {}) {}

  private setState(s: SessionState, detail?: unknown) {
    this.state = s;
    this.h.onState?.(s, detail);
  }

  /** Send a client event. Events sent before the session is admitted are queued. */
  send(event: SignSpeakEvent): boolean {
    const e = { event_id: randomId(), ...event };
    if (!this.dc || this.dc.readyState !== 'open' || this.state !== 'live') {
      this.queued.push(e);
      return false;
    }
    this.dc.send(JSON.stringify(e));
    return true;
  }

  async start(opts: StartOptions): Promise<void> {
    if (this.pc) await this.stop();
    this.base = opts.baseUrl ?? DEFAULT_BASE;
    if (opts.fetch) this.f = opts.fetch;
    this.setState('connecting');
    const minted = await opts.mint();
    this.secret = minted.client_secret;

    const config: RTCConfiguration = { iceServers: minted.ice_servers ?? [] };
    const pc = (this.pc = opts.createPeerConnection ? opts.createPeerConnection(config) : new RTCPeerConnection(config));
    const dc = (this.dc = pc.createDataChannel('sign-speak-events'));
    dc.onmessage = (m) => this.onMessage(m.data);
    dc.onclose = () => {
      if (this.state === 'live') this.setState('ended', 'closed');
    };
    pc.ontrack = (ev) => {
      if (ev.track.kind === 'video') this.h.onAvatar?.(new MediaStream([ev.track]));
    };
    pc.onconnectionstatechange = () => {
      // 'disconnected' often recovers; only 'failed' is final.
      if (pc.connectionState === 'failed' && this.state !== 'ended') this.setState('error', 'connection lost');
    };

    const pending: (RTCIceCandidate | null)[] = [];
    pc.onicecandidate = ({ candidate }) => {
      pending.push(candidate);
      if (this.callUrl) this.trickle(pending);
    };

    // The server reads the first media section as audio and the second as video.
    this.audioTx = pc.addTransceiver(opts.audioTrack ?? 'audio', { direction: 'sendrecv' });
    this.videoTx = pc.addTransceiver(opts.videoTrack ?? 'video', { direction: 'sendrecv' });

    await pc.setLocalDescription(await pc.createOffer());
    await waitForGathering(pc, 1200);
    const sdp = pc.localDescription!.sdp;
    const inOffer = new Set((sdp.match(/a=candidate:[^\r\n]+/g) ?? []).map((c) => c.slice(2)));
    for (let i = pending.length - 1; i >= 0; i--) {
      const c = pending[i];
      if (c && inOffer.has(c.candidate)) pending.splice(i, 1);
    }

    const res = await this.f(`${this.base}/v1/realtime/calls`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/sdp' },
      body: sdp,
    });
    if (res.status !== 201) {
      const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      const msg = err.error?.message ?? `call failed (${res.status})`;
      this.setState('error', msg);
      throw new Error(msg);
    }
    this.callUrl = new URL(res.headers.get('Location') ?? '', this.base).toString();
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
    this.trickle(pending);
    // Stay 'connecting' until Sign-Speak itself says waiting or admitted over the data channel:
    // the HTTP call can succeed on a network that then blocks the media (see FallbackEngine).
    if (!opts.audioTrack) this.send({ type: 'asr.mute' });
  }

  private onMessage(data: unknown) {
    let e: SignSpeakEvent;
    try {
      e = JSON.parse(String(data));
    } catch {
      return;
    }
    // session.created is the first message on the open connection: the network works, a slot is next.
    if (e.type === 'session.created' && this.state === 'connecting') this.setState('waiting', null);
    if (e.type === 'session.waiting') this.setState('waiting', e.queue_position);
    if (e.type === 'session.admitted') this.goLive();
    if (e.type === 'session.ended') this.setState('ended', e.reason);
    if (e.type === 'error' && e.error?.fatal) this.setState('error', e.error?.message);
    this.h.onEvent?.(e);
  }

  private goLive() {
    if (this.state === 'live') return;
    this.setState('live');
    const q = this.queued.splice(0);
    for (const e of q) this.dc?.send(JSON.stringify(e));
  }

  /** Send gathered candidates as an SDP fragment (RFC 8840), one m= section per mid. */
  private trickle(pending: (RTCIceCandidate | null)[]) {
    if (!pending.length || !this.callUrl || !this.pc) return;
    const byMid = new Map<string, string[]>();
    let done = false;
    for (const c of pending.splice(0)) {
      if (!c || !c.candidate) {
        done = true;
        continue;
      }
      const mid = c.sdpMid ?? '0';
      if (!byMid.has(mid)) byMid.set(mid, []);
      byMid.get(mid)!.push(`a=${c.candidate}`);
    }
    const lines: string[] = [];
    for (const [mid, cands] of byMid) {
      const kind = this.pc.getTransceivers().find((t) => t.mid === mid)?.receiver.track.kind ?? 'audio';
      lines.push(`m=${kind} 9 UDP/TLS/RTP/SAVPF 0`, `a=mid:${mid}`, ...cands);
    }
    if (done) lines.push('a=end-of-candidates');
    if (!lines.length) return;
    this.f(this.callUrl, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/trickle-ice-sdpfrag' },
      body: lines.join('\r\n') + '\r\n',
    }).catch(() => {});
  }

  async setVideo(track: MediaStreamTrack | null) {
    await this.videoTx?.sender.replaceTrack(track);
  }

  async setAudio(track: MediaStreamTrack | null) {
    await this.audioTx?.sender.replaceTrack(track);
    this.send({ type: track ? 'asr.unmute' : 'asr.mute' });
  }

  /** Ask the live avatar to sign this text. */
  sign(text: string) {
    return this.send({ type: 'slg.render', text: String(text).slice(0, 10_000) });
  }
  cancelSigning() {
    return this.send({ type: 'slg.cancel' });
  }
  slrStart() {
    return this.send({ type: 'slr.start' });
  }
  slrStop() {
    return this.send({ type: 'slr.stop' });
  }

  async stop() {
    const { pc, callUrl, secret } = this;
    this.pc = null;
    this.dc = null;
    this.callUrl = null;
    this.queued = [];
    if (callUrl && secret) {
      try {
        await this.f(callUrl, { method: 'DELETE', headers: { Authorization: `Bearer ${secret}` } });
      } catch {
        /* best effort */
      }
    }
    pc?.close();
    this.setState('off');
  }
}

function waitForGathering(pc: RTCPeerConnection, ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const t = setTimeout(resolve, ms);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(t);
        resolve();
      }
    });
  });
}

function randomId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `evt_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

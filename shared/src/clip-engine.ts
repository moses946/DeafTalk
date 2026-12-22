/**
 * Clip mode: the same Engine as the realtime session, built on Sign-Speak's REST API.
 *
 *  - Signing: the camera is recorded between slr.start and slr.stop, and the clip goes to
 *    IRIS 5 (/api/recognize, which calls POST /v1/sign/translations). Slower (about 15-35 s)
 *    but it works anywhere HTTPS does, e.g. behind firewalls that block WebRTC.
 *  - Avatar: each sentence is rendered as a video clip (/api/sign, POST /v1/sign/generations).
 *  - Meeting captions: not available in clip mode (they need the live session).
 *
 * The web demo's sample mode also uses it, with a sample signer clip in place of the camera,
 * so even sample mode runs real IRIS 5 recognition.
 */
import type { Engine, EngineHandlers } from './controller.ts';
import type { MintedSession } from './realtime.ts';

export interface Recognition {
  text: string;
  confidence?: number | null;
  segments?: Array<{ start: number; end: number; text: string }>;
  seconds?: number;
}

export interface ClipEngineOptions {
  recognize(video: Blob): Promise<Recognition>;
  /** Render a sentence as an avatar clip URL; null when not available. */
  renderSign(text: string): Promise<{ url: string; duration?: number | null } | null>;
  /** Use this recorded clip instead of the camera (sample signer). */
  sampleClipUrl?: string;
  /** If recognition is unavailable, show this text, clearly marked as a sample. */
  fallbackText?: string;
}

export class ClipEngine implements Engine {
  private track: MediaStreamTrack | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private live = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  /** Sample clip only: recognition starts with the session, so the first result is not a long wait. */
  private early: Promise<Recognition> | null = null;

  constructor(
    private h: EngineHandlers,
    private o: ClipEngineOptions,
  ) {}

  async start(opts: { mint?: () => Promise<MintedSession>; videoTrack?: MediaStreamTrack | null }) {
    this.track = opts.videoTrack ?? null;
    this.live = true;
    this.readSampleEarly();
    this.h.onEvent({ type: 'session.admitted', mode: 'clip' });
    this.h.onState('live');
  }

  async stop() {
    this.live = false;
    this.timers.forEach(clearTimeout);
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.h.onAvatarClip?.(null);
    this.h.onState('off');
  }

  /** The sample clip never changes, so IRIS 5 can read it before the visitor presses Sign. */
  private readSampleEarly() {
    if (this.track || !this.o.sampleClipUrl || this.early) return;
    this.early = this.clip().then((c) => this.o.recognize(c));
    this.early.catch(() => {}); // reported when the result is asked for
  }

  slrStart() {
    if (!this.live) return false;
    this.h.onEvent({ type: 'slr.started' });
    if (!this.track) return true; // sample signer: nothing to record
    this.chunks = [];
    // MP4 first: Chrome's WebM recordings carry no duration, and IRIS 5 rejects them
    // ("Could not measure the duration of the file").
    const mimeType = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
    this.recorder = new MediaRecorder(new MediaStream([this.track]), { mimeType, videoBitsPerSecond: 1_500_000 });
    this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.recorder.start(500);
    return true;
  }

  slrStop() {
    if (!this.live) return false;
    this.h.onEvent({ type: 'slr.stopped' });
    void this.finish();
    return true;
  }

  private async clip(): Promise<Blob> {
    if (!this.track) {
      const r = await fetch(this.o.sampleClipUrl ?? '');
      return new Blob([await r.arrayBuffer()], { type: 'video/mp4' });
    }
    const rec = this.recorder!;
    await new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
      if (rec.state === 'recording') rec.stop();
      else resolve();
    });
    return new Blob(this.chunks, { type: rec.mimeType.split(';')[0] });
  }

  private async finish() {
    try {
      const early = this.early;
      this.early = null;
      const r = await (early ?? this.o.recognize(await this.clip()));
      this.h.onEvent({
        type: 'slr.transcript.done',
        text: r.text,
        confidence: r.confidence ?? null,
        segments: (r.segments ?? []).map((s, i) => ({ id: `seg_${i}`, text: s.text, status: 'final' })),
        model: 'iris.5.glance',
        seconds: r.seconds,
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (this.o.fallbackText) {
        this.h.onEvent({ type: 'slr.transcript.done', text: this.o.fallbackText, confidence: null, sample: true });
        this.h.onEvent({ type: 'error', error: { message: `IRIS 5 recognition unavailable (${message}); showing the sample sentence.` } });
      } else {
        this.h.onEvent({ type: 'slr.transcript.done', text: '' });
        this.h.onEvent({ type: 'error', error: { message: `Recognition failed: ${message}` } });
      }
    }
  }

  sign(text: string) {
    if (!this.live) return false;
    const id = `item_${Math.random().toString(36).slice(2, 8)}`;
    void this.o
      .renderSign(text)
      .then((clip) => {
        this.h.onEvent({ type: 'slg.render.started', item_id: id, text });
        if (clip) this.h.onAvatarClip?.(clip.url);
        const ms = Math.max(2500, (clip?.duration ?? text.split(' ').length * 0.45) * 1000 + 300);
        this.timers.push(setTimeout(() => this.h.onEvent({ type: 'slg.render.done', item_id: id, status: 'completed' }), ms));
      })
      .catch((e) => this.h.onEvent({ type: 'error', error: { message: `Avatar unavailable: ${e instanceof Error ? e.message : e}` } }));
    return true;
  }

  async setAudio() {}

  /** Known speech (the demo's sample colleagues): show it as captions, word by word. */
  hear(text: string, durationMs = 2500) {
    const words = text.split(' ');
    const step = durationMs / words.length;
    words.forEach((_, i) =>
      this.timers.push(setTimeout(() => this.h.onEvent({ type: 'asr.transcript.delta', text: words.slice(0, i + 1).join(' ') }), step * (i + 1))),
    );
    this.timers.push(setTimeout(() => this.h.onEvent({ type: 'asr.transcript.done', text }), durationMs + 300));
  }
}

/**
 * Tries the realtime session first; if it cannot connect (network, firewall, quota on live
 * sessions), switches to clip mode and says so.
 */
export class FallbackEngine implements Engine {
  private active: Engine;

  /**
   * @param primaryState reads the realtime session's state, to catch a connection that was
   *   accepted but never carried media (e.g. WebRTC blocked after the HTTP offer succeeded).
   */
  constructor(
    private primary: Engine,
    private secondary: Engine,
    private onFallback: (reason: string) => void,
    private primaryState: () => string = () => 'live',
    private connectTimeoutMs = 20_000,
  ) {
    this.active = primary;
  }

  async start(o: Parameters<Engine['start']>[0]) {
    try {
      await this.primary.start(o);
      const end = Date.now() + this.connectTimeoutMs;
      // 'waiting' only ever comes from Sign-Speak over the open connection (the account's waiting
      // room), so the network works: keep waiting there. Still 'connecting' means no media yet.
      while (!['live', 'waiting'].includes(this.primaryState())) {
        const state = this.primaryState();
        if (state === 'off') return; // the user stopped it while it was connecting
        if (state === 'error' || state === 'ended' || Date.now() > end) throw new Error('the live connection did not start');
        await new Promise((r) => setTimeout(r, Math.min(250, this.connectTimeoutMs)));
      }
    } catch (e) {
      await this.primary.stop().catch(() => {});
      this.active = this.secondary;
      this.onFallback(e instanceof Error ? e.message : String(e));
      await this.secondary.start(o);
    }
  }
  stop() {
    return this.active.stop();
  }
  slrStart() {
    return this.active.slrStart();
  }
  slrStop() {
    return this.active.slrStop();
  }
  sign(t: string) {
    return this.active.sign(t);
  }
  setAudio(t: MediaStreamTrack | null) {
    return this.active.setAudio(t);
  }
  async setVideo(t: MediaStreamTrack | null) {
    await this.active.setVideo?.(t);
  }
}

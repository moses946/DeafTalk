/**
 * Page-world content script for meet.google.com, run at document_start so the hooks are in
 * place before Meet asks for the microphone or opens its peer connections.
 *
 *  - getUserMedia hook: Meet's microphone becomes MicMixer(real mic + DeafTalk speech).
 *  - RTCPeerConnection hook: other participants' audio is collected for captions.
 *  - Once the user is in a call, the DeafTalk panel is mounted.
 */
import { MicMixer, RemoteAudioCollector } from '../../shared/src/audio.ts';
import { ClipEngine, FallbackEngine, type Recognition } from '../../shared/src/clip-engine.ts';
import { Controller, type Engine, type EngineHandlers, type Platform } from '../../shared/src/controller.ts';
import { MockEngine } from '../../shared/src/mock-engine.ts';
import { Panel } from '../../shared/src/panel.ts';
import { RealtimeSession, type MintedSession } from '../../shared/src/realtime.ts';
import * as meet from './meet-dom.ts';
import { TAG, type ExtSettings, type FetchRequest, type FetchResponse, type ToBridge, type ToPage, type Body } from './protocol.ts';

declare global {
  interface Window {
    __deaftalk?: { controller?: Controller; mixer: MicMixer; remote: RemoteAudioCollector; settings?: ExtSettings; events?: { t: number; type: string; text?: string; error?: string }[] };
  }
}

(() => {
  if (window.__deaftalk) return;

  // ---- bridge to the isolated world --------------------------------------------------
  const send = (m: Body<ToBridge>) => window.postMessage({ tag: TAG, dir: 'to-bridge', ...m }, location.origin);
  let nextId = 1;
  const waiting = new Map<number, (r: FetchResponse) => void>();
  let settingsResolve!: (s: ExtSettings) => void;
  const settingsReady = new Promise<ExtSettings>((r) => (settingsResolve = r));
  let settings: ExtSettings | undefined;

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const m = ev.data as ToPage;
    if (!m || m.tag !== TAG || m.dir !== 'to-page') return;
    if (m.kind === 'settings') {
      settings = m.settings;
      state.settings = settings;
      settingsResolve(settings);
      applySettings();
    }
    if (m.kind === 'fetch-result') {
      waiting.get(m.id)?.(m.res);
      waiting.delete(m.id);
    }
  });
  send({ kind: 'hello' });

  function bridgeFetch(req: FetchRequest): Promise<FetchResponse> {
    const id = nextId++;
    return new Promise((resolve) => {
      waiting.set(id, resolve);
      send({ kind: 'fetch', id, req });
    });
  }

  /** A fetch() look-alike over the bridge, for RealtimeSession's calls to Sign-Speak. */
  const fetchViaBridge: typeof fetch = async (input, init) => {
    const r = await bridgeFetch({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    if (r.error && !r.status) throw new Error(r.error);
    return new Response(r.status === 204 ? null : (r.text ?? ''), { status: r.status, headers: r.headers });
  };

  // ---- audio hooks --------------------------------------------------------------------
  const mixer = new MicMixer();
  const remote = new RemoteAudioCollector(mixer.ctx);
  const state: NonNullable<Window['__deaftalk']> = { mixer, remote };
  window.__deaftalk = state;

  const md = navigator.mediaDevices;
  const origGUM = md.getUserMedia.bind(md);
  md.getUserMedia = async function (constraints?: MediaStreamConstraints) {
    const s = settings ?? (await Promise.race([settingsReady, new Promise<undefined>((r) => setTimeout(r, 1500))]));
    const stream = await origGUM(constraints);
    if (!s?.enabled || !constraints?.audio || !stream.getAudioTracks().length) return stream;
    mixer.attachMic(stream);
    const realAudio = stream.getAudioTracks()[0];
    const out = mixer.outputTrack();
    // When Meet stops our track, release the real microphone too.
    const stop = out.stop.bind(out);
    out.stop = () => {
      stop();
      realAudio.stop();
    };
    return new MediaStream([out, ...stream.getVideoTracks()]);
  };

  const OrigPC = window.RTCPeerConnection;
  class HookedPC extends OrigPC {
    constructor(config?: RTCConfiguration) {
      super(config);
      this.addEventListener('track', (ev) => {
        if (ev.track.kind === 'audio') remote.add(ev.track);
      });
    }
  }
  window.RTCPeerConnection = HookedPC as typeof RTCPeerConnection;

  function applySettings() {
    if (!settings) return;
    mixer.setMicEnabled(settings.includeMic);
    mixer.setMonitor(!!settings.monitorOwnVoice);
    if (state.controller) Object.assign(state.controller.settings, toControllerSettings(settings));
  }

  const toControllerSettings = (s: ExtSettings) => ({
    name: s.name,
    announce: s.announce,
    reviewBeforeSpeaking: s.reviewBeforeSpeaking,
    handsFree: s.handsFree,
    autoSlg: s.autoSlg,
    speakWhileSigning: s.speakWhileSigning,
  });

  // ---- platform for the controller ------------------------------------------------------
  function api(path: string, body: unknown, binary = false) {
    const base = (settings?.serverUrl ?? '').replace(/\/$/, '');
    return bridgeFetch({ url: `${base}${path}`, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), binary });
  }

  function errorOf(r: FetchResponse): string {
    if (r.error) return r.error === 'blocked_url' ? 'DeafTalk server address is not set. Open settings.' : `Cannot reach the DeafTalk server (${r.error}).`;
    try {
      return JSON.parse(r.text ?? '').error?.message ?? `HTTP ${r.status}`;
    } catch {
      return `HTTP ${r.status}`;
    }
  }

  async function blobToBase64(b: Blob): Promise<string> {
    const bytes = new Uint8Array(await b.arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  async function recognize(video: Blob): Promise<Recognition> {
    const base = (settings?.serverUrl ?? '').replace(/\/$/, '');
    const r = await bridgeFetch({
      url: `${base}/api/recognize?model=${encodeURIComponent(settings?.model ?? 'iris.5.glance')}`,
      method: 'POST',
      headers: { 'Content-Type': video.type || 'video/webm' },
      bodyBase64: await blobToBase64(video),
    });
    if (!r.ok) throw new Error(errorOf(r));
    return JSON.parse(r.text!);
  }

  async function renderSign(text: string) {
    const r = await api('/api/sign', { text, avatar: settings?.avatar });
    if (!r.ok) throw new Error(errorOf(r));
    return JSON.parse(r.text!) as { url: string; duration?: number };
  }

  // Voice audio fetched ahead of time (chunks and queued lines), keyed by the exact text.
  const prefetched = new Map<string, Promise<FetchResponse>>();
  function voiceFor(text: string) {
    const p = api('/api/speak', { text, voice: settings?.voice }, true);
    p.catch(() => {});
    return p;
  }

  let mockEngine: MockEngine | null = null;
  let chimeNext = false;

  const platform: Platform = {
    createEngine(h: EngineHandlers): Engine {
      if (settings?.sampleMode) return (mockEngine = new MockEngine(h));
      // Keep the last events on window.__deaftalk.events so a silent avatar can be diagnosed.
      const logged: EngineHandlers = {
        ...h,
        onEvent: (e) => {
          const ev = (state.events ??= []);
          ev.push({ t: Date.now(), type: e.type, text: typeof e.text === 'string' ? e.text.slice(0, 80) : undefined, error: e.error?.message });
          if (ev.length > 60) ev.shift();
          if (e.type === 'error') console.warn('[DeafTalk] Sign-Speak error:', e.error);
          h.onEvent(e);
        },
      };
      const rt = new RealtimeSession(logged);
      const clip = new ClipEngine(h, { recognize, renderSign });
      const live: Engine = {
        // The session's own peer connection uses the unhooked constructor, so the avatar
        // side is never mistaken for meeting audio.
        start: (o) => rt.start({ ...o, fetch: fetchViaBridge, createPeerConnection: (c) => new OrigPC(c) }),
        stop: () => rt.stop(),
        slrStart: () => rt.slrStart(),
        slrStop: () => rt.slrStop(),
        sign: (t) => rt.sign(t),
        setAudio: (t) => rt.setAudio(t),
        setVideo: (t) => rt.setVideo(t),
      };
      // If the live session can't connect (firewall, network), fall back to clip mode.
      return new FallbackEngine(live, clip, (reason) => h.onEvent({ type: 'deaftalk.fallback', reason }), () => rt.state);
    },
    async mint(): Promise<MintedSession> {
      const r = await api('/api/session', { model: settings?.model, handsFree: settings?.handsFree, avatar: settings?.avatar, background: '#F3F2F1' });
      if (!r.ok) throw new Error(errorOf(r));
      return JSON.parse(r.text!);
    },
    async getCamera() {
      const s = await origGUM({ video: { width: 640, height: 480, frameRate: 15 } });
      return s.getVideoTracks()[0] ?? null;
    },
    meetingAudio: () => (remote.count ? remote.track : null),
    prefetch(text: string) {
      if (prefetched.has(text)) return;
      prefetched.set(text, voiceFor(text));
      // Keep the cache small: drop the oldest.
      if (prefetched.size > 8) prefetched.delete(prefetched.keys().next().value as string);
    },
    async speak(text: string) {
      // Start fetching the voice right away; Meet's unmute happens while it downloads.
      const fetching = prefetched.get(text) ?? voiceFor(text);
      prefetched.delete(text);
      // One unmute for the chime and the words, so Meet's mic doesn't flicker.
      await meet.withMicOn(async () => {
        const r = await fetching;
        if (!r.ok || !r.data) throw new Error(errorOf(r));
        if (chimeNext) {
          chimeNext = false;
          await mixer.chime();
        }
        await mixer.play(r.data);
      });
    },
    // The chime plays right before the next spoken line (the announcement).
    audioState: () => mixer.state,
    unlockAudio: () => mixer.unlock(),
    chime: async () => {
      chimeNext = true;
    },
    raiseHand: (up) => void meet.raiseHand(up),
    postChat: (t) => void meet.postChat(t),
  };

  // ---- mount the panel when the user is in a call ---------------------------------------
  async function mountWhenInCall() {
    const s = await settingsReady;
    if (!s.enabled) return;
    while (!meet.inCall()) await new Promise((r) => setTimeout(r, 1000));
    if (state.controller) return;
    // Wake the (free-tier) server now so the first spoken line isn't slow.
    void bridgeFetch({ url: `${s.serverUrl.replace(/\/$/, '')}/api/health`, method: 'GET', headers: {} });
    const controller = new Controller(platform, toControllerSettings(s));
    state.controller = controller;
    new Panel(controller, document.body, {
      floating: true,
      captionSize: s.captionSize,
      badge: s.sampleMode ? 'Sample' : undefined,
      onSettings: () => send({ kind: 'open-options' }),
    });
    // Meeting audio may only appear after the panel is up (or after others join).
    remote.onChange = (track) => {
      if (controller.snap.turn !== 'off') void controller.setMeetingAudio(track);
    };
    // Unlock audio on user gestures (autoplay policy): until then Meet's mixed mic is silent.
    const unlock = () => mixer.state !== 'running' && mixer.unlock();
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
    (window as any).__deaftalkMock = () => mockEngine;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mountWhenInCall().catch((e) => console.error('[DeafTalk] could not mount the panel:', e)));
  else mountWhenInCall().catch((e) => console.error('[DeafTalk] could not mount the panel:', e));

})();

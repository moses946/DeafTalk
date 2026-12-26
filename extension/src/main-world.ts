/**
 * Page-world content script for meet.google.com, run at document_start so the hooks are in
 * place before Meet asks for the microphone or opens its peer connections.
 *
 *  - getUserMedia hook: Meet's microphone becomes MicMixer(real mic + Firsthand speech).
 *  - RTCPeerConnection hook: other participants' audio is collected for captions.
 *  - Once the user is in a call, the Firsthand panel is mounted.
 */
import { MicMixer, PcmTrack, RemoteAudioCollector } from '../../shared/src/audio.ts';
import { ClipEngine, FallbackEngine, type Recognition } from '../../shared/src/clip-engine.ts';
import { Controller, type Engine, type EngineHandlers, type Platform } from '../../shared/src/controller.ts';
import { MockEngine } from '../../shared/src/mock-engine.ts';
import { loadFont } from '../../shared/src/font.ts';
import { Panel } from '../../shared/src/panel.ts';
import { RealtimeSession, type MintedSession } from '../../shared/src/realtime.ts';
import { attentionLine } from '../../shared/src/session-config.ts';
import * as meet from './meet-dom.ts';
import { TAG, type ExtSettings, type FetchRequest, type FetchResponse, type ToBridge, type ToPage, type Body } from './protocol.ts';

declare global {
  interface Window {
    __firsthand?: { controller?: Controller; panel?: Panel; mixer: MicMixer; remote: RemoteAudioCollector; settings?: ExtSettings; events?: { t: number; type: string; state?: string; text?: string; error?: string }[] };
  }
}

(() => {
  if (window.__firsthand) return;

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
    if (m.kind === 'tab-audio-pcm') {
      const bin = atob(m.pcm);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      (iconAudio ??= new PcmTrack()).push(new Int16Array(bytes.buffer), m.rate);
    }
    if (m.kind === 'icon-pinned') state.panel?.setIconPinned(m.pinned);
    if (m.kind === 'tab-audio-state') onIconCapture(m.on, m.error);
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
  // Its own AudioContext, made when the first meeting track arrives (as in the Signvrse interpreter).
  const remote = new RemoteAudioCollector();
  // Resume audio on any click or key press from the very start, including Meet's "Join now":
  // the panel's own handlers only exist once the call has started.
  for (const type of ['pointerdown', 'keydown'] as const) {
    window.addEventListener(type, () => remote.resume(), { capture: true });
  }
  const state: NonNullable<Window['__firsthand']> = { mixer, remote };
  window.__firsthand = state;

  const md = navigator.mediaDevices;
  const origGUM = md.getUserMedia.bind(md);
  // Kept before Meet loads, in case Meet wraps it for its own screen sharing.
  const origGDM = md.getDisplayMedia.bind(md);
  /** The meeting's sound, from sharing this tab's audio (the panel's Start button). */
  let tabAudio: MediaStreamTrack | null = null;
  let stopShare: (() => void) | null = null;
  /**
   * The meeting's sound from Firsthand's toolbar icon: chrome.tabCapture in an offscreen
   * document (as the Signvrse meeting capture does), sent here as PCM. Chrome shows no prompt for it.
   */
  let iconAudio: PcmTrack | null = null;
  let iconOn = false;
  function onIconCapture(on: boolean, error?: string) {
    iconOn = on;
    const c = state.controller;
    if (error) console.warn('[Firsthand] tab capture failed:', error);
    if (!c) return;
    if (on) {
      iconAudio ??= new PcmTrack();
      // One click does it all: start Firsthand if it isn't running yet.
      // connect(), not start(): the sound is already coming, so there is nothing to ask for.
      if (c.snap.turn === 'off' || c.snap.turn === 'error') void c.connect();
      void c.useMeetingAudio(iconAudio.track);
    } else void c.useMeetingAudio(null);
  }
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

  // Hook Meet's own peer connections, prototype-preserving so instanceof and Meet's feature
  // checks keep working. Firsthand's own Sign-Speak connection uses OrigPC, so it is never collected.
  const OrigPC = window.RTCPeerConnection;
  const HookedPC = function (this: unknown, ...args: ConstructorParameters<typeof RTCPeerConnection>) {
    const inner = new OrigPC(...args);
    inner.addEventListener('track', (ev) => {
      if (ev.track.kind === 'audio') remote.add(ev.track);
    });
    return inner;
  } as unknown as typeof RTCPeerConnection;
  HookedPC.prototype = OrigPC.prototype;
  Object.setPrototypeOf(HookedPC, OrigPC);
  window.RTCPeerConnection = HookedPC;

  function applySettings() {
    if (!settings) return;
    // Without the real mic in the mix, an open Meet mic only carries Firsthand's voice.
    meet.setHoldMicOpen(!settings.includeMic);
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
    speakWhileSigning: s.speakEarly,
    consented: s.consented,
    sayImSigning: s.sayImSigning,
    stopWindowMs: s.stopWindowMs,
    tellMeeting: s.tellMeeting,
  });

  // ---- platform for the controller ------------------------------------------------------
  function api(path: string, body: unknown, binary = false) {
    const base = (settings?.serverUrl ?? '').replace(/\/$/, '');
    return bridgeFetch({ url: `${base}${path}`, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), binary });
  }

  function errorOf(r: FetchResponse): string {
    if (r.error) return r.error === 'blocked_url' ? 'Firsthand server address is not set. Open settings.' : `Cannot reach the Firsthand server (${r.error}).`;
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
      // Keep the last events on window.__firsthand.events so a silent avatar can be diagnosed.
      const logged: EngineHandlers = {
        ...h,
        onEvent: (e) => {
          const ev = (state.events ??= []);
          ev.push({ t: Date.now(), type: e.type, state: typeof e.state === 'string' ? e.state : undefined, text: typeof e.text === 'string' ? e.text.slice(0, 80) : undefined, error: e.error?.message });
          if (ev.length > 60) ev.shift();
          if (e.type === 'error') console.warn('[Firsthand] Sign-Speak error:', e.error);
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
      return new FallbackEngine(live, clip, (reason) => h.onEvent({ type: 'firsthand.fallback', reason }), () => rt.state);
    },
    async mint(): Promise<MintedSession> {
      const r = await api('/api/session', { model: settings?.model, continuous: !!settings?.speakEarly && !settings?.reviewBeforeSpeaking, handsFree: settings?.handsFree, avatar: settings?.avatar, background: '#F3F2F1' });
      if (!r.ok) throw new Error(errorOf(r));
      return JSON.parse(r.text!);
    },
    async getCamera() {
      const s = await origGUM({ video: { width: 640, height: 480, frameRate: 15 } });
      return s.getVideoTracks()[0] ?? null;
    },
    meetingAudio: () => (iconOn && iconAudio ? iconAudio.track : null) ?? tabAudio ?? (remote.count ? remote.track : null),
    async captureMeetingAudio() {
      // "Share this tab" with its audio: hears every participant exactly as the user does.
      // Local playback keeps going (suppressLocalAudioPlayback: false), so nothing goes quiet.
      const s = await origGDM({
        video: true,
        audio: { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        systemAudio: 'exclude',
        surfaceSwitching: 'exclude',
      } as DisplayMediaStreamOptions);
      const audio = s.getAudioTracks()[0];
      // Only the sound is needed; keep the video track alive but idle (stopping it can end the share).
      for (const v of s.getVideoTracks()) v.enabled = false;
      if (!audio) {
        s.getTracks().forEach((t) => t.stop());
        throw new Error('no tab audio shared');
      }
      stopShare?.();
      tabAudio = audio;
      const stop = (stopShare = () => {
        if (tabAudio === audio) tabAudio = null;
        if (stopShare === stop) stopShare = null;
        s.getTracks().forEach((t) => t.stop());
      });
      audio.addEventListener('ended', stop);
      console.info('[Firsthand] hearing the meeting through the shared tab');
      return audio;
    },
    wantsMeetingAudio: () => !settings?.sampleMode && !iconOn,
    stopMeetingAudio() {
      stopShare?.();
      if (iconOn) send({ kind: 'stop-capture' });
    },
    prefetch(text: string) {
      if (prefetched.has(text)) return;
      prefetched.set(text, voiceFor(text));
      // Keep the cache small: drop the oldest.
      if (prefetched.size > 8) prefetched.delete(prefetched.keys().next().value as string);
    },
    async speak(text: string, onStart?: () => void) {
      // Start fetching the voice right away; Meet's unmute happens while it downloads.
      const fetching = prefetched.get(text) ?? voiceFor(text);
      prefetched.delete(text);
      // One unmute for the chime and the words, so Meet's mic doesn't flicker.
      const t0 = performance.now();
      await meet.withMicOn(async () => {
        const r = await fetching;
        console.info(`[Firsthand audio] ${r.headers?.['x-firsthand-voice'] ?? 'voice'} ready after ${Math.round(performance.now() - t0)} ms (${text.length} chars)`);
        if (!r.ok || !r.data) throw new Error(errorOf(r));
        if (chimeNext) {
          chimeNext = false;
          await mixer.chime();
        }
        // Keep a good "James is signing" for the whole call, so it always sounds the same.
        if (settings && text === attentionLine(settings.name) && r.headers?.['x-firsthand-voice'] === 'elevenlabs') prefetched.set(text, fetching);
        await mixer.play(r.data, { onStart });
      });
    },
    // The chime plays right before the next spoken line (the announcement).
    audioState: () => mixer.state,
    unlockAudio: () => mixer.unlock(),
    chime: async () => {
      chimeNext = true;
    },
    raiseHand: (up) => void meet.raiseHand(up),
    postChat: (t) => meet.postChat(t),
    saveConsent: () => send({ kind: 'save-consent' }),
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
    void loadFont();
    const panel = new Panel(controller, document.body, {
      floating: true,
      captionSize: s.captionSize,
      badge: s.sampleMode ? 'Sample' : undefined,
      onSettings: () => send({ kind: 'open-options' }),
      // Chrome only lets the toolbar icon hear the tab without a prompt, so point the user to it.
      onNudge: s.sampleMode ? undefined : (on) => send({ kind: 'nudge', on }),
    });
    state.panel = panel;
    // Meeting audio may only appear after the panel is up (or after others join).
    remote.onChange = (track) => {
      // A tab capture, when there is one, already carries everyone; it wins.
      if (!tabAudio && !iconOn && controller.snap.turn !== 'off') void controller.setMeetingAudio(track);
    };
    // Open Meet's mic once the session is ready (only Firsthand's voice goes out on it), so the
    // first spoken line doesn't wait for, or get clipped by, an unmute.
    let micOpened = false;
    controller.subscribe((snap) => {
      if (micOpened || snap.turn !== 'ready' || settings?.includeMic) return;
      micOpened = true;
      void meet.setMic(true);
    });
    remote.resume();
    // The toolbar icon may have been clicked before the panel existed.
    if (iconOn) onIconCapture(true);
    // Unlock audio on user gestures (autoplay policy): until then Meet's mixed mic is silent.
    const unlock = () => {
      if (mixer.state !== 'running') mixer.unlock();
      remote.resume();
      iconAudio?.resume();
    };
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
    (window as any).__firsthandMock = () => mockEngine;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mountWhenInCall().catch((e) => console.error('[Firsthand] could not mount the panel:', e)));
  else mountWhenInCall().catch((e) => console.error('[Firsthand] could not mount the panel:', e));

})();

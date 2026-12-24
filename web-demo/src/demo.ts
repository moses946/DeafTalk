/**
 * The judge web demo: a pretend Meet call beside the real Firsthand panel.
 * Sample mode: a scripted engine with real Sign-Speak avatar clips and real TTS.
 * Live mode: the real Sign-Speak realtime session with the visitor's own camera.
 */
import { MicMixer } from '../../shared/src/audio.ts';
import { Controller, type Engine, type EngineHandlers, type Platform, type Settings } from '../../shared/src/controller.ts';
import { ClipEngine, FallbackEngine, type Recognition } from '../../shared/src/clip-engine.ts';
import { norm } from '../../shared/src/mock-engine.ts';
import { loadFont } from '../../shared/src/font.ts';
import { Panel } from '../../shared/src/panel.ts';
import { RealtimeSession } from '../../shared/src/realtime.ts';

const LINES = [
  { who: 'Priya', tile: 0, text: "Good morning everyone. Let's start with the sales numbers.", audio: 'media/line1.mp3', clip: 'media/sign1.mp4' },
  { who: 'Marcus', tile: 1, text: 'Revenue is up twelve percent since last quarter.', audio: 'media/line2.mp3', clip: 'media/sign2.mp4' },
  { who: 'Priya', tile: 0, text: 'James, do you have any questions before we move on?', audio: 'media/line3.mp3', clip: 'media/sign3.mp4' },
];
const SAMPLE_SIGNED = 'Can we go back to the last slide?';
/** Sign-Speak TTS rendered ahead of time, so sample mode is audible even without a server key. */
const PRERENDERED: Record<string, string> = {
  [norm('James is signing.')]: 'media/say-attention.mp3',
  [norm(SAMPLE_SIGNED)]: 'media/say-plain.mp3',
  [norm(`James, via ASL: ${SAMPLE_SIGNED}`)]: 'media/say-line.mp3',
};
const CLIPS: Record<string, string> = Object.fromEntries(LINES.map((l) => [norm(l.text), l.clip]));

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const nameInput = $<HTMLInputElement>('name');
const youVideo = $<HTMLVideoElement>('you');
const heard = $('heard');
const tiles = [...document.querySelectorAll<HTMLElement>('.tile')];

// Speech Firsthand produces is played on this computer's speakers: here, you are the meeting.
const mixer = new MicMixer();
mixer.setMicEnabled(false);
mixer.setMonitor(true);

// The colleagues' voices go to the speakers and, in live mode, to Sign-Speak speech recognition.
const meetCtx = mixer.ctx;
const meetDest = meetCtx.createMediaStreamDestination();

let mode: 'sample' | 'live' = 'sample';
let controller: Controller | null = null;
let panel: Panel | null = null;
let clip: ClipEngine | null = null;
let camera: MediaStream | null = null;

/** Live mode asks once per visit before the camera is used. */
let liveConsent = false;

function settings(): Settings {
  return { name: nameInput.value, announce: false, sayImSigning: true, stopWindowMs: 1500, reviewBeforeSpeaking: false, consented: mode === 'live' ? liveConsent : undefined, handsFree: mode === 'live', autoSlg: mode === 'sample' ? 'off' : 'detect' };
}

const played: string[] = [];
let peak = 0;
setInterval(() => (peak = Math.max(peak, mixer.speechLevel())), 50);

async function recognize(video: Blob): Promise<Recognition> {
  const r = await fetch('/api/recognize?model=iris.5.glance', { method: 'POST', headers: { 'Content-Type': video.type || 'video/mp4' }, body: video });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j.error?.message ?? `HTTP ${r.status}`);
  }
  return r.json();
}

async function api(path: string, body: unknown): Promise<Response> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j.error?.message ?? `HTTP ${r.status}`);
  }
  return r;
}

function addHeard(text: string) {
  heard.querySelector('.empty')?.remove();
  const li = document.createElement('li');
  li.textContent = `🔊 ${text}`;
  heard.append(li);
}

const platform: Platform = {
  createEngine(h: EngineHandlers): Engine {
    const clipOpts = {
      recognize,
      renderSign: async (text: string) => {
        const known = CLIPS[norm(text)];
        if (known) return { url: known };
        const r = await api('/api/sign', { text });
        return r.json();
      },
    };
    if (mode === 'sample') {
      // A clip of Sign-Speak's avatar stands in for the camera; IRIS 5 really reads it.
      return (clip = new ClipEngine(h, { ...clipOpts, sampleClipUrl: 'media/signer-sample.mp4', fallbackText: SAMPLE_SIGNED }));
    }
    clip = new ClipEngine(h, clipOpts);
    const rt = new RealtimeSession(h);
    const live: Engine = {
      start: (o) => rt.start(o),
      stop: () => rt.stop(),
      slrStart: () => rt.slrStart(),
      slrStop: () => rt.slrStop(),
      sign: (t) => rt.sign(t),
      setAudio: (t) => rt.setAudio(t),
      setVideo: (t) => rt.setVideo(t),
    };
    return new FallbackEngine(live, clip, (reason) => h.onEvent({ type: 'firsthand.fallback', reason }), () => rt.state);
  },
  async mint() {
    return (await api('/api/session', { model: 'iris.5.view', handsFree: true })).json();
  },
  async getCamera() {
    if (mode === 'sample') return null;
    camera = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, frameRate: 15 } });
    youVideo.removeAttribute('src');
    youVideo.srcObject = camera;
    await youVideo.play().catch(() => {});
    return camera.getVideoTracks()[0];
  },
  meetingAudio: () => (mode === 'live' ? meetDest.stream.getAudioTracks()[0] : null),
  async speak(text) {
    addHeard(text);
    // 1. Sign-Speak text to speech, retried once (the free server may be waking up).
    let audio: ArrayBuffer | null = null;
    let path = 'sign-speak';
    for (let attempt = 0; attempt < 2 && !audio; attempt++) {
      try {
        audio = await (await api('/api/speak', { text, voice: 'default-male' })).arrayBuffer();
      } catch (e) {
        console.warn('[Firsthand audio] /api/speak failed:', e instanceof Error ? e.message : e);
        if (attempt === 0) await new Promise((r) => setTimeout(r, 1500));
      }
    }
    // 2. A pre-rendered Sign-Speak clip for the sample sentences.
    if (!audio) {
      const pre = PRERENDERED[norm(text)];
      if (pre) {
        path = 'prerendered';
        audio = await (await fetch(pre)).arrayBuffer().catch(() => null);
      }
    }
    if (audio) {
      played.push(path === 'sign-speak' ? text : `${path}: ${text}`);
      console.info(`[Firsthand audio] path=${path} context=${mixer.state} text="${text}"`);
      await mixer.play(audio);
      return;
    }
    // 3. Last resort: the browser's own voice (works only if primed by an earlier click).
    played.push(`browser-voice: ${text}`);
    console.warn(`[Firsthand audio] path=browser-voice text="${text}"`);
    await browserVoice(text);
  },
  saveConsent: () => {
    liveConsent = true;
  },
  audioState: () => mixer.state,
  unlockAudio: () => unlockAll(),
  chime: () => mixer.chime(),
  raiseHand: (up) => {
    $('you-label').textContent = `${nameInput.value || 'You'} (you)${up ? ' ✋' : ''}`;
  },
};

let voicePrimed = false;
/** Call inside a click: unlocks Web Audio and primes the browser voice for later use. */
function unlockAll() {
  mixer.unlock();
  if (!voicePrimed && 'speechSynthesis' in window) {
    voicePrimed = true;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  }
}

function browserVoice(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.onend = u.onerror = () => resolve();
    speechSynthesis.speak(u);
    setTimeout(resolve, 15_000);
  });
}

function build() {
  void controller?.disconnect();
  panel?.host.remove();
  controller = new Controller(platform, settings());
  panel = new Panel(controller, $('panel-slot'), { floating: false, badge: mode === 'sample' ? 'Sample' : undefined });
  controller.subscribe((s) => {
    // The sample signer plays while "signing" in sample mode.
    if (mode === 'sample') {
      if (s.turn === 'signing' && youVideo.paused) {
        youVideo.currentTime = 0;
        void youVideo.play().catch(() => {});
      }
      if (s.turn !== 'signing' && !youVideo.paused) youVideo.pause();
    }
  });
  if (mode === 'sample') {
    if (camera) camera.getTracks().forEach((t) => t.stop());
    camera = null;
    youVideo.srcObject = null;
    youVideo.src = 'media/signer-sample.mp4';
    $('you-label').textContent = `${nameInput.value || 'You'} (you, avatar sample)`;
  } else {
    youVideo.removeAttribute('src');
    $('you-label').textContent = `${nameInput.value || 'You'} (you)`;
  }
  (window as any).__demo = { controller, clip: () => clip, played, peak: () => peak, resetPeak: () => (peak = 0), mixer };
}

// Colleague buttons
const lineBox = $('lines');
for (const line of LINES) {
  const b = document.createElement('button');
  b.className = 'dt-btn';
  b.type = 'button';
  b.textContent = `▶ ${line.who}: “${line.text}”`;
  b.addEventListener('click', async () => {
    unlockAll();
    const a = new Audio(line.audio);
    const src = meetCtx.createMediaElementSource(a);
    src.connect(meetCtx.destination);
    src.connect(meetDest);
    tiles[line.tile].classList.add('speaking');
    a.addEventListener('ended', () => tiles[line.tile].classList.remove('speaking'));
    a.addEventListener('loadedmetadata', () => {
      // In sample mode the colleagues' words are known; live mode hears them through speech recognition.
      if (mode === 'sample') clip?.hear(line.text, Math.round(a.duration * 1000));
    });
    await a.play();
  });
  lineBox.append(b);
}

for (const r of document.querySelectorAll<HTMLInputElement>('input[name=mode]')) {
  r.addEventListener('change', () => {
    mode = r.value as 'sample' | 'live';
    $('live-note').hidden = mode !== 'live';
    build();
  });
}
nameInput.addEventListener('input', () => {
  if (controller) controller.settings.name = nameInput.value;
});
// Any click or key press on the page (Start, Sign, Done...) unlocks audio for later playback.
window.addEventListener('pointerdown', unlockAll, { capture: true });
window.addEventListener('keydown', unlockAll, { capture: true });

// "Test sound": checks speakers and the tab's mute state in one click.
$('test-sound').addEventListener('click', async () => {
  unlockAll();
  const status = $('test-sound-status');
  status.textContent = 'Playing a Sign-Speak voice sample…';
  try {
    await mixer.play(await (await fetch('media/say-plain.mp3')).arrayBuffer());
    status.textContent = 'Did you hear “Can we go back to the last slide?” If not, check that this tab and your speakers are not muted.';
  } catch (e) {
    status.textContent = `Could not play sound: ${e instanceof Error ? e.message : e}`;
  }
});

void loadFont();
build();

// A live session costs per minute and holds one of the account's few live slots: if this tab is
// left in the background for two minutes, end it. Coming back shows "Start Firsthand" again.
let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
document.addEventListener('visibilitychange', () => {
  clearTimeout(hiddenTimer);
  if (document.visibilityState === 'hidden' && mode === 'live') {
    hiddenTimer = setTimeout(() => void controller?.disconnect(), 2 * 60_000);
  }
});

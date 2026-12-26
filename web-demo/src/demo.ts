/**
 * The judge web demo: a pretend Meet call beside the real Firsthand panel.
 * Sample signer: two clicks, with saved Sign-Speak output so nothing waits on the network.
 * My camera: the real Sign-Speak realtime session with the visitor's own camera.
 */
import { MicMixer } from '../../shared/src/audio.ts';
import { Controller, type Engine, type EngineHandlers, type Platform, type Settings } from '../../shared/src/controller.ts';
import { ClipEngine, FallbackEngine, type Recognition } from '../../shared/src/clip-engine.ts';
import { norm } from '../../shared/src/mock-engine.ts';
import { loadFont } from '../../shared/src/font.ts';
import { Panel } from '../../shared/src/panel.ts';
import { RealtimeSession } from '../../shared/src/realtime.ts';

const LINES = [
  { who: 'Priya', text: 'James, do you have any questions before we move on?', audio: 'media/line3.mp3', clip: 'media/sign3.mp4', seconds: 3.3 },
  { who: 'Priya', text: "Good morning everyone. Let's start with the sales numbers.", audio: 'media/line1.mp3', clip: 'media/sign1.mp4', seconds: 3.05 },
  { who: 'Marcus', text: 'Revenue is up twelve percent since last quarter.', audio: 'media/line2.mp3', clip: 'media/sign2.mp4', seconds: 3.8 },
];
type Line = (typeof LINES)[number];
const SAMPLE_CLIP = 'media/signer-sample.mp4';
/**
 * What IRIS 5 returned for SAMPLE_CLIP on 26 Dec 2026 (POST /v1/sign/translations, the same in 4 of
 * 4 runs, 12 to 14 s each). Saved so the visitor doesn't wait; the page says so, and "Have IRIS 5
 * read it again now" runs the real thing.
 */
const SAVED_READING: Recognition = { text: 'Can we go back to the last slide?', confidence: 0.902 };
/** Sign-Speak TTS rendered ahead of time, so the sample is audible at once, or if the voice is slow. */
const PRERENDERED: Record<string, string> = {
  [norm('James is signing.')]: 'media/say-attention.mp3',
  [norm(SAVED_READING.text)]: 'media/say-plain.mp3',
};
/** How long the sample waits for the server's more natural voice before using the saved one. */
const VOICE_WAIT_MS = 700;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const nameInput = $<HTMLInputElement>('name');
const youVideo = $<HTMLVideoElement>('you');
const heard = $('heard');
const seat = (who: string) => document.querySelector<HTMLElement>(`.seat[data-who="${who}"]`)!;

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
  return { name: mode === 'sample' ? 'James' : nameInput.value, announce: false, sayImSigning: true, stopWindowMs: 1500, reviewBeforeSpeaking: false, consented: mode === 'live' ? liveConsent : undefined, handsFree: mode === 'live', autoSlg: mode === 'sample' ? 'off' : 'detect' };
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

/** Show words as a caption on someone's tile, for people without sound. '' hides it. */
function say(who: string, text: string) {
  const b = seat(who).querySelector<HTMLElement>('.bubble')!;
  b.textContent = text;
  b.hidden = !text;
}

function addHeard(text: string) {
  const li = document.createElement('li');
  li.textContent = text;
  heard.append(li);
  say('you', `🔊 ${text}`);
}

// Small files, fetched up front so the first click plays at once.
const saved = new Map<string, Promise<Blob>>();
function preload(url: string): Promise<Blob> {
  let p = saved.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.blob();
    });
    p.catch(() => saved.delete(url));
    saved.set(url, p);
  }
  return p;
}
const objectUrls = new Map<string, string>();
/** A clip already in memory; the fragment keeps its name readable. */
async function clipUrl(url: string): Promise<string> {
  const known = objectUrls.get(url);
  if (known) return known;
  const u = `${URL.createObjectURL(await preload(url))}#${url}`;
  objectUrls.set(url, u);
  return u;
}

const voices = new Map<string, Promise<ArrayBuffer>>();
function voiceFor(text: string): Promise<ArrayBuffer> {
  let p = voices.get(text);
  if (!p) {
    p = api('/api/speak', { text, voice: 'default-male' }).then((r) => r.arrayBuffer());
    p.catch(() => voices.delete(text));
    voices.set(text, p);
    if (voices.size > 8) voices.delete(voices.keys().next().value as string);
  }
  return p;
}

const platform: Platform = {
  createEngine(h: EngineHandlers): Engine {
    const clipOpts = {
      recognize,
      renderSign: async (text: string) => {
        const line = LINES.find((l) => norm(l.text) === norm(text));
        if (line) return { url: await clipUrl(line.clip), duration: line.seconds };
        const r = await api('/api/sign', { text });
        return r.json();
      },
    };
    if (mode === 'sample') {
      // A clip of Sign-Speak's avatar stands in for the camera, with IRIS 5's saved reading of it.
      return (clip = new ClipEngine(h, { ...clipOpts, sampleClipUrl: SAMPLE_CLIP, recognize: async () => SAVED_READING }));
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
    seat('you').classList.remove('no-video');
    await youVideo.play().catch(() => {});
    return camera.getVideoTracks()[0];
  },
  meetingAudio: () => (mode === 'live' ? meetDest.stream.getAudioTracks()[0] : null),
  prefetch: (text) => void voiceFor(text).catch(() => {}),
  async speak(text) {
    addHeard(text);
    const pre = PRERENDERED[norm(text)];
    let audio: ArrayBuffer | null = null;
    let path = 'server';
    // 1. The server's voice. A sample sentence doesn't wait long for it; anything else gets a retry
    //    (the server may be waking up).
    for (let attempt = 0; attempt < (pre ? 1 : 2) && !audio; attempt++) {
      try {
        const voice = voiceFor(text);
        audio = pre ? await Promise.race([voice, new Promise<null>((r) => setTimeout(r, VOICE_WAIT_MS, null))]) : await voice;
      } catch (e) {
        console.warn('[Firsthand audio] /api/speak failed:', e instanceof Error ? e.message : e);
        if (!pre && attempt === 0) await new Promise((r) => setTimeout(r, 1500));
      }
    }
    // 2. The saved voice, for the sample sentences.
    if (!audio && pre) {
      path = 'prerendered';
      audio = await preload(pre).then((b) => b.arrayBuffer(), () => null);
    }
    if (audio) {
      played.push(path === 'server' ? text : `${path}: ${text}`);
      console.info(`[Firsthand audio] path=${path} context=${mixer.state} text="${text}"`);
      await mixer.play(audio.slice(0));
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
    $('you-label').textContent = youLabel() + (up ? ' ✋' : '');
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

function youLabel() {
  return mode === 'sample' ? "James (you), played by Sign-Speak's avatar" : `${nameInput.value || 'You'} (you)`;
}

// ---- the two steps: what to press next ------------------------------------------------------
let asked = false;
let answered = false;
let colleague: HTMLAudioElement | null = null;

function paint() {
  const s = controller!.snap;
  const signing = s.turn === 'signing';
  const speaking = s.speaking || s.announcing || !!s.pending;
  const live = mode === 'live';
  const on = !['off', 'error', 'connecting', 'waiting'].includes(s.turn);
  const [one, two] = live
    ? [
        { label: on ? 'Your camera is on' : s.turn === 'connecting' || s.turn === 'waiting' ? 'Connecting…' : 'Start my camera', why: on ? 'Sign any sentence, then lower your hands. The meeting hears it.' : s.askConsent ? 'First, answer the question in the panel.' : 'IRIS 5 reads your signing live.', done: on, next: !on && !s.askConsent },
        { label: '▶ Priya asks a question', why: 'The avatar in the panel signs it to you live.', done: asked, next: on && !asked },
      ]
    : [
        { label: colleague ? 'Priya is talking…' : '▶ Priya asks a question', why: 'Watch the panel: the avatar signs it to you.', done: asked, next: !asked && !colleague },
        { label: signing ? 'You are signing…' : speaking ? 'The meeting hears you' : 'Sign your answer', why: 'IRIS 5 reads your signing, and Firsthand says it out loud.', done: answered, next: asked && !signing && !speaking },
      ];
  for (const [i, step] of [one, two].entries()) {
    const b = $(`go-${i + 1}`);
    const label = step.done && !(i === 0 ? colleague && !live : signing || speaking) && !step.label.includes('is on') ? `✓ ${step.label.replace(/^▶ /, '')}` : step.label;
    if (b.textContent !== label) b.textContent = label;
    b.classList.toggle('go-next', step.next);
    $(`why-${i + 1}`).textContent = step.why;
  }
  const finished = !live && asked && answered && !signing && !speaking && !colleague;
  $('guide').hidden = finished;
  $('done').hidden = !finished;
}

/** A colleague says a line out loud; in live mode Sign-Speak hears it, in the sample it is known. */
async function colleagueSays(line: Line) {
  unlockAll();
  stopColleague();
  const c = controller!;
  if (mode === 'sample' && c.snap.turn === 'off') await c.start();
  const a = (colleague = new Audio(await clipUrl(line.audio)));
  const src = meetCtx.createMediaElementSource(a);
  src.connect(meetCtx.destination);
  src.connect(meetDest);
  seat(line.who).classList.add('speaking');
  say('you', '');
  say(line.who, line.text);
  a.addEventListener('ended', () => {
    if (colleague !== a) return;
    stopColleague();
    if (line === LINES[0]) asked = true;
    paint();
    // On a phone the panel is below the call: go back up once the avatar has finished too.
    if (mode === 'sample' && line === LINES[0]) setTimeout(() => !asked || answered || show($('try')), 1400);
  });
  // The saved avatar clip starts with the voice. Live, the avatar waits for the sentence to end.
  if (mode === 'sample') clip?.hear(line.text, 0, true);
  paint();
  if (mode === 'sample') show($('panel-slot'));
  await a.play().catch((e) => {
    console.warn('[Firsthand audio] could not play the colleague:', e);
    stopColleague();
    asked = true;
    paint();
  });
}

/** On a narrow screen the call and the panel are stacked: bring the one to watch into view. */
function show(el: HTMLElement) {
  if (!matchMedia('(max-width: 940px)').matches) return;
  el.scrollIntoView({ block: el.id === 'try' ? 'start' : 'end', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

function stopColleague() {
  colleague?.pause();
  colleague = null;
  for (const who of ['Priya', 'Marcus']) {
    seat(who).classList.remove('speaking');
    say(who, '');
  }
}

$('go-1').addEventListener('click', () => {
  if (mode === 'sample') return void colleagueSays(LINES[0]);
  if (controller!.snap.turn !== 'off' && controller!.snap.turn !== 'error') return;
  void controller!.start();
  show($('panel-slot')); // the privacy step is there
});
$('go-2').addEventListener('click', async () => {
  if (mode === 'live') return void colleagueSays(LINES[0]);
  const c = controller!;
  if (c.snap.turn === 'off') await c.start();
  if (!c.snap.speaking && !c.snap.pending) await c.beginSign();
});
$('again').addEventListener('click', () => {
  build();
  $('go-1').focus();
});
$('use-camera').addEventListener('click', () => {
  $<HTMLInputElement>('mode-live').checked = true;
  setMode('live');
  $('go-1').focus();
});

function build() {
  void controller?.disconnect();
  panel?.host.remove();
  stopColleague();
  asked = answered = false;
  say('you', '');
  controller = new Controller(platform, settings());
  panel = new Panel(controller, $('panel-slot'), { floating: false, badge: mode === 'sample' ? 'Sample' : undefined });
  let wasSigning = false;
  controller.subscribe((s) => {
    const signing = s.turn === 'signing';
    if (mode === 'sample' && signing !== wasSigning) {
      wasSigning = signing;
      if (signing) {
        // The sample signer signs once; the sentence ends with the clip.
        stopColleague();
        say('you', '');
        show($('try'));
        youVideo.currentTime = 0;
        void youVideo.play().catch(() => {});
      } else youVideo.pause();
    }
    seat('you').classList.toggle('speaking', s.speaking || s.announcing);
    if (s.spoken.length) answered = true;
    if (controller) paint();
  });
  if (camera) camera.getTracks().forEach((t) => t.stop());
  camera = null;
  youVideo.srcObject = null;
  seat('you').classList.toggle('no-video', mode === 'live');
  if (mode === 'sample') {
    youVideo.src = SAMPLE_CLIP;
    void controller.start(); // nothing to ask for: no camera, no live session
  } else youVideo.removeAttribute('src');
  $('you-label').textContent = youLabel();
  paint();
  (window as any).__demo = { controller, clip: () => clip, played, peak: () => peak, resetPeak: () => (peak = 0), mixer };
}
youVideo.addEventListener('ended', () => {
  if (mode === 'sample') controller?.endSign();
});

// The other lines
for (const line of LINES.slice(1)) {
  const b = document.createElement('button');
  b.className = 'btn';
  b.type = 'button';
  b.textContent = `▶ ${line.who}: “${line.text}”`;
  b.addEventListener('click', () => {
    $('try').scrollIntoView();
    void colleagueSays(line);
  });
  $('lines').append(b);
}

function setMode(m: 'sample' | 'live') {
  mode = m;
  $('live-note').hidden = m !== 'live';
  $('intro-text').textContent =
    m === 'live' ? 'Sign to your own camera. IRIS 5 reads it live, and the meeting hears you.' : 'You are James, who is Deaf. Two clicks: Priya asks you a question, and you sign your answer.';
  build();
}
for (const r of document.querySelectorAll<HTMLInputElement>('input[name=mode]')) {
  r.addEventListener('change', () => setMode(r.value as 'sample' | 'live'));
}

// The proof behind the saved reading: send the same clip to IRIS 5 now.
$('reread').addEventListener('click', async () => {
  const status = $('reread-status');
  const b = $<HTMLButtonElement>('reread');
  if (b.getAttribute('aria-disabled') === 'true') return;
  b.setAttribute('aria-disabled', 'true');
  status.textContent = 'IRIS 5 is reading the clip. This takes about 15 seconds, because it goes as a file. Live signing is much faster.';
  try {
    const r = await recognize(new Blob([await preload(SAMPLE_CLIP)], { type: 'video/mp4' }));
    status.textContent = `IRIS 5 read: “${r.text}”${typeof r.confidence === 'number' ? `, ${Math.round(r.confidence * 100)}% confident` : ''}${r.seconds ? `, in ${Math.round(r.seconds)} seconds` : ''}.`;
  } catch (e) {
    status.textContent = `IRIS 5 could not read it just now: ${e instanceof Error ? e.message : e}`;
  }
  b.removeAttribute('aria-disabled');
});
nameInput.addEventListener('input', () => {
  if (controller) controller.settings.name = nameInput.value;
  $('you-label').textContent = youLabel();
});
// Any click or key press on the page (Start, Sign, Done...) unlocks audio for later playback.
window.addEventListener('pointerdown', unlockAll, { capture: true });
window.addEventListener('keydown', unlockAll, { capture: true });

// "Test sound": checks speakers and the tab's mute state in one click.
$('test-sound').addEventListener('click', async () => {
  unlockAll();
  const status = $('test-sound-status');
  status.textContent = 'Playing…';
  try {
    await mixer.play(await (await fetch('media/say-plain.mp3')).arrayBuffer());
    status.textContent = 'Did you hear “Can we go back to the last slide?” If not, check that this tab and your speakers are not muted.';
  } catch (e) {
    status.textContent = `Could not play sound: ${e instanceof Error ? e.message : e}`;
  }
});

void loadFont();
build();
for (const l of LINES) void clipUrl(l.clip).then(() => clipUrl(l.audio)).catch(() => {});
for (const url of Object.values(PRERENDERED)) void preload(url).catch(() => {});
for (const text of ['James is signing.', SAVED_READING.text]) platform.prefetch!(text);

// A live session costs per minute and holds one of the account's few live slots: if this tab is
// left in the background for two minutes, end it. Coming back shows "Start Firsthand" again.
let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
document.addEventListener('visibilitychange', () => {
  clearTimeout(hiddenTimer);
  if (document.visibilityState === 'hidden' && mode === 'live') {
    hiddenTimer = setTimeout(() => void controller?.disconnect(), 2 * 60_000);
  }
});

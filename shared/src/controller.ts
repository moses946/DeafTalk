/**
 * DeafTalk controller: the turn-taking state machine shared by the Meet extension and the
 * web demo. It knows nothing about Meet or the DOM; the platform gives it adapters.
 *
 * Sign flow:   ready -> announcing/signing -> reviewing -> speaking -> ready
 * Listen flow: meeting audio -> asr captions -> relay -> avatar (runs all the time)
 */
import { attentionLine, cleanName, noticeLine, speakingLine } from './session-config.ts';
import type { MintedSession, SessionState, SignSpeakEvent } from './realtime.ts';
import { SpeechToSignRelay, type AutoSlg } from './relay.ts';
import { Chunker, lockedText } from './chunker.ts';

export interface Engine {
  start(opts: { mint: () => Promise<MintedSession>; videoTrack?: MediaStreamTrack | null; audioTrack?: MediaStreamTrack | null }): Promise<void>;
  stop(): Promise<void>;
  slrStart(): boolean;
  slrStop(): boolean;
  sign(text: string): boolean;
  setAudio(track: MediaStreamTrack | null): Promise<void>;
  /** Swap the camera track (null pauses sign detection). Optional: clip/sample engines skip it. */
  setVideo?(track: MediaStreamTrack | null): Promise<void>;
}

export interface EngineHandlers {
  onEvent: (e: SignSpeakEvent) => void;
  onState: (s: SessionState, detail?: unknown) => void;
  onAvatar: (stream: MediaStream) => void;
  /** Sample mode: a prerecorded avatar clip to play (null when it ends). */
  onAvatarClip?: (url: string | null) => void;
}

export interface Platform {
  createEngine(h: EngineHandlers): Engine;
  mint(): Promise<MintedSession>;
  getCamera(): Promise<MediaStreamTrack | null>;
  /** Meeting audio, if it is already available. */
  meetingAudio(): MediaStreamTrack | null;
  /**
   * Ask to hear the meeting (in Meet: share this tab's audio). Must be started inside a click.
   * Resolves with the audio track; rejects if the user declines or shares no audio.
   */
  captureMeetingAudio?(): Promise<MediaStreamTrack>;
  /** Speak text to the meeting (into the mic in Meet, out loud in the demo). Resolves when done. */
  speak(text: string): Promise<void>;
  /** Start fetching the voice for text that will be spoken soon (optional; speeds up speak()). */
  prefetch?(text: string): void;
  /** Whether this page may play audio right now ('suspended' = blocked until a click). */
  audioState?(): string;
  /** Unlock audio; must be called from a click or key press. */
  unlockAudio?(): void;
  /** A short sound before the announcement, so hearing people notice. */
  chime?(): Promise<void>;
  raiseHand?(up: boolean): void | Promise<void>;
  /** Post a line in the meeting's chat; false when it could not be posted. */
  postChat?(text: string): void | Promise<boolean | void>;
  /** Remember that the user agreed to the privacy step (asked once). */
  saveConsent?(): void;
}

export interface Settings {
  name: string;
  announce: boolean;
  reviewBeforeSpeaking: boolean;
  handsFree: boolean;
  autoSlg: AutoSlg;
  /** Speak locked words in chunks while the user is still signing (default on; needs review off). */
  speakWhileSigning?: boolean;
  /**
   * With review off, how long a sentence is shown before it is spoken, so it can be stopped
   * (Esc). 0 speaks at once. The voice is fetched meanwhile, so most of this is not extra delay.
   */
  cancelWindowMs?: number;
  /** Post one chat line telling the meeting that DeafTalk is on (once per call). */
  tellMeeting?: boolean;
  /** Ask the user to agree before the camera is first used. undefined: this platform doesn't ask. */
  consented?: boolean;
}

export type TurnState = 'off' | 'connecting' | 'waiting' | 'ready' | 'signing' | 'reviewing' | 'speaking' | 'error';

export interface Segment {
  id?: string;
  text: string;
  status?: 'tentative' | 'finalizing' | 'final';
}

export interface Snapshot {
  turn: TurnState;
  queuePosition: number | null;
  /** The Deaf user's own signing, as it is being recognised. */
  signing: Segment[];
  /** The text waiting for the signer's confirmation. */
  review: string;
  confidence: number | null;
  /** Live meeting captions: finished lines and the line in progress. */
  captions: string[];
  liveCaption: string;
  avatarText: string;
  autoSlg: boolean;
  announcing: boolean;
  message: { kind: 'info' | 'error' | 'success'; text: string } | null;
  avatar: MediaStream | null;
  avatarClip: string | null;
  /** Clip mode: REST recognition instead of the live session (slower, no captions). */
  clipMode: boolean;
  /** The review text is a fixed sample, not a recognition result. */
  sampleText: boolean;
  /** Speech is playing into the meeting (runs alongside signing). */
  speaking: boolean;
  /** A sentence about to be spoken, which can still be stopped ('' when there is none). */
  pending: string;
  /** The privacy step is open, waiting for the user to agree. */
  askConsent: boolean;
  /** The words being spoken into the meeting right now ('' when quiet). */
  nowSpeaking: string;
  /** Sign activity detection currently sees the user signing. */
  signerActive: boolean;
  /** Hands-free is on and usable (live session, not paused). */
  handsFree: boolean;
  /** The user paused hands-free detection. */
  paused: boolean;
  /** The review box is open to correct a line that was already spoken. */
  correcting: boolean;
  /** Speech is waiting because the browser blocked audio until the user clicks. */
  soundBlocked: boolean;
  /** The last lines spoken to the meeting, newest last. */
  spoken: Array<{ id: number; text: string }>;
  /** DeafTalk is hearing the meeting through a captured tab (for captions and the avatar). */
  hearingMeeting: boolean;
  /** This platform can ask to hear the meeting (shows the "Hear the meeting" button). */
  canHearMeeting: boolean;
}

/** Sentences IRIS 5 is less sure of than this are held for the signer to check, even with review off. */
export const MIN_AUTO_CONFIDENCE = 0.6;
/** Within this gap after the last spoken line, the signer is still "on the floor": no new announcement. */
export const TURN_GAP_MS = 30_000;

interface QueueItem {
  say: string;
  chat: string | null;
  text: string | null;
  done: () => void;
  /** Spoken without review: shown first, and can be stopped until it is spoken. */
  hold: boolean;
  shownAt?: number;
  wake?: () => void;
}

const MAX_CAPTIONS = 50;
/** A live session with no signing and no meeting speech for this long is closed (it costs per minute). */
export const IDLE_STOP_MS = 10 * 60_000;
/** The longest one live session runs before it is closed; Start opens a fresh one. */
export const MAX_SESSION_MS = 60 * 60_000;
const LIVE_TURNS: TurnState[] = ['ready', 'signing', 'reviewing', 'speaking', 'waiting'];

export class Controller {
  snap: Snapshot = {
    turn: 'off',
    queuePosition: null,
    signing: [],
    review: '',
    confidence: null,
    captions: [],
    liveCaption: '',
    avatarText: '',
    autoSlg: false,
    announcing: false,
    message: null,
    avatar: null,
    avatarClip: null,
    clipMode: false,
    sampleText: false,
    speaking: false,
    pending: '',
    askConsent: false,
    nowSpeaking: '',
    signerActive: false,
    handsFree: false,
    paused: false,
    correcting: false,
    soundBlocked: false,
    spoken: [],
    hearingMeeting: false,
    canHearMeeting: false,
  };
  private engine: Engine;
  private relay: SpeechToSignRelay;
  private listeners = new Set<(s: Snapshot) => void>();
  private awaitingDone = false;
  private camera: MediaStreamTrack | null = null;
  /** chat/text null: a chunk of a sentence, recorded once the whole sentence is done. */
  private queue: QueueItem[] = [];
  private told = false;
  private chunker = new Chunker();
  private draining = false;
  private lastSpokenAt = -Infinity;
  private handTimer: ReturnType<typeof setTimeout> | undefined;
  private handUp = false;
  private spokenId = 0;
  /** The next line opens a turn that was just announced: give it the name prefix. */
  private prefixNext = false;
  private soundWaiters: Array<() => void> = [];
  private idleMs: number;
  private maxMs: number;
  private liveSince = 0;
  private lastActivity = 0;
  private limitTimer: ReturnType<typeof setInterval> | undefined;
  private now: () => number;

  constructor(
    private p: Platform,
    public settings: Settings,
    opts: { now?: () => number; idleMs?: number; maxMs?: number } = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.idleMs = opts.idleMs ?? IDLE_STOP_MS;
    this.maxMs = opts.maxMs ?? MAX_SESSION_MS;
    this.engine = p.createEngine({
      onEvent: (e) => this.onEvent(e),
      onState: (s, d) => this.onSessionState(s, d),
      onAvatar: (stream) => this.set({ avatar: stream }),
      onAvatarClip: (url) => this.set({ avatarClip: url }),
    });
    this.snap.canHearMeeting = !!p.captureMeetingAudio;
    this.relay = new SpeechToSignRelay({
      sign: (t) => this.engine.sign(t),
      mode: settings.autoSlg,
      onModeChange: (auto) => this.set({ autoSlg: auto }),
    });
  }

  subscribe(fn: (s: Snapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.snap);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const fn of this.listeners) fn(this.snap);
  }

  get name() {
    return cleanName(this.settings.name);
  }

  async connect() {
    if (this.snap.turn !== 'off' && this.snap.turn !== 'error') return;
    if (this.settings.consented === false) {
      this.set({ askConsent: true });
      return;
    }
    this.set({ turn: 'connecting', message: null, clipMode: false });
    try {
      const camera = await this.p.getCamera();
      this.camera = camera;
      await this.engine.start({ mint: () => this.p.mint(), videoTrack: camera, audioTrack: this.p.meetingAudio() });
    } catch (e) {
      this.set({ turn: 'error', message: { kind: 'error', text: friendlyError(e) } });
      return;
    }
    // Meeting audio may have appeared while the session was starting.
    await this.engine.setAudio(this.p.meetingAudio());
  }

  /** The user's answer to the privacy step. Agreeing starts DeafTalk. */
  async answerConsent(agree: boolean) {
    this.set({ askConsent: false });
    if (!agree) return;
    this.settings.consented = true;
    this.p.saveConsent?.();
    await this.connect();
  }

  /** Tell the meeting, once, that DeafTalk is on and what happens to its sound. */
  private async tellMeeting() {
    if (this.told || !this.settings.tellMeeting || !this.p.postChat) return;
    this.told = true;
    const ok = await Promise.resolve(this.p.postChat(noticeLine(this.name))).catch(() => false);
    if (ok === false) {
      this.set({ message: { kind: 'info', text: 'DeafTalk could not post its notice in the chat. Please tell the meeting that DeafTalk is on and listening.' } });
    }
  }

  /**
   * The meeting's sound arrived from outside the panel (in Meet: the toolbar-icon tab capture),
   * or went away (null). Hands it to the session.
   */
  async useMeetingAudio(track: MediaStreamTrack | null) {
    this.set({ hearingMeeting: !!track, message: track ? null : this.snap.message });
    if (!['off', 'connecting', 'error'].includes(this.snap.turn)) await this.engine.setAudio(track ?? this.p.meetingAudio());
  }

  /**
   * The fallback "share this tab's sound" link: capture the meeting's audio through a tab share.
   * Normally not needed: the platform hears the meeting by itself (meetingAudio()).
   */
  async hearMeeting() {
    if (!this.p.captureMeetingAudio) return;
    let track: MediaStreamTrack;
    try {
      track = await this.p.captureMeetingAudio();
    } catch (e) {
      this.set({
        hearingMeeting: false,
        message: {
          kind: 'info',
          text: 'Tab sound was not shared. To try again, choose this tab and keep “Also share tab audio” on.',
        },
      });
      return;
    }
    this.set({ hearingMeeting: true, message: null });
    track.addEventListener('ended', () => {
      this.set({ hearingMeeting: false });
      if (this.snap.turn !== 'off') void this.engine.setAudio(this.p.meetingAudio());
    });
    if (!['off', 'connecting', 'error'].includes(this.snap.turn)) await this.engine.setAudio(track);
  }

  async disconnect() {
    clearInterval(this.limitTimer);
    await this.engine.stop();
    this.relay.dispose();
    // A sentence still in its cancel window must not be spoken after DeafTalk is turned off.
    while (this.queue.some((i) => i.hold)) this.cancelPending();
    this.set({ turn: 'off', signing: [], review: '', liveCaption: '', message: null });
  }

  /** Meeting audio became available (or changed) after connect. */
  async setMeetingAudio(track: MediaStreamTrack | null) {
    await this.engine.setAudio(track);
  }

  private get handsFreeActive() {
    return this.settings.handsFree && !this.snap.clipMode && !this.snap.paused;
  }

  private refreshHandsFree() {
    this.set({ handsFree: this.settings.handsFree && !this.snap.clipMode });
  }

  /** The 🤟 Sign button (also a manual override in hands-free mode). */
  async beginSign() {
    if (this.snap.turn !== 'ready') return;
    this.set({ turn: 'signing', signing: [], review: '', confidence: null, message: null, correcting: false });
    this.chunker.reset();
    this.engine.slrStart();
    await this.announceIfNeeded();
  }

  /** "Done signing". */
  endSign() {
    if (this.snap.turn !== 'signing') return;
    this.awaitingDone = true;
    this.engine.slrStop();
    this.set({ message: { kind: 'info', text: this.snap.clipMode ? 'IRIS 5 is reading your signing (about 15–35 seconds)…' : 'Reading your signing…' } });
  }

  /**
   * Only when the "Announce me first" setting is on: raise the hand, chime and say
   * "James has something to say", once per turn. Off by default, because the voice comes
   * from the signer's own Meet tile, so Meet already shows who is speaking.
   */
  private async announceIfNeeded() {
    if (!this.settings.announce || this.now() - this.lastSpokenAt < TURN_GAP_MS || this.snap.announcing) return;
    clearTimeout(this.handTimer);
    this.handUp = true;
    void this.p.raiseHand?.(true);
    this.set({ announcing: true });
    try {
      await this.p.chime?.();
      await this.p.speak(attentionLine(this.name));
      this.lastSpokenAt = this.now();
      this.prefixNext = true;
    } catch (e) {
      this.set({ message: { kind: 'error', text: `Could not announce: ${friendlyError(e)}` } });
    } finally {
      this.set({ announcing: false });
    }
  }

  /**
   * Queue a sentence for the meeting. Resolves once it has been spoken (or failed).
   * `chunk`: part of a sentence still being signed (no chat line, not listed yet).
   * `full`: this is the last part of a chunked sentence; chat and the list get the whole of it.
   */
  private enqueue(text: string, correction = false, chunk = false, full?: string, hold = false): Promise<void> {
    const t = text.trim();
    const startOfTurn = this.prefixNext || (this.now() - this.lastSpokenAt >= TURN_GAP_MS && !this.queue.length && !this.draining);
    this.prefixNext = false;
    const body = correction ? `Correction: ${t}` : t;
    // The voice is the signer's own Meet mic, so Meet shows who is speaking; the name prefix
    // is only used when the user asked to be announced.
    const say = this.settings.announce && startOfTurn && !correction ? speakingLine(this.name, body) : body;
    const whole = full ?? t;
    const chat = chunk ? null : `${this.name} (via ASL${correction ? ', correction' : ''}): ${whole}`;
    // Fetch the voice now, so it is ready when the queue reaches this line.
    this.p.prefetch?.(say);
    return new Promise((done) => {
      this.queue.push({ say, chat, text: chunk ? null : correction ? body : whole, done, hold: hold && this.cancelMs > 0 });
      this.showPending();
      void this.drain();
    });
  }

  private get cancelMs() {
    return this.settings.cancelWindowMs ?? 0;
  }

  /** Show the next unreviewed sentence that has not been spoken yet. */
  private showPending() {
    const next = this.queue.find((i) => i.hold);
    if (next) next.shownAt ??= this.now();
    this.set({ pending: next?.say ?? '' });
  }

  /** Stop the sentence that is about to be spoken. Nothing reaches the meeting or the chat. */
  cancelPending() {
    const i = this.queue.findIndex((x) => x.hold);
    if (i < 0) return;
    const [item] = this.queue.splice(i, 1);
    item.wake?.();
    item.done();
    this.showPending();
    this.set({ message: { kind: 'info', text: `Not spoken: “${item.say}”` } });
  }

  /** Speak locked words while signing: only when asked for, and never when every sentence is reviewed. */
  private get chunking() {
    return (this.settings.speakWhileSigning ?? false) && !this.settings.reviewBeforeSpeaking && !this.snap.clipMode && !this.snap.sampleText;
  }

  /** Add a line to chat and to the "Said to the meeting" list. */
  private record(text: string) {
    void this.p.postChat?.(`${this.name} (via ASL): ${text}`);
    this.set({ spoken: [...this.snap.spoken, { id: ++this.spokenId, text }].slice(-5) });
  }

  private async drain() {
    if (this.draining) return;
    this.draining = true;
    while (this.queue.length) {
      const item = this.queue[0];
      if (item.hold) {
        const left = this.cancelMs - (this.now() - (item.shownAt ?? this.now()));
        if (left > 0) {
          await new Promise<void>((resolve) => {
            item.wake = resolve;
            setTimeout(resolve, left);
          });
        }
        if (this.queue[0] !== item) continue; // stopped by the user
      }
      this.queue.shift();
      this.showPending();
      await this.waitForSound();
      this.set({ speaking: true, nowSpeaking: item.say });
      try {
        await this.p.speak(item.say);
        this.lastSpokenAt = this.now();
        if (item.chat) void this.p.postChat?.(item.chat);
        if (item.text !== null) {
          this.set({
            spoken: [...this.snap.spoken, { id: ++this.spokenId, text: item.text }].slice(-5),
            message: { kind: 'success', text: 'Spoken to the meeting.' },
          });
        }
      } catch (e) {
        this.set({ message: { kind: 'error', text: `Could not speak: ${friendlyError(e)}` } });
      }
      item.done();
    }
    this.draining = false;
    this.set({ speaking: false, nowSpeaking: '' });
    this.lowerHandLater();
  }

  private lowerHandLater() {
    if (!this.handUp) return;
    clearTimeout(this.handTimer);
    const lower = () => {
      this.handUp = false;
      void this.p.raiseHand?.(false);
    };
    // Push-to-sign ends the turn now; hands-free keeps the floor a little while for the next sentence.
    if (this.handsFreeActive) this.handTimer = setTimeout(lower, TURN_GAP_MS);
    else lower();
  }

  /** If the browser is blocking audio, wait for the user's click on "turn sound on". */
  private waitForSound(): Promise<void> {
    const state = this.p.audioState?.();
    if (!state || state === 'running') return Promise.resolve();
    this.set({ soundBlocked: true });
    return new Promise((resolve) => this.soundWaiters.push(resolve));
  }

  /** The "turn sound on" button (a user gesture): unlock audio and play what is waiting. */
  enableSound() {
    this.p.unlockAudio?.();
    this.set({ soundBlocked: false });
    const waiters = this.soundWaiters.splice(0);
    // Give the context a moment to switch to 'running'.
    setTimeout(() => waiters.forEach((w) => w()), 50);
  }

  /** Send the text in the review box to the meeting as speech. */
  async submit(text = this.snap.review) {
    const t = text.trim();
    if (!t || (this.snap.turn !== 'reviewing' && this.snap.turn !== 'signing')) return;
    const correction = this.snap.correcting;
    this.set({ turn: 'ready', review: '', signing: [], correcting: false, message: null });
    await this.enqueue(t, correction);
  }

  /** Re-open a line that was already spoken, to say a corrected version. */
  correct(id: number) {
    const line = this.snap.spoken.find((l) => l.id === id);
    if (!line || !['ready', 'reviewing'].includes(this.snap.turn)) return;
    this.set({ turn: 'reviewing', review: line.text.replace(/^Correction: /, ''), correcting: true, confidence: null, sampleText: false, message: null });
  }

  /** Throw the draft away and sign again. */
  resign() {
    if (this.snap.turn !== 'reviewing') return;
    this.set({ turn: 'ready', review: '', signing: [], correcting: false });
    void this.beginSign();
  }

  cancel() {
    if (this.snap.turn === 'signing') {
      this.awaitingDone = false;
      this.engine.slrStop();
    }
    if (this.snap.turn === 'signing' || this.snap.turn === 'reviewing') {
      this.chunker.reset();
      this.set({ turn: 'ready', review: '', signing: [], message: null, correcting: false });
      if (!this.draining) this.lowerHandLater();
    }
  }

  editReview(text: string) {
    this.set({ review: text });
  }

  /** Pause or resume hands-free sign detection by taking the camera away from the session. */
  async togglePause() {
    const paused = !this.snap.paused;
    await this.engine.setVideo?.(paused ? null : this.camera);
    this.set({ paused, signerActive: false });
  }

  private onSessionState(s: SessionState, d?: unknown) {
    if (s === 'connecting') this.set({ turn: 'connecting' });
    else if (s === 'waiting') this.set({ turn: 'waiting', queuePosition: typeof d === 'number' ? d : null });
    else if (s === 'live') {
      this.liveSince = this.lastActivity = this.now();
      clearInterval(this.limitTimer);
      this.limitTimer = setInterval(() => void this.checkLimits(), 30_000);
      // Keep the explanation of clip mode: it arrives just before the session is ready.
      this.set({ turn: 'ready', queuePosition: null, message: this.snap.clipMode ? this.snap.message : null });
      this.refreshHandsFree();
      void this.tellMeeting();
    } else if (s === 'ended') this.set({ turn: 'off', message: d && d !== 'hung_up' ? { kind: 'error', text: `Session ended: ${String(d)}` } : null });
    else if (s === 'error') this.set({ turn: 'error', message: { kind: 'error', text: String(d ?? 'Connection problem') } });
  }

  /**
   * Close the live session when nobody has signed or spoken for a while, or it has run its
   * maximum length. A live session is billed per minute and holds one of the account's few
   * live slots, so a forgotten tab must not keep it.
   */
  async checkLimits() {
    if (!LIVE_TURNS.includes(this.snap.turn) || this.draining) return;
    const t = this.now();
    const idle = t - this.lastActivity >= this.idleMs;
    const tooLong = t - this.liveSince >= this.maxMs;
    if (!idle && !tooLong) return;
    await this.disconnect();
    this.set({
      message: {
        kind: 'info',
        text: idle
          ? `DeafTalk paused after ${Math.round(this.idleMs / 60_000)} minutes with no signing or speech. Press Start DeafTalk to continue.`
          : `DeafTalk restarts its connection every ${Math.round(this.maxMs / 60_000)} minutes. Press Start DeafTalk to continue.`,
      },
    });
  }

  /** When sign activity detection last saw signing start and stop. */
  private signTimes = { start: 0, end: 0 };

  /** One console line per sentence, to measure the real delay: e.g. "text 2.1 s after you stopped". */
  private logTiming(text: string, e: SignSpeakEvent) {
    const { start, end } = this.signTimes;
    if (!start) return;
    const now = this.now();
    const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
    const parts = [`signed for ${s((end || now) - start)}`, end ? `text ${s(now - end)} after you stopped` : 'text before signing stopped'];
    if (typeof e.confidence === 'number') parts.push(`confidence ${e.confidence.toFixed(2)}`);
    console.info(`[DeafTalk signing] ${parts.join(', ')}: "${text}" (${e.model ?? 'model?'})`);
    this.signTimes = { start: 0, end: 0 };
  }

  /**
   * Hands-free, a sentence held only because IRIS 5 was unsure must not block the signer:
   * signing again replaces it (they are usually re-signing it). Held sentences the signer
   * asked to check, corrections and sample lines still wait.
   */
  private dropUnsureDraft(): boolean {
    const s = this.snap;
    if (s.turn !== 'reviewing' || !this.handsFreeActive || this.settings.reviewBeforeSpeaking || s.correcting || s.sampleText) return false;
    this.set({
      turn: 'ready',
      review: '',
      signing: [],
      confidence: null,
      message: { kind: 'info', text: `Not spoken: “${s.review}” (IRIS 5 was unsure, and you signed again).` },
    });
    return true;
  }

  private onEvent(e: SignSpeakEvent) {
    // Signing and meeting speech keep the session alive (see checkLimits).
    if (/^(slr|asr)\.transcript\.|activity$|^slg\.render\.started$/.test(e.type ?? '')) this.lastActivity = this.now();
    switch (e.type) {
      case 'sign_activity_detection.activity':
      case 'hotsign.activity': {
        const signing = e.state === 'signing';
        if (signing && !this.snap.signerActive) this.signTimes = { start: this.now(), end: 0 };
        if (!signing && this.snap.signerActive) this.signTimes.end = this.now();
        this.set({ signerActive: signing });
        const dropped = signing && this.dropUnsureDraft();
        if (signing && this.handsFreeActive && this.snap.turn === 'ready') {
          this.set({ turn: 'signing', signing: [], confidence: null, message: dropped ? this.snap.message : null });
          this.chunker.reset();
          void this.announceIfNeeded();
        }
        break;
      }
      case 'slr.transcript.delta': {
        if (this.snap.turn !== 'signing') {
          this.dropUnsureDraft();
          // Hands-free: sign activity detection started recognition by itself.
          if (this.handsFreeActive && this.snap.turn === 'ready') {
            this.set({ turn: 'signing' });
            this.chunker.reset();
          } else return;
        }
        const segs: Segment[] = Array.isArray(e.segments) && e.segments.length ? e.segments : [{ text: e.text ?? '', status: 'tentative' }];
        this.set({ signing: segs });
        if (this.chunking) {
          const chunk = this.chunker.onLocked(lockedText(segs, MIN_AUTO_CONFIDENCE));
          if (chunk) void this.enqueue(chunk, false, true);
        }
        break;
      }
      case 'session.admitted':
        if (e.mode === 'clip') this.set({ clipMode: true, handsFree: false });
        break;
      case 'slr.transcript.done': {
        const handsFreeTurn = this.handsFreeActive && this.snap.turn === 'ready';
        if (this.snap.turn !== 'signing' && !this.awaitingDone && !handsFreeTurn) return;
        const manual = this.awaitingDone;
        this.awaitingDone = false;
        const text = String(e.text ?? '').trim();
        this.logTiming(text, e);
        if (this.chunker.spokenWords) {
          // Part of this sentence is already out: say the rest now, no review (Correct still works).
          const rest = text ? this.chunker.remainder(text) : '';
          const full = text || '';
          this.chunker.reset();
          this.set({ turn: 'ready', signing: [], review: '', confidence: typeof e.confidence === 'number' ? e.confidence : null, message: null });
          if (rest) void this.enqueue(rest, false, false, full);
          else if (full) this.record(full);
          break;
        }
        if (!text) {
          this.set({ turn: 'ready', signing: [], message: manual ? { kind: 'info', text: 'No signing was recognised. Try again, facing the camera.' } : null });
          if (!this.draining) this.lowerHandLater();
          return;
        }
        const confidence = typeof e.confidence === 'number' ? e.confidence : null;
        const unsure = confidence !== null && confidence < MIN_AUTO_CONFIDENCE;
        if (this.settings.reviewBeforeSpeaking || unsure || e.sample) {
          // Held for the signer: review is on, IRIS 5 is unsure, or it is only a sample sentence.
          this.set({
            turn: 'reviewing',
            sampleText: !!e.sample,
            review: text,
            confidence,
            signing: (e.segments as Segment[]) ?? [{ text, status: 'final' }],
            message: unsure && !this.settings.reviewBeforeSpeaking ? { kind: 'info', text: 'IRIS 5 was unsure, so this one waits for you: check it and press Enter.' } : null,
          });
          break;
        }
        this.set({ turn: 'ready', signing: [], confidence, review: '', message: null });
        void this.enqueue(text, false, false, undefined, true);
        break;
      }
      case 'asr.transcript.delta':
        this.set({ liveCaption: String(e.text ?? '') });
        break;
      case 'asr.transcript.done': {
        const text = String(e.text ?? '').trim();
        if (!text) return this.set({ liveCaption: '' });
        this.set({ captions: [...this.snap.captions, text].slice(-MAX_CAPTIONS), liveCaption: '' });
        this.relay.onAsrDone(text);
        break;
      }
      case 'slg.render.started':
        this.relay.onRenderStarted(e.text);
        this.set({ avatarText: String(e.text ?? '') });
        break;
      case 'slg.render.done':
        this.set({ avatarText: '' });
        break;
      case 'deaftalk.fallback':
        this.set({
          clipMode: true,
          handsFree: false,
          message: {
            kind: 'info',
            text: 'The live connection is not available here, so DeafTalk is in clip mode: use the Sign button (hands-free needs the live connection). IRIS 5 reads each clip in about 15–35 seconds, and meeting captions are off.',
          },
        });
        break;
      case 'error':
        if (!e.error?.fatal) this.set({ message: { kind: 'error', text: String(e.error?.message ?? 'Something went wrong') } });
        break;
    }
  }
}

export function friendlyError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/NotAllowedError|Permission/i.test(m)) return 'Camera permission was refused. Allow the camera for this page and try again.';
  if (/quota|credits/i.test(m)) return 'The Sign-Speak quota for this demo is used up.';
  if (/rate_limited|429/.test(m)) return 'Too many requests. Wait a minute and try again.';
  return m.replace(/^Error:\s*/, '').slice(0, 200);
}

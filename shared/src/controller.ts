/**
 * DeafTalk controller: the turn-taking state machine shared by the Meet extension and the
 * web demo. It knows nothing about Meet or the DOM; the platform gives it adapters.
 *
 * Sign flow:   ready -> announcing/signing -> reviewing -> speaking -> ready
 * Listen flow: meeting audio -> asr captions -> relay -> avatar (runs all the time)
 */
import { attentionLine, cleanName, speakingLine } from './session-config.ts';
import type { MintedSession, SessionState, SignSpeakEvent } from './realtime.ts';
import { SpeechToSignRelay, type AutoSlg } from './relay.ts';

export interface Engine {
  start(opts: { mint: () => Promise<MintedSession>; videoTrack?: MediaStreamTrack | null; audioTrack?: MediaStreamTrack | null }): Promise<void>;
  stop(): Promise<void>;
  slrStart(): boolean;
  slrStop(): boolean;
  sign(text: string): boolean;
  setAudio(track: MediaStreamTrack | null): Promise<void>;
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
  /** Speak text to the meeting (into the mic in Meet, out loud in the demo). Resolves when done. */
  speak(text: string): Promise<void>;
  /** A short sound before the announcement, so hearing people notice. */
  chime?(): Promise<void>;
  raiseHand?(up: boolean): void | Promise<void>;
  postChat?(text: string): void | Promise<void>;
}

export interface Settings {
  name: string;
  announce: boolean;
  reviewBeforeSpeaking: boolean;
  handsFree: boolean;
  autoSlg: AutoSlg;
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
}

const MAX_CAPTIONS = 50;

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
  };
  private engine: Engine;
  private relay: SpeechToSignRelay;
  private listeners = new Set<(s: Snapshot) => void>();
  private awaitingDone = false;

  constructor(
    private p: Platform,
    public settings: Settings,
  ) {
    this.engine = p.createEngine({
      onEvent: (e) => this.onEvent(e),
      onState: (s, d) => this.onSessionState(s, d),
      onAvatar: (stream) => this.set({ avatar: stream }),
      onAvatarClip: (url) => this.set({ avatarClip: url }),
    });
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
    this.set({ turn: 'connecting', message: null });
    try {
      const camera = await this.p.getCamera();
      await this.engine.start({ mint: () => this.p.mint(), videoTrack: camera, audioTrack: this.p.meetingAudio() });
    } catch (e) {
      this.set({ turn: 'error', message: { kind: 'error', text: friendlyError(e) } });
    }
  }

  async disconnect() {
    await this.engine.stop();
    this.relay.dispose();
    this.set({ turn: 'off', signing: [], review: '', liveCaption: '' });
  }

  /** Meeting audio became available (or changed) after connect. */
  async setMeetingAudio(track: MediaStreamTrack | null) {
    await this.engine.setAudio(track);
  }

  /** The 🤟 Sign button. */
  async beginSign() {
    if (this.snap.turn !== 'ready') return;
    this.set({ turn: 'signing', signing: [], review: '', confidence: null, message: null });
    if (!this.settings.handsFree) this.engine.slrStart();
    if (this.settings.announce) {
      this.set({ announcing: true });
      void this.p.raiseHand?.(true);
      try {
        await this.p.chime?.();
        await this.p.speak(attentionLine(this.name));
      } catch (e) {
        this.set({ message: { kind: 'error', text: `Could not announce: ${friendlyError(e)}` } });
      } finally {
        this.set({ announcing: false });
      }
    }
  }

  /** "Done signing". */
  endSign() {
    if (this.snap.turn !== 'signing') return;
    this.awaitingDone = true;
    this.engine.slrStop();
    this.set({ message: { kind: 'info', text: this.snap.clipMode ? 'IRIS 5 is reading your signing (about 15–35 seconds)…' : 'Reading your signing…' } });
  }

  /** Send the reviewed text to the meeting as speech. */
  async submit(text = this.snap.review) {
    const t = text.trim();
    if (!t || (this.snap.turn !== 'reviewing' && this.snap.turn !== 'signing')) return;
    this.set({ turn: 'speaking', review: t, message: null });
    try {
      await this.p.speak(speakingLine(this.name, t));
      void this.p.postChat?.(`${this.name} (via ASL): ${t}`);
      this.set({ message: { kind: 'success', text: 'Spoken to the meeting.' } });
    } catch (e) {
      this.set({ message: { kind: 'error', text: `Could not speak: ${friendlyError(e)}` } });
    } finally {
      void this.p.raiseHand?.(false);
      this.set({ turn: 'ready', signing: [] });
    }
  }

  /** Throw the draft away and sign again. */
  resign() {
    if (this.snap.turn !== 'reviewing') return;
    this.set({ turn: 'ready', review: '', signing: [] });
    void this.beginSign();
  }

  cancel() {
    if (this.snap.turn === 'signing') {
      this.awaitingDone = false;
      this.engine.slrStop();
    }
    if (this.snap.turn === 'signing' || this.snap.turn === 'reviewing') {
      void this.p.raiseHand?.(false);
      this.set({ turn: 'ready', review: '', signing: [], message: null });
    }
  }

  editReview(text: string) {
    this.set({ review: text });
  }

  private onSessionState(s: SessionState, d?: unknown) {
    if (s === 'connecting') this.set({ turn: 'connecting' });
    else if (s === 'waiting') this.set({ turn: 'waiting', queuePosition: typeof d === 'number' ? d : null });
    else if (s === 'live') {
      this.set({ turn: 'ready', queuePosition: null, message: null });
    } else if (s === 'ended') this.set({ turn: 'off', message: d && d !== 'hung_up' ? { kind: 'error', text: `Session ended: ${String(d)}` } : null });
    else if (s === 'error') this.set({ turn: 'error', message: { kind: 'error', text: String(d ?? 'Connection problem') } });
  }

  private onEvent(e: SignSpeakEvent) {
    switch (e.type) {
      case 'slr.transcript.delta': {
        if (this.snap.turn !== 'signing') {
          // Hands-free: sign activity detection started recognition by itself.
          if (this.settings.handsFree && this.snap.turn === 'ready') this.set({ turn: 'signing' });
          else return;
        }
        const segs: Segment[] = Array.isArray(e.segments) && e.segments.length ? e.segments : [{ text: e.text ?? '', status: 'tentative' }];
        this.set({ signing: segs });
        break;
      }
      case 'session.admitted':
        if (e.mode === 'clip') this.set({ clipMode: true });
        break;
      case 'slr.transcript.done': {
        if (this.snap.turn !== 'signing' && !this.awaitingDone) return;
        this.awaitingDone = false;
        const text = String(e.text ?? '').trim();
        if (!text) {
          this.set({ turn: 'ready', signing: [], message: { kind: 'info', text: 'No signing was recognised. Try again, facing the camera.' } });
          void this.p.raiseHand?.(false);
          return;
        }
        this.set({
          turn: 'reviewing',
          sampleText: !!e.sample,
          review: text,
          confidence: typeof e.confidence === 'number' ? e.confidence : null,
          signing: (e.segments as Segment[]) ?? [{ text, status: 'final' }],
          message: null,
        });
        if (!this.settings.reviewBeforeSpeaking) void this.submit(text);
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
          message: {
            kind: 'info',
            text: 'The live connection is not available here, so DeafTalk is in clip mode: IRIS 5 reads each signed clip in about 15–35 seconds, and meeting captions are off.',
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

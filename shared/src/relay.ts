/**
 * Speech -> sign relay.
 *
 * The primary path: every finished meeting sentence (asr.transcript.done) is sent to the
 * avatar with slg.render. This always works.
 *
 * The experiment (AUTO_SLG): another team saw the avatar sign asr speech by itself. If the
 * avatar starts signing an asr sentence we did not send, we switch to auto mode and stop
 * relaying, so nothing is signed twice. Auto mode can also be forced on or off.
 */

export type AutoSlg = 'detect' | 'on' | 'off';

export interface RelayOptions {
  sign: (text: string) => void;
  mode?: AutoSlg;
  /** How long to wait for the avatar to start an asr sentence by itself before we send it. */
  graceMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  onModeChange?: (auto: boolean) => void;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();

export class SpeechToSignRelay {
  auto: boolean;
  private mode: AutoSlg;
  private pending = new Map<string, unknown>(); // normalised text -> timer
  private sentByUs = new Set<string>();
  private grace: number;
  private setTimer: (fn: () => void, ms: number) => unknown;
  private clearTimer: (t: unknown) => void;

  constructor(private o: RelayOptions) {
    this.mode = o.mode ?? 'detect';
    this.auto = this.mode === 'on';
    // In detect mode we hold each sentence briefly to see whether the avatar picks it up itself.
    this.grace = o.graceMs ?? 1500;
    this.setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  /** A meeting sentence is final. */
  onAsrDone(text: string) {
    const t = text.trim();
    if (!t || this.auto) return;
    const key = norm(t);
    if (this.mode === 'off') return this.send(t, key);
    // detect: wait a moment for an automatic render before relaying ourselves
    this.pending.set(
      key,
      this.setTimer(() => {
        this.pending.delete(key);
        if (!this.auto) this.send(t, key);
      }, this.grace),
    );
  }

  /** The avatar started signing something. */
  onRenderStarted(text: string | undefined) {
    if (!text) return;
    const key = norm(text);
    if (this.sentByUs.has(key)) return;
    // Not ours: the avatar is signing asr speech by itself.
    const timer = this.pending.get(key) ?? [...this.pending.entries()].find(([k]) => key.includes(k) || k.includes(key))?.[1];
    if (timer !== undefined || this.mode === 'detect') {
      if (timer !== undefined) this.clearTimer(timer);
      for (const [k, t] of this.pending) {
        if (t === timer) this.pending.delete(k);
      }
      if (this.mode === 'detect' && !this.auto) {
        this.auto = true;
        // Any sentences still waiting will be signed automatically too.
        for (const t of this.pending.values()) this.clearTimer(t);
        this.pending.clear();
        this.o.onModeChange?.(true);
      }
    }
  }

  /** Something we want signed that did not come from asr (typed chat, our own lines). */
  signText(text: string) {
    const t = text.trim();
    if (t) this.send(t, norm(t));
  }

  private send(t: string, key: string) {
    this.sentByUs.add(key);
    if (this.sentByUs.size > 200) this.sentByUs.delete(this.sentByUs.values().next().value as string);
    this.o.sign(t);
  }

  dispose() {
    for (const t of this.pending.values()) this.clearTimer(t);
    this.pending.clear();
  }
}

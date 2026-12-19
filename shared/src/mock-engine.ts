/**
 * Sample mode: a scripted stand-in for the Sign-Speak realtime session, clearly labelled in
 * the UI. It lets judges and tests walk the whole flow without a camera, a key or credits.
 * It never claims to recognise anything: the sentences are fixed and shown as samples.
 */
import type { Engine, EngineHandlers } from './controller.ts';
import type { MintedSession } from './realtime.ts';

export interface MockScript {
  /** What the sample signer "says". */
  signed: string[];
  /** Real Sign-Speak avatar clips for known sentences (sample mode plays these). */
  clips?: Record<string, string>;
}

export const DEFAULT_SCRIPT: MockScript = {
  signed: ['Can we go back to the last slide?', 'I agree, let us ship it on Friday.', 'Thank you, that answers my question.'],
};

export class MockEngine implements Engine {
  private turn = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private live = false;

  constructor(
    private h: EngineHandlers,
    private script: MockScript = DEFAULT_SCRIPT,
    private speed = 1,
  ) {}

  private later(ms: number, fn: () => void) {
    this.timers.push(setTimeout(fn, ms / this.speed));
  }

  async start(_opts: { mint: () => Promise<MintedSession> }) {
    this.h.onState('connecting');
    this.later(300, () => this.h.onState('waiting', null));
    this.later(700, () => {
      this.live = true;
      this.h.onEvent({ type: 'session.admitted' });
      this.h.onState('live');
    });
  }

  async stop() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.live = false;
    this.h.onAvatarClip?.(null);
    this.h.onState('off');
  }

  slrStart() {
    if (!this.live) return false;
    const sentence = this.script.signed[this.turn % this.script.signed.length];
    const words = sentence.split(' ');
    words.forEach((_, i) =>
      this.later(450 * (i + 1), () =>
        this.h.onEvent({
          type: 'slr.transcript.delta',
          text: words.slice(0, i + 1).join(' '),
          segments: [{ id: 's1', text: words.slice(0, i + 1).join(' '), status: i === words.length - 1 ? 'finalizing' : 'tentative' }],
        }),
      ),
    );
    return true;
  }

  slrStop() {
    const sentence = this.script.signed[this.turn % this.script.signed.length];
    this.turn++;
    this.later(900, () =>
      this.h.onEvent({ type: 'slr.transcript.done', text: sentence, confidence: 0.93, segments: [{ id: 's1', text: sentence, status: 'final' }] }),
    );
    return true;
  }

  sign(text: string) {
    if (!this.live) return false;
    const id = `item_${Math.random().toString(36).slice(2, 8)}`;
    const clip = this.script.clips?.[norm(text)] ?? null;
    this.later(400, () => {
      this.h.onEvent({ type: 'slg.render.started', item_id: id, text });
      if (clip) this.h.onAvatarClip?.(clip);
    });
    this.later(400 + Math.max(2500, text.split(' ').length * 450), () => {
      this.h.onEvent({ type: 'slg.render.done', item_id: id, status: 'completed' });
    });
    return true;
  }

  async setAudio() {}

  /** Sample hands-free turn, as Sign Activity Detection with autotrigger would drive it. */
  simulateHandsFree(sentence = this.script.signed[0], confidence = 0.93) {
    this.h.onEvent({ type: 'sign_activity_detection.activity', state: 'signing' });
    const words = sentence.split(' ');
    words.forEach((_, i) =>
      this.later(350 * (i + 1), () =>
        this.h.onEvent({ type: 'slr.transcript.delta', segments: [{ id: 's1', text: words.slice(0, i + 1).join(' '), status: 'tentative' }] }),
      ),
    );
    const end = 350 * words.length + 400;
    this.later(end, () => this.h.onEvent({ type: 'sign_activity_detection.activity', state: 'idle' }));
    this.later(end + 1900, () =>
      this.h.onEvent({ type: 'slr.transcript.done', text: sentence, confidence, segments: [{ id: 's1', text: sentence, status: 'final' }] }),
    );
  }

  /** Mock speech recognition: the demo calls this when a sample colleague line plays. */
  hear(text: string, durationMs = 2500) {
    const words = text.split(' ');
    const step = durationMs / words.length;
    words.forEach((_, i) => this.later(step * (i + 1), () => this.h.onEvent({ type: 'asr.transcript.delta', text: words.slice(0, i + 1).join(' ') })));
    this.later(durationMs + 300, () => this.h.onEvent({ type: 'asr.transcript.done', text }));
  }
}

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

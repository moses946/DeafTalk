import { describe, expect, it } from 'vitest';
import { SpeechToSignRelay } from '../../shared/src/relay.ts';

function fakeTimers() {
  let id = 0;
  const timers = new Map<number, () => void>();
  return {
    setTimer: (fn: () => void) => {
      timers.set(++id, fn);
      return id;
    },
    clearTimer: (t: unknown) => timers.delete(t as number),
    flush: () => {
      const fns = [...timers.values()];
      timers.clear();
      fns.forEach((f) => f());
    },
    count: () => timers.size,
  };
}

describe('SpeechToSignRelay', () => {
  it('off: relays each finished sentence straight away', () => {
    const signed: string[] = [];
    const r = new SpeechToSignRelay({ sign: (t) => signed.push(t), mode: 'off' });
    r.onAsrDone('Hello everyone.');
    r.onAsrDone('  ');
    expect(signed).toEqual(['Hello everyone.']);
  });

  it('detect: relays after the grace period when the avatar does not pick it up', () => {
    const signed: string[] = [];
    const t = fakeTimers();
    const r = new SpeechToSignRelay({ sign: (x) => signed.push(x), ...t });
    r.onAsrDone('Let us look at the numbers.');
    expect(signed).toEqual([]);
    t.flush();
    expect(signed).toEqual(['Let us look at the numbers.']);
    expect(r.auto).toBe(false);
    // Our own render coming back must not flip us into auto mode.
    r.onRenderStarted('Let us look at the numbers.');
    expect(r.auto).toBe(false);
  });

  it('detect: switches to auto mode when the avatar signs asr speech by itself, and never double-signs', () => {
    const signed: string[] = [];
    const modes: boolean[] = [];
    const t = fakeTimers();
    const r = new SpeechToSignRelay({ sign: (x) => signed.push(x), onModeChange: (a) => modes.push(a), ...t });
    r.onAsrDone('Okay everyone, let us start.');
    r.onRenderStarted('Okay everyone, let us start');
    t.flush();
    expect(signed).toEqual([]);
    expect(r.auto).toBe(true);
    expect(modes).toEqual([true]);
    r.onAsrDone('Next item.');
    t.flush();
    expect(signed).toEqual([]);
  });

  it('on: never relays asr, but still signs text we ask for', () => {
    const signed: string[] = [];
    const r = new SpeechToSignRelay({ sign: (x) => signed.push(x), mode: 'on' });
    r.onAsrDone('Hello.');
    r.signText('Welcome, James.');
    expect(signed).toEqual(['Welcome, James.']);
  });
});

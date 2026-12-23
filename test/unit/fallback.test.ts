import { describe, expect, it } from 'vitest';
import { FallbackEngine } from '../../shared/src/clip-engine.ts';
import type { Engine } from '../../shared/src/controller.ts';

function engine(name: string, log: string[]): Engine {
  return {
    start: async () => void log.push(`${name}.start`),
    stop: async () => void log.push(`${name}.stop`),
    slrStart: () => (log.push(`${name}.slr`), true),
    slrStop: () => true,
    sign: () => true,
    setAudio: async () => {},
  };
}
const opts = { mint: async () => ({ client_secret: '', expires_at: 0, ice_servers: [] }) };

describe('FallbackEngine', () => {
  it('falls back when the call is accepted but no media ever connects', async () => {
    const log: string[] = [];
    const reasons: string[] = [];
    const e = new FallbackEngine(engine('live', log), engine('clip', log), (r) => reasons.push(r), () => 'connecting', 30);
    await e.start(opts);
    e.slrStart();
    expect(log).toEqual(['live.start', 'live.stop', 'clip.start', 'clip.slr']);
    expect(reasons).toHaveLength(1);
  });

  it('falls back at once when the connection fails', async () => {
    const log: string[] = [];
    const e = new FallbackEngine(engine('live', log), engine('clip', log), () => {}, () => 'error', 60_000);
    await e.start(opts);
    expect(log).toContain('clip.start');
  });

  it("stays in Sign-Speak's waiting room instead of falling back", async () => {
    const log: string[] = [];
    let state = 'connecting';
    setTimeout(() => (state = 'waiting'), 10);
    const e = new FallbackEngine(engine('live', log), engine('clip', log), () => {}, () => state, 2000);
    await e.start(opts);
    expect(log).toEqual(['live.start']);
  });

  it('does nothing more when the user stops while it is connecting', async () => {
    const log: string[] = [];
    const e = new FallbackEngine(engine('live', log), engine('clip', log), () => {}, () => 'off', 60_000);
    await e.start(opts);
    expect(log).toEqual(['live.start']);
  });

  it('tries the live session again on the next start', async () => {
    const log: string[] = [];
    let state = 'error';
    const e = new FallbackEngine(engine('live', log), engine('clip', log), () => {}, () => state, 60_000);
    await e.start(opts);
    await e.stop();
    state = 'live';
    log.length = 0;
    await e.start(opts);
    e.slrStart();
    expect(log).toEqual(['live.start', 'live.slr']);
  });
});

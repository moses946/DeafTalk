import { describe, expect, it } from 'vitest';
import { createApp } from '../../server/src/app.ts';
import { createElevenLabs, tooLong } from '../../server/src/elevenlabs.ts';
import { createSignSpeak } from '../../shared/src/signspeak.ts';
import { fakeSignSpeak } from './fake-signspeak.ts';

function fakeEleven(opts: { failSpeech?: boolean } = {}) {
  const calls: Array<{ url: string; body?: any; key?: string }> = [];
  const fetch: typeof globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>;
    calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : undefined, key: headers?.['xi-api-key'] });
    if (url.includes('/v2/voices')) {
      return Response.json({
        voices: [
          { voice_id: 'f_narr', labels: { gender: 'female', use_case: 'narration' } },
          { voice_id: 'f_conv', labels: { gender: 'female', use_case: 'conversational' } },
          { voice_id: 'm_any', labels: { gender: 'male' } },
        ],
      });
    }
    if (opts.failSpeech) return new Response('quota', { status: 401 });
    return new Response(new Uint8Array([0xff, 0xf3, 1, 2]), { headers: { 'Content-Type': 'audio/mpeg' } });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

describe('ElevenLabs voice', () => {
  it('looks up default voices once, prefers conversational ones, and uses the Flash model', async () => {
    const fake = fakeEleven();
    const el = createElevenLabs({ apiKey: 'xi_test', fetch: fake.fetch });
    await el.speech('Hello', 'female');
    await el.speech('Hi', 'male');
    expect(fake.calls.filter((c) => c.url.includes('/v2/voices'))).toHaveLength(1);
    const tts = fake.calls.filter((c) => c.url.includes('/text-to-speech/'));
    expect(tts[0].url).toContain('/v1/text-to-speech/f_conv');
    expect(tts[1].url).toContain('/v1/text-to-speech/m_any');
    expect(tts[0].body).toEqual({ text: 'Hello', model_id: 'eleven_flash_v2_5', language_code: 'en' });
    expect(tts[0].key).toBe('xi_test');
  });

  it('uses configured voice ids without a lookup', async () => {
    const fake = fakeEleven();
    const el = createElevenLabs({ apiKey: 'k', fetch: fake.fetch, voices: { female: 'F1', male: 'M1' } });
    await el.speech('Hello', 'male');
    expect(fake.calls.map((c) => c.url)).toEqual([expect.stringContaining('/v1/text-to-speech/M1')]);
  });

  it('asks again when a short phrase comes back drawn out, and when too many requests run at once', async () => {
    const answers = [new Response('busy', { status: 429 }), new Response(new Uint8Array(27_800)), new Response(new Uint8Array(9_000))];
    const el = createElevenLabs({ apiKey: 'k', voices: { female: 'F1', male: 'M1' }, fetch: (async () => answers.shift()!) as unknown as typeof fetch });
    expect((await el.speech('James is signing.', 'male')).byteLength).toBe(9_000);
    expect(answers).toHaveLength(0);
    // 1.1 s is normal for this phrase, 2.7 s is not; numbers take long to say, so they are never judged.
    expect(tooLong(8_900, 'James is signing.')).toBe(false);
    expect(tooLong(21_900, 'James is signing.')).toBe(true);
    expect(tooLong(40_000, '$1,250,000')).toBe(false);
  });

  it('/api/speak uses ElevenLabs, and falls back to Sign-Speak tts.1 if it fails', async () => {
    for (const failSpeech of [false, true]) {
      const ss = fakeSignSpeak({});
      const app = createApp({
        signspeak: createSignSpeak({ apiKey: 's8k_sk_test', baseUrl: 'https://fake/v1', fetch: ss.fetch }),
        elevenlabs: createElevenLabs({ apiKey: 'k', fetch: fakeEleven({ failSpeech }).fetch }),
      });
      const res = await app.request('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hello there', voice: 'default-male' }) });
      expect(res.status).toBe(200);
      expect(res.headers.get('x-firsthand-voice')).toBe(failSpeech ? 'sign-speak' : 'elevenlabs');
      expect(ss.calls.length).toBe(failSpeech ? 1 : 0);
    }
    const health = await createApp({ signspeak: createSignSpeak({ apiKey: 'x', baseUrl: 'https://fake/v1', fetch: fakeSignSpeak({}).fetch }), elevenlabs: createElevenLabs({ apiKey: 'k' }) }).request('/api/health');
    expect(await health.json()).toEqual({ ok: true, voice: 'elevenlabs' });
  });
});

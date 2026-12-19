import { describe, expect, it } from 'vitest';
import { createApp } from '../../server/src/app.ts';
import { createSignSpeak } from '../../shared/src/signspeak.ts';
import { fakeSignSpeak } from './fake-signspeak.ts';

function setup(fail?: { status: number; code: string }, limits?: { sessionPerMinute?: number; speakPerMinute?: number }) {
  const fake = fakeSignSpeak({ fail });
  const app = createApp({
    signspeak: createSignSpeak({ apiKey: 's8k_sk_test', baseUrl: 'https://fake/v1', fetch: fake.fetch }),
    allowedOrigins: ['https://demo.example'],
    limits,
  });
  const post = (path: string, body?: unknown, origin?: string) =>
    Promise.resolve(
      app.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  return { app, fake, post };
}

describe('POST /api/session', () => {
  it('mints a client secret with the fixed three-modality config and never returns the secret key', async () => {
    const { post, fake } = setup();
    const res = await post('/api/session', { model: 'iris.5.view', handsFree: true });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.client_secret).toBe('s8k_cs_fake');
    expect(JSON.stringify(json)).not.toContain('s8k_sk_');
    const call = fake.calls[0];
    expect(call.path).toBe('/realtime/client_secrets');
    expect(call.headers['sign-speak-beta']).toBe('slr-continuous, sign-activity-detection');
    expect(call.body.session.modalities).toEqual(['slr', 'asr', 'slg']);
    expect(call.body.session.slr.model).toBe('iris.5.view');
    expect(call.body.session.slr.sign_activity_detection).toEqual({ enabled: true, autotrigger: true });
    expect(call.body.expires_after_seconds).toBe(120);
  });

  it('ignores unsafe options from the browser', async () => {
    const { post, fake } = setup();
    await post('/api/session', { model: 'some.other.model', avatar: '../x', background: 'red;' });
    const s = fake.calls[0].body.session;
    expect(s.slr.model).toBe('iris.5.glance');
    expect(s.slg.avatar).toBe('v2-subject-2');
    expect(s.slg.background_color).toBe('#F3F2F1');
    expect(s.slr.sign_activity_detection).toBeUndefined();
  });

  it('rejects origins that are not allowed, and allows extensions and listed origins', async () => {
    const { post } = setup();
    expect((await post('/api/session', {}, 'https://evil.example')).status).toBe(403);
    const ext = await post('/api/session', {}, 'chrome-extension://abcdef');
    expect(ext.status).toBe(200);
    expect(ext.headers.get('access-control-allow-origin')).toBe('chrome-extension://abcdef');
    expect((await post('/api/session', {}, 'https://demo.example')).status).toBe(200);
  });

  it('allows the web demo served from the same origin', async () => {
    const { post } = setup();
    // app.request() uses http://localhost as the base URL.
    expect((await post('/api/session', {}, 'http://localhost')).status).toBe(200);
  });

  it('rate-limits session minting', async () => {
    const { post } = setup(undefined, { sessionPerMinute: 2 });
    expect((await post('/api/session', {})).status).toBe(200);
    expect((await post('/api/session', {})).status).toBe(200);
    expect((await post('/api/session', {})).status).toBe(429);
  });

  it('passes through quota errors and hides other upstream errors', async () => {
    expect((await setup({ status: 402, code: 'quota_exceeded' }).post('/api/session', {})).status).toBe(402);
    const res = await setup({ status: 500, code: 'internal' }).post('/api/session', {});
    expect(res.status).toBe(502);
  });
});

describe('POST /api/speak', () => {
  it('returns MP3 from tts.1', async () => {
    const { post, fake } = setup();
    const res = await post('/api/speak', { text: 'James has something to say.', voice: 'default-male' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/mpeg');
    expect(new Uint8Array(await res.arrayBuffer())[0]).toBe(0x49);
    expect(fake.calls[0].body).toEqual({ model: 'tts.1', input: 'James has something to say.', voice: 'default-male' });
  });

  it('validates text', async () => {
    const { post } = setup();
    expect((await post('/api/speak', { text: '   ' })).status).toBe(400);
    expect((await post('/api/speak', { text: 'x'.repeat(601) })).status).toBe(413);
  });
});

describe('CORS preflight', () => {
  it('answers OPTIONS for an extension origin', async () => {
    const { app } = setup();
    const res = await Promise.resolve(app.request('/api/speak', { method: 'OPTIONS', headers: { Origin: 'chrome-extension://abc' } }));
    expect(res.status).toBe(204);
  });
});

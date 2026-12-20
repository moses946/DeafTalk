import { describe, expect, it } from 'vitest';
import { createApp } from '../../server/src/app.ts';
import { createSignSpeak } from '../../shared/src/signspeak.ts';
import { fakeSignSpeak } from './fake-signspeak.ts';

function setup(fail?: { status: number; code: string }, limits?: { sessionPerMinute?: number; speakPerMinute?: number; sessionsPerDay?: number }) {
  const fake = fakeSignSpeak({ fail });
  const app = createApp({
    signspeak: createSignSpeak({ apiKey: 's8k_sk_test', baseUrl: 'https://fake/v1', fetch: fake.fetch }),
    allowedOrigins: ['https://demo.example'],
    limits,
  });
  // Sessions are only minted for browsers, which always send Origin on a POST.
  const post = (path: string, body?: unknown, origin: string | undefined = path === '/api/session' ? 'https://demo.example' : undefined) =>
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
    // Hands-free (sign activity detection) is the default.
    expect(s.slr.sign_activity_detection).toEqual({ enabled: true, autotrigger: true });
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

describe('POST /api/recognize', () => {
  it('sends the clip inline to IRIS 5, polls, and returns the text', async () => {
    const { app, fake } = setup();
    const res = await Promise.resolve(
      app.request('/api/recognize?model=iris.5.view', { method: 'POST', headers: { 'Content-Type': 'video/webm' }, body: new Uint8Array([1, 2, 3]) }),
    );
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.text).toBe('Can we go back to the last slide?');
    expect(j.confidence).toBe(0.98);
    expect(j.model).toBe('iris.5.view');
    const post = fake.calls.find((c) => c.path === '/sign/translations')!;
    expect(post.body).toEqual({ model: 'iris.5.view', input: { data: 'AQID', mime_type: 'video/webm' } });
    expect(fake.calls.filter((c) => c.path === '/sign/translations/slrtx_1').length).toBe(2);
  }, 10_000);

  it('rejects non-video and empty bodies', async () => {
    const { app } = setup();
    const r1 = await Promise.resolve(app.request('/api/recognize', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' }));
    expect(r1.status).toBe(415);
    const r2 = await Promise.resolve(app.request('/api/recognize', { method: 'POST', headers: { 'Content-Type': 'video/mp4' }, body: new Uint8Array() }));
    expect(r2.status).toBe(400);
  });
});

describe('POST /api/sign', () => {
  it('renders an avatar clip and returns its URL', async () => {
    const { post } = setup();
    const res = await post('/api/sign', { text: 'Revenue is up.' });
    expect(await res.json()).toEqual({ url: 'https://cdn.example/a.mp4', duration: 3 });
  });
});

describe('CORS preflight', () => {
  it('answers OPTIONS for an extension origin', async () => {
    const { app } = setup();
    const res = await Promise.resolve(app.request('/api/speak', { method: 'OPTIONS', headers: { Origin: 'chrome-extension://abc' } }));
    expect(res.status).toBe(204);
  });
});

describe('cost protection', () => {
  it('refuses to mint a session without an Origin header (no scripted minting)', async () => {
    const { app } = setup();
    const res = await app.request('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('origin_required');
  });

  it('stops minting sessions once the daily budget is used, for everyone', async () => {
    const { post } = setup(undefined, { sessionsPerDay: 2, sessionPerMinute: 100 });
    expect((await post('/api/session', {})).status).toBe(200);
    expect((await post('/api/session', {})).status).toBe(200);
    const res = await post('/api/session', {});
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe('daily_budget');
  });
});

/**
 * DeafTalk API. Holds the Sign-Speak secret key; browsers and the extension
 * only ever get short-lived realtime client secrets and finished MP3s.
 */
import { Hono } from 'hono';
import { buildSession, type SessionOptions } from '../../shared/src/session-config.ts';
import { SignSpeakError, type SignSpeak } from '../../shared/src/signspeak.ts';
import { RateLimiter } from './rate-limit.ts';

export interface AppOptions {
  signspeak: SignSpeak;
  /** Exact origins allowed to call the API (the web demo's own origin is always same-origin). */
  allowedOrigins?: string[];
  /** Allow any chrome-extension:// origin (unpacked builds get a random id). */
  allowExtensions?: boolean;
  limits?: { sessionPerMinute?: number; speakPerMinute?: number };
  now?: () => number;
}

const MAX_SPEAK_CHARS = 600;

export function createApp(opts: AppOptions) {
  const app = new Hono();
  const now = opts.now ?? Date.now;
  const sessionLimit = new RateLimiter(opts.limits?.sessionPerMinute ?? 6, 60_000, now);
  const speakLimit = new RateLimiter(opts.limits?.speakPerMinute ?? 30, 60_000, now);
  const allowed = new Set(opts.allowedOrigins ?? []);

  function originOk(origin: string | undefined, self: string): boolean {
    if (!origin) return true; // curl, server-to-server
    if (origin === self) return true; // the web demo served by this same server
    if (allowed.has(origin)) return true;
    if (opts.allowExtensions !== false && origin.startsWith('chrome-extension://')) return true;
    return false;
  }

  app.use('/api/*', async (c, next) => {
    const origin = c.req.header('origin');
    if (!originOk(origin, selfOrigin(c.req.url, c.req.header('x-forwarded-proto')))) return c.json({ error: { code: 'origin_not_allowed', message: 'Origin not allowed' } }, 403);
    if (origin) {
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Vary', 'Origin');
      c.header('Access-Control-Allow-Headers', 'Content-Type');
      c.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (c.req.method === 'OPTIONS') return c.body(null, 204);
    await next();
  });

  const clientId = (c: { req: { header: (n: string) => string | undefined } }) =>
    c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.post('/api/session', async (c) => {
    if (!sessionLimit.take(clientId(c))) return c.json({ error: { code: 'rate_limited', message: 'Too many sessions, wait a minute.' } }, 429);
    let body: SessionOptions = {};
    try {
      body = (await c.req.json()) as SessionOptions;
    } catch {
      /* empty body is fine */
    }
    const { session, beta } = buildSession(body);
    try {
      const secret = await opts.signspeak.clientSecret(session, beta, 120);
      return c.json({
        client_secret: secret.client_secret.value,
        expires_at: secret.client_secret.expires_at,
        ice_servers: secret.ice_servers ?? [],
        session: secret.session ?? session,
      });
    } catch (e) {
      return upstream(c, e);
    }
  });

  app.post('/api/speak', async (c) => {
    if (!speakLimit.take(clientId(c))) return c.json({ error: { code: 'rate_limited', message: 'Too many requests, wait a minute.' } }, 429);
    let body: { text?: string; voice?: string } = {};
    try {
      body = await c.req.json();
    } catch {
      /* handled below */
    }
    const text = (body.text ?? '').toString().trim();
    if (!text) return c.json({ error: { code: 'missing_text', message: '`text` is required.' } }, 400);
    if (text.length > MAX_SPEAK_CHARS) return c.json({ error: { code: 'text_too_long', message: `At most ${MAX_SPEAK_CHARS} characters.` } }, 413);
    const voice = body.voice === 'default-male' ? 'default-male' : 'default-female';
    try {
      const mp3 = await opts.signspeak.speech(text, voice);
      return c.body(mp3, 200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' });
    } catch (e) {
      return upstream(c, e);
    }
  });

  return app;
}

function selfOrigin(url: string, forwardedProto?: string): string {
  const u = new URL(url);
  // Behind a TLS-terminating proxy (Render, Fly) the app sees http.
  if (forwardedProto) u.protocol = `${forwardedProto.split(',')[0].trim()}:`;
  return u.origin;
}

function upstream(c: { json: (b: unknown, s: number) => Response }, e: unknown): Response {
  if (e instanceof SignSpeakError) {
    // Pass through quota and rate problems so the UI can explain them; hide the rest.
    const status = [402, 429, 503].includes(e.status) ? e.status : 502;
    return c.json({ error: { code: e.code, message: e.message } }, status);
  }
  return c.json({ error: { code: 'upstream_unreachable', message: 'Sign-Speak could not be reached.' } }, 502);
}

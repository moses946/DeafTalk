/**
 * Firsthand API. Holds the Sign-Speak secret key; browsers and the extension
 * only ever get short-lived realtime client secrets and finished MP3s.
 */
import { Hono } from 'hono';
import { AVATARS, SLR_MODELS, buildSession, type SessionOptions } from '../../shared/src/session-config.ts';
import { SignSpeakError, type SignSpeak } from '../../shared/src/signspeak.ts';
import { RateLimiter } from './rate-limit.ts';
import type { ElevenLabs } from './elevenlabs.ts';

export interface AppOptions {
  signspeak: SignSpeak;
  /** Natural voices for /api/speak; Sign-Speak tts.1 is used when this is unset or fails. */
  elevenlabs?: ElevenLabs;
  /** Exact origins allowed to call the API (the web demo's own origin is always same-origin). */
  allowedOrigins?: string[];
  /** Allow any chrome-extension:// origin (unpacked builds get a random id). */
  allowExtensions?: boolean;
  limits?: {
    sessionPerMinute?: number;
    speakPerMinute?: number;
    recognizePerMinute?: number;
    /** Server-wide daily budgets, so a public demo can't drain the account's credit. */
    sessionsPerDay?: number;
    clipsPerDay?: number;
  };
  now?: () => number;
}

const MAX_SPEAK_CHARS = 600;
const MAX_CLIP_BYTES = 25 * 1024 * 1024;

export function createApp(opts: AppOptions) {
  const app = new Hono();
  const now = opts.now ?? Date.now;
  const sessionLimit = new RateLimiter(opts.limits?.sessionPerMinute ?? 6, 60_000, now);
  const speakLimit = new RateLimiter(opts.limits?.speakPerMinute ?? 30, 60_000, now);
  const recognizeLimit = new RateLimiter(opts.limits?.recognizePerMinute ?? 8, 60_000, now);
  const signLimit = new RateLimiter(opts.limits?.recognizePerMinute ?? 12, 60_000, now);
  const DAY = 24 * 60 * 60_000;
  const sessionBudget = new RateLimiter(opts.limits?.sessionsPerDay ?? 300, DAY, now);
  const clipBudget = new RateLimiter(opts.limits?.clipsPerDay ?? 300, DAY, now);
  const overBudget = (c: { json: (b: unknown, s: 429) => Response }) =>
    c.json({ error: { code: 'daily_budget', message: 'The free demo has reached today\'s limit. Please try again tomorrow.' } }, 429);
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
      c.header('Access-Control-Max-Age', '600');
      c.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (c.req.method === 'OPTIONS') return c.body(null, 204);
    await next();
  });

  const clientId = (c: { req: { header: (n: string) => string | undefined } }) =>
    c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';

  app.get('/api/health', (c) => c.json({ ok: true, voice: opts.elevenlabs ? 'elevenlabs' : 'sign-speak' }));

  app.post('/api/session', async (c) => {
    // Sessions cost per minute: only browsers (the extension or the website) may start one.
    // Browsers send Origin on a POST, and Sec-Fetch-* headers on every request; scripts send neither.
    if (!c.req.header('origin') && !c.req.header('sec-fetch-mode')) return c.json({ error: { code: 'origin_required', message: 'Sessions are started from the Firsthand extension or website.' } }, 403);
    if (!sessionLimit.take(clientId(c))) return c.json({ error: { code: 'rate_limited', message: 'Too many sessions, wait a minute.' } }, 429);
    if (!sessionBudget.take('all')) return overBudget(c);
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
    if (opts.elevenlabs) {
      try {
        const mp3 = await opts.elevenlabs.speech(text, voice === 'default-male' ? 'male' : 'female');
        return c.body(mp3, 200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Firsthand-Voice': 'elevenlabs' });
      } catch (e) {
        // Never leave the signer silent: fall back to Sign-Speak's voice.
        console.warn('[speak] ElevenLabs failed, using Sign-Speak tts.1:', e instanceof Error ? e.message : e);
      }
    }
    try {
      const mp3 = await opts.signspeak.speech(text, voice);
      return c.body(mp3, 200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Firsthand-Voice': 'sign-speak' });
    } catch (e) {
      return upstream(c, e);
    }
  });

  /**
   * IRIS 5 clip recognition: the body is the raw video (video/mp4 or video/webm, up to 25 MB).
   * Used by clip mode (when a live session is not possible) and by the demo's sample signer.
   */
  app.post('/api/recognize', async (c) => {
    if (!recognizeLimit.take(clientId(c))) return c.json({ error: { code: 'rate_limited', message: 'Too many clips, wait a minute.' } }, 429);
    if (!clipBudget.take('all')) return overBudget(c);
    const mime = (c.req.header('content-type') ?? '').split(';')[0].trim();
    if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(mime)) return c.json({ error: { code: 'unsupported_media', message: 'Send video/mp4 or video/webm.' } }, 415);
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (!buf.length) return c.json({ error: { code: 'missing_video', message: 'The video is empty.' } }, 400);
    if (buf.length > MAX_CLIP_BYTES) return c.json({ error: { code: 'video_too_large', message: 'At most 25 MB.' } }, 413);
    const model = (SLR_MODELS as readonly string[]).includes(c.req.query('model') ?? '') ? c.req.query('model')! : 'iris.5.glance';
    const started = now();
    try {
      const job = await opts.signspeak.translate(buf, mime, model);
      return c.json({
        text: job.text ?? '',
        confidence: job.confidence ?? null,
        segments: job.segments ?? [],
        model,
        seconds: Math.round((now() - started) / 100) / 10,
      });
    } catch (e) {
      return upstream(c, e);
    }
  });

  /** REST avatar clip, for clip mode: { text } -> { url, duration }. */
  app.post('/api/sign', async (c) => {
    if (!signLimit.take(clientId(c))) return c.json({ error: { code: 'rate_limited', message: 'Too many requests, wait a minute.' } }, 429);
    if (!clipBudget.take('all')) return overBudget(c);
    let body: { text?: string; avatar?: string } = {};
    try {
      body = await c.req.json();
    } catch {
      /* handled below */
    }
    const text = (body.text ?? '').toString().trim();
    if (!text) return c.json({ error: { code: 'missing_text', message: '`text` is required.' } }, 400);
    if (text.length > MAX_SPEAK_CHARS) return c.json({ error: { code: 'text_too_long', message: `At most ${MAX_SPEAK_CHARS} characters.` } }, 413);
    const avatar = (AVATARS as readonly string[]).includes(body.avatar ?? '') ? body.avatar! : 'v2-subject-2';
    try {
      const job = await opts.signspeak.generate(text, avatar);
      return c.json({ url: job.output!.url, duration: job.output!.duration_sec ?? null });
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
    const status = [402, 429, 503, 504].includes(e.status) ? e.status : 502;
    return c.json({ error: { code: e.code, message: e.message } }, status);
  }
  return c.json({ error: { code: 'upstream_unreachable', message: 'Sign-Speak could not be reached.' } }, 502);
}

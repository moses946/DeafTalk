/**
 * Minimal server-side client for the Sign-Speak v1 REST API.
 * Uses the secret key, so it must only ever run on the server.
 */
import type { RealtimeSessionConfig } from './session-config.ts';

export interface SignSpeakOptions {
  apiKey: string;
  baseUrl?: string;
  /**
   * How the secret key is sent. Sign-Speak accepts `Authorization: Bearer` (default) or the
   * legacy `X-API-Key` header. X-API-Key leaves the Authorization header free, which matters
   * behind proxies that inject credentials into Authorization.
   */
  authHeader?: 'bearer' | 'x-api-key';
  fetch?: typeof fetch;
}

export class SignSpeakError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ClientSecret {
  client_secret: { value: string; expires_at: number };
  session: RealtimeSessionConfig;
  ice_servers: RTCIceServer[];
}

export interface Translation {
  id: string;
  status: 'queued' | 'in_progress' | 'completed' | 'failed' | 'canceled';
  text?: string;
  confidence?: number;
  segments?: Array<{ start: number; end: number; text: string }>;
  error?: { code?: string; message?: string } | null;
  usage?: { input_seconds?: number };
}

export interface Generation {
  id: string;
  status: Translation['status'];
  output?: { url: string; duration_sec?: number; mime_type?: string } | null;
  error?: { code?: string; message?: string } | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createSignSpeak({ apiKey, baseUrl = 'https://api.sign-speak.com/v1', fetch: f = (...a) => fetch(...a), authHeader = 'bearer' }: SignSpeakOptions) {
  const auth: Record<string, string> = authHeader === 'x-api-key' ? { 'X-API-Key': apiKey } : { Authorization: `Bearer ${apiKey}` };
  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const res = await f(`${baseUrl}${path}`, {
      method,
      headers: {
        ...auth,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let code = 'upstream_error';
      let message = `Sign-Speak ${method} ${path} failed with ${res.status}`;
      try {
        const j = (await res.json()) as { error?: { code?: string; message?: string } };
        code = j.error?.code ?? code;
        message = j.error?.message ?? message;
      } catch {
        /* not JSON */
      }
      throw new SignSpeakError(res.status, code, message);
    }
    return res;
  }

  return {
    /** Mint a short-lived secret for one browser WebRTC session. */
    async clientSecret(session: RealtimeSessionConfig, beta: string, seconds = 120): Promise<ClientSecret> {
      const res = await call(
        'POST',
        '/realtime/client_secrets',
        { expires_after_seconds: seconds, session },
        beta ? { 'Sign-Speak-Beta': beta } : {},
      );
      return (await res.json()) as ClientSecret;
    },

    /** IRIS 5: sign language video -> English. Polls until the job finishes (or timeoutMs). */
    async translate(video: Uint8Array, mimeType: string, model = 'iris.5.glance', hint?: string, timeoutMs = 90_000, pollMs = 1200): Promise<Translation> {
      const res = await call('POST', '/sign/translations', {
        model,
        input: { data: Buffer.from(video).toString('base64'), mime_type: mimeType },
        ...(hint ? { hint } : {}),
      });
      let job = (await res.json()) as Translation;
      const end = Date.now() + timeoutMs;
      while (job.status === 'queued' || job.status === 'in_progress') {
        if (Date.now() > end) throw new SignSpeakError(504, 'timeout', 'Recognition took too long.');
        await sleep(pollMs);
        job = (await (await call('GET', `/sign/translations/${job.id}`)).json()) as Translation;
      }
      if (job.status !== 'completed') throw new SignSpeakError(502, job.error?.code ?? 'translation_failed', job.error?.message ?? 'Recognition failed.');
      return job;
    },

    /** English -> signing avatar video (REST). Polls until ready; returns the video URL. */
    async generate(text: string, avatar = 'v2-subject-2', background = '#F3F2F1', timeoutMs = 60_000, pollMs = 1000): Promise<Generation> {
      const res = await call('POST', '/sign/generations', {
        model: 'slg.3.md',
        input: { text },
        avatar,
        ...(avatar.startsWith('v2-') ? { background: 'solid', background_color: background } : {}),
      });
      let job = (await res.json()) as Generation;
      const end = Date.now() + timeoutMs;
      while (job.status === 'queued' || job.status === 'in_progress') {
        if (Date.now() > end) throw new SignSpeakError(504, 'timeout', 'The avatar took too long.');
        await sleep(pollMs);
        job = (await (await call('GET', `/sign/generations/${job.id}`)).json()) as Generation;
      }
      if (job.status !== 'completed' || !job.output?.url) throw new SignSpeakError(502, job.error?.code ?? 'generation_failed', job.error?.message ?? 'Avatar failed.');
      return job;
    },

    /** Text to speech; returns MP3 bytes. Synchronous on Sign-Speak's side. */
    async speech(text: string, voice: 'default-female' | 'default-male' = 'default-female'): Promise<ArrayBuffer> {
      const res = await call('POST', '/audio/speech', { model: 'tts.1', input: text, voice });
      return res.arrayBuffer();
    },
  };
}

export type SignSpeak = ReturnType<typeof createSignSpeak>;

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

    /** Text to speech; returns MP3 bytes. Synchronous on Sign-Speak's side. */
    async speech(text: string, voice: 'default-female' | 'default-male' = 'default-female'): Promise<ArrayBuffer> {
      const res = await call('POST', '/audio/speech', { model: 'tts.1', input: text, voice });
      return res.arrayBuffer();
    },
  };
}

export type SignSpeak = ReturnType<typeof createSignSpeak>;

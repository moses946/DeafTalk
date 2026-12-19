import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { SignSpeakError, createSignSpeak, type SignSpeak } from '../../shared/src/signspeak.ts';

const apiKey = process.env.SIGN_SPEAK_API_KEY;
if (!apiKey) {
  console.warn('SIGN_SPEAK_API_KEY is not set: the web demo is served, and the API answers 503 until the key is added.');
}
const notConfigured = (): never => {
  throw new SignSpeakError(503, 'not_configured', 'The DeafTalk server has no Sign-Speak key yet.');
};
const unconfigured: SignSpeak = {
  clientSecret: async () => notConfigured(),
  speech: async () => notConfigured(),
  translate: async () => notConfigured(),
  generate: async () => notConfigured(),
};

const app = createApp({
  signspeak: !apiKey
    ? unconfigured
    : createSignSpeak({
    apiKey,
    baseUrl: process.env.SIGN_SPEAK_BASE_URL,
    authHeader: process.env.SIGN_SPEAK_AUTH_HEADER === 'x-api-key' ? 'x-api-key' : 'bearer',
  }),
  // Meet is where the extension's content script runs; its requests carry Meet's origin.
  allowedOrigins: ['https://meet.google.com', ...(process.env.ALLOWED_ORIGINS ?? '').split(',')].map((s) => s.trim()).filter(Boolean),
});

// The judge web demo is served from the same origin as the API.
app.use('/*', serveStatic({ root: './dist/web-demo' }));

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port }, () => console.log(`DeafTalk server on http://localhost:${port}`));

// Concrete IRIS 5 recognition check against the live Sign-Speak API.
//
//   SIGN_SPEAK_API_KEY=s8k_sk_... node scripts/iris-check.mjs <clip.mp4> [--model iris.5.glance] [--expect "text"]
//
// Sends the clip inline (base64) to POST /v1/sign/translations, polls until it finishes,
// and prints the transcript, confidence, segments, server time and word overlap with --expect.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const clip = args.find((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--'));
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const model = opt('--model', 'iris.5.glance');
const expect = opt('--expect', '');
const key = process.env.SIGN_SPEAK_API_KEY;
const base = process.env.SIGN_SPEAK_BASE_URL ?? 'https://api.sign-speak.com/v1';
if (!clip || !key) {
  console.error('usage: SIGN_SPEAK_API_KEY=... node scripts/iris-check.mjs <clip.mp4> [--model m] [--expect text]');
  process.exit(2);
}
const auth = process.env.SIGN_SPEAK_AUTH_HEADER === 'x-api-key' ? { 'X-API-Key': key } : { Authorization: `Bearer ${key}` };

const t0 = Date.now();
const res = await fetch(`${base}/sign/translations`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model, input: { data: readFileSync(clip).toString('base64'), mime_type: 'video/mp4' } }),
});
let job = await res.json();
if (!res.ok) {
  console.error(res.status, JSON.stringify(job));
  process.exit(1);
}
while (!['completed', 'failed', 'canceled'].includes(job.status)) {
  await new Promise((r) => setTimeout(r, 1500));
  job = await (await fetch(`${base}/sign/translations/${job.id}`, { headers: auth })).json();
}

const words = (s) => s.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean);
let overlap = null;
if (expect) {
  const e = words(expect);
  const got = new Set(words(job.text ?? ''));
  overlap = Math.round((100 * e.filter((w) => got.has(w)).length) / e.length);
}
console.log(
  JSON.stringify(
    {
      clip,
      model,
      status: job.status,
      error: job.error ?? undefined,
      text: job.text,
      confidence: job.confidence,
      segments: (job.segments ?? []).map((s) => ({ start: s.start, end: s.end, text: s.text })),
      wall_seconds: Math.round((Date.now() - t0) / 100) / 10,
      input_seconds: job.usage?.input_seconds,
      expected: expect || undefined,
      expected_word_overlap_pct: overlap ?? undefined,
    },
    null,
    2,
  ),
);

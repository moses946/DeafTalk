// Runs the realtime spike in headless Chromium with a fake camera (an ASL clip) and a fake
// microphone (a spoken sentence), against a local Firsthand server on :8787.
//
//   node scripts/spike/run-spike.mjs <cam.y4m> <mic.wav> [--auto-slg-only]
//
// Prints a latency report as JSON.
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// Uses the machine's installed Playwright (NODE_PATH), so it matches the installed browser.
const { chromium } = createRequire(import.meta.url)('playwright');

const [cam, mic] = process.argv.slice(2);
const autoOnly = process.argv.includes('--auto-slg-only');
mkdirSync('dist/web-demo/spike', { recursive: true });
await build({ entryPoints: ['scripts/spike/spike.ts'], bundle: true, format: 'iife', outfile: 'dist/web-demo/spike/spike.js' });
writeFileSync(
  'dist/web-demo/spike/index.html',
  '<!doctype html><title>spike</title><video id="avatar" muted playsinline width="320"></video><pre id="log"></pre><script src="spike.js"></script>',
);

const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
const browser = await chromium.launch({
  proxy: proxy ? { ...proxy, bypass: 'localhost,127.0.0.1' } : undefined,
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${cam}`,
    `--use-file-for-fake-audio-capture=${mic}`,
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const page = await browser.newPage();
page.on('console', (m) => process.env.DEBUG && console.error('[page]', m.text()));
await page.goto('http://localhost:8787/spike/index.html');

const log = () => page.evaluate(() => window.__log);
const waitFor = async (pred, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const l = await log();
    const hit = l.find(pred);
    if (hit) return hit;
    await page.waitForTimeout(250);
  }
  return null;
};

const report = {};
const admitted = await waitFor((e) => e.kind === 'event' && e.data.type === 'session.admitted', 60_000);
const fatal = (await log()).find((e) => e.kind === 'fatal' || (e.kind === 'state' && e.data.s === 'error'));
report.admitted_ms = admitted?.t ?? null;
if (!admitted) {
  report.error = fatal?.data ?? 'not admitted within 60 s';
  report.log = (await log()).slice(-15);
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
  process.exit(1);
}

// 1) Sign recognition: the fake camera loops the clip. Sign for ~5 s, then stop.
const slrStart = await page.evaluate(() => {
  window.__rt.slrStart();
  return Math.round(performance.now());
});
await page.waitForTimeout(5000);
const stopAt = await page.evaluate(() => {
  window.__rt.slrStop();
  return window.__log.length ? window.__log[window.__log.length - 1].t : 0;
});
const slrDone = await waitFor((e) => e.kind === 'event' && e.data.type === 'slr.transcript.done', 30_000);
const firstDelta = (await log()).find((e) => e.kind === 'event' && e.data.type === 'slr.transcript.delta');
report.slr = {
  final_text: slrDone?.data.text ?? null,
  confidence: slrDone?.data.confidence ?? null,
  first_delta: firstDelta?.data.text ?? null,
  stop_to_final_ms: slrDone ? slrDone.t - stopAt : null,
};

// 2) Speech recognition from the fake mic (it loops too).
const asrDone = await waitFor((e) => e.kind === 'event' && e.data.type === 'asr.transcript.done', 30_000);
report.asr = { text: asrDone?.data.text ?? null, at_ms: asrDone?.t ?? null };

// 3) Does the avatar sign asr speech by itself? Watch for slg.render.started without us asking.
const autoSlg = await waitFor((e) => e.kind === 'event' && e.data.type === 'slg.render.started', 12_000);
report.auto_slg = autoSlg ? { observed: true, text: autoSlg.data.text } : { observed: false };

// 4) Our own relay: send slg.render and time it.
if (!autoOnly) {
  const before = (await log()).length;
  const sentAt = await page.evaluate(() => {
    window.__rt.sign('Thank you, that is a great question.');
    return window.__log.length ? window.__log[window.__log.length - 1].t : 0;
  });
  const started = await waitFor(
    (e) => e.kind === 'event' && e.data.type === 'slg.render.started' && /great question/i.test(e.data.text ?? ''),
    20_000,
  );
  const done = await waitFor(
    (e) => e.kind === 'event' && e.data.type === 'slg.render.done' && e.data.item_id === started?.data.item_id,
    30_000,
  );
  report.slg_relay = {
    started_ms_after_send: started ? started.t - sentAt : null,
    done: !!done,
    avatar_frames: await page.evaluate(() => window.__avatarFrames ?? 0),
  };
  void before;
}

report.event_types = [...new Set((await log()).filter((e) => e.kind === 'event').map((e) => e.data.type))];
report.errors = (await log()).filter((e) => e.kind === 'event' && e.data.type === 'error').map((e) => e.data.error);
await page.evaluate(() => window.__rt.stop());
await browser.close();
console.log(JSON.stringify(report, null, 2));

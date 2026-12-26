// End-to-end test of the Firsthand extension in Chromium, against a mock Meet page.
//
// Needs a Firsthand server: FIRSTHAND_SERVER (default http://localhost:8787, `npm start`). /api/speak
// there must work, because the tests check that real synthesized speech leaves the microphone track.
// Most tests run the realtime session in sample mode (no camera recognition, no credits). With
// IRIS_CAM set to a .y4m clip (see `npm run smoke`), two more tests run real IRIS 5 on it.
//
//   npm run build && node --test test/e2e/
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = resolve('dist/extension');
const SERVER = process.env.FIRSTHAND_SERVER ?? 'http://localhost:8787';
const MOCK = readFileSync('test/e2e/mock-meet.html', 'utf8');

async function launch(settings = {}, args = []) {
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'dt-')), {
    headless: true,
    // The full headless browser, which can load extensions. CHROMIUM_PATH uses an installed one.
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      ...args,
    ],
  });
  await ctx.route('https://meet.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: MOCK }));
  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent('serviceworker');
  await sw.evaluate(
    ([server, extra]) =>
      chrome.storage.sync.set({
        name: 'James',
        serverUrl: server,
        sampleMode: true,
        announce: true,
        reviewBeforeSpeaking: true,
        handsFree: false,
        includeMic: false,
        consented: true,
        ...extra,
      }),
    [SERVER, settings],
  );
  // The options page opens on install; close it.
  for (const p of ctx.pages()) if (p.url().startsWith('chrome-extension://')) await p.close();
  return ctx;
}

const panel = (page) => page.locator('firsthand-panel');
async function axeClean(page) {
  await page.addScriptTag({ content: readFileSync('node_modules/axe-core/axe.min.js', 'utf8') });
  const violations = await page.evaluate(async () => {
    const r = await window.axe.run(document.querySelector('firsthand-panel'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.length}`);
  });
  assert.deepEqual(violations, []);
}
const maxRms = (levels, since) => Math.max(0, ...levels.filter((l) => l.t >= since).map((l) => l.rms));

test('Firsthand in (mock) Google Meet: sign flow speaks into the mic; listen flow shows captions', { timeout: 120_000 }, async () => {
  const ctx = await launch();
  try {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());

    // The hooks are installed and saw Meet's remote audio.
    await page.waitForFunction(() => window.__firsthand?.remote?.count > 0, null, { timeout: 10_000 });

    // The panel mounts once "in call".
    await panel(page).getByRole('button', { name: 'Start Firsthand' }).click({ timeout: 15_000 });
    await panel(page).getByText('Ready', { exact: true }).waitFor({ timeout: 10_000 });

    // Baseline: with the real mic excluded, nothing (but fake-device noise) leaves the mic.
    await page.waitForTimeout(800);
    const t0 = await page.evaluate(() => performance.now());
    await page.waitForTimeout(800);
    const quiet = maxRms(await page.evaluate(() => window.__levels), t0);

    // Mute in Meet first: Firsthand must unmute to speak.
    await page.getByRole('button', { name: 'Turn off microphone' }).click();

    // --- Sign flow
    const tSign = await page.evaluate(() => performance.now());
    await page.keyboard.press('Alt+S');
    await panel(page).getByRole('button', { name: /Done signing/ }).waitFor();
    // The announcement ("James is signing.") is real TTS, played into the mic.
    await page.waitForFunction(() => window.__meetLog.includes('hand-up'), null, { timeout: 10_000 });
    await page.waitForTimeout(3500);
    await page.keyboard.press('Alt+S'); // done signing
    const review = panel(page).getByRole('textbox', { name: 'Check before it is spoken' });
    await review.waitFor({ timeout: 10_000 });
    assert.equal(await review.inputValue(), 'Can we go back to the last slide?');
    await review.fill('Can we go back to the previous slide?');
    const tEnter = Date.now();
    await review.press('Enter');
    await panel(page)
      .locator('.dt-spoken li', { hasText: 'Can we go back to the previous slide?' })
      .waitFor({ timeout: 40_000 })
      .then(() => console.log('speak took', Date.now() - tEnter, 'ms'))
      .catch(async (e) => {
        const msg = await panel(page).locator('.dt-message').textContent().catch(() => '');
        const status = await panel(page).locator('.dt-status').textContent().catch(() => '');
        throw new Error(`${e.message}\npanel status: ${status}; message: ${msg}; meet log: ${JSON.stringify(await page.evaluate(() => window.__meetLog))}`);
      });

    const loud = maxRms(await page.evaluate(() => window.__levels), tSign);
    // Posting to chat runs alongside speech (opening Meet's chat panel takes a moment).
    await page.waitForFunction(() => window.__meetLog.some((e) => e.startsWith('chat:James (via ASL)')), null, { timeout: 5000 }).catch(() => {});
    const meetLog = await page.evaluate(() => window.__meetLog);
    console.log({ quiet, loud, meetLog });
    assert.ok(loud > 0.02 && loud > quiet * 4, `speech should leave the mic track (quiet ${quiet}, loud ${loud})`);
    assert.ok(meetLog.includes('mic-on'), 'Firsthand unmuted Meet to speak');
    assert.ok(meetLog.includes('hand-down'), 'hand lowered after speaking');
    assert.ok(meetLog.some((e) => e === 'chat:James (via ASL): Can we go back to the previous slide?'), 'chat line posted');
    // Real mic is not in the mix (includeMic off), so Firsthand keeps Meet's mic open after speaking:
    // the next line starts without an unmute delay and its first words are not clipped.
    await page.waitForTimeout(1500);
    assert.ok((await page.evaluate(() => window.__meetLog)).lastIndexOf('mic-on') > (await page.evaluate(() => window.__meetLog)).lastIndexOf('mic-off'), 'mic stays open');

    // --- Listen flow (sample speech recognition)
    await page.evaluate(() => window.__firsthandMock().hear('Okay everyone, let us look at the numbers.', 1200));
    await panel(page).locator('.dt-captions', { hasText: 'Okay everyone, let us look at the numbers.' }).waitFor({ timeout: 10_000 });
    await panel(page).locator('.dt-avatar-says', { hasText: /^Okay everyone/ }).waitFor({ timeout: 10_000 });

    // --- Accessibility: axe-core finds no violations in the panel.
    await page.addScriptTag({ content: readFileSync('node_modules/axe-core/axe.min.js', 'utf8') });
    const violations = await page.evaluate(async () => {
      const r = await window.axe.run(document.querySelector('firsthand-panel'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] });
      return r.violations.map((v) => `${v.id}: ${v.nodes.length}`);
    });
    assert.deepEqual(violations, []);
  } finally {
    await ctx.close();
  }
});

// The page points to the toolbar icon (Playwright can't click it), and offers a way without it.
test('notice: click the Firsthand icon; starting from the panel works too, and off stops it', { timeout: 60_000 }, async () => {
  const ctx = await launch({ sampleMode: false, handsFree: true }, ['--auto-accept-this-tab-capture']);
  try {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());
    const start = panel(page).getByRole('button', { name: 'Start Firsthand' });
    await start.waitFor({ timeout: 15_000 });
    const nudge = panel(page).locator('.dt-nudge');
    await nudge.getByText('Click the Firsthand icon to start').waitFor();
    // A fresh profile hasn't pinned the icon, so the notice says where to find it.
    await nudge.getByText(/puzzle piece/).waitFor({ timeout: 5000 });
    const badge = () => ctx.serviceWorkers()[0].evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'https://meet.google.com/*' });
      return chrome.action.getBadgeText({ tabId: tab.id });
    });
    assert.equal(await badge(), '!');
    if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, 'notice.png') });
    await axeClean(page);
    await start.click();
    await page.waitForFunction(() => window.__firsthand.controller.snap.hearingMeeting, null, { timeout: 10_000 });
    assert.equal(await nudge.isVisible(), false, 'the notice goes away once started');
    assert.equal(await badge(), '');
    await panel(page).getByRole('button', { name: 'Turn Firsthand off' }).click({ timeout: 20_000 });
    await start.waitFor({ timeout: 10_000 });
    assert.equal(await page.evaluate(() => window.__firsthand.controller.snap.hearingMeeting), false);
  } finally {
    await ctx.close();
  }
});

// Hands-free with the shipped defaults: no keys pressed, no review.
test('hands-free (default settings): signing detected -> spoken into the mic, no keys', { timeout: 120_000 }, async () => {
  // Only the name, server and sample mode are set; everything else is the extension's default.
  const ctx = await launch({ announce: undefined, reviewBeforeSpeaking: undefined, handsFree: undefined });
  try {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());
    await panel(page).getByRole('button', { name: 'Start Firsthand' }).click({ timeout: 15_000 });
    await panel(page).locator('.dt-status', { hasText: 'Ready' }).waitFor({ timeout: 10_000 });
    await panel(page).getByText('Listening for signing').waitFor();
    await page.getByRole('button', { name: 'Turn off microphone' }).click(); // the signer keeps Meet muted

    const t0 = await page.evaluate(() => performance.now());
    await page.evaluate(() => window.__firsthandMock().simulateHandsFree('Can we go back to the last slide?'));
    await panel(page).getByText('Signing detected').waitFor({ timeout: 5000 });
    // The meeting hears "James is signing" while the words are still being signed.
    await page.waitForFunction((t) => window.__levels.some((l) => l.t > t && l.rms > 0.02), t0, { timeout: 6000 });
    assert.equal(await panel(page).locator('.dt-pending').isVisible(), false, 'announced before the sentence is ready');
    // The sentence is shown first, and can still be stopped.
    await panel(page).locator('.dt-pending', { hasText: 'Can we go back to the last slide?' }).waitFor({ timeout: 15_000 });
    if (process.env.SHOT_DIR) await panel(page).locator('.dt-panel').screenshot({ path: join(process.env.SHOT_DIR, 'pending.png') });
    await axeClean(page);
    await panel(page).locator('.dt-spoken li', { hasText: 'Can we go back to the last slide?' }).waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => window.__meetLog.some((e) => e.startsWith('chat:James (via ASL)')), null, { timeout: 5000 });
    // Real mic is not in the mix (includeMic off), so Firsthand keeps Meet's mic open after speaking:
    // the next line starts without an unmute delay and its first words are not clipped.
    await page.waitForTimeout(1500);
    assert.ok((await page.evaluate(() => window.__meetLog)).lastIndexOf('mic-on') > (await page.evaluate(() => window.__meetLog)).lastIndexOf('mic-off'), 'mic stays open');

    const loud = maxRms(await page.evaluate(() => window.__levels), t0);
    const meetLog = await page.evaluate(() => window.__meetLog);
    console.log({ loud, meetLog });
    assert.ok(loud > 0.02, `speech left the mic (${loud})`);
    assert.ok(meetLog.includes('chat:James (via ASL): Can we go back to the last slide?'));
    assert.equal(meetLog.filter((e) => e.startsWith('chat:') && e.includes('is using Firsthand')).length, 1, 'the meeting was told once');
    assert.ok(!meetLog.includes('hand-up'), 'no hand raised by default');

    // Esc stops the next one, with the focus in Meet's page: not listed, not in chat.
    await page.evaluate(() => window.__firsthandMock().simulateHandsFree('Please delete everything.'));
    await panel(page).locator('.dt-pending', { hasText: 'Please delete everything.' }).waitFor({ timeout: 15_000 });
    await page.keyboard.press('Escape');
    await panel(page).locator('.dt-message', { hasText: 'Not spoken: “Please delete everything.”' }).waitFor({ timeout: 2000 });
    const tStop = await page.evaluate(() => performance.now());
    await page.waitForTimeout(3500);
    assert.ok(maxRms(await page.evaluate(() => window.__levels), tStop + 300) < 0.02, 'nothing was spoken');
    assert.ok(!(await page.evaluate(() => window.__meetLog)).some((e) => e.includes('delete everything')), 'nothing in chat');
    assert.ok(meetLog.includes('mic-on'), 'Firsthand unmuted Meet to speak');
  } finally {
    await ctx.close();
  }
});

test('first use: nothing starts until the user agrees, and the answer is remembered', { timeout: 60_000 }, async () => {
  const ctx = await launch({ consented: false, handsFree: true });
  try {
    const page = await ctx.newPage();
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());
    const start = panel(page).getByRole('button', { name: 'Start Firsthand' });
    const agree = panel(page).getByRole('button', { name: 'I agree, start' });
    await start.click({ timeout: 15_000 });
    await agree.waitFor();
    await page.addScriptTag({ content: readFileSync('node_modules/axe-core/axe.min.js', 'utf8') });
    const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('firsthand-panel'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id));
    assert.deepEqual(violations, []);
    if (process.env.SHOT_DIR) await panel(page).locator('.dt-panel').screenshot({ path: join(process.env.SHOT_DIR, 'consent.png') });

    await panel(page).getByRole('button', { name: 'Not now' }).click();
    assert.equal(await panel(page).locator('.dt-status').textContent(), 'Off');
    await start.click();
    await agree.click();
    await panel(page).getByText('Listening for signing').waitFor({ timeout: 10_000 });
    const stored = await ctx.serviceWorkers()[0].evaluate(() => chrome.storage.sync.get('consented'));
    assert.equal(stored.consented, true);
  } finally {
    await ctx.close();
  }
});

// A strict network: HTTPS works, so Sign-Speak accepts the call, but no media ever connects.
// Relay-only with no relay servers gives exactly that. Firsthand must switch to clip mode by itself.
test('blocked live video: switches to clip mode and IRIS 5 still reads the signing', { skip: !process.env.IRIS_CAM, timeout: 180_000 }, async () => {
  const ctx = await launch({ sampleMode: false, announce: false, handsFree: true }, [`--use-file-for-fake-video-capture=${process.env.IRIS_CAM}`]);
  try {
    await ctx.addInitScript(() => {
      const PC = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends PC {
        constructor() {
          super({ iceServers: [], iceTransportPolicy: 'relay' });
        }
      };
    });
    const page = await ctx.newPage();
    const calls = [];
    ctx.on('response', (r) => r.url().endsWith('/v1/realtime/calls') && calls.push(r.status()));
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());
    const t0 = Date.now();
    await panel(page).getByRole('button', { name: 'Start Firsthand' }).click({ timeout: 15_000 });
    await panel(page).locator('.dt-message', { hasText: 'Backup mode' }).waitFor({ timeout: 45_000 });
    await panel(page).locator('.dt-status', { hasText: 'Ready' }).waitFor({ timeout: 5_000 });
    console.log({ switched_after_s: (Date.now() - t0) / 1000, call_status: calls });
    if (process.env.SHOT_DIR) await panel(page).locator('.dt-panel').screenshot({ path: join(process.env.SHOT_DIR, 'clip-mode.png') });

    await panel(page).getByRole('button', { name: '🤟 Sign' }).click();
    await page.waitForTimeout(16_500); // one full loop of the fake camera's clip
    await panel(page).getByRole('button', { name: /Done signing/ }).click();
    const review = panel(page).getByRole('textbox', { name: 'Check before it is spoken' });
    await review.waitFor({ timeout: 90_000 });
    const text = await review.inputValue();
    console.log({ text });
    assert.match(text, /[a-z]{2,}/i, 'IRIS 5 read the recorded clip');
  } finally {
    await ctx.close();
  }
});

// Real recognition through the extension: a fake camera plays an ASL clip (IRIS_CAM, a .y4m),
// sample mode is off, and IRIS 5 must read it. Where the live session can't connect (as in a
// sandbox), this also proves the automatic fallback to clip mode.
test('extension with a real IRIS 5 call: camera clip -> text -> speech into the mic', { skip: !process.env.IRIS_CAM, timeout: 180_000 }, async () => {
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'dt-')), {
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${process.env.IRIS_CAM}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  try {
    await ctx.route('https://meet.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: MOCK }));
    let [sw] = ctx.serviceWorkers();
    sw ??= await ctx.waitForEvent('serviceworker');
    await sw.evaluate((server) => chrome.storage.sync.set({ name: 'James', serverUrl: server, sampleMode: false, announce: false, reviewBeforeSpeaking: true, handsFree: false, consented: true }), SERVER);
    for (const p of ctx.pages()) if (p.url().startsWith('chrome-extension://')) await p.close();
    const page = await ctx.newPage();
    page.on('console', (m) => m.type() === 'error' && console.log('[page]', m.text()));
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());
    await panel(page).getByRole('button', { name: 'Start Firsthand' }).click({ timeout: 15_000 });
    await panel(page).locator('.dt-status', { hasText: 'Ready' }).waitFor({ timeout: 40_000 });
    const mode = await panel(page).locator('.dt-message').textContent().catch(() => '');
    console.log('mode message:', mode);

    const t0 = Date.now();
    await page.keyboard.press('Alt+S');
    await page.waitForTimeout(16_500); // one full loop of the fake camera's clip (16 s), so the signing is in it
    await page.keyboard.press('Alt+S');
    const review = panel(page).getByRole('textbox', { name: 'Check before it is spoken' });
    await review.waitFor({ timeout: 120_000 }).catch(async (e) => {
      const msg = await panel(page).locator('.dt-message').textContent().catch(() => '');
      const status = await panel(page).locator('.dt-status').textContent().catch(() => '');
      throw new Error(`${e.message}\nstatus ${status}; message ${msg}`);
    });
    const text = await review.inputValue();
    const conf = await panel(page).locator('.dt-confidence').textContent();
    console.log({ text, conf, seconds_from_done: (Date.now() - t0 - 16_500) / 1000 });
    assert.match(conf, /IRIS 5 confidence/);
    // The clip is a 2.85 s avatar render of "Can we go back to the last slide?"; IRIS 5's reading of
    // it varies between runs, so this checks that recognition returned English, not its exact words.
    assert.match(text, /[a-z]{2,}/i, 'IRIS 5 returned text');

    const tSpeak = await page.evaluate(() => performance.now());
    await review.press('Enter');
    await panel(page).locator('.dt-spoken li').waitFor({ timeout: 30_000 });
    const loud = maxRms(await page.evaluate(() => window.__levels), tSpeak);
    console.log({ loud });
    assert.ok(loud > 0.02, 'recognised text was spoken into the mic');
  } finally {
    await ctx.close();
  }
});

// Real hands-free recognition with the default settings: nobody presses anything. A fake camera
// loops an ASL clip (IRIS_CAM, a .y4m with a still pause before and after the signing), Sign
// Activity Detection must start and stop IRIS 5 by itself, and the sentence must be spoken into
// the mic. Prints the measured delays from Firsthand's own "[Firsthand signing]" and
// "[Firsthand audio]" console lines.
test('extension hands-free with real IRIS 5 (default settings): signing -> spoken, with measured delay', { skip: !process.env.IRIS_CAM, timeout: 180_000 }, async () => {
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'dt-')), {
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${process.env.IRIS_CAM}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const logs = [];
  try {
    await ctx.route('https://meet.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: MOCK }));
    let [sw] = ctx.serviceWorkers();
    sw ??= await ctx.waitForEvent('serviceworker');
    // Only the name, server and privacy answer: every other setting is the shipped default.
    await sw.evaluate((server) => chrome.storage.sync.set({ name: 'James', serverUrl: server, consented: true }), SERVER);
    for (const p of ctx.pages()) if (p.url().startsWith('chrome-extension://')) await p.close();
    const page = await ctx.newPage();
    page.on('console', (m) => {
      const t = m.text();
      if (/^\[Firsthand (signing|audio|timing)\]/.test(t)) logs.push(t);
      if (m.type() === 'error') console.log('[page]', t);
    });
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());
    await panel(page).getByRole('button', { name: 'Start Firsthand' }).click({ timeout: 15_000 });
    await panel(page).locator('.dt-status', { hasText: 'Ready' }).waitFor({ timeout: 40_000 });
    const t0 = await page.evaluate(() => performance.now());

    // No keys: the first spoken line must come from sign activity detection alone.
    const line = panel(page).locator('.dt-spoken li');
    await line.waitFor({ timeout: 90_000 }).catch(async (e) => {
      const msg = await panel(page).locator('.dt-message').textContent().catch(() => '');
      const status = await panel(page).locator('.dt-status').textContent().catch(() => '');
      const events = await page.evaluate(() => (window.__firsthand?.events ?? []).map((x) => x.type).slice(-30));
      throw new Error(`${e.message}\nstatus ${status}; message ${msg}; events ${JSON.stringify(events)}; logs ${JSON.stringify(logs)}`);
    });
    const text = (await line.textContent()).replace(/Correct$/, '').trim();
    const loud = maxRms(await page.evaluate(() => window.__levels), t0);
    const meetLog = await page.evaluate(() => window.__meetLog);
    console.log({ text, loud, logs, chat: meetLog.filter((e) => e.startsWith('chat:')) });
    assert.match(text, /[a-z]{2,}/i, 'IRIS 5 returned text (its reading of the avatar clip varies between runs)');
    assert.ok(logs.some((l) => l.startsWith('[Firsthand signing]') && /after you stopped/.test(l)), 'delay was measured from sign activity detection');
    // The camera clip loops, so measure a few sentences: from signing stopped to the voice.
    const delays = () => logs.map((l) => l.match(/voice started ([\d.]+) s/)?.[1]).filter(Boolean).map(Number);
    const until = Date.now() + 80_000;
    while (delays().length < 4 && Date.now() < until) await page.waitForTimeout(500);
    console.log(logs.join('\n'));
    const d = delays().sort((a, b) => a - b);
    console.log('stopped signing -> voice, seconds:', d);
    assert.ok(d.length && d[Math.floor(d.length / 2)] <= 2, 'the voice starts within 2 s (median)');
    assert.ok(loud > 0.02, `the sentence was spoken into the mic (${loud})`);
    assert.ok(meetLog.includes(`chat:James (via ASL): ${text}`), 'chat line posted');
  } finally {
    await ctx.close();
  }
});

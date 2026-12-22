// End-to-end test of the DeafTalk extension in Chromium, against a mock Meet page.
//
// Needs a DeafTalk server: DEAFTALK_SERVER (default http://localhost:8787, `npm start`). /api/speak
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
// CHROMIUM_PATH: use an installed Chromium instead of the one Playwright downloads.
const EXE = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
const SERVER = process.env.DEAFTALK_SERVER ?? 'http://localhost:8787';
const MOCK = readFileSync('test/e2e/mock-meet.html', 'utf8');

async function launch(settings = {}) {
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'dt-')), {
    headless: true,
    ...EXE,
    channel: 'chromium', // the full headless browser, which can load extensions
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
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

const panel = (page) => page.locator('deaftalk-panel');
const maxRms = (levels, since) => Math.max(0, ...levels.filter((l) => l.t >= since).map((l) => l.rms));

test('DeafTalk in (mock) Google Meet: sign flow speaks into the mic; listen flow shows captions', { timeout: 120_000 }, async () => {
  const ctx = await launch();
  try {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());

    // The hooks are installed and saw Meet's remote audio.
    await page.waitForFunction(() => window.__deaftalk?.remote?.count > 0, null, { timeout: 10_000 });

    // The panel mounts once "in call".
    await panel(page).getByRole('button', { name: 'Start DeafTalk' }).click({ timeout: 15_000 });
    await panel(page).getByText('Ready', { exact: true }).waitFor({ timeout: 10_000 });

    // Baseline: with the real mic excluded, nothing (but fake-device noise) leaves the mic.
    await page.waitForTimeout(800);
    const t0 = await page.evaluate(() => performance.now());
    await page.waitForTimeout(800);
    const quiet = maxRms(await page.evaluate(() => window.__levels), t0);

    // Mute in Meet first: DeafTalk must unmute to speak.
    await page.getByRole('button', { name: 'Turn off microphone' }).click();

    // --- Sign flow
    const tSign = await page.evaluate(() => performance.now());
    await page.keyboard.press('Alt+S');
    await panel(page).getByRole('button', { name: /Done signing/ }).waitFor();
    // The announcement ("James has something to say.") is real TTS, played into the mic.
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
    assert.ok(meetLog.includes('mic-on'), 'DeafTalk unmuted Meet to speak');
    assert.ok(meetLog.includes('hand-down'), 'hand lowered after speaking');
    assert.ok(meetLog.some((e) => e === 'chat:James (via ASL): Can we go back to the previous slide?'), 'chat line posted');
    // Real mic is not in the mix (includeMic off), so DeafTalk keeps Meet's mic open after speaking:
    // the next line starts without an unmute delay and its first words are not clipped.
    await page.waitForTimeout(1500);
    assert.ok((await page.evaluate(() => window.__meetLog)).lastIndexOf('mic-on') > (await page.evaluate(() => window.__meetLog)).lastIndexOf('mic-off'), 'mic stays open');

    // --- Listen flow (sample speech recognition)
    await page.evaluate(() => window.__deaftalkMock().hear('Okay everyone, let us look at the numbers.', 1200));
    await panel(page).locator('.dt-captions', { hasText: 'Okay everyone, let us look at the numbers.' }).waitFor({ timeout: 10_000 });
    await panel(page).locator('.dt-avatar-says', { hasText: /^Okay everyone/ }).waitFor({ timeout: 10_000 });

    // --- Accessibility: axe-core finds no violations in the panel.
    await page.addScriptTag({ content: readFileSync('node_modules/axe-core/axe.min.js', 'utf8') });
    const violations = await page.evaluate(async () => {
      const r = await window.axe.run(document.querySelector('deaftalk-panel'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] });
      return r.violations.map((v) => `${v.id}: ${v.nodes.length}`);
    });
    assert.deepEqual(violations, []);
  } finally {
    await ctx.close();
  }
});

// Hands-free with the shipped defaults: no keys pressed, no review, no announcement.
test('hands-free (default settings): signing detected -> spoken into the mic, no keys', { timeout: 120_000 }, async () => {
  // Only the name, server and sample mode are set; everything else is the extension's default.
  const ctx = await launch({ announce: undefined, reviewBeforeSpeaking: undefined, handsFree: undefined });
  try {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());
    await panel(page).getByRole('button', { name: 'Start DeafTalk' }).click({ timeout: 15_000 });
    await panel(page).locator('.dt-status', { hasText: 'Ready' }).waitFor({ timeout: 10_000 });
    await panel(page).getByText('Listening for signing').waitFor();
    await page.getByRole('button', { name: 'Turn off microphone' }).click(); // the signer keeps Meet muted

    const t0 = await page.evaluate(() => performance.now());
    await page.evaluate(() => window.__deaftalkMock().simulateHandsFree('Can we go back to the last slide?'));
    await panel(page).getByText('Signing detected').waitFor({ timeout: 5000 });
    await panel(page).locator('.dt-spoken li', { hasText: 'Can we go back to the last slide?' }).waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => window.__meetLog.some((e) => e.startsWith('chat:James (via ASL)')), null, { timeout: 5000 });
    // Real mic is not in the mix (includeMic off), so DeafTalk keeps Meet's mic open after speaking:
    // the next line starts without an unmute delay and its first words are not clipped.
    await page.waitForTimeout(1500);
    assert.ok((await page.evaluate(() => window.__meetLog)).lastIndexOf('mic-on') > (await page.evaluate(() => window.__meetLog)).lastIndexOf('mic-off'), 'mic stays open');

    const loud = maxRms(await page.evaluate(() => window.__levels), t0);
    const meetLog = await page.evaluate(() => window.__meetLog);
    console.log({ loud, meetLog });
    assert.ok(loud > 0.02, `speech left the mic (${loud})`);
    assert.ok(meetLog.includes('chat:James (via ASL): Can we go back to the last slide?'));
    assert.ok(!meetLog.includes('hand-up'), 'no hand raised by default');
    assert.ok(meetLog.includes('mic-on'), 'DeafTalk unmuted Meet to speak');
  } finally {
    await ctx.close();
  }
});

// First use, on the shipped defaults: consent, the notice to the meeting, and stopping a sentence.
test('first use: asks for consent, tells the meeting, and Esc stops a sentence before it is spoken', { timeout: 120_000 }, async () => {
  const ctx = await launch({ announce: undefined, reviewBeforeSpeaking: undefined, handsFree: undefined, consented: false });
  try {
    const page = await ctx.newPage();
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());
    await panel(page).getByRole('button', { name: 'Start DeafTalk' }).click({ timeout: 15_000 });
    const agree = panel(page).getByRole('button', { name: 'I agree, start' });
    await agree.waitFor();
    assert.ok(!(await page.evaluate(() => window.__meetLog)).some((e) => e.startsWith('chat:')), 'nothing happens before agreeing');
    // axe on the consent step
    await page.addScriptTag({ content: readFileSync('node_modules/axe-core/axe.min.js', 'utf8') });
    const axe = () =>
      page.evaluate(async () => {
        const r = await window.axe.run(document.querySelector('deaftalk-panel'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] });
        return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`);
      });
    assert.deepEqual(await axe(), []);
    if (process.env.SHOT_DIR) await panel(page).locator('.dt-panel').screenshot({ path: join(process.env.SHOT_DIR, 'consent.png') });
    await agree.click();
    await panel(page).getByText('Listening for signing').waitFor({ timeout: 10_000 });
    await page.waitForFunction(() => window.__meetLog.some((e) => /^chat:James is using DeafTalk.*Sign-Speak/.test(e)), null, { timeout: 10_000 });
    assert.ok(await page.evaluate(() => document.fonts.check("16px 'Atkinson Hyperlegible'") && [...document.fonts].some((f) => f.family.includes('Atkinson') && f.status === 'loaded')), 'the bundled font is loaded');

    // Stopped sentence: nothing is spoken and nothing reaches the chat.
    await page.evaluate(() => window.__deaftalkMock().simulateHandsFree('This one is wrong.'));
    await panel(page).getByRole('button', { name: 'Stop (Esc)' }).waitFor({ timeout: 15_000 });
    const t0 = await page.evaluate(() => performance.now());
    if (process.env.SHOT_DIR) await panel(page).locator('.dt-panel').screenshot({ path: join(process.env.SHOT_DIR, 'pending.png') });
    await page.keyboard.press('Escape');
    await panel(page).locator('.dt-message', { hasText: 'Not spoken: “This one is wrong.”' }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(3500);
    assert.ok(maxRms(await page.evaluate(() => window.__levels), t0) < 0.005, 'the stopped sentence is silent');

    // The next sentence is spoken as usual.
    await page.evaluate(() => window.__deaftalkMock().simulateHandsFree('This one is right.'));
    await panel(page).locator('.dt-spoken li', { hasText: 'This one is right.' }).waitFor({ timeout: 25_000 });
    await page.waitForFunction(() => window.__meetLog.includes('chat:James (via ASL): This one is right.'), null, { timeout: 5000 });
    const log = await page.evaluate(() => window.__meetLog);
    assert.ok(!log.some((e) => e.includes('This one is wrong')), 'the stopped sentence never reached the chat');
    assert.equal(log.filter((e) => e.includes('is using DeafTalk')).length, 1, 'one notice');
    const stored = await ctx.serviceWorkers()[0].evaluate(() => chrome.storage.sync.get('consented'));
    assert.equal(stored.consented, true, 'the answer is remembered');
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
    ...EXE,
    channel: 'chromium',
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
    await panel(page).getByRole('button', { name: 'Start DeafTalk' }).click({ timeout: 15_000 });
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
// the mic. Prints the measured delays from DeafTalk's own "[DeafTalk signing]" and
// "[DeafTalk audio]" console lines.
test('extension hands-free with real IRIS 5 (default settings): signing -> spoken, with measured delay', { skip: !process.env.IRIS_CAM, timeout: 180_000 }, async () => {
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'dt-')), {
    headless: true,
    ...EXE,
    channel: 'chromium',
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
      if (/^\[DeafTalk (signing|audio)\]/.test(t)) logs.push(t);
      if (m.type() === 'error') console.log('[page]', t);
    });
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await page.goto('https://meet.google.com/abc-defg-hij');
    await page.evaluate(() => window.__join());
    await panel(page).getByRole('button', { name: 'Start DeafTalk' }).click({ timeout: 15_000 });
    await panel(page).locator('.dt-status', { hasText: 'Ready' }).waitFor({ timeout: 40_000 });
    const t0 = await page.evaluate(() => performance.now());

    // No keys: the first spoken line must come from sign activity detection alone.
    const line = panel(page).locator('.dt-spoken li');
    await line.waitFor({ timeout: 90_000 }).catch(async (e) => {
      const msg = await panel(page).locator('.dt-message').textContent().catch(() => '');
      const status = await panel(page).locator('.dt-status').textContent().catch(() => '');
      const events = await page.evaluate(() => (window.__deaftalk?.events ?? []).map((x) => x.type).slice(-30));
      throw new Error(`${e.message}\nstatus ${status}; message ${msg}; events ${JSON.stringify(events)}; logs ${JSON.stringify(logs)}`);
    });
    const text = (await line.textContent()).replace(/Correct$/, '').trim();
    const loud = maxRms(await page.evaluate(() => window.__levels), t0);
    const meetLog = await page.evaluate(() => window.__meetLog);
    console.log({ text, loud, logs, chat: meetLog.filter((e) => e.startsWith('chat:')) });
    assert.match(text, /[a-z]{2,}/i, 'IRIS 5 returned text (its reading of the avatar clip varies between runs)');
    assert.ok(logs.some((l) => l.startsWith('[DeafTalk signing]') && /after you stopped/.test(l)), 'delay was measured from sign activity detection');
    assert.ok(loud > 0.02, `the sentence was spoken into the mic (${loud})`);
    assert.ok(meetLog.includes(`chat:James (via ASL): ${text}`), 'chat line posted');
  } finally {
    await ctx.close();
  }
});

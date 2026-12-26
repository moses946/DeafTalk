// End-to-end test of the browser demo with the sample signer, served by a Firsthand server on :8787.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const SERVER = process.env.FIRSTHAND_SERVER ?? 'http://localhost:8787';
const PROXY = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;

// The browser's real autoplay rules apply here (no --autoplay-policy override): audio must be
// unlocked by the page's own click handling, as in a visitor's Chrome.
async function openDemo(browser, before = async () => {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const logs = [];
  page.on('console', (m) => m.text().startsWith('[Firsthand audio]') && logs.push(m.text()));
  await before(page);
  await page.goto(SERVER + '/try.html');
  return { page, logs, panel: page.locator('firsthand-panel') };
}

/** Counts how often the avatar and the sample signer play, to prove nothing loops. */
async function countPlays(page) {
  await page.evaluate(() => {
    window.plays = { avatar: 0, avatarEnded: 0, you: 0, youEnded: 0 };
    const avatar = document.querySelector('firsthand-panel').shadowRoot.querySelector('video.dt-avatar');
    // 'loadeddata' and 'play' mark real starts; 'playing' also fires after a buffering hiccup.
    avatar.addEventListener('loadeddata', () => window.plays.avatar++);
    avatar.addEventListener('ended', () => window.plays.avatarEnded++);
    const you = document.getElementById('you');
    you.addEventListener('play', () => window.plays.you++);
    you.addEventListener('ended', () => window.plays.youEnded++);
  });
}

async function violations(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: readFileSync('node_modules/axe-core/axe.min.js', 'utf8') });
  return page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  });
}

test('web demo, sample signer: two clicks, fast, each clip plays once, no WCAG 2.2 AA violations', { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required'], proxy: PROXY });
  try {
    const { page, panel } = await openDemo(browser);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await panel.locator('.dt-status', { hasText: 'Ready' }).waitFor({ timeout: 10_000 });
    assert.deepEqual(await violations(page), []);
    await countPlays(page);

    // Click 1: Priya speaks, and the avatar signs it straight away.
    let t = Date.now();
    await page.getByRole('button', { name: /Priya asks a question/ }).click();
    await page.waitForFunction(() => window.plays.avatar > 0, null, { timeout: 5_000 });
    const avatarMs = Date.now() - t;
    await panel.locator('.dt-avatar-says', { hasText: /^James, do you have any questions/ }).waitFor({ timeout: 5_000 });
    const clip = await panel.locator('video.dt-avatar').evaluate((v) => v.currentSrc);
    assert.match(clip, /media\/sign3\.mp4$/);
    await page.locator('#go-2.go-next').waitFor({ timeout: 10_000 });

    // Click 2: the sample signer signs once, and the meeting hears it.
    t = Date.now();
    await page.getByRole('button', { name: /Sign your answer/ }).click();
    await page.locator('#heard li', { hasText: 'Can we go back to the last slide?' }).waitFor({ state: 'attached', timeout: 15_000 });
    const heardMs = Date.now() - t;
    await page.getByRole('link', { name: 'Install Firsthand' }).waitFor({ timeout: 15_000 });
    assert.equal(await page.locator('#guide').isVisible(), false, 'the finished steps are gone');
    await page.waitForTimeout(3500); // longer than either clip: a loop would show here
    const seen = await page.evaluate(() => ({ plays: window.plays, played: window.__demo.played, peak: window.__demo.peak(), heard: [...document.querySelectorAll('#heard li')].map((l) => l.textContent) }));
    console.log({ avatarMs, heardMs, ...seen });
    assert.deepEqual(seen.plays, { avatar: 1, avatarEnded: 1, you: 1, youEnded: 1 });
    assert.deepEqual(seen.heard, ['James is signing.', 'Can we go back to the last slide?']);
    assert.ok(avatarMs < 3000, `the avatar started after ${avatarMs} ms`);
    assert.ok(heardMs < 9000, `the meeting heard the answer after ${heardMs} ms`);
    assert.ok(!seen.played.some((p) => p.startsWith('browser-voice')) && seen.peak > 0.02, 'real speech, audible');
    assert.deepEqual(await violations(page), []);

    // The saved reading can be checked against IRIS 5 on the spot.
    if (process.env.EXPECT_IRIS) {
      await page.getByRole('button', { name: 'Have IRIS 5 read it again now' }).click();
      await page.locator('#reread-status', { hasText: 'IRIS 5 read:' }).waitFor({ timeout: 45_000 });
      console.log(await page.locator('#reread-status').textContent());
    }

    // My camera: nothing starts, and no camera is asked for, until the visitor says so.
    await page.getByText('My camera', { exact: true }).click();
    await page.getByRole('button', { name: 'Start my camera' }).waitFor();
    await panel.locator('.dt-status', { hasText: 'Off' }).waitFor({ timeout: 5_000 });
    assert.deepEqual(await violations(page), []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('web demo audio: Test sound, and speech when /api/speak is down (pre-rendered Sign-Speak clip)', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, proxy: PROXY });
  try {
    // Text-to-speech is down from the start: the sample sentence must still play, from the saved clip.
    const down = (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"message":"down"}}' });
    const { page, logs, panel } = await openDemo(browser, (p) => p.route('**/api/speak', down));
    // Test sound plays straight from the click.
    await page.getByRole('button', { name: 'Test sound' }).click();
    await page.locator('#test-sound-status', { hasText: 'Did you hear' }).waitFor({ timeout: 15_000 });
    assert.ok((await page.evaluate(() => window.__demo.peak())) > 0.02, 'test sound is audible');

    await page.evaluate(() => window.__demo.resetPeak());
    await page.getByRole('button', { name: /Sign your answer/ }).click();
    await panel.locator('.dt-spoken li').first().waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => window.__demo.played.length >= 2, null, { timeout: 10_000 });
    const played = await page.evaluate(() => window.__demo.played);
    console.log({ played, logs });
    assert.ok(played.some((p) => p.startsWith('prerendered: ')), 'pre-rendered clip used');
    assert.ok(!played.some((p) => p.startsWith('browser-voice')), 'no silent browser-voice fallback');
    assert.ok((await page.evaluate(() => window.__demo.peak())) > 0.02, 'audible');
    assert.ok(logs.some((l) => l.includes('path=prerendered')));
  } finally {
    await browser.close();
  }
});

test('web demo audio: when the browser blocks sound, a "turn it on" button appears and plays the line', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, proxy: PROXY });
  try {
    const { page, panel } = await openDemo(browser);
    await page.getByRole('button', { name: /Sign your answer/ }).click();
    await page.locator('#heard li', { hasText: 'James is signing.' }).waitFor({ state: 'attached' });
    await page.waitForTimeout(1500);
    // Simulate a browser that suspends audio again before the sentence comes back.
    await page.evaluate(() => window.__demo.mixer.ctx.suspend());
    const button = panel.getByRole('button', { name: /Sound is blocked/ });
    await button.waitFor({ timeout: 30_000 });
    await page.evaluate(() => window.__demo.resetPeak());
    await button.click();
    await panel.locator('.dt-spoken li').first().waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => !window.__demo.controller.snap.speaking, null, { timeout: 20_000 });
    assert.ok((await page.evaluate(() => window.__demo.peak())) > 0.02, 'audible after the click');
    assert.equal(await page.evaluate(() => window.__demo.mixer.state), 'running');
  } finally {
    await browser.close();
  }
});

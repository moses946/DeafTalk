// End-to-end test of the judge web demo in sample mode, served by a DeafTalk server on :8787.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
// CHROMIUM_PATH: use an installed Chromium instead of the one Playwright downloads.
const EXE = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
const SERVER = process.env.DEAFTALK_SERVER ?? 'http://localhost:8787';
const PROXY = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;

// The browser's real autoplay rules apply here (no --autoplay-policy override): audio must be
// unlocked by the page's own click handling, as in a visitor's Chrome.
async function openDemo(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const logs = [];
  page.on('console', (m) => m.text().startsWith('[DeafTalk audio]') && logs.push(m.text()));
  await page.goto(SERVER + '/try.html');
  return { page, logs, panel: page.locator('deaftalk-panel') };
}

async function signSample(page, panel) {
  await panel.getByRole('button', { name: 'Start DeafTalk' }).click();
  await panel.locator('.dt-status', { hasText: 'Ready' }).waitFor({ timeout: 15_000 });
  await panel.getByRole('button', { name: '🤟 Sign' }).click();
  await page.waitForTimeout(2000);
  await panel.getByRole('button', { name: /Done signing/ }).click();
}

test('web demo, sample mode: listen and sign flows, no WCAG 2.2 AA violations', { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ ...EXE,
    args: ['--autoplay-policy=no-user-gesture-required'],
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: process.env.SHOT ? 2 : 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(SERVER + '/try.html');
    const panel = page.locator('deaftalk-panel');

    await panel.getByRole('button', { name: 'Start DeafTalk' }).click();
    await panel.locator('.dt-status', { hasText: 'Ready' }).waitFor({ timeout: 10_000 });

    // Listen: a colleague speaks; captions appear and the avatar signs the real clip.
    await page.getByRole('button', { name: /Priya: “Good morning/ }).click();
    await panel.locator('.dt-captions', { hasText: "Let's start with the sales numbers." }).waitFor({ timeout: 15_000 });
    await panel.locator('.dt-avatar-says', { hasText: /^Good morning/ }).waitFor({ timeout: 10_000 });
    const clip = await panel.locator('video.dt-avatar').evaluate((v) => v.currentSrc);
    assert.match(clip, /media\/sign1\.mp4$/);

    // Sign: sample signer -> IRIS 5 (about 20 s) -> spoken straight away (review is off).
    await panel.getByRole('button', { name: '🤟 Sign' }).click();
    await page.waitForTimeout(3000);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-signing.png') });
    await panel.getByRole('button', { name: /Done signing/ }).click();
    // If IRIS 5 was unavailable, the labelled sample sentence waits for review: send it.
    const spokenLine = panel.locator('.dt-spoken li').first();
    const review = panel.getByRole('textbox', { name: 'Check before it is spoken' });
    await Promise.race([spokenLine.waitFor({ timeout: 90_000 }), review.waitFor({ timeout: 90_000 })]);
    if (await review.isVisible()) {
      console.log('held for review:', await panel.locator('.dt-confidence').textContent());
      assert.ok(!process.env.EXPECT_IRIS, 'IRIS 5 should have answered');
      await review.press('Enter');
    }
    await spokenLine.waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => !window.__demo.controller.snap.speaking, null, { timeout: 20_000 });
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    const heard = await page.locator('#heard li').allTextContents();
    console.log('heard:', heard);
    assert.equal(heard.length, 1, 'no announcement by default');
    assert.match(heard[0], /^🔊 .*slide/i);
    if (process.env.EXPECT_IRIS) assert.match(heard[0], /go back to the last slide/i);
    // Sound really played: Sign-Speak audio (not the browser voice), at a real level.
    const played = await page.evaluate(() => window.__demo.played);
    const peak = await page.evaluate(() => window.__demo.peak());
    console.log({ played, peak });
    assert.ok(played.length >= 1 && played.every((p) => !p.startsWith('browser-voice')), 'Sign-Speak audio played');
    assert.ok(peak > 0.02, `speech audio level ${peak}`);

    // Accessibility: whole page, panel included.
    await page.addScriptTag({ content: readFileSync('node_modules/axe-core/axe.min.js', 'utf8') });
    const violations = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] });
      return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
    });
    assert.deepEqual(violations, []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});


test('web demo audio: Test sound, and speech when /api/speak is down (pre-rendered Sign-Speak clip)', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ ...EXE, proxy: PROXY });
  try {
    const { page, logs, panel } = await openDemo(browser);
    // Test sound plays straight from the click.
    await page.getByRole('button', { name: '🔊 Test sound' }).click();
    await page.locator('#test-sound-status', { hasText: 'Did you hear' }).waitFor({ timeout: 15_000 });
    assert.ok((await page.evaluate(() => window.__demo.peak())) > 0.02, 'test sound is audible');

    // Text-to-speech down: the sample sentence still plays, from the pre-rendered clip.
    await page.route('**/api/speak', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"message":"down"}}' }));
    await page.evaluate(() => window.__demo.resetPeak());
    await signSample(page, panel);
    await panel.locator('.dt-spoken li').first().waitFor({ timeout: 90_000 }).catch(async () => {
      if (await panel.getByRole('textbox').isVisible()) await panel.getByRole('textbox').press('Enter');
      await panel.locator('.dt-spoken li').first().waitFor({ timeout: 30_000 });
    });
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
  const browser = await chromium.launch({ ...EXE, proxy: PROXY });
  try {
    const { page, panel } = await openDemo(browser);
    await signSample(page, panel);
    // Simulate a browser that suspends audio again before the sentence comes back.
    await page.evaluate(() => window.__demo.mixer.ctx.suspend());
    const button = panel.getByRole('button', { name: /Sound is blocked/ });
    await button.waitFor({ timeout: 90_000 });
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

// End-to-end test of the judge web demo in sample mode, served by a DeafTalk server on :8787.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const SERVER = process.env.DEAFTALK_SERVER ?? 'http://localhost:8787';

test('web demo, sample mode: listen and sign flows, no WCAG 2.2 AA violations', { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({
    args: ['--autoplay-policy=no-user-gesture-required'],
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: process.env.SHOT ? 2 : 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(SERVER + '/');
    const panel = page.locator('deaftalk-panel');

    await panel.getByRole('button', { name: 'Start DeafTalk' }).click();
    await panel.locator('.dt-status', { hasText: 'Ready' }).waitFor({ timeout: 10_000 });

    // Listen: a colleague speaks; captions appear and the avatar signs the real clip.
    await page.getByRole('button', { name: /Priya: “Good morning/ }).click();
    await panel.locator('.dt-captions', { hasText: "Let's start with the sales numbers." }).waitFor({ timeout: 15_000 });
    await panel.locator('.dt-avatar-says', { hasText: /^Signing: Good morning/ }).waitFor({ timeout: 10_000 });
    const clip = await panel.locator('video.dt-avatar').evaluate((v) => v.currentSrc);
    assert.match(clip, /media\/sign1\.mp4$/);

    // Sign: announce, sample recognition, review, speak.
    await panel.getByRole('button', { name: '🤟 Sign' }).click();
    await page.locator('#you-label', { hasText: '✋' }).waitFor();
    await page.waitForTimeout(4000);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-signing.png') });
    await panel.getByRole('button', { name: /Done signing/ }).click();
    const review = panel.getByRole('textbox', { name: 'Check before it is spoken' });
    await review.waitFor({ timeout: 10_000 });
    assert.equal(await review.inputValue(), 'Can we go back to the last slide?');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await panel.getByRole('button', { name: '🔊 Speak to meeting' }).click();
    await panel.locator('.dt-message', { hasText: 'Spoken to the meeting.' }).waitFor({ timeout: 20_000 });
    const heard = await page.locator('#heard li').allTextContents();
    assert.deepEqual(heard, ['🔊 James has something to say.', '🔊 James, via ASL: Can we go back to the last slide?']);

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

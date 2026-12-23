// Renders the PNG icons from the SVG artwork in brand/. Each size has its own drawing,
// because the full logo's fingers blur when it is small.
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');

const icons = [
  ['brand/icon-16.svg', 16, 'extension/static/icons/16.png'],
  ['brand/icon-small.svg', 32, 'extension/static/icons/32.png'],
  ['brand/icon-small.svg', 48, 'extension/static/icons/48.png'],
  ['brand/logo.svg', 128, 'extension/static/icons/128.png'],
  ['brand/logo.svg', 128, 'web-demo/static/icon.png'],
];

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  for (const [src, size, out] of icons) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<style>body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${readFileSync(src, 'utf8')}`);
    await p.screenshot({ path: out, omitBackground: true });
  }
  await b.close();
})();

// Renders the PNG icons from the SVG artwork in brand/. Each size has its own drawing,
// because the full logo's fingers blur when it is small.
const { readFileSync, writeFileSync } = require('node:fs');
const { chromium } = require('playwright');

const icons = [
  ['brand/icon-16.svg', 16, 'extension/static/icons/16.png'],
  ['brand/icon-small.svg', 32, 'extension/static/icons/32.png'],
  ['brand/icon-small.svg', 48, 'extension/static/icons/48.png'],
  ['brand/logo.svg', 128, 'extension/static/icons/128.png'],
  ['brand/logo.svg', 128, 'web-demo/static/icon.png'],
  ['brand/logo.svg', 180, 'web-demo/static/apple-touch-icon.png'],
];

// An .ico holding the PNGs as they are, so a browser tab gets the drawing made for its size.
function ico(sizes) {
  const pngs = sizes.map((s) => readFileSync(`extension/static/icons/${s}.png`));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((s, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(s, at);
    head.writeUInt8(s, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(pngs[i].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += pngs[i].length;
  });
  return Buffer.concat([head, ...pngs]);
}

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  for (const [src, size, out] of icons) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<style>body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${readFileSync(src, 'utf8')}`);
    await p.screenshot({ path: out, omitBackground: true });
  }
  await b.close();
  writeFileSync('web-demo/static/favicon.ico', ico([16, 32, 48]));
})();

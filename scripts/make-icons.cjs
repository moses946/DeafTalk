// Renders the extension icons (blue rounded square, white "DT", yellow speech mark) to PNG.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  for (const size of [16, 48, 128]) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<body style="margin:0;background:transparent">
      <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128">
        <rect x="4" y="4" width="120" height="120" rx="26" fill="#1D70B8"/>
        <path d="M86 88 L108 112 L100 84 Z" fill="#FFDD00"/>
        <text x="64" y="84" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700" font-size="58" fill="#FFFFFF">DT</text>
      </svg></body>`);
    await p.screenshot({ path: `extension/static/icons/${size}.png`, omitBackground: true });
  }
  await b.close();
})();

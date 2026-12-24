// Builds the Chrome extension (dist/extension) and the website and browser demo (dist/web-demo).
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { zipDir } from './zip.mjs';

const common = { bundle: true, target: 'chrome111', loader: { '.woff2': 'binary', '.css': 'text', '.svg': 'text' }, logLevel: 'warning', legalComments: 'none' };

// --- extension
mkdirSync('dist/extension/icons', { recursive: true });
await build({ ...common, entryPoints: ['extension/src/main-world.ts'], format: 'iife', outfile: 'dist/extension/main-world.js' });
await build({ ...common, entryPoints: ['extension/src/bridge.ts'], format: 'iife', outfile: 'dist/extension/bridge.js' });
await build({ ...common, entryPoints: ['extension/src/background.ts'], format: 'esm', outfile: 'dist/extension/background.js' });
await build({ ...common, entryPoints: ['extension/src/options.ts'], format: 'esm', outfile: 'dist/extension/options.js' });
await build({ ...common, entryPoints: ['extension/src/offscreen.ts'], format: 'esm', outfile: 'dist/extension/offscreen.js' });
cpSync('extension/static/offscreen.html', 'dist/extension/offscreen.html');
cpSync('extension/static/manifest.json', 'dist/extension/manifest.json');
cpSync('extension/static/options.html', 'dist/extension/options.html');
// Atkinson Hyperlegible is bundled (shared/src/font.ts); its licence travels with it.
cpSync('node_modules/@fontsource/atkinson-hyperlegible/LICENSE', 'dist/extension/FONT-LICENSE.txt');
const theme = readFileSync('shared/src/theme.css', 'utf8');
writeFileSync('dist/extension/options.css', theme + '\n' + readFileSync('extension/static/options-page.css', 'utf8'));
if (existsSync('extension/static/icons')) cpSync('extension/static/icons', 'dist/extension/icons', { recursive: true });

// --- web demo
if (existsSync('web-demo/src/demo.ts')) {
  mkdirSync('dist/web-demo', { recursive: true });
  await build({ ...common, target: 'es2022', entryPoints: ['web-demo/src/demo.ts'], format: 'esm', outfile: 'dist/web-demo/demo.js' });
  cpSync('web-demo/static', 'dist/web-demo', { recursive: true });
  writeFileSync('dist/web-demo/theme.css', theme);
  // The website offers the extension as a download, always the build that matches this server.
  zipDir('dist/extension', 'dist/web-demo/firsthand-extension.zip');
}
console.log('built dist/extension and dist/web-demo');

// Zips dist/extension into deaftalk-extension.zip (load-unpacked friendly: files at the zip root).
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
rmSync('deaftalk-extension.zip', { force: true });
execFileSync('zip', ['-qr', '../../deaftalk-extension.zip', '.'], { cwd: 'dist/extension', stdio: 'inherit' });
console.log('wrote deaftalk-extension.zip');

// Zips dist/extension into firsthand-extension.zip (load-unpacked friendly: files at the zip root).
import { zipDir } from './zip.mjs';
zipDir('dist/extension', 'firsthand-extension.zip');
console.log('wrote firsthand-extension.zip');

// Zips dist/extension into deaftalk-extension.zip (load-unpacked friendly: files at the zip root).
import { zipDir } from './zip.mjs';
zipDir('dist/extension', 'deaftalk-extension.zip');
console.log('wrote deaftalk-extension.zip');

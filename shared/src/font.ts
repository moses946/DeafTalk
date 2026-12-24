/**
 * Loads Atkinson Hyperlegible (Braille Institute, SIL Open Font License) from the bundle itself.
 * An @font-face rule doesn't work inside a shadow root, and Meet's Content Security Policy would
 * block a font fetched from elsewhere, so the font data is handed to the document directly.
 */
import regular from '@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2';
import bold from '@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2';

export async function loadFont(): Promise<void> {
  try {
    const faces = [
      new FontFace('Atkinson Hyperlegible', regular, { weight: '400' }),
      new FontFace('Atkinson Hyperlegible', bold, { weight: '700' }),
    ];
    await Promise.all(faces.map((f) => f.load()));
    faces.forEach((f) => document.fonts.add(f));
  } catch (e) {
    console.warn('[Firsthand] font not loaded, using the system font:', e);
  }
}

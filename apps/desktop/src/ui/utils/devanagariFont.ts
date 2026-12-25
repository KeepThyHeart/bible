/**
 * Is a Devanagari font installed (task 0262)? Hindi is drawn with whatever
 * Devanagari font the system has (no font is bundled), so on a machine with
 * none the text would be empty boxes. Detected by drawing several different
 * Devanagari letters in the app's own font stack: a missing glyph is the same
 * box whatever the letter, so identical widths mean no font.
 */
const SAMPLE = ['क', 'ख', 'ग', 'ॐ', 'ह', 'ञ'];
let cached: boolean | undefined;

/** Pure part, testable: widths of different letters that are all equal mean "no glyphs". */
export function widthsLookLikeMissingGlyphs(widths: readonly number[]): boolean {
  if (widths.length < 2) return false;
  return widths.every((w) => Math.abs(w - widths[0]) < 0.01);
}

/** True when a Devanagari font is available (or when it cannot be measured, so no false alarm). */
export function hasDevanagariFont(): boolean {
  if (cached !== undefined) return cached;
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return (cached = true);
    ctx.font = '32px "KTH Devanagari Sans", "KTH Devanagari Serif", sans-serif';
    const widths = SAMPLE.map((c) => ctx.measureText(c).width);
    if (widths.every((w) => w === 0)) return (cached = true); // no layout engine (tests)
    cached = !widthsLookLikeMissingGlyphs(widths);
  } catch {
    cached = true;
  }
  return cached;
}

/** Forget the cached answer (fonts can be installed while the app runs; tests). */
export function resetDevanagariFontCheck(): void {
  cached = undefined;
}

/** Does this language tag use Devanagari (Hindi; Marathi, Nepali, Sanskrit share the script)? */
export function usesDevanagari(tag: string | undefined | null): boolean {
  const lang = (tag ?? '').toLowerCase().split(/[-_]/)[0];
  return ['hi', 'mr', 'ne', 'sa', 'hin', 'mar', 'nep', 'san'].includes(lang);
}

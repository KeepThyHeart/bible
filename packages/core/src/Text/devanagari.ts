/**
 * Devanagari (Hindi) matching helpers (task 0262).
 *
 * For matching only: the verse text shown to the reader is never changed.
 *
 *  - ZWJ / ZWNJ are dropped (they only control how a conjunct is drawn).
 *  - Nukta forms fold to the base letter: precomposed क़ख़ग़ज़ड़ढ़फ़य़ (U+0958-095F),
 *    ऩ ऱ ऴ (U+0929, U+0931, U+0934) and any letter + U+093C all become the plain letter.
 *  - Chandrabindu (ँ U+0901) folds to anusvara (ं U+0902).
 *  - Devanagari digits ०-९ become 0-9 (see {@link devanagariDigitsToLatin}).
 *
 * Index time and query time must fold the same way, which is why the search code
 * and the stemmer both go through {@link foldDevanagari}.
 */

const DEVANAGARI = /[ऀ-ॿ]/;
const ZERO_WIDTH = /[‌‍]/g;
const NUKTA = /़/g;
/** Precomposed letter + nukta code points: U+0929, U+0931, U+0934, U+0958-U+095F. */
const PRECOMPOSED_NUKTA = /[ऩऱऴक़-य़]/g;
const CHANDRABINDU = /ँ/g;

/** Does the text contain any Devanagari character? */
export function hasDevanagari(s: string): boolean {
  return DEVANAGARI.test(s);
}

/** Is this single character a Devanagari character? */
export function isDevanagariChar(c: string): boolean {
  return DEVANAGARI.test(c);
}

/** Fold Devanagari text for matching (see the file comment). Other scripts pass through unchanged. */
export function foldDevanagari(s: string): string {
  if (!DEVANAGARI.test(s) && !ZERO_WIDTH.test(s)) return s;
  ZERO_WIDTH.lastIndex = 0;
  return s
    .replace(ZERO_WIDTH, '')
    .replace(PRECOMPOSED_NUKTA, (c) => c.normalize('NFD')[0])
    .replace(NUKTA, '')
    .replace(CHANDRABINDU, 'ं');
}

/** Devanagari digits (०-९) to Latin digits (0-9); everything else unchanged. */
export function devanagariDigitsToLatin(s: string): string {
  return s.replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x0966));
}

/**
 * {@link foldDevanagari} that also reports, for every character of the folded text,
 * where it started in the original (plus one final entry for the end). Lets a
 * highlighter map match offsets in the folded text back onto the text the reader sees.
 */
export function foldDevanagariWithMap(s: string): { text: string; origin: number[] } {
  let text = '';
  const origin: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const folded = foldDevanagari(s[i]);
    for (const ch of folded) {
      text += ch;
      origin.push(i);
    }
  }
  origin.push(s.length);
  return { text, origin };
}

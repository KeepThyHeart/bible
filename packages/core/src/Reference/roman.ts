/**
 * Roman-numeral chapters in older references ("Luke xviii. 11", "Ps. cxxi. 2"),
 * as Matthew Henry and other classic commentators write them (task 0286).
 *
 * Lower case only: capitals ("Mark I. 2", "Part II. 5") are outline numbers and
 * headings far more often than chapters. The numeral must be canonical and not
 * above 150, the longest chapter count in the Bible (Psalms).
 */

/** Canonical numerals i..cl (1-150), lower case. */
const ROMAN_CHAPTER = /^(c?)(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/;

const VALUES: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };

/** The value of a lower-case Roman numeral from 1 to 150, or null when it is not a canonical one. */
export function parseRomanChapter(text: string): number | null {
  if (!text || !ROMAN_CHAPTER.test(text)) return null;
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    const value = VALUES[text[i]];
    const next = VALUES[text[i + 1]] ?? 0;
    total += value < next ? -value : value;
  }
  return total >= 1 && total <= 150 ? total : null;
}

/** Chapters per book (Protestant canon, KJV numbering), index = book number - 1. */
export const CHAPTER_COUNTS: readonly number[] = [
  50, 40, 27, 36, 34, 24, 21, 4, 31, 24, 22, 25, 29, 36, 10, 13, 10, 42, 150, 31, 12, 8, 66, 52, 5, 48, 12, 14, 3, 9,
  1, 4, 7, 3, 3, 3, 2, 14, 4, 28, 16, 24, 21, 28, 16, 16, 13, 6, 6, 4, 4, 5, 3, 6, 4, 3, 1, 13, 5, 5, 3, 5, 1, 1, 1, 22,
];

/** The most verses in any chapter (Psalm 119). */
export const MAX_VERSES_IN_CHAPTER = 176;

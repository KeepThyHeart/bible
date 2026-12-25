/**
 * The loaded text of a practice book (all its books, one translation) with the shared verse filter applied.
 * Built once per session; the activities read it synchronously.
 */
import type { PracticeBook, PracticeVerse, VerseRange } from './types';
import { computeUsable } from './verseFilter';

export interface PackText {
  translation: string;
  /** Every verse of the book(s), canonical order. */
  readonly verses: readonly PracticeVerse[];
  /** Index of a verse id in `verses`, or -1. */
  indexOf(id: number): number;
  /** True when verse `i` passes the verse filter (long enough, not a near-duplicate, not excluded). */
  usable(i: number): boolean;
  /** Pick weight of verse `i` (0 when unusable; higher for the pack's `prefer` list). */
  weight(i: number): number;
  /** Index range [from, to) of a verse range in `verses`. */
  rangeOf(r: VerseRange): [number, number];
  /** Index (in `book.passages`) of the passage holding verse `i`, or -1. */
  passageAt(i: number): number;
  /** The text of a range (verses joined by a space), or '' when none of it is in the translation. */
  textOf(r: VerseRange): string;
  /** The translation marks paragraph starts somewhere in these books. */
  readonly hasParagraphs: boolean;
}

export function buildPackText(book: PracticeBook, translation: string, verses: PracticeVerse[]): PackText {
  const sorted = [...verses].filter((v) => book.books.includes(v.book)).sort((a, b) => a.id - b.id);
  const index = new Map<number, number>();
  sorted.forEach((v, i) => index.set(v.id, i));
  const usable = computeUsable(sorted, book.exclude);
  const lowerBound = (id: number): number => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]!.id < id) lo = mid + 1; else hi = mid;
    }
    return lo;
  };
  const rangeOf = (r: VerseRange): [number, number] => {
    const from = lowerBound(r.start);
    const to = lowerBound(r.end + 1);
    return [from, Math.max(from, to)];
  };
  const passageIndex = new Array<number>(sorted.length).fill(-1);
  book.passages.forEach((p, n) => {
    const [a, b] = rangeOf(p);
    for (let i = a; i < b; i++) passageIndex[i] = n;
  });
  return {
    translation,
    verses: sorted,
    indexOf: (id) => index.get(id) ?? -1,
    usable: (i) => usable[i] === true,
    weight: (i) => (usable[i] ? (book.prefer.has(sorted[i]!.id) ? 3 : 1) : 0),
    rangeOf,
    passageAt: (i) => passageIndex[i] ?? -1,
    textOf: (r) => {
      const [a, b] = rangeOf(r);
      return sorted.slice(a, b).map((v) => v.text).join(' ').trim();
    },
    hasParagraphs: sorted.some((v) => v.paragraphStart),
  };
}

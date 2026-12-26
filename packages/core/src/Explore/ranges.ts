/**
 * Helpers over several, possibly non-adjacent, ranges, also across books (spec sections 3 and 6).
 * Counting and distance need to know which verses exist, so they take a {@link VerseIndex}: the
 * ids of the verses a version actually has (KJV numbering). Pure.
 */
import { chapterCount, versesInChapter, vid } from '../ReadingPlans/versification';
import type { VerseId, VerseRange } from './types';

export const ODD_MIN_DISTANCE = 6;

export const bookOf = (id: VerseId) => Math.floor(id / 1_000_000);
export const chapterOf = (id: VerseId) => Math.floor((id % 1_000_000) / 1000);
export const verseOf = (id: VerseId) => id % 1000;
const chapterKey = (id: VerseId) => bookOf(id) * 1000 + chapterOf(id);

function ordered(r: VerseRange): VerseRange {
  return r.start <= r.end ? { start: r.start, end: r.end } : { start: r.end, end: r.start };
}

/** Sort, and merge ranges that overlap or whose ids are consecutive. Does not mutate. */
export function normalizeRanges(ranges: readonly VerseRange[]): VerseRange[] {
  const sorted = ranges.map(ordered).sort((a, b) => a.start - b.start || a.end - b.end);
  const out: VerseRange[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + 1) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

export function rangesContain(ranges: readonly VerseRange[], id: VerseId): boolean {
  return ranges.some((r) => id >= Math.min(r.start, r.end) && id <= Math.max(r.start, r.end));
}

/** The verses a version has, ordered. Ordinals make distances across chapters and books possible. */
export class VerseIndex {
  readonly ids: readonly VerseId[];
  private readonly ord: Map<VerseId, number>;

  constructor(ids: Iterable<VerseId>) {
    this.ids = [...new Set(ids)].sort((a, b) => a - b);
    this.ord = new Map(this.ids.map((id, i) => [id, i]));
  }

  has(id: VerseId): boolean { return this.ord.has(id); }
  ordinal(id: VerseId): number | undefined { return this.ord.get(id); }

  /** Index verses inside the ranges, in order. */
  versesIn(ranges: readonly VerseRange[]): VerseId[] {
    const rs = normalizeRanges(ranges);
    return this.ids.filter((id) => rangesContain(rs, id));
  }
}

/** Verses of the index inside the ranges, each counted once however the ranges overlap. */
export function countVerses(index: VerseIndex, ranges: readonly VerseRange[]): number {
  return index.versesIn(ranges).length;
}

/** Distinct chapters touched, in order. */
export function chaptersTouched(index: VerseIndex, ranges: readonly VerseRange[]): Array<{ book: number; chapter: number }> {
  const seen = new Set<number>();
  const out: Array<{ book: number; chapter: number }> = [];
  for (const id of index.versesIn(ranges)) {
    const k = chapterKey(id);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ book: bookOf(id), chapter: chapterOf(id) });
  }
  return out;
}

export function booksTouched(index: VerseIndex, ranges: readonly VerseRange[]): number[] {
  return [...new Set(chaptersTouched(index, ranges).map((c) => c.book))];
}

/** Distance in verses between two verses of the index; Infinity if either is unknown. */
export function distanceInVerses(index: VerseIndex, a: VerseId, b: VerseId): number {
  const x = index.ordinal(a);
  const y = index.ordinal(b);
  return x === undefined || y === undefined ? Infinity : Math.abs(x - y);
}

/** Smallest distance from `id` to any of `others`; Infinity when `others` is empty. */
export function minDistance(index: VerseIndex, id: VerseId, others: readonly VerseId[]): number {
  let best = Infinity;
  for (const o of others) best = Math.min(best, distanceInVerses(index, id, o));
  return best;
}

/**
 * The `odd` rule's fourth verse (spec section 6): from the other sections' verses, at least
 * `minimum` verses from each of `three`. `qualifying` is that set; when it is empty `fallback`
 * holds every verse of the other sections. `others` are the other sections' ranges.
 */
export function oddCandidates(
  index: VerseIndex,
  three: readonly VerseId[],
  others: ReadonlyArray<readonly VerseRange[]>,
  minimum: number = ODD_MIN_DISTANCE,
): { qualifying: VerseId[]; fallback: VerseId[] } {
  const own = new Set(three);
  const all = [...new Set(others.flatMap((r) => index.versesIn(r)))].filter((id) => !own.has(id));
  const qualifying = all.filter((id) => minDistance(index, id, three) >= minimum);
  return { qualifying, fallback: qualifying.length ? [] : all };
}

/** Index of the KJV verses of these books: what content ranges are measured against (spec section 8). */
export function kjvVerseIndex(books: readonly number[]): VerseIndex {
  const ids: VerseId[] = [];
  for (const b of books) {
    for (let c = 1; c <= chapterCount(b); c++) for (let v = 1; v <= versesInChapter(b, c); v++) ids.push(vid(b, c, v));
  }
  return new VerseIndex(ids);
}

/** Books named by a set of ranges. */
export function booksOfRanges(ranges: readonly VerseRange[]): number[] {
  return [...new Set(ranges.flatMap((r) => [bookOf(r.start), bookOf(r.end)]))].sort((a, b) => a - b);
}

import { describe, expect, it } from 'vitest';
import { VerseIndex, booksTouched, chaptersTouched, countVerses, distanceInVerses, normalizeRanges, oddCandidates, rangesContain, minDistance } from '../ranges';

const id = (b: number, c: number, v: number) => b * 1_000_000 + c * 1000 + v;
function ids(b: number, chapters: number[]): number[] {
  return chapters.flatMap((n, ci) => Array.from({ length: n }, (_, v) => id(b, ci + 1, v + 1)));
}
const idx = new VerseIndex([...ids(1, [10, 10, 10, 10]), ...ids(2, [10, 10])]);

describe('ranges', () => {
  it('contains over several non-adjacent ranges, in any order, also reversed', () => {
    const rs = [{ start: id(1, 3, 1), end: id(1, 3, 5) }, { start: id(1, 1, 1), end: id(1, 1, 5) }, { start: id(2, 2, 5), end: id(2, 2, 1) }];
    expect(rangesContain(rs, id(1, 1, 3))).toBe(true);
    expect(rangesContain(rs, id(1, 2, 3))).toBe(false);
    expect(rangesContain(rs, id(2, 2, 3))).toBe(true);
    expect(rangesContain([], id(1, 1, 1))).toBe(false);
  });
  it('normalizes: sorts, merges overlaps, merges consecutive ids, keeps gaps', () => {
    expect(normalizeRanges([{ start: 5, end: 8 }, { start: 1, end: 3 }, { start: 4, end: 4 }, { start: 20, end: 30 }, { start: 25, end: 26 }]))
      .toEqual([{ start: 1, end: 8 }, { start: 20, end: 30 }]);
  });
  it('counts verses once even when ranges overlap, and across chapters', () => {
    expect(countVerses(idx, [{ start: id(1, 1, 8), end: id(1, 2, 3) }, { start: id(1, 2, 1), end: id(1, 2, 3) }])).toBe(6);
    expect(countVerses(idx, [{ start: id(1, 1, 1), end: id(1, 1, 999) }])).toBe(10);
    expect(countVerses(idx, [{ start: id(1, 9, 1), end: id(1, 9, 5) }])).toBe(0);
  });
  it('lists chapters and books touched, across books', () => {
    const rs = [{ start: id(1, 4, 8), end: id(1, 4, 999) }, { start: id(2, 1, 1), end: id(2, 2, 2) }];
    expect(chaptersTouched(idx, rs)).toEqual([{ book: 1, chapter: 4 }, { book: 2, chapter: 1 }, { book: 2, chapter: 2 }]);
    expect(booksTouched(idx, rs)).toEqual([1, 2]);
  });
  it('measures distance in verses across chapters and books', () => {
    expect(distanceInVerses(idx, id(1, 1, 1), id(1, 1, 7))).toBe(6);
    expect(distanceInVerses(idx, id(1, 1, 10), id(1, 2, 1))).toBe(1);
    expect(distanceInVerses(idx, id(1, 4, 10), id(2, 1, 1))).toBe(1);
    expect(distanceInVerses(idx, id(1, 1, 1), id(3, 1, 1))).toBe(Infinity);
    expect(minDistance(idx, id(1, 1, 5), [])).toBe(Infinity);
    expect(minDistance(idx, id(1, 1, 5), [id(1, 1, 1), id(1, 1, 9)])).toBe(4);
  });
  it('odd candidates keep 6 verses away, else fall back to any other verse', () => {
    const three = [id(1, 1, 1), id(1, 1, 2), id(1, 1, 3)];
    const near = [{ start: id(1, 1, 4), end: id(1, 1, 8) }];
    const far = [{ start: id(1, 3, 1), end: id(1, 3, 2) }];
    const r = oddCandidates(idx, three, [near, far]);
    expect(r.qualifying).toContain(id(1, 3, 1));
    expect(r.qualifying).not.toContain(id(1, 1, 8));
    expect(r.qualifying).toContain(id(1, 3, 2));
    const onlyNear = oddCandidates(idx, three, [near]);
    expect(onlyNear.qualifying).toEqual([]);
    expect(onlyNear.fallback.length).toBe(5);
    expect(oddCandidates(idx, three, [[{ start: id(1, 1, 1), end: id(1, 1, 3) }]]).fallback).toEqual([]);
  });
});

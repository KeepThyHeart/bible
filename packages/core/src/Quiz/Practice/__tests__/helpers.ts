/** Shared test helpers: a synthetic book and an in-memory record port. */
import type { PackDef, PracticeRecordPort, PracticeRow, PracticeVerse } from '../index';

/** `chapters` x `perChapter` verses of distinct sentences; a paragraph starts every 5 verses. */
export function fakeBook(book = 45, chapters = 16, perChapter = 20): PracticeVerse[] {
  const out: PracticeVerse[] = [];
  for (let c = 1; c <= chapters; c++) {
    for (let v = 1; v <= perChapter; v++) {
      const w = (n: number) => `w${book}x${c}x${v}x${n}`;
      out.push({
        id: book * 1_000_000 + c * 1000 + v, book, chapter: c, verse: v,
        text: `${w(1)} spoke ${w(2)}, and ${w(3)} walked ${w(4)}; toward ${w(5)} again`,
        paragraphStart: v % 5 === 1,
      });
    }
  }
  return out;
}

export function memoryPort(): PracticeRecordPort & { rows: Map<string, PracticeRow> } {
  const rows = new Map<string, PracticeRow>();
  return {
    rows,
    async list(collection) {
      return [...rows.values()].filter((r) => r.collection === collection).map((r) => ({ key: r.key, value: r.value }));
    },
    async put(rs) { for (const r of rs) rows.set(`${r.collection}\n${r.key}`, JSON.parse(JSON.stringify(r))); },
  };
}

const v = (c: number, n: number) => 45_000_000 + c * 1000 + n;

/** A tiny pack over the synthetic book 45: six passages of two to three chapters, parts on some. */
export const TEST_PACK: PackDef = {
  id: 'kth.test', title: 'Test book', books: [45], reviewStatus: 'unreviewed',
  passages: [
    { key: 'a', title: 'Alpha', start: v(1, 1), end: v(2, 999), summary: { start: v(1, 3), end: v(1, 3) }, keyVerses: [{ start: v(1, 5), end: v(1, 5) }],
      parts: [
        { key: 'a1', title: 'A one', start: v(1, 1), end: v(1, 10), summary: { start: v(1, 2), end: v(1, 2) } },
        { key: 'a2', title: 'A two', start: v(1, 11), end: v(1, 20), summary: { start: v(1, 12), end: v(1, 12) } },
        { key: 'a3', title: 'A three', start: v(2, 1), end: v(2, 999), summary: { start: v(2, 4), end: v(2, 4) } },
      ] },
    { key: 'b', title: 'Beta', start: v(3, 1), end: v(5, 999), summary: { start: v(3, 1), end: v(3, 1) }, keyVerses: [], parts: [] },
    { key: 'c', title: 'Gamma', start: v(6, 1), end: v(8, 999), keyVerses: [], parts: [] },
    { key: 'd', title: 'Delta', start: v(9, 1), end: v(10, 999), keyVerses: [], parts: [] },
    { key: 'e', title: 'Epsilon', start: v(11, 1), end: v(13, 999), keyVerses: [], parts: [] },
    { key: 'f', start: v(14, 1), end: v(16, 999), keyVerses: [], parts: [] },
  ],
};

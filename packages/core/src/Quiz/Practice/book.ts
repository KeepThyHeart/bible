/**
 * Practice books: an installed pack, or a book without one (its chapters are the passages). Also the
 * reference formatting used by the UI (chapter/verse, without the book name).
 */
import { chapterCount as kjvChapterCount, versesInChapter, vid } from '../../ReadingPlans/versification';
import { formatVerseIdRange } from '../../Timeline/reference';
import type { PackText } from './packText';
import { SINGLE_CHAPTER_PASSAGE } from './rules';
import type { PackDef, PracticeBook, PracticePassage, VerseRange } from './types';

/** A pack ready to play. Titles are kept only when the pack has them (in the UI language). */
export function packBook(def: PackDef, bookName: (book: number) => string): PracticeBook {
  const first = def.books[0]!;
  const last = def.books[def.books.length - 1]!;
  const fallback = def.books.length === 1 ? bookName(first) : `${bookName(first)}–${bookName(last)}`;
  return {
    id: def.id,
    kind: 'pack',
    title: def.title || fallback,
    books: [...def.books],
    reviewStatus: def.reviewStatus,
    passages: def.passages.map((p) => ({ ...p, keyVerses: [...(p.keyVerses ?? [])], parts: [...(p.parts ?? [])] })),
    prefer: new Set(def.prefer ?? []),
    exclude: new Set(def.exclude ?? []),
    fame: new Map(),
    noBlanks: [],
  };
}

/**
 * A book without a pack: one passage per chapter. A one-chapter book is cut into passages of about
 * {@link SINGLE_CHAPTER_PASSAGE} verses (KJV counts), so "Different passage" still has something to compare.
 */
export function genericBook(book: number, bookName: string, chapters: number = kjvChapterCount(book)): PracticeBook {
  const passages: PracticePassage[] = [];
  if (chapters <= 1) {
    const n = Math.max(1, versesInChapter(book, 1));
    const groups = Math.max(1, Math.round(n / SINGLE_CHAPTER_PASSAGE));
    const size = Math.ceil(n / groups);
    for (let v = 1; v <= n; v += size) {
      const end = Math.min(n, v + size - 1);
      passages.push({ key: `v${v}`, start: vid(book, 1, v), end: end === n ? vid(book, 1, 999) : vid(book, 1, end), keyVerses: [], parts: [] });
    }
  } else {
    for (let c = 1; c <= chapters; c++) passages.push({ key: `c${c}`, start: vid(book, c, 1), end: vid(book, c, 999), keyVerses: [], parts: [] });
  }
  return {
    id: `book:${book}`,
    kind: 'generic',
    title: bookName,
    books: [book],
    reviewStatus: 'approved',
    passages,
    prefer: new Set(),
    exclude: new Set(),
    fame: new Map(),
    noBlanks: [],
  };
}

/** Well-known verses and no-blank ranges of the installed packs, by Bible book (round 4). */
export interface BookRatings {
  fame: Map<number, number>;
  noBlanks: VerseRange[];
}

/**
 * Combine the `wellKnown` and `noBlanks` lists of every installed pack, by Bible book (a verse id's book), whether or
 * not the pack has passages or is the one that plays the book. The first pack to rate a verse wins; ranges add up.
 * Out-of-range fames and malformed entries are dropped.
 */
export function collectRatings(defs: readonly PackDef[]): Map<number, BookRatings> {
  const out = new Map<number, BookRatings>();
  const of = (book: number): BookRatings | null => {
    if (!(book >= 1 && book <= 66)) return null;
    let r = out.get(book);
    if (!r) { r = { fame: new Map(), noBlanks: [] }; out.set(book, r); }
    return r;
  };
  for (const def of defs) {
    for (const w of Array.isArray(def.wellKnown) ? def.wellKnown : []) {
      if (!w || !Number.isInteger(w.verse) || !Number.isInteger(w.fame) || w.fame < 1 || w.fame > 5) continue;
      const r = of(Math.floor(w.verse / 1_000_000));
      if (r && !r.fame.has(w.verse)) r.fame.set(w.verse, w.fame);
    }
    for (const n of Array.isArray(def.noBlanks) ? def.noBlanks : []) {
      if (!n || !Number.isInteger(n.start) || !Number.isInteger(n.end) || n.end < n.start) continue;
      const r = of(Math.floor(n.start / 1_000_000));
      if (r) r.noBlanks.push({ start: n.start, end: n.end });
    }
  }
  return out;
}

/** The book with the ratings of its Bible books attached (unchanged when there are none). */
export function withRatings(book: PracticeBook, ratings: ReadonlyMap<number, BookRatings>): PracticeBook {
  const own = book.books.map((b) => ratings.get(b)).filter((r): r is BookRatings => !!r);
  if (own.length === 0) return book;
  const fame = new Map<number, number>();
  const noBlanks: VerseRange[] = [];
  for (const r of own) {
    r.fame.forEach((f, v) => fame.set(v, f));
    noBlanks.push(...r.noBlanks);
  }
  return { ...book, fame, noBlanks };
}

/**
 * Passages without parts get the translation's paragraphs as parts, when it marks at least three in the
 * passage. Returns a new book; the passages that already have parts are unchanged.
 */
export function withParagraphParts(book: PracticeBook, text: PackText): PracticeBook {
  if (!text.hasParagraphs) return book;
  const passages = book.passages.map((p) => {
    if (p.parts.length > 0) return p;
    const [a, b] = text.rangeOf(p);
    const starts: number[] = [];
    for (let i = a; i < b; i++) if (i === a || text.verses[i]!.paragraphStart) starts.push(i);
    if (starts.length < 3) return p;
    const parts = starts.map((s, n) => {
      const endIdx = (n + 1 < starts.length ? starts[n + 1]! : b) - 1;
      return { key: `p${text.verses[s]!.id}`, start: text.verses[s]!.id, end: text.verses[endIdx]!.id };
    });
    return { ...p, parts };
  });
  return { ...book, passages };
}

const isSingleChapter = (b: number) => kjvChapterCount(b) === 1;

/**
 * A chapter/verse reference for a range of a practice book: "1:1-4", "5", "6-7", "3:21-4" (to the end of
 * chapter 4). The book name is added only when the practice book spans several books ("1 Kings 17:1 - 2 Kings 1").
 */
export function rangeLabel(book: PracticeBook, r: VerseRange, bookName: (b: number) => string): string {
  const multi = book.books.length > 1;
  const name = multi ? bookName : () => '';
  const end = labelEnd(r);
  return formatVerseIdRange(r.start, end === r.start ? undefined : end, name, { isSingleChapterBook: isSingleChapter }).trim();
}

/** A full reference with the book name ("Hebrews 1:3"). */
export function fullLabel(r: VerseRange, bookName: (b: number) => string): string {
  const end = labelEnd(r);
  return formatVerseIdRange(r.start, end === r.start ? undefined : end, bookName, { isSingleChapterBook: isSingleChapter });
}

/**
 * The end of a range as shown. Whole chapters keep their short form ("5", "6-7"); otherwise "to the end of the
 * chapter" (verse 999) becomes the chapter's last verse (KJV count), so a one-chapter book reads "22-25", not "22ff",
 * and "3:21-4:31" is not misread as "3:21-4".
 */
function labelEnd(r: VerseRange): number {
  if (r.end % 1000 !== 999) return r.end;
  const book = Math.floor(r.end / 1_000_000);
  if (r.start % 1000 === 1 && !isSingleChapter(book)) return r.end;
  const ch = Math.floor(r.end / 1000) % 1000;
  return vid(book, ch, versesInChapter(book, ch));
}

/**
 * The breadcrumb's last crumb: the selected passages as chapter/verse runs ("1-3, 5:1-7"), or null for the whole
 * book. Consecutive passages merge into one run.
 */
export function selectionLabel(book: PracticeBook, keys: readonly string[], bookName: (b: number) => string): string | null {
  const chosen = new Set(keys);
  const idx = book.passages.map((p, i) => (chosen.has(p.key) ? i : -1)).filter((i) => i >= 0);
  if (idx.length === 0 || idx.length === book.passages.length) return null;
  const runs: Array<[number, number]> = [];
  for (const i of idx) {
    const r = runs[runs.length - 1];
    if (r && r[1] === i - 1) r[1] = i; else runs.push([i, i]);
  }
  return runs.map(([a, b]) => rangeLabel(book, { start: book.passages[a]!.start, end: book.passages[b]!.end }, bookName)).join(', ');
}

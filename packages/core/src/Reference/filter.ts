/**
 * Live "type a reference to filter" matching (Memory's verse table).
 *
 * `createReferenceFilter(text, engine)` parses the typed text once and returns
 * a predicate that compares integers only, so it is cheap to run over hundreds
 * of passages on every keystroke. Half-typed input ("ro 3:", "1 cor 12:3-") is
 * read as far as it goes. Self-contained like the rest of this folder.
 *
 * Verse ids are BBCCCVVV as one integer (John 3:16 is 43003016).
 */
import type { ReferenceEngine } from './engine';
import { normalizeString } from './normalize';
import type { RefBook, ReferenceRange } from './types';

/** A passage as stored by hosts: first and last verse id. */
export interface VerseIdSpan {
  startVerseId: number;
  endVerseId: number;
}

export type ReferenceFilter = (range: VerseIdSpan) => boolean;

const ALL: ReferenceFilter = () => true;
const NONE: ReferenceFilter = () => false;

type Span = readonly [number, number];

const id = (book: number, chapter: number, verse: number): number => book * 1_000_000 + chapter * 1000 + verse;

/** Verse-id span of one parsed range; an omitted verse means the whole chapter (or chapters). */
function spanOf(book: RefBook, r: ReferenceRange): Span {
  if (r.wholeBook) return [id(book, 0, 0), id(book, 999, 999)];
  const endChapter = r.endChapter ?? r.chapter;
  const start = id(book, r.chapter, r.verse ?? 0);
  const end =
    r.endVerse !== undefined
      ? id(book, endChapter, r.endVerse)
      : r.endChapter !== undefined || r.verse === undefined
        ? id(book, endChapter, 999)
        : id(book, r.chapter, r.verse);
  return [start, end];
}

function parseSpans(engine: ReferenceEngine, s: string): Span[] | undefined {
  const res = engine.parse(s, { prefix: true, allowWholeBook: true });
  if (!res.ok) return undefined;
  const books = [res.book, ...(res.alternatives ?? [])];
  const out: Span[] = [];
  for (const b of new Set(books)) for (const r of res.ranges) out.push(spanOf(b, r));
  return out;
}

/** Books named by a typed prefix: names starting with it, else (only then) names with a later word starting with it. */
function booksForPrefix(engine: ReferenceEngine, text: string): RefBook[] {
  const hits = engine.suggest(text, 200);
  if (hits.length === 0) return [];
  // suggest() ranks name-start hits before later-word hits; recompute the split by asking for the leading ones.
  const starts = hits.filter((h) => startsWithText(engine, h.book, text));
  return (starts.length > 0 ? starts : hits).map((h) => h.book);
}

function startsWithText(engine: ReferenceEngine, book: RefBook, text: string): boolean {
  const q = normalizeString(text).toLowerCase().replace(/[\s.]+/g, '');
  if (!q) return false;
  const names = [engine.bookName(book, 'long'), engine.bookName(book, 'short')];
  for (const loc of engine.locales) for (const [name, b] of engine.namesOf(loc)) if (b === book) names.push(name);
  return names.some((n) => normalizeString(n).toLowerCase().replace(/[\s.]+/g, '').startsWith(q));
}

/** "ma 3:2" with an ambiguous book prefix: every candidate book with the same numbers. */
function parsePrefixWithNumbers(engine: ReferenceEngine, s: string): Span[] | undefined {
  const m = /^((?:[1-3] ?)?[^\d]*?[^\d\s.:,;\-])[\s.]*(\d.*)$/u.exec(s);
  if (!m) return undefined;
  const out: Span[] = [];
  for (const book of booksForPrefix(engine, m[1])) {
    const spans = parseSpans(engine, `${engine.bookName(book, 'long')} ${m[2]}`);
    if (spans) out.push(...spans.filter((sp) => Math.floor(sp[0] / 1_000_000) === book));
  }
  return out.length > 0 ? out : undefined;
}

/** "ps 23; rom 8:28": a list over several books (items that read; the rest is ignored). */
function parseBookList(engine: ReferenceEngine, s: string): Span[] | undefined {
  if (!/[;,\u060C\u061B\u3001]/u.test(s)) return undefined;
  const res = engine.parseList(s, { checkChapters: false });
  const out = res.items.map((it) => spanOf(it.range.book, it.range));
  return out.length > 0 ? out : undefined;
}

function parseTyped(engine: ReferenceEngine, text: string): Span[] | undefined {
  const base = normalizeString(text).trim();
  if (!base) return undefined;
  // Half-typed input: drop trailing separators ("ro 3:20-"), then trailing non-digits after the numbers ("3章").
  const variants = [base];
  const noPunct = base.replace(/[^\p{L}\p{N}]+$/u, '');
  if (noPunct && noPunct !== base) variants.push(noPunct);
  const noSuffix = noPunct.replace(/^(.*\p{L}.*\d)[^\d]+$/su, '$1');
  if (noSuffix && !variants.includes(noSuffix)) variants.push(noSuffix);
  for (const v of variants) {
    const spans = parseSpans(engine, v) ?? parsePrefixWithNumbers(engine, v) ?? parseBookList(engine, v);
    if (spans) return spans;
  }
  // A bare book name or prefix.
  const name = noPunct || base;
  if (/\d/.test(name.replace(/^[1-3]\s?/, ''))) return undefined;
  const books = booksForPrefix(engine, name);
  return books.length > 0 ? books.map((b) => [id(b, 0, 0), id(b, 999, 999)] as Span) : undefined;
}

/**
 * Builds the predicate for the typed text. Empty text matches everything,
 * unreadable text matches nothing, otherwise a passage matches when it
 * overlaps what was typed ("ro 3:23" matches Romans 3:22-25).
 */
export function createReferenceFilter(text: string, engine: ReferenceEngine): ReferenceFilter {
  if (!text || !text.trim()) return ALL;
  let spans: Span[] | undefined;
  try {
    spans = parseTyped(engine, text);
  } catch {
    spans = undefined;
  }
  if (!spans || spans.length === 0) return NONE;
  const lo = spans.map((s) => s[0]);
  const hi = spans.map((s) => s[1]);
  const n = lo.length;
  if (n === 1) {
    const a = lo[0];
    const b = hi[0];
    return (r) => r.startVerseId <= b && r.endVerseId >= a;
  }
  return (r) => {
    for (let i = 0; i < n; i++) if (r.startVerseId <= hi[i] && r.endVerseId >= lo[i]) return true;
    return false;
  };
}

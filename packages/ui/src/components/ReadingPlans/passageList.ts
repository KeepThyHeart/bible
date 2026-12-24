/**
 * Typed passages for the reading-plan editors: a list that may name whole books and spans of books, e.g.
 * "Genesis 1-3; John; I Corinthians-Ephesians; Revelation". The core reference engine reads the names and numbers;
 * this adds "Book-Book" spans and checks every end against the KJV verse table.
 */
import { ReadingPlans, referenceEngineFor } from '@bible/core/browser';
import type { ReferenceEngine, ReferenceRange } from '@bible/core/browser';

type ScopeRange = ReadingPlans.ScopeRange;

export type PassageListResult =
  | { ok: true; ranges: ScopeRange[] }
  /** `bad`: the first piece that could not be read ('' when nothing was typed). */
  | { ok: false; bad: string };

const LIST_SEPARATOR = /[;,\n\u060C\u061B\u3001\uFF0C\uFF1B]/u;
const DASH = /[-\u2010-\u2015\u2212\uFF0D]/gu;
/** Shortest bare book name that typo correction may touch ("Jhon" yes, "zzz" no). */
const MIN_FUZZY_NAME = 4;

function toScope(r: ReferenceRange): ScopeRange | null {
  if (r.book < 1 || r.book > 66) return null;
  if (r.wholeBook) return ReadingPlans.booksRange(r.book);
  const endChapter = r.endChapter ?? r.chapter;
  const endVerse = r.endVerse
    ?? (r.verse !== undefined && r.endChapter === undefined ? r.verse : ReadingPlans.versesInChapter(r.book, endChapter));
  const start = ReadingPlans.vid(r.book, r.chapter, r.verse ?? 1);
  const end = ReadingPlans.vid(r.book, endChapter, endVerse);
  return ReadingPlans.isValidVerseId(start) && ReadingPlans.isValidVerseId(end) && end >= start ? { start, end } : null;
}

/** One book's passages ("John", "John 3", "John 3:16, 18"); null when it is not that. */
function parseBookPassages(engine: ReferenceEngine, text: string, fuzzy: boolean): ScopeRange[] | null {
  const res = engine.parse(text, { allowWholeBook: true, checkChapters: true, fuzzy });
  if (res.ok) {
    const scopes = res.ranges.map(toScope);
    return scopes.every((s): s is ScopeRange => s !== null) ? scopes : null;
  }
  // The engine corrects only names that have numbers after them; a bare name is looked up here.
  if (/\d/.test(text.replace(/^\s*[1-3]/, ''))) return null;
  const letters = text.replace(/[^\p{L}]/gu, '').length;
  const found = engine.lookupBook(text, { prefix: true, fuzzy: fuzzy && letters >= MIN_FUZZY_NAME });
  return found && found.book >= 1 && found.book <= 66 ? [ReadingPlans.booksRange(found.book)] : null;
}

/** "Genesis-Exodus", "1 Corinthians 5-Ephesians 2": from the start of the first to the end of the second. */
function parseSpan(engine: ReferenceEngine, text: string, fuzzy: boolean): ScopeRange[] | null {
  for (const m of text.matchAll(DASH)) {
    const right = text.slice(m.index + m[0].length);
    if (!/\p{L}/u.test(right)) continue;
    const from = parseBookPassages(engine, text.slice(0, m.index), fuzzy);
    const to = from?.length === 1 ? parseBookPassages(engine, right, fuzzy) : null;
    if (from && to?.length === 1 && to[0].end >= from[0].start) return [{ start: from[0].start, end: to[0].end }];
  }
  return null;
}

/** Read typed text as passages, in the order typed. Accepts names in `locale` and in English. */
export function parsePassageList(text: string, locale = 'en'): PassageListResult {
  // A piece with no letters continues the one before it ("John 3:16, 18").
  const pieces: string[] = [];
  for (const raw of text.split(LIST_SEPARATOR)) {
    const piece = raw.trim();
    if (!piece) continue;
    if (pieces.length > 0 && !/\p{L}/u.test(piece)) pieces[pieces.length - 1] += `, ${piece}`;
    else pieces.push(piece);
  }
  if (pieces.length === 0) return { ok: false, bad: '' };
  const engine = referenceEngineFor(locale);
  const ranges: ScopeRange[] = [];
  for (const piece of pieces) {
    // Exact readings first, so typo correction never overrides something that already makes sense.
    const got = parseBookPassages(engine, piece, false) ?? parseSpan(engine, piece, false)
      ?? parseBookPassages(engine, piece, true) ?? parseSpan(engine, piece, true);
    if (!got) return { ok: false, bad: piece };
    ranges.push(...got);
  }
  return { ok: true, ranges };
}

/** Like `formatReading`, and also names a span of books: "1 Corinthians \u2013 Ephesians". */
export function formatPassage(r: ScopeRange, bookName: (book: number) => string): string {
  const a = ReadingPlans.splitVid(r.start);
  const z = ReadingPlans.splitVid(r.end);
  if (a.book === z.book) return ReadingPlans.formatReading(r, bookName);
  let from = bookName(a.book);
  if (r.start !== ReadingPlans.bookStart(a.book)) from += a.verse === 1 ? ` ${a.chapter}` : ` ${a.chapter}:${a.verse}`;
  let to = bookName(z.book);
  if (r.end !== ReadingPlans.bookEnd(z.book)) {
    to += z.verse === ReadingPlans.versesInChapter(z.book, z.chapter) ? ` ${z.chapter}` : ` ${z.chapter}:${z.verse}`;
  }
  return `${from} \u2013 ${to}`;
}

/** Offset where the piece being typed starts, so a book suggestion replaces only that piece. */
export function lastPieceStart(text: string): number {
  let at = 0;
  for (let i = 0; i < text.length; i++) if (LIST_SEPARATOR.test(text[i])) at = i + 1;
  while (text[at] === ' ') at++;
  return at;
}

/** One line of a typed day list: its passages, or the piece that could not be read. */
export type DayLine =
  | { line: number; text: string; ok: true; ranges: ScopeRange[] }
  | { line: number; text: string; ok: false; bad: string };

/**
 * A typed day list: one line is one day; a line may hold several passages separated by semicolons
 * ("Genesis 1-3; Matthew 1"). Blank lines are skipped. `line` is the 1-based line number in the text.
 */
export function parseDayLines(text: string, locale = 'en'): DayLine[] {
  const out: DayLine[] = [];
  text.split(/\r\n|\r|\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const got = parsePassageList(line, locale);
    if (!got.ok && got.bad === '') return; // only separators (";"): nothing to read, like a blank line
    out.push(got.ok ? { line: i + 1, text: line, ok: true, ranges: got.ranges } : { line: i + 1, text: line, ok: false, bad: got.bad });
  });
  return out;
}

/** Plan days from the readable lines of a day list (a range spanning books becomes one reading per book). */
export function dayLinesToDays(lines: readonly DayLine[]): ReadingPlans.PlanDay[] {
  return lines.flatMap((l) => (l.ok ? [{ readings: l.ranges.flatMap((r) => ReadingPlans.splitByBook(r)).map((r) => ({ start: r.start, end: r.end })) }] : []));
}

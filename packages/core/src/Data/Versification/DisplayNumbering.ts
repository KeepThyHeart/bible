/**
 * Display numbering: the one seam that turns KJV-numbered storage into the
 * numbers a reader of a Synodal Bible expects (SPEC 0244, Part E2).
 *
 * Everything the app stores, links and looks up stays on KJV verse ids. Only
 * labels change: verse numbers, chapter headings, the chapter list and
 * reference labels (tab title, header, copy output, verse context menu) for a
 * pane whose Bible declares `display_versification: "synodal"`.
 *
 * Rules
 * - A KJV verse that is several Synodal verses shows as a range ("14-15");
 *   several KJV verses that are one Synodal verse each show that verse. Labels
 *   never hide a verse: when in doubt they widen to a range.
 * - Titles (Synodal or KJV verse 0) carry no number. A KJV verse whose only
 *   Synodal counterpart is a title (Song 1:1) shows no verse number and a
 *   chapter-only reference.
 * - A KJV verse with no Synodal counterpart in the table keeps its KJV number.
 */
import type { ReferenceRange } from '../../Reference/types';
import { verseCount } from '../Core/VerseCounts';
import { getSynodalMapper, type DisplayVersification, type VersificationMapper } from './SynodalKjv';

const vid = (b: number, c: number, v: number) => b * 1_000_000 + c * 1_000 + v;
const chapterOf = (id: number) => Math.floor((id % 1_000_000) / 1_000);
const verseOf = (id: number) => id % 1_000;

function mapperFor(v: DisplayVersification | undefined): VersificationMapper | null {
  return v === 'synodal' ? getSynodalMapper() : null;
}

/** Synodal numbered verse ids for a KJV verse, or null when it has none (title-only or unmapped). */
function displayIds(m: VersificationMapper, kjvId: number): number[] | null {
  const all = m.kjvToSynodal(kjvId);
  if (all.length === 0) return null;
  const numbered = all.filter((id) => verseOf(id) !== 0);
  return numbered.length ? numbered : null;
}

/**
 * Chapters a KJV chapter shows as (ascending): `[22]` for KJV Ps 23, `[9]` for
 * KJV Ps 10, `[114, 115]` for KJV Ps 116. KJV numbering returns `[chapter]`.
 */
export function displayChaptersFor(book: number, kjvChapter: number, versification: DisplayVersification | undefined): number[] {
  const m = mapperFor(versification);
  if (!m) return [kjvChapter];
  const set = new Set<number>();
  const last = verseCount(book, kjvChapter);
  for (let v = 1; v <= last; v++) {
    const ids = displayIds(m, vid(book, kjvChapter, v));
    if (ids) ids.forEach((id) => set.add(chapterOf(id)));
  }
  return set.size ? [...set].sort((a, b) => a - b) : [kjvChapter];
}

/**
 * The verse number to print before a KJV verse in a pane.
 *
 * `headingChapter` is the chapter the pane's heading shows (the first of
 * {@link displayChaptersFor}); a verse from another display chapter is
 * labelled "chapter:verse". Returns "" when the verse has no number of its own
 * (its Synodal counterpart is a title).
 */
export function displayVerseLabel(
  kjvVerseId: number,
  versification: DisplayVersification | undefined,
  headingChapter?: number,
  rangeSep = '-'
): string {
  const m = mapperFor(versification);
  if (!m) return String(verseOf(kjvVerseId));
  const all = m.kjvToSynodal(kjvVerseId);
  if (all.length === 0) return String(verseOf(kjvVerseId));
  const ids = displayIds(m, kjvVerseId);
  if (!ids) return '';
  const first = ids[0];
  const last = ids[ids.length - 1];
  const c1 = chapterOf(first);
  const c2 = chapterOf(last);
  const prefix = headingChapter !== undefined && c1 !== headingChapter ? `${c1}:` : '';
  if (first === last) return `${prefix}${verseOf(first)}`;
  if (c1 === c2) return `${prefix}${verseOf(first)}${rangeSep}${verseOf(last)}`;
  return `${c1}:${verseOf(first)}${rangeSep}${c2}:${verseOf(last)}`;
}

/**
 * Converts KJV-numbered ranges to the ranges a reader of this numbering
 * expects, ready for the reference engine's `format`. KJV numbering returns
 * the input unchanged. Whole-book ranges are left alone.
 *
 * `kjvVerseCount(book, chapter)` is needed for whole-chapter ranges.
 */
export function toDisplayRanges(
  ranges: readonly ReferenceRange[],
  versification: DisplayVersification | undefined,
  kjvVerseCount: (book: number, chapter: number) => number = verseCount
): ReferenceRange[] {
  const m = mapperFor(versification);
  if (!m) return ranges.map((r) => ({ ...r }));
  return ranges.map((r) => {
    if (r.wholeBook) return { ...r };
    const endChapter = r.endChapter ?? r.chapter;
    const startVerse = r.verse ?? 1;
    const endVerse = r.verse === undefined && r.endVerse === undefined ? kjvVerseCount(r.book, endChapter) : (r.endVerse ?? r.verse ?? 1);
    const start = firstDisplay(m, r.book, r.chapter, startVerse, +1, kjvVerseCount);
    const end = firstDisplay(m, r.book, endChapter, endVerse, -1, kjvVerseCount);
    if (!start || !end) return { ...r };
    const sc = chapterOf(start);
    const ec = chapterOf(end);
    if (r.verse === undefined) {
      // Whole chapter(s): keep it chapter-only when the display chapters line up exactly.
      const wholeStart = verseOf(start) === 1;
      const wholeEnd = verseOf(end) === m.verseCount(r.book, ec);
      if (wholeStart && wholeEnd) {
        return ec === sc ? { book: r.book, chapter: sc } : { book: r.book, chapter: sc, endChapter: ec };
      }
    }
    const out: ReferenceRange = { book: r.book, chapter: sc, verse: verseOf(start) };
    if (end !== start) {
      if (ec !== sc) out.endChapter = ec;
      out.endVerse = verseOf(end);
    }
    return out;
  });
}

/**
 * Display verse id at (or next to) a KJV verse, walking `dir` across verses
 * that have no number of their own. For dir=+1 the first numbered verse, for
 * dir=-1 the last.
 */
function firstDisplay(
  m: VersificationMapper,
  book: number,
  chapter: number,
  verse: number,
  dir: 1 | -1,
  kjvVerseCount: (book: number, chapter: number) => number
): number | null {
  const max = kjvVerseCount(book, chapter);
  for (let v = verse; v >= 1 && v <= Math.max(max, verse); v += dir) {
    const id = vid(book, chapter, v);
    const all = m.kjvToSynodal(id);
    if (all.length === 0) return id; // unmapped: keep the KJV number
    const ids = displayIds(m, id);
    if (ids) return dir === 1 ? ids[0] : ids[ids.length - 1];
  }
  return null;
}

/**
 * KJV location for a chapter picked from a Synodal chapter list: where its
 * first numbered verse is stored. KJV numbering returns `{ chapter, verse: 1 }`.
 */
export function kjvLocationForDisplayChapter(
  book: number,
  displayChapter: number,
  versification: DisplayVersification | undefined
): { chapter: number; verse: number } {
  const m = mapperFor(versification);
  if (!m) return { chapter: displayChapter, verse: 1 };
  const max = m.verseCount(book, displayChapter);
  for (let v = 1; v <= max; v++) {
    const k = m.synodalToKjv(vid(book, displayChapter, v)).find((id) => verseOf(id) !== 0) ?? m.synodalToKjv(vid(book, displayChapter, v))[0];
    if (k !== undefined) return { chapter: chapterOf(k), verse: Math.max(1, verseOf(k)) };
  }
  return { chapter: displayChapter, verse: 1 };
}

/**
 * Chapter numbers to list for a book in this numbering: Synodal chapters that
 * have at least one verse stored in a KJV-id module (so Ps 151 is left out).
 */
export function displayChapterList(book: number, versification: DisplayVersification | undefined, kjvChapterCount: number): number[] {
  const m = mapperFor(versification);
  if (!m) return Array.from({ length: kjvChapterCount }, (_, i) => i + 1);
  const out: number[] = [];
  for (let c = 1; c <= m.chapterCount(book); c++) {
    const max = m.verseCount(book, c);
    for (let v = 1; v <= max; v++) {
      if (m.synodalToKjv(vid(book, c, v)).length) {
        out.push(c);
        break;
      }
    }
  }
  return out;
}

/**
 * Chapter heading text for a KJV chapter in this numbering: "22" for KJV Ps 23,
 * "114-115" for KJV Ps 116. KJV numbering returns the chapter as is.
 */
export function displayChapterHeading(book: number, kjvChapter: number, versification: DisplayVersification | undefined): string {
  const chapters = displayChaptersFor(book, kjvChapter, versification);
  return chapters.length > 1 ? `${chapters[0]}-${chapters[chapters.length - 1]}` : String(chapters[0]);
}

/** The shape {@link remapVersesForDisplay} reads and rewrites. */
export interface NumberedVerse {
  verse_id: number;
  book_number: number;
  chapter: number;
  verse: number;
}

/**
 * The (chapter, verse) a KJV-stored verse carries in this numbering: its first
 * numbered counterpart. A verse with no counterpart, or whose only counterpart
 * is a title, keeps its KJV numbers (a label never hides a verse).
 */
export function displayVerseNumbers(verse: NumberedVerse, versification: DisplayVersification | undefined): { chapter: number; verse: number } {
  const m = mapperFor(versification);
  const ids = m ? displayIds(m, verse.verse_id) : null;
  if (!ids) return { chapter: verse.chapter, verse: verse.verse };
  return { chapter: chapterOf(ids[0]), verse: verseOf(ids[0]) };
}

/**
 * Copies of the verses whose `chapter` / `verse` carry the display numbers, for
 * the copy, print and reference-label code that reads those two fields.
 * `verse_id` is untouched: it stays the KJV id. KJV numbering returns the
 * input array itself.
 */
export function remapVersesForDisplay<T extends NumberedVerse>(verses: readonly T[], versification: DisplayVersification | undefined): T[] {
  if (!mapperFor(versification)) return verses as T[];
  return verses.map((v) => ({ ...v, ...displayVerseNumbers(v, versification) }));
}

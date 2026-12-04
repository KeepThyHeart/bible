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
 * Chapters a KJV chapter shows as, in the order its verses reach them: `[22]`
 * for KJV Ps 23, `[9]` for KJV Ps 10, `[114, 115]` for KJV Ps 116, `[16, 14]`
 * for KJV Rom 16 (16:25-27 are Synodal 14:24-26). The first entry is the
 * chapter the heading names. KJV numbering returns `[chapter]`.
 */
export function displayChaptersFor(book: number, kjvChapter: number, versification: DisplayVersification | undefined): number[] {
  const m = mapperFor(versification);
  if (!m) return [kjvChapter];
  const seen: number[] = [];
  const last = verseCount(book, kjvChapter);
  for (let v = 1; v <= last; v++) {
    const ids = displayIds(m, vid(book, kjvChapter, v));
    if (ids) ids.forEach((id) => seen.includes(chapterOf(id)) || seen.push(chapterOf(id)));
  }
  return seen.length ? seen : [kjvChapter];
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
 * A KJV range whose verses are not in Synodal order (KJV Rom 16 = Synodal
 * 16:1-24 and 14:24-26) becomes several ranges, never a backwards one.
 * `kjvVerseCount(book, chapter)` is needed for whole-chapter ranges.
 */
export function toDisplayRanges(
  ranges: readonly ReferenceRange[],
  versification: DisplayVersification | undefined,
  kjvVerseCount: (book: number, chapter: number) => number = verseCount
): ReferenceRange[] {
  const m = mapperFor(versification);
  if (!m) return ranges.map((r) => ({ ...r }));
  const out: ReferenceRange[] = [];
  for (const r of ranges) {
    if (r.wholeBook) {
      out.push({ ...r });
      continue;
    }
    const endChapter = r.endChapter ?? r.chapter;
    const startVerse = r.verse ?? 1;
    const endVerse = r.verse === undefined && r.endVerse === undefined ? kjvVerseCount(r.book, endChapter) : (r.endVerse ?? r.verse ?? 1);
    // Display ids of every KJV verse in the range, in KJV order.
    const ids: number[] = [];
    for (let c = r.chapter; c <= endChapter; c++) {
      const from = c === r.chapter ? startVerse : 1;
      const to = c === endChapter ? endVerse : kjvVerseCount(r.book, c);
      for (let v = from; v <= to; v++) {
        const id = vid(r.book, c, v);
        if (m.kjvToSynodal(id).length === 0) ids.push(id); // unmapped: keep the KJV number
        else displayIds(m, id)?.forEach((d) => ids.push(d));
      }
    }
    if (!ids.length) {
      // Only titles in the range (Song 1:1): label the chapter it heads.
      out.push({ book: r.book, chapter: displayChaptersFor(r.book, r.chapter, versification)[0] });
      continue;
    }
    // Split where the order goes backwards.
    let runStart = ids[0];
    let runMax = ids[0];
    const runs: [number, number][] = [];
    for (const id of ids.slice(1)) {
      if (id < runMax) {
        runs.push([runStart, runMax]);
        runStart = id;
        runMax = id;
      } else runMax = id;
    }
    runs.push([runStart, runMax]);
    for (const [start, end] of runs) {
      const sc = chapterOf(start);
      const ec = chapterOf(end);
      if (r.verse === undefined && verseOf(start) === 1 && verseOf(end) === m.verseCount(r.book, ec)) {
        out.push(ec === sc ? { book: r.book, chapter: sc } : { book: r.book, chapter: sc, endChapter: ec });
        continue;
      }
      const range: ReferenceRange = { book: r.book, chapter: sc, verse: verseOf(start) };
      if (end !== start) {
        if (ec !== sc) range.endChapter = ec;
        range.endVerse = verseOf(end);
      }
      out.push(range);
    }
  }
  return out;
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
 * "114-115" for KJV Ps 116, "16" for KJV Rom 16. KJV numbering returns the chapter as is.
 */
export function displayChapterHeading(book: number, kjvChapter: number, versification: DisplayVersification | undefined): string {
  const chapters = displayChaptersFor(book, kjvChapter, versification);
  // "114-115" only for consecutive chapters in reading order; otherwise the
  // first chapter, and verses from elsewhere carry "chapter:verse" labels.
  const consecutive = chapters.every((c, i) => i === 0 || c === chapters[i - 1] + 1);
  return chapters.length > 1 && consecutive ? `${chapters[0]}-${chapters[chapters.length - 1]}` : String(chapters[0]);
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

/**
 * Reference labels in the app-wide verse numbering (task 0244, round 2).
 *
 * Everything stored stays KJV; these helpers only build the text a reader sees.
 * The KJV path reproduces the historical "Book c:v-v" / "Book c:v - c:v" output
 * byte for byte. The Synodal path builds the label from EXACT display ranges
 * (core `displayRangesForIds`), so a KJV span that spreads over several Synodal
 * runs (Rom 16:24-27) gives "Book 16:24; 14:24-26", and the string re-parses to
 * the same KJV verses.
 */
import { VerseIdHelper, displayRangesForIds, type DisplayVersification, type ReferenceRange } from '@bible/core';
import { getReferenceNumbering } from '../services/referenceNumbering';
import { displayBookName, displayReferenceBook } from './bookDisplayName';

export interface LabelOptions {
  /** Joins the two ends of a multi-chapter range; KJV history differs per caller. */
  chapterRangeSep?: string;
}

/** Display ranges -> "Book 14:24-26; 16:25". Ranges of one book only. */
export function formatDisplayRanges(ranges: readonly ReferenceRange[], bookName: string, opts: LabelOptions = {}): string {
  const crs = opts.chapterRangeSep ?? '-';
  return ranges
    .map((r) => {
      let s: string;
      if (r.verse === undefined) {
        s = r.endChapter !== undefined && r.endChapter !== r.chapter ? `${r.chapter}-${r.endChapter}` : `${r.chapter}`;
      } else if (r.endChapter !== undefined && r.endChapter !== r.chapter) {
        s = `${r.chapter}:${r.verse}${crs}${r.endChapter}:${r.endVerse ?? r.verse}`;
      } else if (r.endVerse !== undefined && r.endVerse !== r.verse) {
        s = `${r.chapter}:${r.verse}-${r.endVerse}`;
      } else {
        s = `${r.chapter}:${r.verse}`;
      }
      return `${bookName} ${s}`;
    })
    .join('; ');
}

/**
 * Label for a stored KJV verse span in numbering `v` (default: the app's).
 * `endId` of `book:ch:999` means "to the end of the chapter".
 */
export function labelForKjvIds(
  startId: number,
  endId: number | undefined | null,
  bookName: string,
  v: DisplayVersification = getReferenceNumbering(),
  opts: LabelOptions = {},
): string {
  const start = VerseIdHelper.parse(startId);
  const end = endId ? VerseIdHelper.parse(endId) : null;
  bookName = displayBookName(start.bookNumber, bookName);
  if (v !== 'synodal' || (end && end.bookNumber !== start.bookNumber)) {
    if (!end || endId === startId) return `${bookName} ${start.chapter}:${start.verse}`;
    if (end.bookNumber === start.bookNumber && end.chapter === start.chapter) return `${bookName} ${start.chapter}:${start.verse}-${end.verse}`;
    return `${bookName} ${start.chapter}:${start.verse}${opts.chapterRangeSep ?? ' - '}${end.chapter}:${end.verse}`;
  }
  const ranges = displayRangesForIds(startId, endId, v);
  if (ranges.length === 0) return `${bookName} ${start.chapter}:${start.verse}`;
  return formatDisplayRanges(ranges, bookName, { chapterRangeSep: opts.chapterRangeSep ?? ' - ' });
}

export interface BookmarkLabelSource {
  referenceText?: string | null;
  reference_text?: string | null;
  verseIdStart?: number | null;
  verse_id_start?: number | null;
  verseIdEnd?: number | null;
  verse_id_end?: number | null;
}

/**
 * A bookmark's label: the stored `referenceText` (KJV) as is under KJV numbering,
 * otherwise rebuilt from its verse ids in the current numbering. The book name is
 * taken from the stored text (its leading words before the chapter) so the
 * module's own naming survives.
 */
export function bookmarkLabel(item: BookmarkLabelSource, v: DisplayVersification = getReferenceNumbering()): string {
  const stored = item.referenceText ?? item.reference_text ?? '';
  const start = item.verseIdStart ?? item.verse_id_start ?? null;
  const end = item.verseIdEnd ?? item.verse_id_end ?? null;
  if (v !== 'synodal' || !start) return stored;
  const m = /^(.*?)\s+\d+(?::|\s|$)/.exec(stored);
  const book = m ? m[1] : stored;
  if (!book) return stored;
  return labelForKjvIds(start, end ?? undefined, book, v);
}

/**
 * Relabel a "Book c:v" string that came from main (always KJV numbered) in
 * numbering `v`, keeping its book name. KJV numbering returns it unchanged.
 */
export function relabelKjvReference(
  reference: string,
  startId: number | undefined | null,
  endId: number | undefined | null,
  v: DisplayVersification = getReferenceNumbering(),
): string {
  if (!startId) return reference;
  const startBook = VerseIdHelper.parse(startId).bookNumber;
  if (v !== 'synodal') return displayReferenceBook(reference, startBook);
  const m = /^(.*?)\s+\d+(?::|\s|$)/.exec(reference);
  if (!m || !m[1]) return reference;
  return labelForKjvIds(startId, endId ?? undefined, m[1], v);
}

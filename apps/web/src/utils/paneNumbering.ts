/**
 * Display numbering for a Bible pane (SPEC 0244, Part E2) - the one seam the web
 * Bible pane goes through. The twin of desktop's `utils/paneNumbering`.
 *
 * Everything stored, linked and navigated stays on KJV verse ids. A tab whose
 * Bible declares `display_versification: "synodal"` (carried on its `ModuleInfo`
 * from `/api/modules`) shows Synodal chapter and verse numbers instead; this file
 * turns the KJV ids and (chapter, verse) fields components hold into those labels
 * with `@bible/core`'s `DisplayNumbering`. Components never do numbering
 * arithmetic themselves. KJV-numbered Bibles come out unchanged.
 */
import {
  displayChapterHeading,
  displayChapterList,
  displayChaptersFor,
  displayVerseLabel,
  displayVerseNumbers,
  kjvLocationForDisplayChapter,
  remapVersesForDisplay,
  toDisplayRanges,
  VERSE_COUNTS,
  type DisplayVersification,
  type NumberedVerse,
  type ReferenceRange,
} from '@bible/core/browser';

/** Single-chapter books (Jude) are named without a chapter. */
function isSingleChapter(book: number): boolean {
  return VERSE_COUNTS[book]?.length === 1;
}

/** "22" for KJV Ps 23 in a Synodal pane, "114-115" for KJV Ps 116, the chapter itself otherwise. */
export function paneChapterHeading(book: number, kjvChapter: number, v: DisplayVersification): string {
  return displayChapterHeading(book, kjvChapter, v);
}

/** The chapter the heading shows (the first display chapter of a KJV chapter). */
export function paneHeadingChapter(book: number, kjvChapter: number, v: DisplayVersification): number {
  return displayChaptersFor(book, kjvChapter, v)[0];
}

/** "Psalms 22": the passage label for a chapter (heading, toolbar button, tab title). Single-chapter books omit the number. */
export function paneChapterLabel(book: number, kjvChapter: number, v: DisplayVersification, bookName: string): string {
  return isSingleChapter(book) ? bookName : `${bookName} ${paneChapterHeading(book, kjvChapter, v)}`;
}

/** "Psalms 50:3" for stored KJV Ps 51:1 in a Synodal pane; a chapter label when `verse` is empty. */
export function paneRef(book: number, kjvChapter: number, verse: number | null | undefined, v: DisplayVersification, bookName: string): string {
  if (!verse) return paneChapterLabel(book, kjvChapter, v, bookName);
  // A KJV verse that is several Synodal verses (3 John 14 = 14-15) shows as a range.
  const [r] = toDisplayRanges([{ book, chapter: kjvChapter, verse }], v);
  const chapter = r.chapter ?? kjvChapter;
  const shownVerse = r.verse ?? verse;
  let tail = '';
  if (r.endVerse !== undefined && (r.endVerse !== shownVerse || (r.endChapter ?? chapter) !== chapter)) {
    tail = r.endChapter !== undefined && r.endChapter !== chapter ? `-${r.endChapter}:${r.endVerse}` : `-${r.endVerse}`;
  }
  return isSingleChapter(book) ? `${bookName} ${shownVerse}${tail}` : `${bookName} ${chapter}:${shownVerse}${tail}`;
}

/** "Psalms 50:3-4", "Romans 14:24-26" for one display-numbered range (exact, no heading wording). */
export function formatDisplayRange(r: ReferenceRange, bookName: string): string {
  const single = isSingleChapter(r.book);
  const endChapter = r.endChapter ?? r.chapter;
  if (r.verse === undefined) {
    if (single) return bookName;
    return endChapter !== r.chapter ? `${bookName} ${r.chapter}-${endChapter}` : `${bookName} ${r.chapter}`;
  }
  let tail = '';
  if (endChapter !== r.chapter) tail = `-${endChapter}:${r.endVerse ?? r.verse}`;
  else if (r.endVerse !== undefined && r.endVerse !== r.verse) tail = `-${r.endVerse}`;
  return single ? `${bookName} ${r.verse}${tail}` : `${bookName} ${r.chapter}:${r.verse}${tail}`;
}

/** The number printed beside a verse. "" means the verse has no number of its own (a Synodal title): show none, never hide the verse. */
export function paneVerseLabel(verse: NumberedVerse, v: DisplayVersification): string {
  if (v === 'kjv') return String(verse.verse);
  return displayVerseLabel(verse.verse_id, v, paneHeadingChapter(verse.book_number, verse.chapter, v));
}

/** Copies of `verses` whose chapter/verse fields carry the pane's numbers (ids stay KJV); the copy and print input. */
export function paneVerses<T extends NumberedVerse>(verses: readonly T[], v: DisplayVersification): T[] {
  return remapVersesForDisplay(verses, v);
}

/** The (chapter, verse) a stored verse carries in the pane's numbering (for aria labels). */
export function paneVerseNumbers(verse: NumberedVerse, v: DisplayVersification): { chapter: number; verse: number } {
  return displayVerseNumbers(verse, v);
}

/** A reference label for KJV-numbered ranges in the pane's numbering: converts the ranges, then hands them to `format` (the reference engine's). */
export function formatPaneReference(
  ranges: readonly ReferenceRange[],
  v: DisplayVersification,
  format: (ranges: ReferenceRange[]) => string,
): string {
  return format(toDisplayRanges(ranges, v));
}

/** Chapter numbers the book/chapter picker lists for a book in the pane's numbering. */
export function paneChapterList(book: number, v: DisplayVersification): number[] {
  return displayChapterList(book, v, VERSE_COUNTS[book]?.length ?? 1);
}

/** Where a chapter picked from the pane's chapter list is stored in KJV terms. */
export function kjvLocationForPickedChapter(book: number, pickedChapter: number, v: DisplayVersification): { chapter: number; verse: number } {
  return kjvLocationForDisplayChapter(book, pickedChapter, v);
}

/**
 * Display numbering for a Bible pane (SPEC 0244, Part E2) - the one seam the
 * desktop panes go through.
 *
 * Everything stored, linked and navigated stays on KJV verse ids. A pane whose
 * Bible declares `display_versification: "synodal"` shows Synodal chapter and
 * verse numbers instead; this file turns the KJV ids and (chapter, verse)
 * fields the components hold into those labels, using `@bible/core`'s
 * `DisplayNumbering`. Components never do numbering arithmetic themselves.
 *
 * KJV-numbered Bibles go through the same functions and come out unchanged.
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
} from '@bible/core';
import type { Localizer } from '@bible/core';
import type { VerseLabelMode } from '../stores/usePreferencesStore';
import { shortBookName } from './verseLabel';

/** What a Bible module lists about itself (`display_versification` rides along with `getAvailableBibles`). */
export interface NumberingSource {
  abbreviation: string;
  display_versification?: string;
}

/** The numbering of the Bible called `abbreviation`; KJV when unknown or undeclared. */
export function numberingForBible(bibles: readonly NumberingSource[] | undefined, abbreviation: string | undefined): DisplayVersification {
  if (!abbreviation) return 'kjv';
  const bible = bibles?.find((b) => b.abbreviation === abbreviation);
  return bible?.display_versification === 'synodal' ? 'synodal' : 'kjv';
}

/** "22" for KJV Ps 23 in a Synodal pane, "114-115" for KJV Ps 116, the chapter itself otherwise. */
export function paneChapterHeading(book: number, kjvChapter: number, v: DisplayVersification): string {
  return displayChapterHeading(book, kjvChapter, v);
}

/** "Psalms 22": the pane's passage label (tab title, header, toolbar button, announcements). */
export function paneChapterLabel(bookName: string, book: number, kjvChapter: number, v: DisplayVersification): string {
  return `${bookName} ${paneChapterHeading(book, kjvChapter, v)}`;
}

/** The chapter the pane's heading shows (the first display chapter of a KJV chapter). */
export function paneHeadingChapter(book: number, kjvChapter: number, v: DisplayVersification): number {
  return displayChaptersFor(book, kjvChapter, v)[0];
}

/**
 * The text beside a verse: `verseLabelText`'s three modes in the pane's numbering. "" means the verse
 * has no number of its own (its Synodal counterpart is a title); show no number, never hide the verse.
 */
export function paneVerseLabel(
  mode: VerseLabelMode,
  verse: NumberedVerse,
  v: DisplayVersification,
  localizer: Localizer | undefined,
): string {
  if (v === 'kjv') return mode === 'number' ? String(verse.verse) : labelWithChapter(mode, verse.book_number, verse.chapter, String(verse.verse), localizer);
  const heading = paneHeadingChapter(verse.book_number, verse.chapter, v);
  if (mode === 'number') return displayVerseLabel(verse.verse_id, v, heading);
  const n = displayVerseNumbers(verse, v);
  return labelWithChapter(mode, verse.book_number, n.chapter, String(n.verse), localizer);
}

function labelWithChapter(mode: VerseLabelMode, book: number, chapter: number, verse: string, localizer: Localizer | undefined): string {
  if (mode === 'bookChapterVerse') return `${shortBookName(localizer, book)} ${chapter}:${verse}`;
  return `${chapter}:${verse}`;
}

/** The (chapter, verse) a stored verse carries in the pane's numbering (for aria labels and menus). */
export function paneVerseNumbers(verse: NumberedVerse, v: DisplayVersification): { chapter: number; verse: number } {
  return displayVerseNumbers(verse, v);
}

/** Copies of `verses` whose chapter/verse fields carry the pane's numbers (ids stay KJV); the copy, print and menu input. */
export function paneVerses<T extends NumberedVerse>(verses: readonly T[], v: DisplayVersification): T[] {
  return remapVersesForDisplay(verses, v);
}

/**
 * A reference label for KJV-numbered ranges in the pane's numbering: converts the ranges, then hands
 * them to `format` (the reference engine's formatter, as everywhere else).
 */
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

/** Where a chapter picked from the pane's chapter list lives in KJV storage. */
export function kjvLocationForPickedChapter(book: number, pickedChapter: number, v: DisplayVersification): { chapter: number; verse: number } {
  return kjvLocationForDisplayChapter(book, pickedChapter, v);
}

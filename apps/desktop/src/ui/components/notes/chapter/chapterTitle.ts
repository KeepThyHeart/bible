import { referenceEngineFor, toDisplayRanges, type DisplayVersification } from '@bible/core/browser';
import { getLocalizedReferenceParser } from '../../../services/localizedReferenceParser';
import { getReferenceNumbering } from '../../../services/referenceNumbering';
import { i18nService } from '../../../services/I18nService';
import { paneChapterLabel } from '../../../utils/paneNumbering';
import type { ChapterModeNavState } from '../../../stores/notesChapterNavState';

/**
 * "Romans 8" (Synodal UI: "Псалмы 22" for KJV Ps 23): the localized book name and the chapter heading in the
 * app's numbering, used for window titles and subtitles. A heading label only: it is NOT safe to re-parse
 * (KJV Ps 9 heads as "9" but Synodal 9 is KJV 9 + 10); use {@link chapterCompileReference} for that.
 */
export function chapterTitle(s: Pick<ChapterModeNavState, 'book' | 'chapter'>, v: DisplayVersification = getReferenceNumbering()): string {
  return paneChapterLabel(getLocalizedReferenceParser().getBookName(s.book), s.book, s.chapter, v);
}

/**
 * The reference text for a KJV chapter that the compile dialog re-parses back to exactly that chapter:
 * the reference engine's format of the exact display ranges (KJV Rom 16 in Synodal is "...16:1-24; 14:24-26").
 * KJV numbering is the plain "<Book> <chapter>".
 */
export function chapterCompileReference(
  book: number,
  kjvChapter: number,
  v: DisplayVersification = getReferenceNumbering(),
  bookLabel?: string,
): string {
  if (v === 'kjv') return `${bookLabel ?? getLocalizedReferenceParser().getBookName(book)} ${kjvChapter}`;
  const engine = referenceEngineFor(i18nService.currentLocale);
  return toDisplayRanges([{ book, chapter: kjvChapter }], v).map(r => engine.format(r)).join('; ');
}

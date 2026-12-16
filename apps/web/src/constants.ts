import { LONG_NAMES, ENGLISH_BOOK_NAMES, MAX_CHAPTERS } from '@bible/core/browser';
import { getLocalizer } from '@bible/core/browser';
import type { Localizer } from '@bible/core/browser';
import { getLocalizedBookName } from './utils/bookNames';
import { toDisplayRanges, type DisplayVersification } from '@bible/core/browser';
import { getReferenceNumbering } from './utils/referenceNumbering';
import { paneChapterLabel, paneRef } from './utils/paneNumbering';
import { notifyExtraReferenceLocalesChanged } from './referenceLocaleSignal';

/**
 * English book names — kept as a fallback for server-side / non-UI contexts
 * where i18n may not be initialized.
 * @deprecated For UI display, use `t(String(bookNumber), { ns: 'books' })` (React)
 *   or `getLocalizedBookName(bookNumber)` (non-React).
 */
export const BOOK_NAMES: Record<number, string> = LONG_NAMES;

/**
 * Alternate book names/abbreviations mapped to their book number, for
 * reference parsing and book filtering. Sourced from '@bible/core', which
 * holds the repo-wide alias table; this file used to keep a 52-entry subset.
 *
 * Always English. For a UI-locale-aware alias table, use
 * {@link localizedBookAliases} instead — this is its fallback.
 */
export const BOOK_ALIASES: Record<string, number> = Object.fromEntries(ENGLISH_BOOK_NAMES);

/**
 * Locale-aware parsing aliases: the active locale's own book-name/abbreviation
 * table (`Localizer.referenceParserConfig.bookNames`), merged over
 * {@link BOOK_ALIASES} so English input keeps parsing even in a non-English UI
 * locale — matching desktop's `constants/bibleBooks.ts`. Falls back to
 * `BOOK_ALIASES` alone for a locale with no drafted book-name table yet.
 */
export function localizedBookAliases(localizer: Localizer): Record<string, number> {
  const own = localizer.referenceParserConfig?.bookNames;
  // Installed Bibles' languages (task 0244): below English and the UI language,
  // so a typed "Ин 3:16" parses in an English UI with a Russian Bible installed.
  const extras: Record<string, number> = {};
  for (const tag of extraReferenceLocales) {
    const names = getLocalizer(tag).referenceParserConfig?.bookNames;
    if (names) Object.assign(extras, Object.fromEntries(names));
  }
  if (!own && !Object.keys(extras).length) return BOOK_ALIASES;
  return { ...extras, ...BOOK_ALIASES, ...(own ? Object.fromEntries(own) : {}) };
}

let extraReferenceLocales: readonly string[] = [];

/**
 * Also accept book names in these languages (the installed Bibles'
 * `language_code`s), after the UI language and English. Mirrors desktop's
 * `setExtraReferenceLocales`; the data itself loads via `loadInstalledReferenceLocales`.
 */
export function setExtraReferenceLocales(tags: readonly (string | null | undefined)[]): void {
  const next = [...new Set(tags.filter((t): t is string => !!t && t !== 'en'))].sort();
  if (next.length === extraReferenceLocales.length && next.every((t, i) => t === extraReferenceLocales[i])) return;
  extraReferenceLocales = next;
  notifyExtraReferenceLocalesChanged();
}

/** Chapter count per book: one table in core, re-exported here so existing imports (and test mocks of this module) keep working. */
export { MAX_CHAPTERS };

/** Whether a book has only one chapter (Obadiah, Philemon, 2 John, 3 John, Jude) */
export function isSingleChapterBook(bookNumber: number): boolean {
  return MAX_CHAPTERS[bookNumber] === 1;
}

/**
 * Format a passage reference, omitting the chapter for single-chapter books.
 * Examples:
 *   formatPassageRef(43, 3)       → "John 3"
 *   formatPassageRef(43, 3, 16)   → "John 3:16"
 *   formatPassageRef(65, 1)       → "Jude"
 *   formatPassageRef(65, 1, 3)    → "Jude 3"
 */
export function formatPassageRef(
  bookNumber: number,
  chapter: number,
  verse?: number | null,
  bookName?: string,
  numbering: DisplayVersification = getReferenceNumbering(),
): string {
  const name = bookName ?? getLocalizedBookName(bookNumber);
  // The values are stored KJV numbers; the label shows the app's numbering (Synodal for a Russian UI).
  if (numbering !== 'kjv') {
    if (!verse) return paneChapterLabel(bookNumber, chapter, numbering, name);
    // A title-only verse has no display verse: label the chapter alone rather than mix numberings.
    const [shown] = toDisplayRanges([{ book: bookNumber, chapter, verse }], numbering);
    return shown.verse === undefined ? paneChapterLabel(bookNumber, shown.chapter ?? chapter, 'kjv', name) : paneRef(bookNumber, chapter, verse, numbering, name);
  }
  const single = isSingleChapterBook(bookNumber);
  if (verse) {
    return single ? `${name} ${verse}` : `${name} ${chapter}:${verse}`;
  }
  return single ? name : `${name} ${chapter}`;
}

export { extraReferenceLocalesVersion, onExtraReferenceLocalesChanged } from './referenceLocaleSignal';

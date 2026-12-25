/**
 * Book names for display, straight from per-language locale data (task 0262).
 *
 * Every UI surface that prints "<book> <chapter>:<verse>" takes its book name
 * from here when the reader's UI language is not English, so adding a language
 * is a data file (`locales/<tag>.json`), never a code change. English and
 * languages whose data has not loaded return `undefined`: the caller keeps the
 * name it already had (the module's own, or English).
 */
import { getMergedReferenceLocale, loadedReferenceLocaleFor } from './registry';
import type { BookNameStyle } from './types';

/** Is this a UI language with no locale data of its own (English, pseudo-locales)? */
function isEnglishLike(tag: string): boolean {
  const lang = tag.toLowerCase().split(/[-_]/)[0];
  return lang === '' || lang === 'en' || lang.startsWith('xx');
}

/**
 * The book's name in `uiLocale` ("उत्पत्ति" for book 1 in `hi`), or `undefined`
 * for English, an unknown language, or data that has not loaded yet.
 */
export function localizedBookName(uiLocale: string | undefined, book: number, style: BookNameStyle = 'long'): string | undefined {
  if (!uiLocale || isEnglishLike(uiLocale)) return undefined;
  const dataTag = loadedReferenceLocaleFor(uiLocale);
  if (!dataTag || dataTag === 'en') return undefined;
  const b = getMergedReferenceLocale(dataTag)?.books?.[String(book)];
  if (!b?.long) return undefined;
  if (style === 'short') return b.short ?? b.medium ?? b.long;
  if (style === 'medium') return b.medium ?? b.long;
  return b.long;
}

/**
 * `reference` ("Genesis 1:16", "1 John 3:2") with its leading book name swapped
 * for the one in `uiLocale`. Unchanged when there is nothing to swap in.
 */
export function relocalizeReferenceBook(reference: string, book: number, uiLocale: string | undefined): string {
  const name = localizedBookName(uiLocale, book);
  if (!name) return reference;
  const m = /^(.*?)\s+\d/.exec(reference);
  if (!m || !m[1]) return reference;
  return name + reference.slice(m[1].length);
}

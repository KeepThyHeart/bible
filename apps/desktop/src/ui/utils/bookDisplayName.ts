/**
 * The one place a book name is chosen for display (task 0262).
 *
 * A reference label ("John 3", "Genesis 1:16") is built from a book name and
 * numbers. The numbers are the same everywhere; the name comes from here:
 * the UI language's own name when its locale data is loaded (per-language data
 * files in core's `Reference/locales`, so a new language needs only data), else
 * the name the caller already holds (the module's own, usually English).
 *
 * Never use this for names that are file or folder keys (notes folders): those
 * must stay stable across UI languages.
 */
import { useSyncExternalStore } from 'react';
import { localizedBookName, relocalizeReferenceBook, getBookName, onReferenceLocalesChanged, referenceLocalesVersion } from '@bible/core';
import { i18nService } from '../services/I18nService';

/** Display name of `book`: the UI language's name, else `fallback`, else English. */
export function displayBookName(book: number, fallback?: string, uiLocale: string = i18nService.currentLocale): string {
  return localizedBookName(uiLocale, book) ?? (fallback && fallback !== 'Unknown' ? fallback : getBookName(book));
}

/** `reference` ("Genesis 1:16") with its leading book name shown in the UI language. */
export function displayReferenceBook(reference: string, book: number, uiLocale: string = i18nService.currentLocale): string {
  return relocalizeReferenceBook(reference, book, uiLocale);
}

/**
 * Re-render trigger for components that print book names: changes when the UI
 * language changes and when reference locale data finishes loading (it loads
 * after the language switch). Use the returned value as an effect dependency.
 */
export function useBookNamesVersion(): string {
  return useSyncExternalStore(
    (onChange) => {
      const offData = onReferenceLocalesChanged(onChange);
      const offLocale = i18nService.onDidChangeLocale(() => onChange());
      return () => {
        offData();
        offLocale.dispose();
      };
    },
    () => `${i18nService.currentLocale}:${referenceLocalesVersion()}`,
  );
}

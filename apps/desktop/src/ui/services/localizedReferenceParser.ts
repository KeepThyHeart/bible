import { ReferenceParser, getLocalizer, loadReferenceLocales, referenceLocalesVersion } from '@bible/core';
import { i18nService } from './I18nService';
import type { LocaleCode } from './II18nService';

const cache = new Map<string, { version: number; parser: ReferenceParser }>();
let extraLocales: string[] = [];

/**
 * Also accept references in these languages (the installed Bibles'), after
 * the UI language and before English. Loads their data on demand.
 */
export function setExtraReferenceLocales(tags: readonly string[]): void {
  const next = [...new Set(tags.filter(Boolean))].sort();
  if (next.join() === extraLocales.join()) return;
  extraLocales = next;
  cache.clear();
  void ensureReferenceLocales(next);
}

/**
 * Load the reference-engine data (book names, separators, digits) for the UI
 * language. Locale data is loaded on demand (task 0077): only English and
 * OSIS ids are always in memory. Called at startup and on every locale
 * change; extra languages (installed Bibles) go through the same call.
 */
export function ensureReferenceLocales(tags: readonly string[] = [i18nService.currentLocale]): Promise<string[]> {
  return loadReferenceLocales(tags);
}

void ensureReferenceLocales();
i18nService.onDidChangeLocale((tag) => void ensureReferenceLocales([tag]));

/**
 * A `ReferenceParser` for the active UI locale: that language's names (once
 * its data has loaded) plus English, which is always accepted. Cached per
 * locale tag until more locale data loads.
 *
 * For non-React module-level code (services, stores) that has no `useI18n()`
 * hook context. Call this fresh each time you need a parser rather than
 * caching the *result* at module scope - the active locale can change while
 * the app is running.
 */
export function getLocalizedReferenceParser(tag: LocaleCode = i18nService.currentLocale): ReferenceParser {
  const version = referenceLocalesVersion();
  const hit = cache.get(tag);
  if (hit && hit.version === version) return hit.parser;
  const config = getLocalizer(tag).referenceParserConfig;
  const parser = new ReferenceParser(extraLocales.length ? { ...config, extraLocales } : config);
  cache.set(tag, { version, parser });
  return parser;
}

const SPACED_VERSE = /^(\d?\s*\p{L}[\p{L}. ]*?)\s*(\d{1,3})[\s.]+(\d{1,3})(\s*[-–].*)?$/u;

/**
 * Rewrites "john 3 16", "Romans 8.28" and "1 cor 13 4-7" as "john 3:16",
 * "Romans 8:28" and "1 cor 13:4-7" when the leading words name a book.
 * Anything else (a plain word search such as "faith 3 4", or text that is
 * already written with a colon) comes back unchanged.
 */
export function normalizeSpacedReference(input: string): string {
  const text = input.trim();
  const m = SPACED_VERSE.exec(text);
  if (!m) return input;
  const bookText = m[1]!.trim();
  const hit = getLocalizedReferenceParser().getBookNumberFuzzy(bookText);
  if (!hit || hit.fuzzy) return input;
  return `${bookText} ${m[2]}:${m[3]}${m[4] ?? ''}`;
}

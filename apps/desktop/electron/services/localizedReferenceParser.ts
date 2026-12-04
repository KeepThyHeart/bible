import { ReferenceParser, getLocalizer, loadReferenceLocales, referenceLocalesVersion } from '@bible/core';
import { getMainLocale } from './MainI18n';

const cache = new Map<string, { version: number; parser: ReferenceParser }>();
let extraLocales: string[] = [];

/**
 * Also accept references in these languages (the installed Bibles'), after
 * the UI language and before English. Loads their data on demand. Data tags or
 * BCP 47 tags (`pt` resolves to `pt-BR`); empty and unknown ones are skipped.
 * Called whenever the installed Bible list is read or changes.
 */
export function setExtraReferenceLocales(tags: readonly string[]): void {
  const next = [...new Set(tags.filter(Boolean))].sort();
  if (next.join() === extraLocales.join()) return;
  extraLocales = next;
  cache.clear();
  void ensureReferenceLocales(next);
}

/**
 * Load the reference-engine data for these locales (default: the UI locale
 * the renderer reported). Locale data loads on demand (task 0077).
 */
export function ensureReferenceLocales(tags: readonly string[] = [getMainLocale()]): Promise<string[]> {
  return loadReferenceLocales(tags);
}

/**
 * A `ReferenceParser` for a locale (default: the active UI locale): that
 * language's names, once its data has loaded, plus English. Cached per tag
 * until more locale data loads (or the extra languages change). A tag whose data is not loaded yet parses
 * English now and starts loading, so the next call has it.
 *
 * For Electron main-process code that has no renderer `useI18n()` hook
 * context. Call this fresh each time you need a parser rather than caching
 * the *result* at module scope - the active locale (reported by the
 * renderer via `setMainLocale`) can change while the app is running.
 */
export function getLocalizedReferenceParser(tag: string = getMainLocale()): ReferenceParser {
  const version = referenceLocalesVersion();
  const hit = cache.get(tag);
  if (hit && hit.version === version) return hit.parser;
  const config = getLocalizer(tag).referenceParserConfig;
  if (!config && !tag.toLowerCase().startsWith('en')) void ensureReferenceLocales([tag]);
  const parser = new ReferenceParser(extraLocales.length ? { ...config, extraLocales } : config);
  cache.set(tag, { version, parser });
  return parser;
}

import {
  ReferenceParser,
  fromDisplayRanges,
  getLocalizer,
  loadReferenceLocales,
  referenceLocalesVersion,
  type IReferenceParser,
  type ParsedReference,
  type ReferenceRange,
} from '@bible/core';
import { getMainLocale } from './MainI18n';
import { getMainReferenceNumbering } from './mainReferenceNumbering';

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

/**
 * Re-expresses a parse result typed in Synodal numbering as the KJV reference
 * it names (first run when it splits, e.g. Rom 14 = KJV Rom 14 + 16:25-27). A
 * reference with no KJV counterpart (Ps 151) becomes invalid. Whole-book and
 * invalid results pass through.
 *
 * Known limitation: `VerseReferenceIndexingService` takes one reference per
 * matched text, so only the FIRST run is indexed. "Рим 14:20-26" links KJV
 * 14:20-23 and misses 16:25-27. Emitting every run would need the indexer to
 * accept several refs per match (packages/core, out of scope here).
 */
function toKjvParsed<T extends ParsedReference>(p: T): T {
  if (!p.isValid || !p.book || !p.chapter || p.wholeBook) return p;
  const range: ReferenceRange = { book: p.book, chapter: p.chapter };
  if (p.verse !== undefined) range.verse = p.verse;
  if (p.endChapter !== undefined) range.endChapter = p.endChapter;
  if (p.endVerse !== undefined) range.endVerse = p.endVerse;
  // Legacy shape: "3-5" arrives as chapter 3 + endVerse 5 (no verse) and means verses 1-5.
  if (p.verse === undefined && p.endVerse !== undefined && p.endChapter === undefined) range.verse = 1;
  const [run] = fromDisplayRanges([range], 'synodal');
  if (!run) return { ...p, isValid: false };
  const { verse: _v, endChapter: _ec, endVerse: _ev, ...rest } = p;
  void _v; void _ec; void _ev;
  return {
    ...rest,
    chapter: run.chapter,
    ...(run.verse !== undefined ? { verse: run.verse } : {}),
    ...(run.endChapter !== undefined ? { endChapter: run.endChapter } : {}),
    ...(run.endVerse !== undefined ? { endVerse: run.endVerse } : {}),
  } as T;
}

/**
 * The parser for indexing note prose into `content_verse_link`. Stored link ids
 * are KJV, but in a Synodal UI the prose says "Рим 14:24" in Synodal numbers, so
 * parse results are converted to KJV there. With KJV numbering this is the plain
 * localized parser, unchanged.
 */
export function getIndexingReferenceParser(): IReferenceParser {
  const base = getLocalizedReferenceParser();
  if (getMainReferenceNumbering() !== 'synodal') return base;
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === 'parse') return (...args: Parameters<IReferenceParser['parse']>) => toKjvParsed(target.parse(...args));
      if (prop === 'scanText') return (text: string) => target.scanText(text).map((m) => toKjvParsed(m)).filter((m) => m.isValid);
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

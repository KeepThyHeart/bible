/**
 * The Reading plans translator on the web (lazy chunk). The strings are one flat ICU catalog per locale, shared with
 * the desktop app (`apps/desktop/locales/<locale>/readingPlans.json`): the web reads the same files instead of keeping a
 * copy, so both apps say the same thing. English is the base: a missing key or a failed load falls back to it.
 */
import { formatMessage } from '@bible/memory/messages';

export type Catalog = Record<string, string>;
export type RpT = (key: string, params?: Record<string, string | number>) => string;

/** Lazy per-locale catalogs (the pseudo locales are not bundled). */
const CATALOGS = import.meta.glob<{ default: Catalog }>([
  '../../../../desktop/locales/*/readingPlans.json',
  '!../../../../desktop/locales/xx-*/readingPlans.json',
]);

const pathOf = (locale: string) => `../../../../desktop/locales/${locale}/readingPlans.json`;

function catalogPath(locale: string): string | undefined {
  if (pathOf(locale) in CATALOGS) return pathOf(locale);
  const base = locale.split('-')[0];
  return Object.keys(CATALOGS).find((p) => p.split('/').at(-2)?.split('-')[0] === base);
}

/** A translator over loaded catalogs: the locale's text, else English, else the key itself. */
export function translatorFor(catalog: Catalog, english: Catalog, locale: string): RpT {
  return (key, params) => {
    const text = catalog[key] || english[key];
    return typeof text === 'string' && text !== '' ? formatMessage(text, params ?? {}, locale) : key;
  };
}

async function load(path: string | undefined): Promise<Catalog> {
  if (!path) return {};
  try {
    return (await CATALOGS[path]()).default ?? {};
  } catch (e) {
    console.warn('[reading-plans] could not load translations:', e);
    return {};
  }
}

/** Loads the English base and the catalog for `locale`. Never rejects. */
export async function loadRpTranslator(locale: string): Promise<RpT> {
  const english = await load(pathOf('en'));
  const base = locale.startsWith('en') ? {} : await load(catalogPath(locale));
  return translatorFor(base, english, locale || 'en');
}

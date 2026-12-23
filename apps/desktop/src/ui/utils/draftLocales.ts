/**
 * Which UI locales may actually be used, as opposed to merely loaded.
 *
 * A built-in catalog at `locale.status: draft` is withheld: it is neither
 * offered in the pickers (`selectableLocales()`) nor restored from a saved
 * choice (`restorePersistedLocale()`), so a user who picked it in an earlier
 * release, when it was still `beta`, is back in English (and LTR). The saved
 * choice itself is left alone, so it comes back once the language is promoted
 * again in its `meta.json`.
 *
 * Testers (and the RTL end-to-end tests) can opt in with
 * `localStorage['bible.allowDraftLocales'] = '1'` - the same key as web.
 */
import type { LocaleMetadata } from '../services/II18nService';

/** Set to '1' to let the app open in a built-in `draft` language. */
export const ALLOW_DRAFT_LOCALES_KEY = 'bible.allowDraftLocales';

/**
 * Locale codes whose catalogs ship inside the app bundle
 * (`apps/desktop/locales/`).
 *
 * This exists only to tell an app-supplied catalog apart from one a user
 * dropped into `<userData>/locales/`: `LocaleMetadata` carries no provenance
 * field, and the IPC bridge deliberately merges both sources into one list.
 *
 * Keep in step with the folder listing when a catalog is added or removed. A
 * code missing from this list is simply treated as user-supplied and shown,
 * which is the safe direction to fail: it can never hide a language a user
 * installed themselves.
 */
export const BUILT_IN_LOCALES: readonly string[] = [
  'ar', 'en', 'es', 'fa-IR', 'he-IL', 'hi', 'pt-BR', 'ru', 'xx-pseudo', 'xx-rtl', 'zh-Hans',
];

/** Whether a tester opted in to built-in `draft` languages. Never throws. */
export function draftLocalesAllowed(): boolean {
  try {
    return window.localStorage.getItem(ALLOW_DRAFT_LOCALES_KEY) === '1';
  } catch {
    return false;
  }
}

/** A built-in catalog that is still a draft: not offered, not restored. */
export function isWithheldDraft(info: Pick<LocaleMetadata, 'code' | 'status'>): boolean {
  return BUILT_IN_LOCALES.includes(info.code) && info.status === 'draft';
}

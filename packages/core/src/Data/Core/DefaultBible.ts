/**
 * UI-language-aware default Bible, shared by both apps.
 *
 * When the UI is in one of the wave-1 languages (Spanish, Brazilian
 * Portuguese, Russian, Simplified Chinese, and Hindi, task 0262: IRV-HI, module `bible_irv_hi`) and the reader has a Bible in that
 * content language installed, the app's *default* Bible - the one a fresh
 * session, an empty pane, the verse of the day and a copy with no Bible tab
 * behind it fall back to - is that Bible instead of KJV.
 *
 * This is deliberately only a default. Each app's own rule puts the reader's
 * explicit choice first (the translation already on screen, a restored tab, a
 * Bible named in the request) and only then asks this helper, so it never
 * overrides a Bible the reader picked. Content language codes follow
 * `module_info.language_code`: `es`, `pt`, `ru`, `zh-Hans` (Portuguese content
 * is `pt`, not `pt-BR`, so a `pt-BR` UI matches by primary subtag).
 */

/** The content languages that get a UI-language default. English keeps KJV. */
export type DefaultBibleLanguage = 'es' | 'hi' | 'pt' | 'ru' | 'zh-Hans';

/** Traditional-script regions: a `zh-TW` UI must not be given a Simplified Bible. */
const TRADITIONAL_CHINESE = /^zh[-_](hant|tw|hk|mo)\b/i;

/**
 * The content language whose Bible suits a UI locale, or `undefined` when the
 * UI language has no default of its own (English, Arabic, ...).
 */
export function contentLanguageForUi(uiLocale: string | null | undefined): DefaultBibleLanguage | undefined {
  if (!uiLocale) return undefined;
  const primary = uiLocale.toLowerCase().split(/[-_]/)[0];
  switch (primary) {
    case 'es':
      return 'es';
    case 'hi':
      return 'hi';
    case 'pt':
      return 'pt';
    case 'ru':
      return 'ru';
    case 'zh':
      return TRADITIONAL_CHINESE.test(uiLocale) ? undefined : 'zh-Hans';
    default:
      return undefined;
  }
}

/** Whether a module's `language_code` is `language` (by primary subtag; `zh` only when Simplified). */
export function moduleLanguageMatches(languageCode: string | null | undefined, language: DefaultBibleLanguage): boolean {
  if (!languageCode) return false;
  if (language === 'zh-Hans') return contentLanguageForUi(languageCode) === 'zh-Hans';
  return languageCode.toLowerCase().split(/[-_]/)[0] === language;
}

/** The fields the choice reads, so metadata rows and store rows both fit. */
export interface LanguageBibleCandidate {
  abbreviation: string;
  language_code?: string | null;
}

/**
 * The first installed Bible in the content language of `uiLocale`, in the
 * order given (the order the app lists them), or `undefined` when the UI
 * language has no default or no such Bible is installed.
 */
export function pickBibleForUiLanguage(
  installed: readonly LanguageBibleCandidate[],
  uiLocale: string | null | undefined,
): string | undefined {
  const language = contentLanguageForUi(uiLocale);
  if (!language) return undefined;
  return installed.find((b) => moduleLanguageMatches(b.language_code, language))?.abbreviation;
}

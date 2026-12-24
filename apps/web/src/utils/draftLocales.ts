/** Set to '1' to let a production build open in a `draft` language (used by the RTL end-to-end tests). */
export const ALLOW_DRAFT_LOCALES_KEY = 'bible.allowDraftLocales';

/**
 * Whether a language still at `locale.status: draft` may be used when the saved choice or the browser asks for it.
 * Development builds always may; production falls back to English.
 */
export function draftLocalesAllowed(): boolean {
  if (import.meta.env.DEV) return true;
  try {
    return localStorage.getItem(ALLOW_DRAFT_LOCALES_KEY) === '1';
  } catch {
    return false;
  }
}

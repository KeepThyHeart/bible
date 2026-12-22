/**
 * Language names for the Module Manager, shown in the UI language
 * (`Intl.DisplayNames`), so a Russian user sees "английский" rather than "EN".
 */

const displayNamesCache = new Map<string, Intl.DisplayNames | null>();

function displayNamesFor(uiLocale: string): Intl.DisplayNames | null {
  if (displayNamesCache.has(uiLocale)) return displayNamesCache.get(uiLocale) ?? null;
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([uiLocale], { type: 'language', fallback: 'code' });
  } catch {
    names = null; // Unsupported locale tag or no Intl.DisplayNames: fall back to the code.
  }
  displayNamesCache.set(uiLocale, names);
  return names;
}

/**
 * The name of the language `code` (a module's `language_code`, e.g. `pt`,
 * `zh-Hans`) in `uiLocale`. Falls back to the upper-cased code when the code is
 * not a valid tag or the runtime cannot name it.
 */
export function languageDisplayName(code: string, uiLocale: string): string {
  if (!code) return '';
  try {
    const name = displayNamesFor(uiLocale)?.of(code);
    if (name && name !== code) return name;
  } catch {
    // Malformed tag from a catalog: show it as the code.
  }
  return code.toUpperCase();
}

/** Distinct non-empty language codes of `rows`, sorted by their name in `uiLocale`. */
export function distinctLanguages(
  rows: ReadonlyArray<{ language_code: string }>,
  uiLocale: string
): Array<{ code: string; name: string }> {
  const codes = new Set<string>();
  for (const row of rows) if (row.language_code) codes.add(row.language_code);
  const collator = new Intl.Collator([uiLocale]);
  return [...codes]
    .map((code) => ({ code, name: languageDisplayName(code, uiLocale) }))
    .sort((a, b) => collator.compare(a.name, b.name));
}

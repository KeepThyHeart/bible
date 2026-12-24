/**
 * How the reader shows words the translators supplied (the `supplied` span, KJV italics).
 *
 * The apps publish the choice as `data-supplied-words` on the document's root element,
 * so every view, popup and pop-out window follows it from the stylesheet alone.
 */
export const SUPPLIED_WORDS_STYLES = ['italic', 'plain'] as const;
export type SuppliedWordsStyle = (typeof SUPPLIED_WORDS_STYLES)[number];
export const DEFAULT_SUPPLIED_WORDS_STYLE: SuppliedWordsStyle = 'italic';

/** A stored value, or `fallback` when it is missing or not one of the choices. */
export function parseSuppliedWordsStyle(value: unknown, fallback: SuppliedWordsStyle = DEFAULT_SUPPLIED_WORDS_STYLE): SuppliedWordsStyle {
  return SUPPLIED_WORDS_STYLES.find((s) => s === value) ?? fallback;
}

export const SUPPLIED_WORDS_ATTRIBUTE = 'data-supplied-words';

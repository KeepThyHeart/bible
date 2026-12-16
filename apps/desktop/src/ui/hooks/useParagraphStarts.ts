import React from 'react';
import { resolveParagraphStarts, type ParagraphVerse } from '@bible/core/browser';

/**
 * The ids of the verses that start a paragraph: the translation's own markers,
 * with the shared version-independent set filling chapters it leaves unmarked.
 *
 * Views read paragraph starts from here instead of `verse.is_paragraph_start`,
 * so the KJV's epistles and the ASV (which has no markers at all) are not one
 * unbroken block.
 */
export function useParagraphStarts(verses: readonly ParagraphVerse[]): Set<number> {
  return React.useMemo(() => resolveParagraphStarts(verses), [verses]);
}

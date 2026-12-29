/**
 * Commentary Link Processor (desktop UI wrapper)
 *
 * Thin wrapper around @bible/core's CommentaryLinkProcessor that manages
 * global context state (setContextBook/getContextBook) and maps to the
 * core's context-parameter API.
 */

import { usePreferencesStore } from '../stores/usePreferencesStore';
import {
  processCommentaryLinks as coreProcessLinks,
  reprocessCommentaryLinks as coreReprocessLinks,
  LinkProcessorContext
} from '@bible/core';

// Context for auto-linking chapter:verse references without book prefix
let contextBookNumber: number | null = null;

/**
 * Set the context book for processing links.
 * When set, chapter:verse references without a book prefix will use this book.
 */
export function setContextBook(bookNumber: number | null): void {
  contextBookNumber = bookNumber;
}

/**
 * Get the current context book number.
 */
export function getContextBook(): number | null {
  return contextBookNumber;
}

export interface LinkOptions {
  /** Link Roman-numeral chapters ("Luke xviii. 11"). Default: the user's setting (Preferences > General). */
  roman?: boolean;
}

function buildContext(contextBook?: number, options?: LinkOptions): LinkProcessorContext {
  const bookNumber = contextBook ?? contextBookNumber ?? 0;
  const roman = options?.roman ?? usePreferencesStore.getState().linkRomanNumeralRefs; // allow-getstate: read once per render of a text, not a subscription
  return { bookNumber, chapter: 1, matchBareChapterVerse: bookNumber > 0, romanNumerals: roman, chapterRefsUseContextBook: bookNumber > 0 };
}

/**
 * Process commentary content to add clickable verse links.
 */
export function processCommentaryLinks(content: string, contextBook?: number, options?: LinkOptions): string {
  if (!content) return content;
  return coreProcessLinks(content, buildContext(contextBook, options));
}

/**
 * Remove existing links from commentary content and re-process.
 */
export function reprocessCommentaryLinks(content: string, contextBook?: number, options?: LinkOptions): string {
  if (!content) return content;
  return coreReprocessLinks(content, buildContext(contextBook, options));
}

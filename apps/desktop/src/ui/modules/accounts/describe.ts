/** Readable summaries for the records in Recently deleted and Activity: verse ids become references in the app's book names. */
import { Sync, formatVerseIdRange, getBookName } from '@bible/core/browser';
import { getBookNameFromCache } from '../../utils/verseReference';

const bookName = (n: number): string => {
  const cached = getBookNameFromCache(n);
  return cached && cached !== 'Unknown' ? cached : getBookName(n);
};

/** The summary with verse ids written as references ("Genesis 1:3-5"); the type label when the record has none. */
export function describeSummary(summary: string, typeLabel: string): string {
  const text = Sync.expandVerseTokens(summary, (a, b) => formatVerseIdRange(a, b, bookName));
  return text === '' ? typeLabel : text;
}

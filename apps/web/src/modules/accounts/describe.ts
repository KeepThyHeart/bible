/** Human labels and readable summaries for the records in Recently deleted and Activity (0235 polish). */
import { Sync } from '@bible/core/browser';
import { formatVerseRange } from '../../utils/verseId';

type Translate = (key: string) => string;

/** The localized type label ("Note", "Verse link"); an unknown type reads "Item". */
export function recordTypeLabel(type: string, t: Translate): string {
  const key = `accounts.type.${type.replace(/\./g, '_')}`;
  const v = t(key);
  return v === key || v === '' ? t('accounts.type.other') : v;
}

/** The summary with verse ids written as references ("Genesis 1:3-5"); the type label when the record has none. */
export function describeSummary(summary: string, typeLabel: string): string {
  const text = Sync.expandVerseTokens(summary, (a, b) => formatVerseRange(a, b));
  return text === '' ? typeLabel : text;
}

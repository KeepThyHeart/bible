import { describe, expect, it } from 'vitest';
import { Sync } from '@bible/core/browser';
import { describeSummary, recordTypeLabel } from './describe';

const t = (k: string): string => (k === 'accounts.type.user_note' ? 'Note' : k === 'accounts.type.other' ? 'Item' : k);

describe('record labels and summaries', () => {
  it('labels known types and falls back to Item', () => {
    expect(recordTypeLabel('user_note', t)).toBe('Note');
    expect(recordTypeLabel('from_the_future', t)).toBe('Item');
  });

  it('writes verse ids as references and uses the label when there is no summary', () => {
    expect(describeSummary(Sync.summarize('verse_link', { verse_id_start: 1001003 }), 'Verse link')).toBe('Genesis 1:3');
    expect(describeSummary(Sync.summarize('verse_link', { verse_id_start: 1001003, verse_id_end: 1001005 }), 'Verse link')).toBe('Genesis 1:3-5');
    expect(describeSummary('', 'Verse link')).toBe('Verse link');
    expect(describeSummary('Firmament', 'Note')).toBe('Firmament');
  });
});

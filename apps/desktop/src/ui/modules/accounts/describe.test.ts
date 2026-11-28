import { describe, expect, it } from 'vitest';
import { Sync } from '@bible/core/browser';
import { describeSummary } from './describe';

describe('describeSummary', () => {
  it('writes verse ids as references, and falls back to the type label', () => {
    expect(describeSummary(Sync.summarize('verse_link', { verse_id_start: 1001003 }), 'Verse link')).toBe('Genesis 1:3');
    expect(describeSummary(Sync.summarize('verse_link', { verse_id_start: 1001003, verse_id_end: 1001005 }), 'Verse link')).toBe('Genesis 1:3-5');
    expect(describeSummary('', 'Verse link')).toBe('Verse link');
    expect(describeSummary('Firmament', 'Note')).toBe('Firmament');
  });
});

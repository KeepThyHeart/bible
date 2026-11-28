import { describe, expect, it } from 'vitest';
import { expandVerseTokens, summarize } from '../../../Sync/history/summaries';

describe('summarize (0235 history)', () => {
  it('bn.file shows the note title, else the file name without extension', () => {
    expect(summarize('bn.file', { path: 'Sermons/Grace.bn', bn: { title: 'Amazing grace' }, mtime: 'x' })).toBe('Amazing grace');
    expect(summarize('bn.file', { path: 'Sermons/Grace notes.bn', bn: { title: '  ' }, mtime: 'x' })).toBe('Grace notes');
    expect(summarize('bn.file', { path: 'Plain.bn', bn: {}, mtime: 'x' })).toBe('Plain');
    expect(summarize('bn.file', { path: 'C:\\Notes\\Win note.bn', bn: {}, mtime: 'x' })).toBe('Win note');
  });

  it('user_note adds the verse reference token when the note has a verse range', () => {
    const s = summarize('user_note', { title: 'Light', content: '<p>x</p>', verse_id_start: 1001003, verse_id_end: 1001003 });
    expect(s).toMatch(/^Light \(\u27E6v:\d+\u27E7\)$/);
    expect(expandVerseTokens(s, (a) => `Genesis ${a}`)).toMatch(/^Light \(Genesis \d+\)$/);
    expect(summarize('user_note', { title: 'Light', content: 'x' })).toBe('Light');
    expect(summarize('user_note', { content: 'x', verse_id_start: 5 })).toMatch(/^x \(/);
  });
});

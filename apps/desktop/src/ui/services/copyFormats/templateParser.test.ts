import { describe, it, expect } from 'vitest';
import { buildMasterVariables } from './templateParser';

const v = (book: number, chapter: number, verse: number) =>
  ({ verse_id: book * 1e6 + chapter * 1000 + verse, book_number: book, chapter, verse, text: 't' });

describe('buildMasterVariables with display numbering', () => {
  it('KJV single chapter is unchanged', () => {
    const r = buildMasterVariables([v(45, 8, 28), v(45, 8, 30)], { bookName: 'Romans', chapter: 8, translation: 'KJV' }, '{text}', ' ');
    expect(r.chapter).toBe('8');
    expect(r.verse_range).toBe('28-30');
  });
  it('Synodal Rom 16 span is chapter-qualified', () => {
    const verses = [...Array.from({ length: 24 }, (_, i) => v(45, 16, i + 1)), v(45, 14, 24), v(45, 14, 25), v(45, 14, 26)];
    const r = buildMasterVariables(verses, { bookName: 'Romans', chapter: 16, translation: 'SYNO' }, '{text}', ' ');
    expect(r.chapter).toBe('16');
    expect(r.verse_range).toBe('16:1-24, 14:24-26');
  });
  it('Synodal Ps 116 span', () => {
    const verses = [...Array.from({ length: 9 }, (_, i) => v(19, 114, i + 1)), ...Array.from({ length: 10 }, (_, i) => v(19, 115, i + 1))];
    const r = buildMasterVariables(verses, { bookName: 'Psalms', chapter: 116, translation: 'SYNO' }, '{text}', ' ');
    expect(r.chapter).toBe('114');
    expect(r.verse_range).toBe('114:1-115:10');
  });
});

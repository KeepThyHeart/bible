import { describe, it, expect } from 'vitest';
import { buildTemplateContext } from './templateFormat';

const v = (book: number, chapter: number, verse: number) =>
  ({ verse_id: book * 1e6 + chapter * 1000 + verse, book_number: book, chapter, verse, text: 't' });
const opts = {} as never;

describe('buildTemplateContext reference with display numbering', () => {
  it('KJV single chapter is unchanged', () => {
    const ctx = { bookName: 'Romans', chapter: 8, translation: 'KJV' };
    expect(buildTemplateContext([v(45, 8, 28), v(45, 8, 29)], ctx, opts).reference).toBe('Romans 8:28-29');
  });
  it('Synodal Rom 16 spanning chapters keeps chapters', () => {
    const verses = [...Array.from({ length: 24 }, (_, i) => v(45, 16, i + 1)), v(45, 14, 24), v(45, 14, 25), v(45, 14, 26)];
    const ctx = { bookName: 'Romans', chapter: 16, translation: 'SYNO' };
    expect(buildTemplateContext(verses, ctx, opts).reference).toBe('Romans 16:1-24, 14:24-26');
  });
  it('Synodal Ps 116 spanning chapters', () => {
    const verses = [...Array.from({ length: 9 }, (_, i) => v(19, 114, i + 1)), ...Array.from({ length: 10 }, (_, i) => v(19, 115, i + 1))];
    const ctx = { bookName: 'Psalms', chapter: 116, translation: 'SYNO' };
    expect(buildTemplateContext(verses, ctx, opts).reference).toBe('Psalms 114:1-115:10');
  });
});

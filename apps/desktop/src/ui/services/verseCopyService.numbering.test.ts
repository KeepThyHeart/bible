import { afterEach, describe, expect, it } from 'vitest';
import { setReferenceNumberingForTests } from './referenceNumbering';
import { formatMultipleVerses } from './verseCopyService';

const id = (b: number, c: number, v: number) => b * 1_000_000 + c * 1_000 + v;
const mk = (b: number, c: number, v: number) => ({ verse_id: id(b, c, v), book_number: b, chapter: c, verse: v, text: `t${v}` }) as never;

afterEach(() => setReferenceNumberingForTests(null));

describe('copy labels follow the numbering', () => {
  it('KJV unchanged', () => {
    setReferenceNumberingForTests('kjv');
    const out = formatMultipleVerses([mk(19, 51, 1), mk(19, 51, 2)], { bookName: 'Psalms', chapter: 51, translation: 'KJV' } as never);
    expect(out.split('\n')[0]).toBe('Psalms 51:1-2 (KJV)');
  });
  it('Synodal: Ps 51:1 -> 50:3 and Ps 116 uses exact label', () => {
    setReferenceNumberingForTests('synodal');
    const one = formatMultipleVerses([mk(19, 51, 1)], { bookName: 'Psalms', chapter: 50, translation: 'KJV' } as never);
    expect(one.split('\n')[0]).toBe('Psalms 50:3 (KJV)');
    const rom = formatMultipleVerses([mk(45, 16, 25), mk(45, 16, 26)], { bookName: 'Romans', chapter: 16, translation: 'KJV' } as never);
    expect(rom.split('\n')[0]).toBe('Romans 14:24-25 (KJV)');
    const ps = formatMultipleVerses([mk(19, 116, 9), mk(19, 116, 10)], { bookName: 'Psalms', chapter: 114, translation: 'KJV' } as never);
    expect(ps.split('\n')[0]).toMatch(/^Psalms 114:9; ?Psalms 115:1|^Psalms 114:9-115:1/);
  });
});

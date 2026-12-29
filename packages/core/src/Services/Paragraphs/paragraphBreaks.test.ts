import { describe, it, expect } from 'vitest';
import {
  applyParagraphSource,
  isParagraphSource,
  isSharedParagraphStart,
  resolveParagraphStarts,
  type ParagraphVerse,
} from './paragraphBreaks';

const vid = (book: number, chapter: number, verse: number) => book * 1_000_000 + chapter * 1_000 + verse;
const chapter = (book: number, ch: number, count: number, marked: number[] = []): ParagraphVerse[] =>
  Array.from({ length: count }, (_, i) => ({
    verse_id: vid(book, ch, i + 1),
    is_paragraph_start: marked.includes(i + 1),
  }));
const verseNumbers = (set: Set<number>) => [...set].map((id) => id % 1000).sort((a, b) => a - b);

describe('shared paragraph data', () => {
  it('has the WEB breaks for 1 Corinthians 1 and the supplement for Proverbs 22', () => {
    const prov22 = chapter(20, 22, 29);
    expect(verseNumbers(resolveParagraphStarts(prov22, 'shared'))).toEqual([6, 10, 13, 17, 22, 24, 26, 28, 29]);
    const cor1 = chapter(46, 1, 31);
    expect(verseNumbers(resolveParagraphStarts(cor1, 'shared'))).toEqual([4, 10, 20, 26]);
  });

  it('never lists verse 1', () => {
    expect(isSharedParagraphStart(vid(1, 1, 1))).toBe(false);
    expect(isSharedParagraphStart(vid(1, 1, 3))).toBe(true);
  });

  it('maps the Romans doxology to the KJV verses 16:25-27', () => {
    expect(isSharedParagraphStart(vid(45, 16, 25))).toBe(true);
    expect(isSharedParagraphStart(vid(45, 14, 24))).toBe(false);
  });
});

describe('resolveParagraphStarts', () => {
  it('auto keeps a translation\'s own markers where the chapter has any', () => {
    const gen1 = chapter(1, 1, 31, [1, 6, 9]);
    expect(verseNumbers(resolveParagraphStarts(gen1, 'auto'))).toEqual([1, 6, 9]);
  });

  it('auto falls back to the shared set in a chapter with no markers after verse 1', () => {
    const prov22 = chapter(20, 22, 29, [1]);
    expect(verseNumbers(resolveParagraphStarts(prov22, 'auto'))).toEqual([1, 6, 10, 13, 17, 22, 24, 26, 28, 29]);
  });

  it('auto decides each chapter of a multi-chapter passage separately', () => {
    const verses = [...chapter(44, 20, 38, [36]), ...chapter(44, 21, 40)];
    const starts = resolveParagraphStarts(verses, 'auto');
    expect([...starts].filter((id) => id < vid(44, 21, 0)).map((id) => id % 1000)).toEqual([36]);
    expect([...starts].some((id) => id > vid(44, 21, 0))).toBe(true);
  });

  it('translation, shared and none', () => {
    const prov22 = chapter(20, 22, 29, [16]);
    expect(verseNumbers(resolveParagraphStarts(prov22, 'translation'))).toEqual([16]);
    expect(verseNumbers(resolveParagraphStarts(prov22, 'shared'))).toEqual([6, 10, 13, 17, 22, 24, 26, 28, 29]);
    expect(resolveParagraphStarts(prov22, 'none').size).toBe(0);
  });
});

describe('applyParagraphSource', () => {
  it('rewrites the flag and leaves unchanged verses as the same objects', () => {
    const prov22 = chapter(20, 22, 29);
    const out = applyParagraphSource(prov22, 'auto');
    expect(out[16].is_paragraph_start).toBe(true);
    expect(out[0]).toBe(prov22[0]);
    expect(prov22[16].is_paragraph_start).toBe(false);
  });
});

describe('isParagraphSource', () => {
  it('accepts only known values', () => {
    expect(isParagraphSource('auto')).toBe(true);
    expect(isParagraphSource('bogus')).toBe(false);
    expect(isParagraphSource(undefined)).toBe(false);
  });
});

describe('Proverbs 10-31 supplement (task 0286)', () => {
  it('breaks Proverbs 26 where the thought changes', () => {
    const prov26 = chapter(20, 26, 28);
    expect(verseNumbers(resolveParagraphStarts(prov26, 'auto'))).toEqual([13, 17, 20, 23]);
    expect(verseNumbers(resolveParagraphStarts(prov26, 'shared'))).toEqual([13, 17, 20, 23]);
  });

  it('every chapter 10-31 has at least four breaks and none at verse 1', () => {
    for (let ch = 10; ch <= 31; ch++) {
      const starts = [...resolveParagraphStarts(chapter(20, ch, 40), 'shared')].map((id) => id % 1000).sort((a, b) => a - b);
      expect(starts.length, `Proverbs ${ch}`).toBeGreaterThanOrEqual(4);
      expect(starts).not.toContain(1);
    }
  });

  it('keeps the numerical sayings of Proverbs 30 and the acrostic couplet 31:19-20 whole', () => {
    for (const split of [16, 19, 20, 22, 23, 25, 26, 27, 28, 30, 31]) expect(isSharedParagraphStart(vid(20, 30, split))).toBe(false);
    expect(isSharedParagraphStart(vid(20, 31, 20))).toBe(false);
  });

  it('a translation\'s own breaks still win', () => {
    const prov26 = chapter(20, 26, 28, [1, 5]);
    expect(verseNumbers(resolveParagraphStarts(prov26, 'auto'))).toEqual([1, 5]);
  });
});

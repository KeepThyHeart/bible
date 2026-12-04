import { describe, expect, it } from 'vitest';
import {
  formatPaneReference,
  kjvLocationForPickedChapter,
  numberingForBible,
  paneChapterHeading,
  paneChapterLabel,
  paneChapterList,
  paneHeadingChapter,
  paneVerseLabel,
  paneVerseNumbers,
  paneVerses,
} from './paneNumbering';
import { referenceEngineFor } from '@bible/core';

const PS = 19;
const id = (b: number, c: number, v: number) => b * 1_000_000 + c * 1_000 + v;
const verse = (b: number, c: number, v: number) => ({ verse_id: id(b, c, v), book_number: b, chapter: c, verse: v });
const bibles = [
  { abbreviation: 'KJV' },
  { abbreviation: 'RSY', display_versification: 'synodal' },
];

describe('numberingForBible', () => {
  it('reads the Bible module declaration, KJV otherwise', () => {
    expect(numberingForBible(bibles, 'RSY')).toBe('synodal');
    expect(numberingForBible(bibles, 'KJV')).toBe('kjv');
    expect(numberingForBible(bibles, 'MISSING')).toBe('kjv');
    expect(numberingForBible(undefined, undefined)).toBe('kjv');
  });
});

describe('chapter labels', () => {
  it('Synodal heading for KJV Ps 23, range for Ps 116, unchanged for KJV', () => {
    expect(paneChapterHeading(PS, 23, 'synodal')).toBe('22');
    expect(paneChapterHeading(PS, 116, 'synodal')).toBe('114-115');
    expect(paneChapterHeading(PS, 23, 'kjv')).toBe('23');
    expect(paneChapterLabel('Psalms', PS, 51, 'synodal')).toBe('Psalms 50');
    expect(paneHeadingChapter(PS, 116, 'synodal')).toBe(114);
  });
});

describe('verse labels', () => {
  it('number mode', () => {
    expect(paneVerseLabel('number', verse(PS, 51, 1), 'synodal', undefined)).toBe('3');
    expect(paneVerseLabel('number', verse(PS, 51, 1), 'kjv', undefined)).toBe('1');
    expect(paneVerseLabel('number', verse(22, 1, 1), 'synodal', undefined)).toBe(''); // Song 1:1: title-only, no number
  });

  it('chapter:verse mode uses the display chapter', () => {
    expect(paneVerseLabel('chapterVerse', verse(PS, 23, 1), 'synodal', undefined)).toBe('22:1');
    expect(paneVerseLabel('chapterVerse', verse(PS, 23, 1), 'kjv', undefined)).toBe('23:1');
  });

  it('verse numbers for aria labels', () => {
    expect(paneVerseNumbers(verse(PS, 51, 1), 'synodal')).toEqual({ chapter: 50, verse: 3 });
  });
});

describe('copy and menu input', () => {
  it('rewrites chapter/verse, keeps KJV ids, and passes KJV through untouched', () => {
    const vs = [verse(PS, 23, 1), verse(PS, 23, 2)];
    expect(paneVerses(vs, 'kjv')).toBe(vs);
    const out = paneVerses(vs, 'synodal');
    expect(out.map((v) => [v.chapter, v.verse, v.verse_id])).toEqual([
      [22, 1, id(PS, 23, 1)],
      [22, 2, id(PS, 23, 2)],
    ]);
  });
});

describe('reference labels through the engine', () => {
  const engine = referenceEngineFor('en');
  const fmt = (ranges: Parameters<typeof engine.format>[0]) => engine.format(ranges);

  it('formats KJV Ps 51:1-2 as Synodal Ps 50:3-4', () => {
    const label = formatPaneReference([{ book: PS, chapter: 51, verse: 1, endVerse: 2 }], 'synodal', fmt);
    expect(label).toMatch(/50:3.4/);
    expect(formatPaneReference([{ book: PS, chapter: 51, verse: 1, endVerse: 2 }], 'kjv', fmt)).toMatch(/51:1.2/);
  });
});

describe('chapter list and navigation', () => {
  it('lists Synodal chapters and finds where a picked chapter is stored', () => {
    const list = paneChapterList(PS, 'synodal');
    expect(list[0]).toBe(1);
    expect(list).toContain(22);
    expect(paneChapterList(PS, 'kjv')).toHaveLength(150);
    expect(kjvLocationForPickedChapter(PS, 22, 'synodal')).toEqual({ chapter: 23, verse: 1 });
    expect(kjvLocationForPickedChapter(PS, 22, 'kjv')).toEqual({ chapter: 22, verse: 1 });
  });
});

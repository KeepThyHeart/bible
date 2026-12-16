import { describe, expect, it } from 'vitest';

import {
  formatPaneReference,
  kjvLocationForPickedChapter,
  paneChapterHeading,
  paneChapterLabel,
  paneChapterList,
  paneHeadingChapter,
  paneRef,
  paneVerseLabel,
  paneVerseNumbers,
  paneVerses,
} from './paneNumbering';
import { referenceEngineFor } from '@bible/core/browser';

const PS = 19;
const id = (b: number, c: number, v: number) => b * 1_000_000 + c * 1_000 + v;
const verse = (b: number, c: number, v: number) => ({ verse_id: id(b, c, v), book_number: b, chapter: c, verse: v });

describe('chapter labels', () => {
  it('Synodal heading for KJV Ps 23, range for Ps 116, unchanged for KJV', () => {
    expect(paneChapterHeading(PS, 23, 'synodal')).toBe('22');
    expect(paneChapterHeading(PS, 116, 'synodal')).toBe('114-115');
    expect(paneChapterHeading(PS, 23, 'kjv')).toBe('23');
    expect(paneChapterLabel(PS, 51, 'synodal', 'Psalms')).toBe('Psalms 50');
    expect(paneChapterLabel(PS, 51, 'kjv', 'Psalms')).toBe('Psalms 51');
    expect(paneHeadingChapter(PS, 116, 'synodal')).toBe(114);
  });

  it('keeps single-chapter books chapterless', () => {
    expect(paneChapterLabel(65, 1, 'synodal', 'Jude')).toBe('Jude');
  });

  it('labels a verse reference in the pane numbering', () => {
    expect(paneRef(PS, 51, 1, 'synodal', 'Psalms')).toBe('Psalms 50:3');
    expect(paneRef(PS, 51, 1, 'kjv', 'Psalms')).toBe('Psalms 51:1');
    expect(paneRef(PS, 23, null, 'synodal', 'Psalms')).toBe('Psalms 22');
    expect(paneRef(64, 1, 14, 'synodal', '3 John')).toBe('3 John 14-15');
    expect(paneChapterHeading(45, 16, 'synodal')).toBe('16');
  });
});

describe('verse labels', () => {
  it('prints Synodal numbers, nothing for a title-only verse, KJV numbers for KJV', () => {
    expect(paneVerseLabel(verse(PS, 51, 1), 'synodal')).toBe('3');
    expect(paneVerseLabel(verse(PS, 51, 1), 'kjv')).toBe('1');
    expect(paneVerseLabel(verse(PS, 23, 1), 'synodal')).toBe('1');
    expect(paneVerseLabel(verse(22, 1, 1), 'synodal')).toBe('');
    expect(paneVerseNumbers(verse(PS, 51, 1), 'synodal')).toEqual({ chapter: 50, verse: 3 });
  });
});

describe('copy input', () => {
  it('rewrites chapter and verse, keeps KJV ids, and passes KJV through', () => {
    const vs = [verse(PS, 23, 1), verse(PS, 23, 2)];
    expect(paneVerses(vs, 'kjv')).toBe(vs);
    expect(paneVerses(vs, 'synodal').map((v) => [v.chapter, v.verse, v.verse_id])).toEqual([
      [22, 1, id(PS, 23, 1)],
      [22, 2, id(PS, 23, 2)],
    ]);
  });
});

describe('reference engine labels', () => {
  it('formats KJV Ps 51:1-2 as Synodal Ps 50:3-4', () => {
    const engine = referenceEngineFor('en');
    const fmt = (r: Parameters<typeof engine.format>[0]) => engine.format(r);
    expect(formatPaneReference([{ book: PS, chapter: 51, verse: 1, endVerse: 2 }], 'synodal', fmt)).toMatch(/50:3.4/);
    expect(formatPaneReference([{ book: PS, chapter: 51, verse: 1, endVerse: 2 }], 'kjv', fmt)).toMatch(/51:1.2/);
  });
});

describe('chapter list and navigation', () => {
  it('lists Synodal chapters and finds where a picked chapter is stored', () => {
    expect(paneChapterList(PS, 'synodal')).toContain(22);
    expect(paneChapterList(PS, 'kjv')).toHaveLength(150);
    expect(kjvLocationForPickedChapter(PS, 22, 'synodal')).toEqual({ chapter: 23, verse: 1 });
    expect(kjvLocationForPickedChapter(PS, 22, 'kjv')).toEqual({ chapter: 22, verse: 1 });
  });
});

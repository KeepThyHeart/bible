import { afterEach, describe, expect, it } from 'vitest';
import { setReferenceNumberingForTests } from '../services/referenceNumbering';
import { bookmarkLabel, labelForKjvIds, relabelKjvReference } from './referenceLabels';
import { formatVerseRange, formatVerseReference } from './verseReference';
import { formatVerseRange as fmtRange2, formatVerseReference as fmtRef2 } from './verseFormatting';
import { getDisplayReference } from '../services/verseRangeService';

const id = (b: number, c: number, v: number) => b * 1_000_000 + c * 1_000 + v;
const PS = 19;
const ROM = 45;

afterEach(() => setReferenceNumberingForTests(null));

describe('reference labels', () => {
  it('KJV: a span across two books with equal chapters is not "c:v-v"', () => {
    setReferenceNumberingForTests('kjv');
    expect(labelForKjvIds(id(1, 1, 31), id(2, 1, 3), 'Genesis')).toBe('Genesis 1:31 - 1:3');
  });

  it('keeps KJV output byte-identical', () => {
    setReferenceNumberingForTests('kjv');
    expect(formatVerseReference(id(PS, 23, 1), 'Psalms')).toBe('Psalms 23:1');
    expect(formatVerseRange(id(PS, 23, 1), id(PS, 23, 3), 'Psalms')).toBe('Psalms 23:1-3');
    expect(formatVerseRange(id(1, 1, 31), id(1, 2, 3), 'Genesis')).toBe('Genesis 1:31 - 2:3');
    expect(fmtRange2(id(1, 1, 31), id(1, 2, 3))).toBe('Genesis 1:31-2:3');
    expect(fmtRef2(id(43, 3, 16))).toBe('John 3:16');
    expect(labelForKjvIds(id(ROM, 16, 24), id(ROM, 16, 27), 'Romans')).toBe('Romans 16:24-27');
  });

  it('relabels KJV ids in Synodal numbering', () => {
    setReferenceNumberingForTests('synodal');
    expect(formatVerseReference(id(PS, 23, 1), 'Psalms')).toBe('Psalms 22:1');
    expect(formatVerseReference(id(PS, 51, 1), 'Psalms')).toBe('Psalms 50:3');
    expect(fmtRef2(id(PS, 23, 1))).toBe('Psalms 22:1');
    expect(labelForKjvIds(id(ROM, 16, 24), id(ROM, 16, 27), 'Romans')).toBe('Romans 16:24; Romans 14:24-26');
    expect(formatVerseReference(id(PS, 23, 1), 'Psalms', 'kjv')).toBe('Psalms 23:1');
  });

  it('relabels bookmarks only outside KJV; stored text stays', () => {
    const item = { referenceText: 'Psalms 23:1', verseIdStart: id(PS, 23, 1) };
    setReferenceNumberingForTests('kjv');
    expect(bookmarkLabel(item)).toBe('Psalms 23:1');
    setReferenceNumberingForTests('synodal');
    expect(bookmarkLabel(item)).toBe('Psalms 22:1');
    expect(item.referenceText).toBe('Psalms 23:1');
  });

  it('relabels search result rows', () => {
    setReferenceNumberingForTests('synodal');
    expect(relabelKjvReference('Psalms 51:1', id(PS, 51, 1), undefined)).toBe('Psalms 50:3');
    setReferenceNumberingForTests('kjv');
    expect(relabelKjvReference('Psalms 51:1', id(PS, 51, 1), undefined)).toBe('Psalms 51:1');
  });

  it('getDisplayReference never goes backwards across Rom 16 and names the same verses', () => {
    setReferenceNumberingForTests('synodal');
    const verses = [24, 25, 26, 27].map((v) => ({ verse_id: id(ROM, 16, v), book_number: ROM, chapter: 16, verse: v })) as never;
    const label = getDisplayReference(verses, 'Romans');
    expect(label).toBe('Romans 16:24; Romans 14:24-26');
    setReferenceNumberingForTests('kjv');
    expect(getDisplayReference(verses, 'Romans')).toBe('Romans 16:24-27');
  });
});

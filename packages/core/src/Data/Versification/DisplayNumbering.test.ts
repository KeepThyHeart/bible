import { describe, expect, it } from 'vitest';
import {
  displayChapterHeading,
  displayChapterList,
  displayChaptersFor,
  displayVerseLabel,
  displayVerseNumbers,
  kjvLocationForDisplayChapter,
  remapVersesForDisplay,
  toDisplayRanges,
  effectiveNumbering,
  fromDisplayRanges,
  kjvVerseIdForDisplay,
  displayChapterCount,
  displayVerseCount,
  displayRangesForIds,
} from './DisplayNumbering';
import { SYNODAL_KJV_TABLE } from './SynodalKjv';
import { VERSE_COUNTS } from '../Core/VerseCounts';

const id = (b: number, c: number, v: number) => b * 1_000_000 + c * 1_000 + v;
const PS = 19;

describe('KJV numbering is a no-op', () => {
  it('leaves everything alone', () => {
    expect(displayVerseLabel(id(PS, 23, 1), 'kjv')).toBe('1');
    expect(displayVerseLabel(id(PS, 23, 1), undefined)).toBe('1');
    expect(displayChaptersFor(PS, 23, 'kjv')).toEqual([23]);
    expect(toDisplayRanges([{ book: PS, chapter: 23, verse: 1 }], 'kjv')).toEqual([{ book: PS, chapter: 23, verse: 1 }]);
    expect(kjvLocationForDisplayChapter(PS, 22, 'kjv')).toEqual({ chapter: 22, verse: 1 });
    expect(displayChapterList(PS, 'kjv', 150)).toHaveLength(150);
  });
});

describe('Synodal display', () => {
  it('chapter headings', () => {
    expect(displayChaptersFor(PS, 23, 'synodal')).toEqual([22]);
    expect(displayChaptersFor(PS, 10, 'synodal')).toEqual([9]);
    expect(displayChaptersFor(PS, 116, 'synodal')).toEqual([114, 115]);
    expect(displayChaptersFor(43, 3, 'synodal')).toEqual([3]);
  });

  it('verse numbers', () => {
    expect(displayVerseLabel(id(PS, 23, 1), 'synodal', 22)).toBe('1');
    expect(displayVerseLabel(id(PS, 51, 1), 'synodal', 50)).toBe('3');
    expect(displayVerseLabel(id(PS, 10, 1), 'synodal', 9)).toBe('22');
    expect(displayVerseLabel(id(PS, 116, 10), 'synodal', 114)).toBe('115:1');
    expect(displayVerseLabel(id(64, 1, 14), 'synodal', 1)).toBe('14-15');
    expect(displayVerseLabel(id(22, 1, 1), 'synodal', 1)).toBe(''); // Song 1:1 is the Synodal heading
    expect(displayVerseLabel(id(47, 11, 33), 'synodal', 11)).toBe('33'); // no Synodal counterpart: keep KJV
  });

  it('reference labels', () => {
    expect(toDisplayRanges([{ book: PS, chapter: 23, verse: 1 }], 'synodal')).toEqual([{ book: PS, chapter: 22, verse: 1 }]);
    expect(toDisplayRanges([{ book: PS, chapter: 23 }], 'synodal')).toEqual([{ book: PS, chapter: 22 }]);
    expect(toDisplayRanges([{ book: PS, chapter: 10 }], 'synodal')).toEqual([{ book: PS, chapter: 9, verse: 22, endVerse: 39 }]);
    expect(toDisplayRanges([{ book: PS, chapter: 51, verse: 1, endVerse: 4 }], 'synodal')).toEqual([
      { book: PS, chapter: 50, verse: 3, endVerse: 6 },
    ]);
    // One KJV verse that is two Synodal verses becomes a range, not a hidden verse.
    expect(toDisplayRanges([{ book: 64, chapter: 1, verse: 14 }], 'synodal')).toEqual([{ book: 64, chapter: 1, verse: 14, endVerse: 15 }]);
    // Romans 16:25-27 is Synodal 14:24-26.
    expect(toDisplayRanges([{ book: 45, chapter: 16, verse: 25, endVerse: 27 }], 'synodal')).toEqual([
      { book: 45, chapter: 14, verse: 24, endVerse: 26 },
    ]);
    expect(toDisplayRanges([{ book: 43, chapter: 3, verse: 16 }], 'synodal')).toEqual([{ book: 43, chapter: 3, verse: 16 }]);
    // Song 1:1 alone (title-only): falls back to the next numbered verse rather than vanishing.
    expect(toDisplayRanges([{ book: 22, chapter: 1, verse: 1, endVerse: 2 }], 'synodal')).toEqual([{ book: 22, chapter: 1, verse: 1 }]);
  });

  it('KJV Rom 16 (16:25-27 are Synodal 14:24-26): heading, labels and ranges stay in order', () => {
    expect(displayChaptersFor(45, 16, 'synodal')).toEqual([16, 14]);
    expect(displayChapterHeading(45, 16, 'synodal')).toBe('16');
    expect(displayVerseLabel(id(45, 16, 1), 'synodal', 16)).toBe('1');
    expect(displayVerseLabel(id(45, 16, 25), 'synodal', 16)).toBe('14:24');
    expect(toDisplayRanges([{ book: 45, chapter: 16 }], 'synodal')).toEqual([
      { book: 45, chapter: 16 },
      { book: 45, chapter: 14, verse: 24, endVerse: 26 },
    ]);
    expect(toDisplayRanges([{ book: 45, chapter: 16, verse: 20, endVerse: 27 }], 'synodal')).toEqual([
      { book: 45, chapter: 16, verse: 20, endVerse: 24 },
      { book: 45, chapter: 14, verse: 24, endVerse: 26 },
    ]);
    // KJV Rom 14 is all of Synodal 14:1-23 (14:24-26 live in KJV 16).
    expect(toDisplayRanges([{ book: 45, chapter: 14 }], 'synodal')).toEqual([{ book: 45, chapter: 14, verse: 1, endVerse: 23 }]);
  });

  it('chapter list and navigation', () => {
    const list = displayChapterList(PS, 'synodal', 150);
    expect(list[0]).toBe(1);
    expect(list).not.toContain(151);
    expect(list).toHaveLength(150);
    expect(kjvLocationForDisplayChapter(PS, 22, 'synodal')).toEqual({ chapter: 23, verse: 1 });
    expect(kjvLocationForDisplayChapter(PS, 50, 'synodal')).toEqual({ chapter: 51, verse: 1 });
    expect(kjvLocationForDisplayChapter(PS, 9, 'synodal')).toEqual({ chapter: 9, verse: 1 });
  });
});

describe('verse remapping for copy and labels', () => {
  const verse = (b: number, c: number, v: number) => ({ verse_id: id(b, c, v), book_number: b, chapter: c, verse: v });

  it('returns KJV input untouched', () => {
    const vs = [verse(PS, 23, 1)];
    expect(remapVersesForDisplay(vs, 'kjv')).toBe(vs);
  });

  it('rewrites chapter and verse but keeps the KJV verse id', () => {
    const [a, b] = remapVersesForDisplay([verse(PS, 23, 1), verse(PS, 51, 1)], 'synodal');
    expect(a).toMatchObject({ verse_id: id(PS, 23, 1), chapter: 22, verse: 1 });
    expect(b).toMatchObject({ verse_id: id(PS, 51, 1), chapter: 50, verse: 3 });
  });

  it('keeps KJV numbers for a verse whose only counterpart is a title', () => {
    expect(displayVerseNumbers(verse(22, 1, 1), 'synodal')).toEqual({ chapter: 1, verse: 1 });
  });

  it('chapter heading text', () => {
    expect(displayChapterHeading(PS, 23, 'synodal')).toBe('22');
    expect(displayChapterHeading(PS, 116, 'synodal')).toBe('114-115');
    expect(displayChapterHeading(PS, 23, 'kjv')).toBe('23');
  });
});

describe('E3: app-wide numbering and Synodal input', () => {
  const S = 'synodal' as const;
  it('effectiveNumbering keys on a Russian interface and the pref', () => {
    expect(effectiveNumbering('ru', undefined)).toBe('synodal');
    expect(effectiveNumbering('ru', 'auto')).toBe('synodal');
    expect(effectiveNumbering('ru-RU', 'auto')).toBe('synodal');
    expect(effectiveNumbering('ru_RU')).toBe('synodal');
    expect(effectiveNumbering('ru-RU', 'kjv')).toBe('kjv');
    expect(effectiveNumbering('en', 'auto')).toBe('kjv');
    expect(effectiveNumbering('uk')).toBe('kjv');
    expect(effectiveNumbering(undefined)).toBe('kjv');
  });

  it('KJV numbering is a no-op', () => {
    expect(fromDisplayRanges([{ book: PS, chapter: 22, verse: 1 }], 'kjv')).toEqual([{ book: PS, chapter: 22, verse: 1 }]);
    expect(kjvVerseIdForDisplay(PS, 22, 1, 'kjv')).toBe(id(PS, 22, 1));
  });

  it('Psalm offsets, titles and merges', () => {
    expect(fromDisplayRanges([{ book: PS, chapter: 22 }], S)).toEqual([{ book: PS, chapter: 23 }]);
    expect(fromDisplayRanges([{ book: PS, chapter: 9 }], S)).toEqual([{ book: PS, chapter: 9, endChapter: 10 }]);
    expect(fromDisplayRanges([{ book: PS, chapter: 113 }], S)).toEqual([{ book: PS, chapter: 114, endChapter: 115 }]);
    expect(fromDisplayRanges([{ book: PS, chapter: 114 }], S)).toEqual([{ book: PS, chapter: 116, verse: 1, endVerse: 9 }]);
    expect(fromDisplayRanges([{ book: PS, chapter: 115 }], S)).toEqual([{ book: PS, chapter: 116, verse: 10, endVerse: 19 }]);
    expect(fromDisplayRanges([{ book: PS, chapter: 146 }], S)).toEqual([{ book: PS, chapter: 147, verse: 1, endVerse: 11 }]);
    expect(fromDisplayRanges([{ book: PS, chapter: 147 }], S)).toEqual([{ book: PS, chapter: 147, verse: 12, endVerse: 20 }]);
    expect(fromDisplayRanges([{ book: PS, chapter: 50, verse: 1 }], S)).toEqual([{ book: PS, chapter: 51, verse: 1 }]);
    expect(fromDisplayRanges([{ book: PS, chapter: 50, verse: 1, endVerse: 2 }], S)).toEqual([{ book: PS, chapter: 51, verse: 1 }]);
    expect(fromDisplayRanges([{ book: PS, chapter: 50 }], S)).toEqual([{ book: PS, chapter: 51 }]);
    expect(fromDisplayRanges([{ book: PS, chapter: 50, verse: 3 }], S)).toEqual([{ book: PS, chapter: 51, verse: 1 }]);
    expect(kjvVerseIdForDisplay(PS, 22, 1, S)).toBe(id(PS, 23, 1));
  });

  it('Synodal-only and out-of-range references are not navigable', () => {
    expect(fromDisplayRanges([{ book: PS, chapter: 151 }], S)).toEqual([]);
    expect(fromDisplayRanges([{ book: PS, chapter: 152 }], S)).toEqual([]);
    expect(fromDisplayRanges([{ book: PS, chapter: 22, verse: 99 }], S)).toEqual([]);
    expect(kjvVerseIdForDisplay(PS, 151, 1, S)).toBeNull();
  });

  it('Romans 14:24-26 and clamping', () => {
    const ROM = 45;
    expect(fromDisplayRanges([{ book: ROM, chapter: 14 }], S)).toEqual([
      { book: ROM, chapter: 14 },
      { book: ROM, chapter: 16, verse: 25, endVerse: 27 },
    ]);
    expect(fromDisplayRanges([{ book: ROM, chapter: 14, verse: 24 }], S)).toEqual([{ book: ROM, chapter: 16, verse: 25 }]);
    expect(fromDisplayRanges([{ book: ROM, chapter: 14, verse: 20, endVerse: 26 }], S)).toEqual([
      { book: ROM, chapter: 14, verse: 20, endVerse: 23 },
      { book: ROM, chapter: 16, verse: 25, endVerse: 27 },
    ]);
    expect(fromDisplayRanges([{ book: PS, chapter: 22, verse: 1, endVerse: 999 }], S)).toEqual([{ book: PS, chapter: 23, verse: 1, endVerse: 6 }]);
    expect(fromDisplayRanges([{ book: 43, chapter: 1, wholeBook: true }], S)).toEqual([{ book: 43, chapter: 1, wholeBook: true }]);
  });

  it('3 John 14-15 and Song 1:1', () => {
    expect(fromDisplayRanges([{ book: 64, chapter: 1, verse: 14, endVerse: 15 }], S)).toEqual([{ book: 64, chapter: 1, verse: 14 }]);
    // Synodal Song 1:1 is KJV 1:2; KJV 1:1 is its title, so verse 1 brings the title along.
    expect(fromDisplayRanges([{ book: 22, chapter: 1, verse: 1 }], S)).toEqual([{ book: 22, chapter: 1, verse: 1, endVerse: 2 }]);
    expect(fromDisplayRanges([{ book: 22, chapter: 1, verse: 2 }], S)).toEqual([{ book: 22, chapter: 1, verse: 3 }]);
  });

  it('counts', () => {
    expect(displayChapterCount(PS, S)).toBe(150);
    expect(displayChapterCount(PS, 'kjv')).toBe(150);
    expect(displayVerseCount(PS, 22, 'kjv')).toBe(31);
    expect(displayVerseCount(PS, 22, S)).toBe(6);
  });

  it('displayRangesForIds', () => {
    expect(displayRangesForIds(id(PS, 23, 1), undefined, S)).toEqual([{ book: PS, chapter: 22, verse: 1 }]);
    expect(displayRangesForIds(id(PS, 23, 1), id(PS, 23, 999), S)).toEqual([{ book: PS, chapter: 22 }]);
    expect(displayRangesForIds(id(43, 3, 16), id(43, 3, 17), 'kjv')).toEqual([{ book: 43, chapter: 3, verse: 16, endVerse: 17 }]);
  });

  it('every KJV verse round-trips through display and back', () => {
    const without = new Set(SYNODAL_KJV_TABLE.kjvWithoutSynodal);
    const misses: number[] = [];
    for (let b = 1; b <= 66; b++) {
      const chapters = VERSE_COUNTS[b];
      for (let c = 1; c <= chapters.length; c++) {
        for (let v = 1; v <= chapters[c - 1]; v++) {
          const k = id(b, c, v);
          if (without.has(k)) continue;
          const back = fromDisplayRanges(toDisplayRanges([{ book: b, chapter: c, verse: v }], S), S);
          const hit = back.some((r) => {
            const lo = id(r.book, r.chapter, r.verse ?? 1);
            const ec = r.endChapter ?? r.chapter;
            const hi = id(r.book, ec, r.endVerse ?? (r.verse !== undefined && r.endChapter === undefined ? r.verse : 999));
            return k >= lo && k <= hi;
          });
          if (!hit) misses.push(k);
        }
      }
    }
    expect(misses).toEqual([]);
  });
});

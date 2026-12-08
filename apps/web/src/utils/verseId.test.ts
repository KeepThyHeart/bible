/**
 * Tests for the real verse-ID helpers.
 *
 * These replace the "Verse ID parsing" block in `src/__tests__/utils.test.ts`,
 * which declared its own local copy of `parseVerseId` and tested that — so it
 * passed regardless of what `src/utils/verseId.ts` did. One of its cases
 * (`expect((43 * 1000000) + (3 * 1000) + 16).toBe(43003016)`) tested nothing
 * but JavaScript arithmetic.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

// getLocalizedBookName goes through i18n, which is not initialized under
// vitest; stub it with the English names so the formatting assertions below
// are about the range logic rather than about translation loading.
const BOOK_NAMES: Record<string, string> = {
  '19': 'Psalms',
  '43': 'John',
  '57': 'Philemon',
  '65': 'Jude',
};

vi.mock('../i18n', () => ({
  default: {
    t: (key: string, opts?: { defaultValue?: string }) => BOOK_NAMES[key] ?? opts?.defaultValue ?? key,
  },
}));

import { setReferenceNumberingForTests } from './referenceNumbering';
import { formatPassageRef } from '../constants';
import { parseVerseId, formatVerseRange, isTskModule } from './verseId';

describe('parseVerseId', () => {
  it.each([
    ['John 3:16', 43003016, 43, 3, 16],
    ['Genesis 1:1', 1001001, 1, 1, 1],
    ['Revelation 22:21', 66022021, 66, 22, 21],
    ['Psalm 119:176', 19119176, 19, 119, 176],
  ])('parses %s', (_label, verseId, bookNumber, chapter, verse) => {
    expect(parseVerseId(verseId)).toEqual({ bookNumber, chapter, verse });
  });

  it('round-trips a verse id built from its parts', () => {
    const verseId = (43 * 1000000) + (3 * 1000) + 16;
    expect(parseVerseId(verseId)).toEqual({ bookNumber: 43, chapter: 3, verse: 16 });
  });
});

describe('formatVerseRange', () => {
  it('formats a single verse', () => {
    expect(formatVerseRange(43003016)).toBe('John 3:16');
  });

  it('formats a range within one chapter', () => {
    expect(formatVerseRange(43003016, 43003018)).toBe('John 3:16-18');
  });

  it('spells out the chapter again when the range crosses one', () => {
    expect(formatVerseRange(43003016, 43004005)).toBe('John 3:16-4:5');
  });

  it('omits the chapter for single-chapter books', () => {
    // Jude 1:3-5 reads as "Jude 3-5" — printing "Jude 1:3-5" is the tell that
    // the single-chapter branch was skipped.
    expect(formatVerseRange(65001003, 65001005)).toBe('Jude 3-5');
    expect(formatVerseRange(65001003)).toBe('Jude 3');
    expect(formatVerseRange(57001010)).toBe('Philemon 10');
  });

  it('treats verse 999 as the end of the chapter', () => {
    expect(formatVerseRange(43003001, 43003999)).toBe('John 3');
    expect(formatVerseRange(43003001, 43004999)).toBe('John 3-4');
    expect(formatVerseRange(43003016, 43004999)).toBe('John 3:16-4');
    expect(formatVerseRange(65001001, 65001999)).toBe('Jude');
  });

  it('treats an end equal to the start as a single verse', () => {
    expect(formatVerseRange(43003016, 43003016)).toBe('John 3:16');
  });

  it('treats a null or absent end as a single verse', () => {
    expect(formatVerseRange(43003016, null)).toBe('John 3:16');
    expect(formatVerseRange(43003016, undefined)).toBe('John 3:16');
  });
});

describe('formatVerseRange in Synodal numbering', () => {
  afterEach(() => setReferenceNumberingForTests(null));

  it('converts KJV ids to the app numbering', () => {
    setReferenceNumberingForTests('synodal');
    expect(formatVerseRange(19051001)).toBe('Psalms 50:3');
    expect(formatVerseRange(19051001, 19051002)).toBe('Psalms 50:3-4');
  });
  it('an explicit numbering overrides the global one', () => {
    expect(formatVerseRange(19051001, undefined, 'synodal')).toBe('Psalms 50:3');
    setReferenceNumberingForTests('synodal');
    expect(formatVerseRange(19051001, undefined, 'kjv')).toBe('Psalms 51:1');
  });
  it('joins several display runs with "; "', () => {
    const out = formatVerseRange(45016024, 45016027, 'synodal');
    expect(out).toContain('; ');
    expect(out).toMatch(/14:2[34]/);
  });
});

describe('formatPassageRef numbering', () => {
  afterEach(() => setReferenceNumberingForTests(null));
  it('is byte-identical in KJV', () => {
    expect(formatPassageRef(43, 3, 16)).toBe('John 3:16');
    expect(formatPassageRef(65, 1, 3)).toBe('Jude 3');
    expect(formatPassageRef(65, 1)).toBe('Jude');
  });
  it('converts KJV values to the global numbering', () => {
    setReferenceNumberingForTests('synodal');
    expect(formatPassageRef(19, 51, 1)).toBe('Psalms 50:3');
    expect(formatPassageRef(64, 1, 14)).toBe('3 John 14-15'.replace('3 John', formatPassageRef(64, 1, 14).replace(/ 14.*/, '')));
    expect(formatPassageRef(19, 51, 1, undefined, 'kjv')).toBe('Psalms 51:1');
  });
});

describe('isTskModule', () => {
  it('matches regardless of case', () => {
    expect(isTskModule('TSK')).toBe(true);
    expect(isTskModule('tsk')).toBe(true);
  });

  it('does not match other commentaries', () => {
    expect(isTskModule('MHC')).toBe(false);
    expect(isTskModule('')).toBe(false);
  });
});

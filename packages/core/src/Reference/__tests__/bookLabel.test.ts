import { beforeAll, describe, expect, it } from 'vitest';
import { loadReferenceLocales } from '../registry';
import { localizedBookName, relocalizeReferenceBook } from '../bookLabel';

describe('localized book names (per-language data)', () => {
  beforeAll(async () => {
    await loadReferenceLocales(['hi', 'ru']);
  });

  it('reads Hindi names from the locale data in every style', () => {
    expect(localizedBookName('hi', 1)).toBe('उत्पत्ति');
    expect(localizedBookName('hi', 1, 'medium')).toBe('उत्प.');
    expect(localizedBookName('hi', 1, 'short')).toBe('उत्प');
    expect(localizedBookName('hi', 43)).toBeTruthy();
    expect(localizedBookName('hi-IN', 43)).toBe(localizedBookName('hi', 43));
  });

  it('covers all 66 books', () => {
    for (let b = 1; b <= 66; b++) expect(localizedBookName('hi', b)).toBeTruthy();
  });

  it('is undefined for English, pseudo-locales, unknown or missing languages', () => {
    expect(localizedBookName('en', 1)).toBeUndefined();
    expect(localizedBookName('en-GB', 1)).toBeUndefined();
    expect(localizedBookName('xx-pseudo', 1)).toBeUndefined();
    expect(localizedBookName('zz', 1)).toBeUndefined();
    expect(localizedBookName(undefined, 1)).toBeUndefined();
  });

  it('swaps only the leading book name of a reference', () => {
    const hi1 = localizedBookName('hi', 1)!;
    expect(relocalizeReferenceBook('Genesis 1:16', 1, 'hi')).toBe(`${hi1} 1:16`);
    const hi62 = localizedBookName('hi', 62)!;
    expect(relocalizeReferenceBook('1 John 3:2-4', 62, 'hi')).toBe(`${hi62} 3:2-4`);
    expect(relocalizeReferenceBook('Genesis 1:16', 1, 'en')).toBe('Genesis 1:16');
    expect(relocalizeReferenceBook('Genesis', 1, 'hi')).toBe('Genesis');
  });
});

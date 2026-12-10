import { beforeAll, describe, expect, it } from 'vitest';
import { loadReferenceLocales } from '@bible/core';
import { displayBookName, displayReferenceBook } from './bookDisplayName';
import { labelForKjvIds, relabelKjvReference } from './referenceLabels';
import { paneChapterLabel } from './paneNumbering';

describe('book display names follow the UI language', () => {
  beforeAll(async () => {
    await loadReferenceLocales(['hi']);
  });

  it('uses the Hindi name in a Hindi UI, whatever name the module carries', () => {
    expect(displayBookName(1, 'Genesis', 'hi')).toBe('उत्पत्ति');
    expect(displayBookName(43, 'John', 'hi')).not.toBe('John');
  });

  it('keeps the module name (or English) in English and for unknown languages', () => {
    expect(displayBookName(1, 'Genesis', 'en')).toBe('Genesis');
    expect(displayBookName(1, 'Бытие', 'en')).toBe('Бытие');
    expect(displayBookName(1, undefined, 'en')).toBe('Genesis');
    expect(displayBookName(1, 'Unknown', 'zz')).toBe('Genesis');
  });

  it('relocalizes a search-result style label', () => {
    expect(displayReferenceBook('Genesis 1:16', 1, 'hi')).toBe('उत्पत्ति 1:16');
    expect(displayReferenceBook('Genesis 1:16', 1, 'en')).toBe('Genesis 1:16');
  });

  it('reference labels (tab, toolbar, study heading, search) all share the name', () => {
    // These read the app's current locale (English in tests): unchanged output.
    expect(paneChapterLabel('John', 43, 3, 'kjv')).toBe('John 3');
    expect(labelForKjvIds(43003016, undefined, 'John', 'kjv')).toBe('John 3:16');
    expect(relabelKjvReference('Genesis 1:16', 1001016, null, 'kjv')).toBe('Genesis 1:16');
  });
});

import { describe, it, expect } from 'vitest';
import { normalizePassageMarkupOptions, VERSE_NUMBER_STYLES } from './passageMarkupOptions';
import { DEFAULT_PASSAGE_FORMAT_ID, getPassageFormatEntry } from './formatCatalog';

describe('normalizePassageMarkupOptions', () => {
  it('keeps a record saved before boldReferences existed, and fills the new field from the defaults', () => {
    const old = {
      displayVersionNumber: false,
      wordsOfChristInRed: true,
      referencePosition: 'after',
      verseNumbers: 'first-full',
      headingLevel: 2,
      quoteMarks: 'single',
      commentPlaceholders: true,
    };
    const result = normalizePassageMarkupOptions('blockquote-numbered', old);
    expect(result).toMatchObject({ ...old, boldReferences: false });
  });

  it('defaults reference first to the bare shape with bold on', () => {
    const result = normalizePassageMarkupOptions('reference-first', null);
    expect(result.verseNumbers).toBe('first-full-bare');
    expect(result.boldReferences).toBe(true);
  });

  it('accepts the bare style and falls back on a bad bold value', () => {
    expect(VERSE_NUMBER_STYLES).toContain('first-full-bare');
    const r = normalizePassageMarkupOptions('reference-first', { verseNumbers: 'first-full-bare', boldReferences: 'yes' });
    expect(r.verseNumbers).toBe('first-full-bare');
    expect(r.boldReferences).toBe(true);
  });

  it('is the default format and resolves in the catalog', () => {
    expect(DEFAULT_PASSAGE_FORMAT_ID).toBe('reference-first');
    expect(getPassageFormatEntry('reference-first')?.family).toBe('markup');
  });
});

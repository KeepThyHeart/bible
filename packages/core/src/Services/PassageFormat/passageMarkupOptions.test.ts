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
    // The old `first-full` style becomes today's three settings.
    expect(result).toMatchObject({
      ...old,
      referencePosition: 'first-verse',
      verseNumbers: 'number',
      parentheses: true,
      boldReferences: false,
    });
  });

  it('defaults reference first to the reference on the first verse, numbers without parentheses, bold on', () => {
    const result = normalizePassageMarkupOptions('reference-first', null);
    expect(result).toMatchObject({ referencePosition: 'first-verse', verseNumbers: 'number', parentheses: false, boldReferences: true });
  });

  it('reads the old styles and falls back on a bad bold value', () => {
    expect(VERSE_NUMBER_STYLES).toEqual(['number', 'superscript', 'none']);
    const bare = normalizePassageMarkupOptions('blockquote', { verseNumbers: 'first-full-bare', boldReferences: 'yes' });
    expect(bare).toMatchObject({ referencePosition: 'first-verse', verseNumbers: 'number', parentheses: false, boldReferences: false });
    const paren = normalizePassageMarkupOptions('blockquote', { verseNumbers: 'parenthetical' });
    expect(paren).toMatchObject({ verseNumbers: 'number', parentheses: true });
  });

  it('remembers parentheses, and lets a saved choice win over the one an old style implies', () => {
    expect(normalizePassageMarkupOptions('blockquote-numbered', { verseNumbers: 'number', parentheses: false }).parentheses).toBe(false);
    expect(normalizePassageMarkupOptions('blockquote', { verseNumbers: 'first-full', parentheses: false }).parentheses).toBe(false);
  });

  it('keeps reference first on the first verse whatever was saved', () => {
    expect(normalizePassageMarkupOptions('reference-first', { referencePosition: 'after' }).referencePosition).toBe('first-verse');
  });

  it('is the default format and resolves in the catalog', () => {
    expect(DEFAULT_PASSAGE_FORMAT_ID).toBe('reference-first');
    expect(getPassageFormatEntry('reference-first')?.family).toBe('markup');
  });
});

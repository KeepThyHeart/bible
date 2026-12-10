import { describe, expect, it } from 'vitest';
import { usesDevanagari, widthsLookLikeMissingGlyphs } from './devanagariFont';

describe('Devanagari font detection', () => {
  it('equal widths for different letters mean missing glyphs', () => {
    expect(widthsLookLikeMissingGlyphs([16, 16, 16, 16])).toBe(true);
    expect(widthsLookLikeMissingGlyphs([18.2, 17.5, 16, 20])).toBe(false);
    expect(widthsLookLikeMissingGlyphs([16])).toBe(false);
  });

  it('knows which languages use the script', () => {
    expect(usesDevanagari('hi')).toBe(true);
    expect(usesDevanagari('hi-IN')).toBe(true);
    expect(usesDevanagari('hin')).toBe(true);
    expect(usesDevanagari('en')).toBe(false);
    expect(usesDevanagari(undefined)).toBe(false);
  });
});

import { describe, it, expect } from 'vitest';
import {
  DEFAULT_PRINT_PREFERENCES,
  buildPrintStylesheet,
  clampNotesMarginCm,
  normalizePrintPreferences,
  printLayoutFormatId,
  printNotesRuleHtml,
} from './printLayout';

describe('printLayout', () => {
  it('defaults to numbered verses with no notes margin', () => {
    expect(normalizePrintPreferences(undefined)).toEqual(DEFAULT_PRINT_PREFERENCES);
    expect(DEFAULT_PRINT_PREFERENCES.layout).toBe('numbered');
    expect(DEFAULT_PRINT_PREFERENCES.notesMargin).toBe(false);
  });

  it('keeps valid saved fields and repairs each bad one on its own', () => {
    expect(normalizePrintPreferences({ layout: 'blockquote', notesMargin: true, notesMarginCm: 6.5 }))
      .toEqual({ layout: 'blockquote', notesMargin: true, notesMarginCm: 6.5 });
    expect(normalizePrintPreferences({ layout: 'bogus', notesMargin: 'yes', notesMarginCm: 'wide' }))
      .toEqual(DEFAULT_PRINT_PREFERENCES);
    expect(normalizePrintPreferences({ layout: 'blockquote', notesMarginCm: 99 }))
      .toMatchObject({ layout: 'blockquote', notesMarginCm: 8 });
  });

  it('clamps and steps the margin width', () => {
    expect(clampNotesMarginCm(1)).toBe(3);
    expect(clampNotesMarginCm(20)).toBe(8);
    expect(clampNotesMarginCm(4.3)).toBe(4.5);
    expect(clampNotesMarginCm(NaN)).toBe(5);
  });

  it('maps layouts to formats', () => {
    expect(printLayoutFormatId('numbered')).toBe('blockquote-numbered');
    expect(printLayoutFormatId('blockquote')).toBe('blockquote');
    expect(printLayoutFormatId('preview')).toBeNull();
  });

  it('draws no quote line by default but does for the block-quote layout', () => {
    expect(buildPrintStylesheet(DEFAULT_PRINT_PREFERENCES)).not.toContain('border-inline-start: 2px');
    expect(buildPrintStylesheet({ ...DEFAULT_PRINT_PREFERENCES, layout: 'blockquote' }))
      .toContain('border-inline-start: 2px solid #000');
  });

  it('narrows the text column with an inline-end margin, only when on', () => {
    const off = buildPrintStylesheet(DEFAULT_PRINT_PREFERENCES);
    expect(off).not.toContain('padding-inline-end');
    expect(printNotesRuleHtml(DEFAULT_PRINT_PREFERENCES)).toBe('');
    const on = { ...DEFAULT_PRINT_PREFERENCES, notesMargin: true, notesMarginCm: 6 };
    const css = buildPrintStylesheet(on);
    expect(css).toContain('padding-inline-end: 6cm');
    expect(css).toContain('inset-inline-end: 6cm');
    expect(css).toContain('font-size: 14pt');
    expect(printNotesRuleHtml(on)).toContain('notes-rule');
  });
});

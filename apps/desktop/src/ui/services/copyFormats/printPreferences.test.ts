import { describe, it, expect, beforeEach } from 'vitest';
import { loadPrintPreferences, savePrintPreferences } from './printPreferences';

describe('printPreferences', () => {
  beforeEach(() => localStorage.clear());

  it('gives a first-time user numbered verses, no margin', () => {
    expect(loadPrintPreferences()).toEqual({ layout: 'numbered', notesMargin: false, notesMarginCm: 5 });
  });

  it('remembers the choices', () => {
    savePrintPreferences({ layout: 'blockquote', notesMargin: true, notesMarginCm: 7 });
    expect(loadPrintPreferences()).toEqual({ layout: 'blockquote', notesMargin: true, notesMarginCm: 7 });
  });

  it('is independent of the Copy dialog keys and survives garbage', () => {
    localStorage.setItem('bible-desktop-last-insert-format', 'blockquote');
    expect(loadPrintPreferences().layout).toBe('numbered');
    localStorage.setItem('bible-desktop-print-preferences', '{not json');
    expect(loadPrintPreferences().layout).toBe('numbered');
  });
});

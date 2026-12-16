import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import i18n from '../i18n';
import { webSettings } from '../stores/settingsRegistry';
import {
  getReferenceNumbering,
  onReferenceNumberingChange,
  setReferenceNumberingForTests,
  kjvRanges,
} from './referenceNumbering';

beforeEach(() => {
  localStorage.clear();
  webSettings.reset();
  setReferenceNumberingForTests(null);
});
afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('referenceNumbering', () => {
  it('is kjv for English, synodal for Russian, kjv for Russian + kjv pref', async () => {
    expect(getReferenceNumbering()).toBe('kjv');
    i18n.language = 'ru';
    expect(getReferenceNumbering()).toBe('synodal');
    webSettings.set('referenceNumbering', 'kjv');
    expect(getReferenceNumbering()).toBe('kjv');
    i18n.language = 'en';
  });

  it('notifies only on an actual change', () => {
    const cb = vi.fn();
    const off = onReferenceNumberingChange(cb);
    webSettings.set('referenceNumbering', 'kjv'); // en: still kjv
    expect(cb).not.toHaveBeenCalled();
    i18n.language = 'ru';
    webSettings.set('referenceNumbering', 'auto');
    expect(cb).toHaveBeenCalledWith('synodal');
    off();
    webSettings.set('referenceNumbering', 'kjv');
    expect(cb).toHaveBeenCalledTimes(1);
    i18n.language = 'en';
  });

  it('test override wins; kjvRanges converts under synodal', () => {
    setReferenceNumberingForTests('synodal');
    expect(getReferenceNumbering()).toBe('synodal');
    const out = kjvRanges([{ book: 19, chapter: 9, verse: 1 } as never]);
    expect(out.length).toBeGreaterThan(0);
    expect(kjvRanges([{ book: 19, chapter: 9 } as never], 'kjv')).toEqual([{ book: 19, chapter: 9 }]);
  });
});

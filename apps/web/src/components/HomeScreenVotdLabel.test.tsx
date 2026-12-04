import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../stores/moduleStore', () => ({
  moduleStore: { getBibleModules: () => [{ abbreviation: 'SYN', display_versification: 'synodal' }, { abbreviation: 'KJV' }] },
}));
vi.mock('../stores/bibleStore', () => ({ bibleStore: {} }));
vi.mock('../stores/commentaryStore', () => ({ commentaryStore: {} }));
vi.mock('../stores/searchStore', () => ({ searchStore: {} }));

import { votdRefLabel } from './HomeScreen';
import { setReferenceNumberingForTests } from '../utils/referenceNumbering';
import { setExtraReferenceLocales, extraReferenceLocalesVersion, onExtraReferenceLocalesChanged } from '../constants';

const v = (module: string, book: number, chapter: number, verse: number) =>
  ({ module, book, chapter, verse, text: 't' }) as never;

describe('votdRefLabel', () => {
  afterEach(() => setReferenceNumberingForTests(null));
  it('KJV numbering is unchanged', () => {
    setReferenceNumberingForTests('kjv');
    expect(votdRefLabel(v('KJV', 19, 23, 1))).toMatch(/23:1$/);
  });
  it('an English UI shows KJV numbers even for a Synodal-flagged Bible', () => {
    setReferenceNumberingForTests('kjv');
    expect(votdRefLabel(v('SYN', 19, 23, 1))).toMatch(/23:1$/);
  });
  it('a Russian UI shows Synodal numbers for an ordinary KJV Bible', () => {
    setReferenceNumberingForTests('synodal');
    expect(votdRefLabel(v('KJV', 19, 23, 1))).toMatch(/22:1$/);
  });
  it('converts once: KJV Ps 51:1 is 50:3, not converted twice', () => {
    setReferenceNumberingForTests('synodal');
    expect(votdRefLabel(v('KJV', 19, 51, 1))).toMatch(/50:3$/);
  });
  it('a title-only verse is labelled by chapter alone', () => {
    setReferenceNumberingForTests('synodal');
    expect(votdRefLabel(v('KJV', 22, 1, 1))).not.toMatch(/:/);
  });
});

describe('setExtraReferenceLocales', () => {
  it('notifies only on an actual change', () => {
    const fn = vi.fn();
    const off = onExtraReferenceLocalesChanged(fn);
    const before = extraReferenceLocalesVersion();
    setExtraReferenceLocales(['ru']);
    setExtraReferenceLocales(['ru', 'en']);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(extraReferenceLocalesVersion()).toBe(before + 1);
    off();
    setExtraReferenceLocales([]);
  });
});

import { describe, it, expect, vi } from 'vitest';

vi.mock('../stores/moduleStore', () => ({
  moduleStore: { getBibleModules: () => [{ abbreviation: 'SYN', display_versification: 'synodal' }, { abbreviation: 'KJV' }] },
}));
vi.mock('../stores/bibleStore', () => ({ bibleStore: {} }));
vi.mock('../stores/commentaryStore', () => ({ commentaryStore: {} }));
vi.mock('../stores/searchStore', () => ({ searchStore: {} }));

import { votdRefLabel } from './HomeScreen';
import { setExtraReferenceLocales, extraReferenceLocalesVersion, onExtraReferenceLocalesChanged } from '../constants';

const v = (module: string, book: number, chapter: number, verse: number) =>
  ({ module, book, chapter, verse, text: 't' }) as never;

describe('votdRefLabel', () => {
  it('KJV is unchanged', () => {
    expect(votdRefLabel(v('KJV', 19, 23, 1))).toMatch(/23:1$/);
  });
  it('a Synodal Bible uses its own numbering', () => {
    expect(votdRefLabel(v('SYN', 19, 23, 1))).toMatch(/22:1$/);
  });
  it('a title-only verse is labelled by chapter alone', () => {
    expect(votdRefLabel(v('SYN', 22, 1, 1))).not.toMatch(/:/);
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

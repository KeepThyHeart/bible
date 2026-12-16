import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  getReferenceNumbering,
  kjvRangesForParsed,
  kjvSpanForNavigation,
  kjvRanges,
  onReferenceNumberingChange,
  setReferenceNumberingForTests,
  useReferenceNumbering,
} from './referenceNumbering';
import { i18nService } from './I18nService';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import { parseReference, type ParsedReference } from './verseReferenceParser';

const PS = 19;
const ROM = 45;

function chapterRef(book: number, c: number, endChapter?: number): ParsedReference {
  return { book, bookName: '', startChapter: c, endChapter, isWholeBook: false, isWholeChapter: true, originalText: '' };
}
function verseRef(book: number, c: number, v: number, endV = v, endC = c): ParsedReference {
  return { book, bookName: '', startChapter: c, startVerse: v, endChapter: endC, endVerse: endV, isWholeBook: false, isWholeChapter: false, originalText: '' };
}

describe('referenceNumbering', () => {
  beforeEach(async () => {
    setReferenceNumberingForTests(null);
    usePreferencesStore.setState({ referenceNumbering: 'auto' });
    await i18nService.setLocale('en');
  });
  afterEach(async () => {
    usePreferencesStore.setState({ referenceNumbering: 'auto' });
    await i18nService.setLocale('en');
  });

  it('en -> kjv, ru -> synodal, ru + kjv pref -> kjv', async () => {
    expect(getReferenceNumbering()).toBe('kjv');
    await i18nService.setLocale('ru');
    expect(getReferenceNumbering()).toBe('synodal');
    usePreferencesStore.getState().setReferenceNumbering('kjv');
    expect(getReferenceNumbering()).toBe('kjv');
    usePreferencesStore.getState().setReferenceNumbering('auto');
    expect(getReferenceNumbering()).toBe('synodal');
  });

  it('notifies only on an actual change', async () => {
    const cb = vi.fn();
    const off = onReferenceNumberingChange(cb);
    usePreferencesStore.setState({ theme: 'dark' });
    expect(cb).not.toHaveBeenCalled();
    await i18nService.setLocale('ru');
    expect(cb).toHaveBeenLastCalledWith('synodal');
    expect(cb).toHaveBeenCalledTimes(1);
    usePreferencesStore.getState().setReferenceNumbering('kjv');
    expect(cb).toHaveBeenLastCalledWith('kjv');
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    usePreferencesStore.getState().setReferenceNumbering('auto');
    expect(cb).toHaveBeenCalledTimes(2);
    usePreferencesStore.setState({ theme: 'light' });
  });

  it('useReferenceNumbering follows the numbering', async () => {
    const { result } = renderHook(() => useReferenceNumbering());
    expect(result.current).toBe('kjv');
    await act(async () => {
      await i18nService.setLocale('ru');
    });
    expect(result.current).toBe('synodal');
  });

  it('test override wins', () => {
    setReferenceNumberingForTests('synodal');
    expect(getReferenceNumbering()).toBe('synodal');
  });

  it('kjv is a no-op', () => {
    expect(kjvRangesForParsed(chapterRef(PS, 22), 'kjv')).toEqual([{ book: PS, chapter: 22 }]);
    expect(kjvSpanForNavigation(verseRef(43, 3, 16, 18), 'kjv')).toEqual({ startId: 43003016, endId: 43003018 });
    expect(kjvSpanForNavigation(verseRef(43, 3, 16), 'kjv')).toEqual({ startId: 43003016 });
    expect(kjvRanges([{ book: PS, chapter: 22 }], 'kjv')).toEqual([{ book: PS, chapter: 22 }]);
  });

  it('Synodal Ps 22 is KJV Ps 23', () => {
    expect(kjvRangesForParsed(chapterRef(PS, 22), 'synodal')).toEqual([{ book: PS, chapter: 23 }]);
    expect(kjvSpanForNavigation(chapterRef(PS, 22), 'synodal')).toEqual({ startId: 19023001 });
  });

  it('Synodal Ps 113 spans KJV 114-115', () => {
    expect(kjvRangesForParsed(chapterRef(PS, 113), 'synodal')).toEqual([{ book: PS, chapter: 114, endChapter: 115 }]);
    expect(kjvSpanForNavigation(chapterRef(PS, 113), 'synodal')).toEqual({ startId: 19114001, endId: 19115018 });
  });

  it('Synodal Rom 14:24 is KJV 16:25 (45016025)', () => {
    expect(kjvSpanForNavigation(verseRef(ROM, 14, 24), 'synodal')).toEqual({ startId: 45016025 });
  });

  it('Synodal Rom 14 is two runs; navigation takes the first', () => {
    expect(kjvRangesForParsed(chapterRef(ROM, 14), 'synodal')).toHaveLength(2);
    expect(kjvSpanForNavigation(chapterRef(ROM, 14), 'synodal')?.startId).toBe(45014001);
  });

  it('Synodal-only Ps 151 gives nothing', () => {
    expect(kjvRangesForParsed(chapterRef(PS, 151), 'synodal')).toEqual([]);
    expect(kjvSpanForNavigation(chapterRef(PS, 151), 'synodal')).toBeNull();
  });

  it('English book names parse and convert too', () => {
    const ref = parseReference('Psalms 22');
    expect(ref).not.toBeNull();
    expect(kjvRangesForParsed(ref!, 'synodal')).toEqual([{ book: PS, chapter: 23 }]);
  });
});

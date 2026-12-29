import { describe, it, expect } from 'vitest';
import { readingToPassages, listenItemsFor } from './listen';
import { vid, bookEnd, versesInChapter } from './versification';
import type { TodayView } from './scheduler';

describe('readingToPassages', () => {
  it('a whole chapter has no verses; several chapters have an end chapter', () => {
    expect(readingToPassages({ start: vid(18, 1, 1), end: vid(18, 1, versesInChapter(18, 1)) })).toEqual([{ book: 18, chapter: 1 }]);
    expect(readingToPassages({ start: vid(18, 1, 1), end: vid(18, 3, versesInChapter(18, 3)) })).toEqual([{ book: 18, chapter: 1, endChapter: 3 }]);
  });
  it('partial readings keep their verses', () => {
    expect(readingToPassages({ start: vid(18, 1, 1), end: vid(18, 1, 12) })).toEqual([{ book: 18, chapter: 1, verse: 1, endVerse: 12 }]);
    expect(readingToPassages({ start: vid(18, 1, 5), end: vid(18, 1, versesInChapter(18, 1)) })).toEqual([{ book: 18, chapter: 1, verse: 5 }]);
    expect(readingToPassages({ start: vid(18, 2, 3), end: vid(18, 4, 5) })).toEqual([{ book: 18, chapter: 2, verse: 3, endChapter: 4, endVerse: 5 }]);
    expect(readingToPassages({ start: vid(18, 1, 1), end: vid(18, 2, 5) })).toEqual([{ book: 18, chapter: 1, endChapter: 2, endVerse: 5 }]);
  });
  it('a reading across books gives one passage per book', () => {
    const r = readingToPassages({ start: vid(1, 50, 1), end: vid(2, 1, 22) });
    expect(r).toEqual([{ book: 1, chapter: 50 }, { book: 2, chapter: 1 }]);
    expect(bookEnd(1)).toBeGreaterThan(0);
  });
});

describe('listenItemsFor', () => {
  const view = (over: Partial<TodayView>): TodayView => ({
    day: 3, restDay: false, completed: false, notStarted: false,
    readings: [
      { index: 0, reading: { start: vid(18, 1, 1), end: vid(18, 1, 12) }, done: true, verses: 12 },
      { index: 1, reading: { start: vid(19, 1, 1), end: vid(19, 1, 6) }, done: false, verses: 6 },
    ],
    ...over,
  } as TodayView);
  it('is the unread readings of today, in order', () => {
    const items = listenItemsFor(view({}));
    expect(items.map(i => [i.day, i.reading])).toEqual([[3, 1]]);
  });
  it('is nothing on a rest day or a finished plan', () => {
    expect(listenItemsFor(view({ restDay: true }))).toEqual([]);
    expect(listenItemsFor(view({ completed: true }))).toEqual([]);
    expect(listenItemsFor(view({ day: null }))).toEqual([]);
  });
});

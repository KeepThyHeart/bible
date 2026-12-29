/**
 * Listening to a plan day: today's unread readings as a list of passages for the audio player.
 * Pure and browser-safe; the audio package turns these into its own queue (same shape, no import).
 */
import type { Reading } from './types';
import type { TodayView } from './scheduler';
import { splitVid, versesInChapter } from './versification';

/** A contiguous passage: the shape of the audio player's passage. */
export interface ListenPassage {
  book: number;
  chapter: number;
  verse?: number;
  endChapter?: number;
  endVerse?: number;
}

/** One reading of a plan day, as the passages it plays (more than one when it crosses a book). */
export interface ListenItem {
  day: number;
  /** Index of the reading within the day (what the plan ticks). */
  reading: number;
  passages: ListenPassage[];
}

/** The most readings one listening session holds. */
export const MAX_LISTEN_ITEMS = 20;

/** A reading's passages: one per book it touches. Whole chapters carry no verse numbers. */
export function readingToPassages(r: Pick<Reading, 'start' | 'end'>): ListenPassage[] {
  const out: ListenPassage[] = [];
  const a0 = splitVid(r.start);
  const z0 = splitVid(r.end);
  for (let book = a0.book; book <= z0.book; book++) {
    const first = book === a0.book ? a0 : { book, chapter: 1, verse: 1 };
    const lastCh = book === z0.book ? z0.chapter : Math.max(1, countChapters(book));
    const lastV = book === z0.book ? z0.verse : versesInChapter(book, lastCh);
    const p: ListenPassage = { book, chapter: first.chapter };
    const endsChapter = lastV === versesInChapter(book, lastCh);
    const startsChapter = first.verse === 1;
    if (lastCh !== first.chapter) p.endChapter = lastCh;
    if (!(startsChapter && endsChapter)) {
      if (!startsChapter || lastCh === first.chapter) p.verse = first.verse;
      if (!endsChapter) p.endVerse = lastV;
    }
    out.push(p);
  }
  return out;
}

function countChapters(book: number): number {
  let n = 0;
  while (versesInChapter(book, n + 1) > 0) n++;
  return n;
}

/** Today's unread readings, in order. Nothing on a rest day, before the start, or when the plan is done. */
export function listenItemsFor(view: TodayView): ListenItem[] {
  if (view.day === null || view.restDay || view.completed || view.notStarted) return [];
  const items: ListenItem[] = [];
  for (const r of view.readings) {
    if (r.done) continue;
    items.push({ day: view.day, reading: r.index, passages: readingToPassages(r.reading) });
    if (items.length >= MAX_LISTEN_ITEMS) break;
  }
  return items;
}

/**
 * The `readerVerseBlocks` slot item (task 0196, reworked in task 0222 R3-6): called for every verse the reader
 * draws, so it stays cheap and loads the block UI only for the verses that need it. Every reading in the chapter
 * (`readingsInChapter`: today's, those of the days near it and the opened one, ticked or not) has a start banner in
 * each of its chapters and an end banner after its last verse, so a plan reads on from day to day.
 */
import React, { lazy, Suspense, useEffect } from 'react';
import { ReadingPlans } from '@bible/core/browser';
import type { ReaderVerseBlockProps } from '../../host/slots';
import { useReadingPlanStore } from '../useReadingPlanStore';
import { readingsInChapter, useActiveReadingStore, type ActiveReadingInfo, type ReaderReading } from '../useActiveReadingStore';
import type { EndBlockModel, StartBlockModel } from './ReadingBlocks';

const StartOfReadingBlock = lazy(() => import('./ReadingBlocks').then((m) => ({ default: m.StartOfReadingBlock })));
const EndOfReadingBlock = lazy(() => import('./ReadingBlocks').then((m) => ({ default: m.EndOfReadingBlock })));

/** The start banner of a reading in a chapter it covers. */
export function startModelOf(r: ReaderReading, book: number, chapter: number): StartBlockModel {
  return {
    ...r, chapter: ReadingPlans.chapterOf(r.reading, book, chapter),
    chapterId: book * 1000 + chapter,
  };
}

const endModelOf = (r: ReaderReading, book: number, chapter: number): EndBlockModel =>
  ({ ...r, chapter: ReadingPlans.chapterOf(r.reading, book, chapter) });

/** End-block models for the readings that end in this chapter. */
export function endModelsForChapter(
  todays: readonly ReadingPlans.TodayView[], info: ActiveReadingInfo | null, book: number, chapter: number,
): EndBlockModel[] {
  return readingsInChapter(todays, info, book, chapter)
    .filter((r) => ReadingPlans.endsInChapter(r.reading, book, chapter)).map((r) => endModelOf(r, book, chapter));
}

/** True when this is the first verse of the chapter on screen that belongs to the reading. */
function opensHere(reading: ReadingPlans.Reading, verseId: number, prev: number | null, next: number | null): boolean {
  if (ReadingPlans.blockPlacement(reading, verseId, prev, next).start) return true;
  return prev === null && reading.start < verseId && reading.end >= verseId;
}

const ReadingPlanVerseBlocks: React.FC<ReaderVerseBlockProps> = ({ verseId, prevVerseId, nextVerseId, position, inParagraph }) => {
  const info = useActiveReadingStore((s) => s.info);
  const todays = useReadingPlanStore((s) => s.todays);
  const ensureLoaded = useReadingPlanStore((s) => s.ensureLoaded);
  useEffect(() => { void ensureLoaded(); }, [ensureLoaded]);

  const { book, chapter } = ReadingPlans.splitVid(verseId);
  const readings = readingsInChapter(todays, info, book, chapter).filter((r) => (position === 'before'
    ? opensHere(r.reading, verseId, prevVerseId, nextVerseId)
    : ReadingPlans.blockPlacement(r.reading, verseId, prevVerseId, nextVerseId).end));
  if (readings.length === 0) return null;
  return (
    <Suspense fallback={null}>
      {readings.map((r) => {
        const key = `${r.enrollmentId}:${r.day}:${r.index}`;
        return position === 'before'
          ? <StartOfReadingBlock key={key} model={startModelOf(r, book, chapter)} inParagraph={inParagraph} />
          : <EndOfReadingBlock key={key} model={endModelOf(r, book, chapter)} inParagraph={inParagraph} />;
      })}
    </Suspense>
  );
};

export default ReadingPlanVerseBlocks;

/**
 * The `readerChapterEnd` slot item (task 0222 R3-6): what the reading plan adds at the end of a chapter.
 *  - A reading that goes on past this chapter (see `readingsInChapter`): a banner with "Continue
 *    reading: Genesis 5 (chapter 2 of 3)", which goes to the next chapter like the reader's own next link.
 *  - Study and Parallel views have no per-verse slot, so the end block of a reading that ends in this chapter is
 *    drawn here. Standard and Reading modes draw it after the verse (`ReadingPlanVerseBlocks`).
 * Draws nothing for a reader with no plans.
 */
import React, { lazy, Suspense, useEffect } from 'react';
import { ReadingPlans } from '@bible/core/browser';
import type { ReaderChapterEndProps } from '../../host/slots';
import { useI18n } from '../../../contexts/useI18n';
import { rpTextWith } from '../rpText';
import { useReadingPlanStore } from '../useReadingPlanStore';
import { isSameReading, readingsInChapter, useActiveReadingStore } from '../useActiveReadingStore';
import { endModelsForChapter } from './ReadingPlanVerseBlocks';
import { useReadingPlanLabels } from './useReadingPlanLabels';

const ContinueReadingBlock = lazy(() => import('./ReadingBlocks').then((m) => ({ default: m.ContinueReadingBlock })));
const EndOfReadingBlock = lazy(() => import('./ReadingBlocks').then((m) => ({ default: m.EndOfReadingBlock })));

const ReadingPlanChapterEnd: React.FC<ReaderChapterEndProps> = ({ book, chapter, displayMode, onNext }) => {
  const { t } = useI18n();
  const labels = useReadingPlanLabels();
  const todays = useReadingPlanStore((s) => s.todays);
  const ensureLoaded = useReadingPlanStore((s) => s.ensureLoaded);
  const info = useActiveReadingStore((s) => s.info);
  useEffect(() => { void ensureLoaded(); }, [ensureLoaded]);

  const tx = (key: string, fallback: string, params: Record<string, unknown> = {}) => rpTextWith(t, key, fallback, params);

  // The reading that goes on past this chapter: the opened one, else the first unticked one, else a ticked one.
  const continuing = readingsInChapter(todays, info, book, chapter).filter((r) => {
    const at = ReadingPlans.chapterOf(r.reading, book, chapter);
    return !!at && at.n < at.count;
  });
  const going = continuing.find((r) => !!info && isSameReading(r, info)) ?? continuing.find((r) => !r.done) ?? continuing[0];

  const ends = displayMode === 'study' || displayMode === 'parallel' ? endModelsForChapter(todays, info, book, chapter) : [];
  if (!going && ends.length === 0) return null;

  const first = going ? ReadingPlans.chapterOf(going.reading, book, chapter) : null;
  const next = going ? ReadingPlans.nextChapterIn(going.reading, book, chapter) : null;
  const nextName = next ? `${labels.bookName(next.book)} ${next.chapter}` : `${labels.bookName(book)} ${chapter + 1}`;
  return (
    <div data-testid="reading-plan-chapter-end">
      {first ? (
        <Suspense fallback={null}>
          <ContinueReadingBlock onNext={onNext}
            text={`${tx('readingPlans.reader.continueChapter', 'Continue reading: {chapter}', { chapter: nextName })} (${
              tx('readingPlans.reader.chapterOf', 'chapter {n} of {count}', { n: first.n + 1, count: first.count })})`} />
        </Suspense>
      ) : null}
      {ends.length > 0 ? (
        <Suspense fallback={null}>
          {ends.map((m) => <EndOfReadingBlock key={`${m.enrollmentId}:${m.day}:${m.index}`} model={m} inParagraph={false} />)}
        </Suspense>
      ) : null}
    </div>
  );
};

export default ReadingPlanChapterEnd;

/**
 * The reader's "start of reading" and "end of reading" blocks (task 0196, reworked in task 0222 R3-6). The start
 * block is the one banner at the top of each chapter of a reading, before its first verse there: what is being read, Mark
 * read or, once read, the way on (`StartActions`), the way back to Reading plans and a close button. The end block
 * follows the last verse of a reading: one primary button that marks it read and goes on to the next
 * due reading (or just marks it, for the last one, and then says the day is done), the passage's name, an Undo link
 * once it is marked, the same link back. It never marks anything by itself. Separate from the chapter links the
 * reader shows at the end of a chapter.
 */
import React, { useRef, useState } from 'react';
import type { ReadingPlans } from '@bible/core/browser';
import { useI18n } from '../../../contexts/useI18n';
import { getReadingPlanService } from '../readingPlansAPI';
import { openReadingPlans, useReadingPlansShownBeside } from '../openBeside';
import { rpTextWith } from '../rpText';
import { markReadingFromReader, openPlanReading } from '../useActiveReadingStore';
import ReadingPlanMark from './ReadingPlanMark';
import StartActions from './StartActions';
import { useStartText } from './useStartText';
import { useReadingPlanLabels } from './useReadingPlanLabels';

/** Everything the start banner shows about one reading, in the chapter on screen. */
export interface StartBlockModel {
  enrollmentId: string;
  planKey: string;
  planName: string;
  day: number;
  index: number;
  reading: ReadingPlans.Reading;
  done: boolean;
  /** One of today's readings (else one of a day near it, or one opened from a plan). */
  today: boolean;
  /** A reading of the day before today's. */
  previousDay: boolean;
  /** For a reading of another day: today's first unread reading, or null when today's are done. */
  todayDue: ReadingPlans.PlanReadingRef | null;
  /** Where "continue" goes once it is read, or null. */
  next: ReadingPlans.PlanReadingRef | null;
  chapter: { n: number; count: number } | null;
  /** book * 1000 + chapter. */
  chapterId: number;
}

interface StartBlockProps {
  model: StartBlockModel;
  /** Inside a Reading-mode paragraph: use spans only (block-displayed). */
  inParagraph: boolean;
}

/** Everything the end block shows about one reading. */
export interface EndBlockModel {
  enrollmentId: string;
  planKey: string;
  planName: string;
  day: number;
  index: number;
  reading: ReadingPlans.Reading;
  done: boolean;
  /** Where "continue" goes; null when nothing is left to read in the day. */
  next: ReadingPlans.PlanReadingRef | null;
  /** The plan day to go on with (for "Read ahead"), or null at the plan's end. */
  nextDay: number | null;
  /** "chapter n of count" for the chapter on screen, when the reading spans several. */
  chapter: { n: number; count: number } | null;
}

interface EndBlockProps {
  model: EndBlockModel;
  inParagraph: boolean;
}

const base: React.CSSProperties = {
  display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem', textAlign: 'start', textIndent: 0, userSelect: 'none',
  fontSize: '0.8125rem', lineHeight: 1.4, padding: '0.375rem 0.75rem', margin: '0.75rem 0',
  borderInlineStart: '3px solid var(--theme-accent-primary, #3b82f6)', borderRadius: 4,
  backgroundColor: 'var(--theme-bg-secondary)', color: 'var(--theme-text-secondary)', fontFamily: 'var(--ui-font-family, system-ui, sans-serif)',
};

/** The quiet way back to Reading plans, the same at both ends of a reading; none while they are on show beside. */
const BackToPlansLink: React.FC = () => {
  const { t } = useI18n();
  const shownBeside = useReadingPlansShownBeside();
  if (shownBeside) return null;
  return (
    <button type="button" className="kth-link kth-link--muted" onClick={() => { void openReadingPlans(); }}>
      {rpTextWith(t, 'readingPlans.nav.backToPlans', 'Back to reading plans')}
    </button>
  );
};

/** Banners closed this session, as `enrollment:day:index:chapter id`. */
const dismissed = new Set<string>();

/** Tests only. */
export function resetStartBlocksForTests(): void {
  dismissed.clear();
}

export const StartOfReadingBlock: React.FC<StartBlockProps> = ({ model, inParagraph }) => {
  const { t } = useI18n();
  const startText = useStartText();
  const [, bump] = useState(0);
  const rootRef = useRef<HTMLElement | null>(null);
  const key = `${model.enrollmentId}:${model.day}:${model.index}:${model.chapterId}`;
  if (dismissed.has(key)) return null;

  const Root = inParagraph ? 'span' : 'div';
  return (
    <Root ref={rootRef as React.Ref<never>} tabIndex={-1} style={{ ...base, outline: 'none' }} role="note" data-testid="reading-plan-start-block">
      <ReadingPlanMark />
      <span>{startText(model)}</span>
      <StartActions model={model} rootRef={rootRef} />
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', marginInlineStart: 'auto' }}>
        <BackToPlansLink />
        <button type="button" className="kth-btn kth-btn--sm kth-btn--ghost" aria-label={t('readingPlans.bar.dismiss')}
          onClick={() => { dismissed.add(key); bump((n) => n + 1); }}>
          ×
        </button>
      </span>
    </Root>
  );
};

/** The end banner's look: roomier than the start strip, in the main text colour. */
const endBase: React.CSSProperties = { ...base, padding: '0.625rem 0.875rem', gap: '0.375rem 0.75rem', color: 'var(--theme-text-primary)' };

/** At the end of a chapter the reading goes on past: the end banner's look, with the way to the next chapter. */
export const ContinueReadingBlock: React.FC<{ text: string; onNext: () => void }> = ({ text, onNext }) => (
  <div style={endBase} role="note" data-testid="reading-plan-continue-block">
    <ReadingPlanMark />
    <button type="button" className="kth-btn kth-btn--sm" data-testid="reading-plan-continue" onClick={onNext}>{text}</button>
    <span style={{ marginInlineStart: 'auto' }}><BackToPlansLink /></span>
  </div>
);

export const EndOfReadingBlock: React.FC<EndBlockProps> = ({ model, inParagraph }) => {
  const { t } = useI18n();
  const labels = useReadingPlanLabels();
  const tx = (key: string, fallback: string, params: Record<string, unknown> = {}) => rpTextWith(t, key, fallback, params);
  const [failed, setFailed] = useState(false);
  const Root = inParagraph ? 'span' : 'div';
  const { next, done } = model;
  const passage = labels.formatReading(model.reading);
  const rootRef = useRef<HTMLElement | null>(null);
  const ref = { enrollmentId: model.enrollmentId, day: model.day, index: model.index };
  const run = (p: Promise<void>) => { setFailed(false); void p.catch(() => setFailed(true)); };
  // The clicked button disappears once the reading is marked or unmarked. Hand focus to the block first: focus
  // dropping to <body> makes the reader take it back and scroll the chapter to its top.
  const focusBlock = () => rootRef.current?.focus({ preventScroll: true });
  const markOnly = () => { focusBlock(); run(markReadingFromReader(ref, true)); };
  const undo = () => { focusBlock(); run(markReadingFromReader(ref, false)); };
  const markAndContinue = () => {
    focusBlock();
    run(markReadingFromReader(ref, true).then(() => {
      if (next) openPlanReading({ enrollmentId: model.enrollmentId, day: next.day, index: next.index, reading: next.reading });
    }));
  };
  const readAhead = () => run((async () => {
    const detail = await getReadingPlanService().detail(model.enrollmentId);
    const reading = detail.plan.days[(model.nextDay ?? 1) - 1]?.readings[0];
    if (reading && model.nextDay) openPlanReading({ enrollmentId: model.enrollmentId, day: model.nextDay, index: 0, reading });
  })());
  const nextText = next ? labels.formatReading(next.reading) : '';
  const chapterText = model.chapter && model.chapter.count > 1
    ? tx('readingPlans.reader.chapterOf', 'chapter {n} of {count}', { n: model.chapter.n, count: model.chapter.count }) : '';
  return (
    <Root ref={rootRef as React.Ref<never>} tabIndex={-1} style={{ ...endBase, outline: 'none' }} role="note" data-testid="reading-plan-end-block">
      <ReadingPlanMark />
      <span style={{ fontWeight: 600 }}>{t('readingPlans.reader.end')}{chapterText ? ` (${chapterText})` : ''}</span>
      <span>{passage}</span>
      {done ? (
        <>
          <span style={{ color: 'var(--theme-success, #2e7d32)' }}>{t('readingPlans.reader.markedRead')}</span>
          <button type="button" className="kth-link kth-link--underline" onClick={undo}>{tx('readingPlans.behind.undo', 'Undo')}</button>
        </>
      ) : next ? (
        <button type="button" className="kth-btn kth-btn--sm kth-btn--primary" onClick={markAndContinue}>
          {tx('readingPlans.reader.markContinue', 'Mark read and continue: {reading}', { reading: nextText })}
        </button>
      ) : (
        <button type="button" className="kth-btn kth-btn--sm kth-btn--primary" onClick={markOnly}>
          {tx('readingPlans.reader.markRead', 'Mark as read')}
        </button>
      )}
      <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center', marginInlineStart: 'auto' }}>
        {failed ? <span role="alert" style={{ color: 'var(--theme-error, #c0392b)' }}>{t('readingPlans.reader.failed')}</span> : null}
        <BackToPlansLink />
        {done && next ? (
          <button type="button" className="kth-btn kth-btn--sm kth-btn--primary" aria-label={tx('readingPlans.reader.nextNamed', 'Next reading: {reading}', { reading: nextText })}
            onClick={() => openPlanReading({ enrollmentId: model.enrollmentId, day: next.day, index: next.index, reading: next.reading })}>
            {tx('readingPlans.reader.nextShort', 'Next: {reading}', { reading: nextText })}
          </button>
        ) : null}
        {!next && done ? <span style={{ fontWeight: 600 }}>{tx('readingPlans.reader.dayDone', 'Day {day} done', { day: model.day })}</span> : null}
        {!next && done && model.nextDay ? (
          <button type="button" className="kth-link" onClick={readAhead}>
            {tx('readingPlans.reader.readAhead', 'Read ahead: Day {day}', { day: model.nextDay })}
          </button>
        ) : null}
      </span>
    </Root>
  );
};

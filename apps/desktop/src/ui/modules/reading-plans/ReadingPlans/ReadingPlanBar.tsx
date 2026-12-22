/**
 * The reading's banner for the Bible pane's Study and Parallel views, which cannot draw one among the verses (the
 * other modes have `StartOfReadingBlock` at the start of the chapter and no bar; task 0073, reworked in task 0222
 * R3-2). A slim bar for each reading in the chapter (`readingsInChapter`: today's, those of the days near it and the
 * opened one) names it, offers to mark it read or to go on (`StartActions`) and to go to Reading plans (unless they
 * are on show beside the Bible). Shows nothing when there are no plans, so a reader without plans pays one IPC call
 * on mount.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../../contexts/useI18n';
import { openReadingPlans, useReadingPlansShownBeside } from '../openBeside';
import { useReadingPlanStore } from '../useReadingPlanStore';
import { readingsInChapter, useActiveReadingStore } from '../useActiveReadingStore';
import type { StartBlockModel } from './ReadingBlocks';
import ReadingPlanMark from './ReadingPlanMark';
import { startModelOf } from './ReadingPlanVerseBlocks';
import StartActions from './StartActions';
import { useStartText } from './useStartText';

interface Props {
  currentBook: number;
  currentChapter: number;
  displayMode?: string;
}

/** Bars closed this session, as `enrollment:day:index:chapter id`. */
const dismissed = new Set<string>();

/** Standard and Reading modes draw a banner before the reading's first verse instead (`StartOfReadingBlock`). */
const hasVerseBlocks = (displayMode: string | undefined) => displayMode === 'standard' || displayMode === 'reading';

const keyOf = (m: StartBlockModel) => `${m.enrollmentId}:${m.day}:${m.index}:${m.chapterId}`;

const BarRow: React.FC<{ model: StartBlockModel; onDismiss: () => void }> = ({ model, onDismiss }) => {
  const { t } = useI18n();
  const startText = useStartText();
  const shownBeside = useReadingPlansShownBeside();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const text = startText(model);
  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="flex items-center gap-sm px-md py-xs text-sm border-b border-border"
      style={{ backgroundColor: 'var(--theme-bg-secondary)', color: 'var(--theme-text-primary)', outline: 'none' }}
      role="status"
    >
      <ReadingPlanMark />
      <span className="flex-1 min-w-0 truncate" title={text}>{text}</span>
      <StartActions model={model} rootRef={rootRef} />
      {shownBeside ? null : (
        <button type="button" className="kth-btn kth-btn--sm" onClick={() => { void openReadingPlans(); }}>
          {t('readingPlans.title')}
        </button>
      )}
      <button type="button" className="kth-btn kth-btn--sm kth-btn--ghost" aria-label={t('readingPlans.bar.dismiss')} onClick={onDismiss}>
        ×
      </button>
    </div>
  );
};

const ReadingPlanBar: React.FC<Props> = ({ currentBook, currentChapter, displayMode }) => {
  const todays = useReadingPlanStore((s) => s.todays);
  const ensureLoaded = useReadingPlanStore((s) => s.ensureLoaded);
  const info = useActiveReadingStore((s) => s.info);
  const [, bump] = useState(0);

  useEffect(() => { void ensureLoaded(); }, [ensureLoaded]);

  if (hasVerseBlocks(displayMode) || !(currentBook > 0 && currentChapter > 0)) return null;
  const models = readingsInChapter(todays, info, currentBook, currentChapter)
    .map((r) => startModelOf(r, currentBook, currentChapter)).filter((m) => !dismissed.has(keyOf(m)));
  if (models.length === 0) return null;
  return (
    <div className="flex flex-col" data-testid="reading-plan-bar">
      {models.map((m) => (
        <BarRow key={keyOf(m)} model={m} onDismiss={() => { dismissed.add(keyOf(m)); bump((n) => n + 1); }} />
      ))}
    </div>
  );
};

/** Tests only. */
export function resetReadingPlanBarForTests(): void {
  dismissed.clear();
}

export default ReadingPlanBar;

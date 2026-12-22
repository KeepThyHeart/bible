/**
 * What the banner at the top of a reading offers (the start block and the Study / Parallel bar): Mark read, or
 * once read Undo and the next due reading. The same in every chapter of the reading. Another day's
 * reading leads to today's while that is unread: "Start today's reading".
 */
import React, { useState } from 'react';
import { useI18n } from '../../../contexts/useI18n';
import { rpTextWith } from '../rpText';
import { isSameReading, markReadingFromReader, openPlanReading, useActiveReadingStore } from '../useActiveReadingStore';
import type { StartBlockModel } from './ReadingBlocks';
import { useReadingPlanLabels } from './useReadingPlanLabels';

const StartActions: React.FC<{ model: StartBlockModel; rootRef: React.RefObject<HTMLElement | null> }> = ({ model, rootRef }) => {
  const { t } = useI18n();
  const labels = useReadingPlanLabels();
  const [failed, setFailed] = useState(false);
  const { enrollmentId, day, index, done, next, previousDay, todayDue } = model;
  const opened = useActiveReadingStore((st) => !!st.info && isSameReading(st.info, model));
  const mark = (value: boolean) => {
    // The clicked button goes: keep focus in the banner, or the reader takes it back and scrolls to the top.
    rootRef.current?.focus({ preventScroll: true });
    setFailed(false);
    void markReadingFromReader({ enrollmentId, day, index }, value).catch(() => setFailed(true));
  };
  // Another day's reading leads to today's while that is unread: once this one's day is read, or when the reader only
  // came by a later day's reading (one opened from the plan was chosen, so it keeps Mark read).
  const toToday = todayDue && (done ? next?.day !== day : !previousDay && !opened) ? todayDue : null;
  const target = toToday ?? (done ? next : null);
  return (
    <>
      {done && !(toToday && previousDay) ? (
        <>
          <span style={{ color: 'var(--theme-success, #2e7d32)' }}>{t('readingPlans.reader.markedRead')}</span>
          <button type="button" className="kth-link kth-link--underline" onClick={() => mark(false)}>{rpTextWith(t, 'readingPlans.behind.undo', 'Undo')}</button>
        </>
      ) : null}
      {target ? (
        <button type="button" className="kth-btn kth-btn--sm kth-btn--primary"
          onClick={() => openPlanReading({ enrollmentId, day: target.day, index: target.index, reading: target.reading })}>
          {toToday
            ? rpTextWith(t, 'readingPlans.bar.startToday', "Start today's reading")
            : rpTextWith(t, 'readingPlans.reader.nextShort', 'Next: {reading}', { reading: labels.formatReading(target.reading) })}
        </button>
      ) : null}
      {!done && !toToday ? (
        <button type="button" className="kth-btn kth-btn--sm kth-btn--primary" onClick={() => mark(true)}>{t('readingPlans.bar.markRead')}</button>
      ) : null}
      {failed ? <span role="alert" style={{ color: 'var(--theme-error, #c0392b)' }}>{t('readingPlans.reader.failed')}</span> : null}
    </>
  );
};

export default StartActions;

import { useEffect, useRef } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { PerfectMark } from './StepMarks';

export interface StepCardProps {
  /** What the step is for. */
  purpose: string | null;
  reading: Explore.StepReading | null;
  /** A finished step: its best score. */
  best?: number;
  perfect?: boolean;
  /** Why it cannot be played yet (held, after the others). */
  reason?: string;
  onStart?: () => void;
  onPlayAgain?: () => void;
  /** "I know this part": a quiet link, only where the step may be tested out. */
  onKnow?: () => void;
  onReadHere: () => void;
  onOpenBible: () => void;
}

/** The card before a step's first question (and where a finished or waiting step opens): purpose, what to read, Start. */
export function StepCard({ purpose, reading, best, perfect, reason, onStart, onPlayAgain, onKnow, onReadHere, onOpenBible }: StepCardProps) {
  const { t } = useTranslation();
  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => { main.current?.focus({ preventScroll: true }); }, []);
  const ref = reading ? Explore.rangesRef(reading.ranges, getLocalizedBookName) : '';
  return (
    <div class="explore-section__card explore-stepcard" data-fk="step-card">
      {purpose ? <p class="explore-stepcard__purpose">{purpose}</p> : null}
      {reason ? <p class="explore-stepcard__reason" role="status">{reason}</p> : null}
      {best !== undefined ? <p class="explore-stepcard__best"><b>{t('explore.step.card.best', { score: best })}</b> {perfect ? <PerfectMark /> : null}</p> : null}
      {reading ? (
        <div class="explore-stepcard__read" data-fk="step-reading" data-reading={reading.kind}>
          <span class="explore-stepcard__readtext">{t(`explore.step.reading.card.${reading.kind}`, { ref })}</span>
          <span class="explore-stepcard__readbtns">
            <button type="button" class="kth-btn" data-fk="read-here" onClick={onReadHere}>{t('explore.step.card.readHere')}</button>
            <button type="button" class="kth-btn" data-fk="open-bible" onClick={onOpenBible}>{t('explore.section.openInBible')}</button>
          </span>
        </div>
      ) : null}
      <div class="explore-section__row">
        {onStart ? <button type="button" class="kth-btn kth-btn--primary explore-btn--big" ref={main} data-fk="start-step" onClick={onStart}>{t('explore.step.card.start')}</button> : null}
        {onPlayAgain ? <button type="button" class="kth-btn kth-btn--primary explore-btn--big" ref={main} data-fk="play-again" onClick={onPlayAgain}>{t('explore.step.card.playAgain')}</button> : null}
        {onKnow ? <button type="button" class="explore-linkbtn" data-fk="know" onClick={onKnow}>{t('explore.step.knowIt')}</button> : null}
      </div>
    </div>
  );
}

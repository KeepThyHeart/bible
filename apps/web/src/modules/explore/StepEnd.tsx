import { useEffect, useRef } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import type { Explore } from '@bible/core/browser';
import { Mark } from './Marks';
import { PerfectMark } from './StepMarks';

export interface StepEndProps {
  outcome: Explore.StepOutcome;
  /** The next open step of the section, or null (then the section page is next). */
  hasNext: boolean;
  /** Plain-words dates after the section was finished (the next review), or null. */
  reviewLine: string | null;
  onNext: () => void;
  onPlayAgain: () => void;
  onSection: () => void;
}

/** End of a step: the result, the best score, Next step (main) and Play again. */
export function StepEnd({ outcome, hasNext, reviewLine, onNext, onPlayAgain, onSection }: StepEndProps) {
  const { t } = useTranslation();
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus({ preventScroll: true }); }, []);
  const tested = outcome.mode === 'testout';
  const title = tested ? t('explore.step.end.titleTested') : outcome.mode === 'replay' ? t('explore.step.end.titleReplay') : t('explore.step.end.title');
  return (
    <div class="explore-section__card explore-end" role="status">
      <div class="explore-end__check"><Mark state="done" size={72} quiet /></div>
      <h2 class="explore-end__title" tabIndex={-1} ref={h}>{title}</h2>
      {/* rtl-physical: "right" is a score count, not a CSS property */}
      <p class="explore-end__result">{t('explore.step.end.result', { right: outcome.right, asked: outcome.asked, score: outcome.score })}</p>
      {outcome.perfect ? <p class="explore-end__perfect"><PerfectMark /></p> : null}
      {outcome.best !== undefined ? (
        <p class="explore-end__best">{t('explore.step.end.best', { score: outcome.best })}{outcome.raised && !outcome.newStep ? ` · ${t('explore.step.end.newBest')}` : ''}</p>
      ) : null}
      {outcome.right < outcome.asked && !outcome.sectionDone && !tested ? <p class="explore-end__again">{t('explore.step.end.comeBack')}</p> : null}
      {outcome.sectionDone ? <p class="explore-end__section"><b>{t('explore.step.end.sectionDone')}</b></p> : null}
      {reviewLine ? <p class="explore-end__review">{reviewLine}</p> : null}
      <div class="explore-section__row explore-end__row">
        {hasNext
          ? <button type="button" class="kth-btn kth-btn--primary" data-fk="next-step" onClick={onNext}>{t('explore.step.end.nextStep')}</button>
          : <button type="button" class="kth-btn kth-btn--primary" data-fk="to-section" onClick={onSection}>{t('explore.step.end.toSection')}</button>}
        {tested ? null : <button type="button" class="kth-btn" data-fk="play-again" onClick={onPlayAgain}>{t('explore.step.end.playAgain')}</button>}
        {hasNext ? <button type="button" class="kth-btn" onClick={onSection}>{t('explore.step.end.toSection')}</button> : null}
      </div>
    </div>
  );
}

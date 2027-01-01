import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Mark } from './Marks';
import { PerfectMark } from './StepMarks';
import type { StepEnded } from './stepEnded';

export interface StepEndProps {
  ended: StepEnded;
  /** The finished step's name; '' until the section's steps are loaded. */
  name: string;
  /** Plain-words dates after the section was finished (the next review), or null. */
  reviewLine: string | null;
  /** The main button; null while the steps load, or when nothing can be done today. */
  main: { label: string; go: () => void; fk: string } | null;
  onPlayAgain: () => void;
}

/** The nearest box that scrolls, else the page. */
function scroller(el: HTMLElement): Element | null {
  for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  return document.scrollingElement;
}

/** What the step gave, on top of the section page: the result, the best score, the next step (main button) and Play again. */
export function StepEnd({ ended, name, reviewLine, main, onPlayAgain }: StepEndProps) {
  const { t } = useTranslation();
  const h = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState('');
  const o = ended.kind === 'done' ? ended.outcome : null;
  const tested = o?.mode === 'testout';
  const title = ended.kind === 'testFailed' ? t('explore.step.testoutFailed')
    : tested ? t('explore.step.end.titleTested') : o!.mode === 'replay' ? t('explore.step.end.titleReplay') : t('explore.step.end.title');
  /* rtl-physical: "right" is a score count, not a CSS property */
  const result = o ? t('explore.step.end.result', { right: o.right, asked: o.asked, score: o.score }) : t('explore.step.testoutFailedNote', { right: (ended as { right: number }).right, total: (ended as { total: number }).total });
  useEffect(() => {
    // The browser may put back the place the page had when the step was opened: once now, once after it did.
    const top = () => { const el = h.current; if (!el) return; const s = scroller(el); if (s) s.scrollTop = 0; el.focus({ preventScroll: true }); };
    top();
    const id = setTimeout(top, 80);
    return () => clearTimeout(id);
  }, []);
  useEffect(() => {
    if (!name) return undefined;
    const id = setTimeout(() => setSaid(`${name}. ${result}`), 120);
    return () => clearTimeout(id);
  }, [name]);
  return (
    <section class={`explore-section__card explore-end${o ? ' explore-end--done' : ''}`} data-step-end aria-labelledby="explore-end-title">
      <p class="kth-visually-hidden" role="status" aria-live="polite">{said}</p>
      <div class="explore-end__head">
        {o ? <Mark state="done" size={48} quiet /> : null}
        <div>
          <h2 class="explore-end__title" id="explore-end-title" tabIndex={-1} ref={h}>{title}</h2>
          <p class="explore-end__step">{name}</p>
        </div>
      </div>
      <p class="explore-end__result">{result}</p>
      {o?.perfect ? <p class="explore-end__perfect"><PerfectMark /></p> : null}
      {o && o.best !== undefined ? (
        <p class="explore-end__best">{t('explore.step.end.best', { score: o.best })}{o.raised && !o.newStep ? ` \u00b7 ${t('explore.step.end.newBest')}` : ''}</p>
      ) : null}
      {o && o.right < o.asked && !o.sectionDone && !tested ? <p class="explore-end__again">{t('explore.step.end.comeBack')}</p> : null}
      {o?.sectionDone ? <p class="explore-end__section"><b>{t('explore.step.end.sectionDone')}</b></p> : null}
      {reviewLine ? <p class="explore-end__review">{reviewLine}</p> : null}
      <div class="explore-section__row explore-end__row">
        {main ? <button type="button" class="kth-btn kth-btn--primary explore-end__main" data-fk={main.fk} onClick={main.go}>{main.label}</button> : null}
        {o && !tested ? <button type="button" class="kth-btn" data-fk="play-again" onClick={onPlayAgain}>{t('explore.step.end.playAgain')}</button> : null}
      </div>
    </section>
  );
}

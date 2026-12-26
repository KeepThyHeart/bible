import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Explore } from '@bible/core/browser';
import { QuizPractice } from '@bible/core/browser';
import { BlanksQuestion, OddQuestion, OrderQuestion, fillLabel } from '@bible/ui';
import { useTranslation } from 'react-i18next';
import { useQuestionLabels } from './questionLabels';

export interface ActivityResult {
  /** Right on the first try (order, blanks: no wrong placement; odd: the one answer was right). */
  rightFirstTry: boolean;
}

export interface ActivityPlayerProps {
  /** One item from the controller (a Practice item). Give a new item (and a new `key`) to start another. */
  item: Explore.ExploreItem;
  /** The activity is finished: called once. For odd, only when answered right, or wrong with no retry. */
  onDone(result: ActivityResult): void;
  /** Next / Continue was pressed after the activity was done. */
  onNext(): void;
  /** Odd: a wrong answer offers "Try another" (the caller makes a fresh item and calls onRetry). */
  retryable?: boolean;
  onRetry?(): void;
  /** Move focus to the prompt when the question appears (not on the page's first question). */
  focusPrompt?: boolean;
  /** Order: name the section in the prompt. Off in a final review, which gives nothing away before the answer. Default on. */
  showScope?: boolean;
}

const never = () => false;
const noop = () => undefined;

function makeRun(item: Explore.ExploreItem): QuizPractice.OrderRun | QuizPractice.BlanksRun | QuizPractice.OddRun {
  switch (item.activity) {
    case 'order': return new QuizPractice.OrderRun(item, 'gap', Math.random, never, noop);
    case 'blanks': return new QuizPractice.BlanksRun(item, never, noop);
    case 'odd': return new QuizPractice.OddRun(item, never, noop);
  }
}

/**
 * Plays ONE item with Practice's runs and question components. A wrong answer can be tried again until it is
 * right, so finishing never depends on a score. Order and blanks bring their own Submit and "take back";
 * this wrapper adds the Next / Try another bar for blanks and odd (order has its own Next).
 */
export function ActivityPlayer({ item, onDone, onNext, retryable, onRetry, focusPrompt, showScope = true }: ActivityPlayerProps) {
  const { t } = useTranslation();
  const practice = useQuestionLabels();
  // Explore words: "Check" for Submit, and no second "Put these in order" above the cards (the prompt says it).
  const labels = useMemo(() => ({ ...practice, submit: t('explore.activity.check'), gapBox: '' }), [practice, t]);
  const run = useMemo(() => makeRun(item), [item]);
  const [, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);
  const reported = useRef<unknown>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const heading = useRef<HTMLHeadingElement>(null);
  const nextBtn = useRef<HTMLButtonElement>(null);

  const finished = run.activity === 'odd' ? run.done && (run.right || !retryable) : run.done;
  const rightFirstTry = run.activity === 'odd' ? run.right : !run.missed;

  useEffect(() => {
    if (finished && reported.current !== run) {
      reported.current = run;
      doneRef.current({ rightFirstTry });
    }
  });

  useEffect(() => {
    if (focusPrompt && run.activity !== 'odd') heading.current?.focus({ preventScroll: true });
  }, [run, focusPrompt]);

  const wrongOdd = run.activity === 'odd' && run.done && !run.right && !!retryable;
  const showBar = run.activity !== 'order' && run.done;
  useEffect(() => {
    if (showBar) nextBtn.current?.focus({ preventScroll: true });
  }, [showBar, run]);

  // After an answer, bring the result (and the right card) into view, clear of the sticky bar. Reduced motion: no smooth scroll.
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!run.done) return;
    const el = root.current;
    if (!el) return;
    const behavior = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    const targets = [el.querySelector('.kth-practice__option--right'), el.querySelector('.explore-player__ref'), el.querySelector('.kth-practice__result')];
    for (const t of targets) if (t && typeof (t as HTMLElement).scrollIntoView === 'function') (t as HTMLElement).scrollIntoView({ block: 'nearest', behavior });
  }, [run.done, run]);

  const scope = item.prompt.args.scope ?? '';
  // Never the verse's reference before the answer: it is shown after (blanks), and the section is only named in a section.
  const prompt = item.activity === 'odd' ? labels.promptOdd
    : item.activity === 'blanks' ? t('explore.activity.fillBlanks')
      : showScope && scope ? fillLabel(labels.promptGap, { scope }) : t('explore.activity.putInOrder');
  const ref = item.activity === 'blanks' && run.done ? (item as { ref?: string }).ref : undefined;

  return (
    <section class="explore-player" aria-labelledby="explore-prompt" ref={root}>
      <h2 id="explore-prompt" class="explore-player__prompt" tabIndex={-1} ref={heading}>{prompt}</h2>
      {run.activity === 'order' && <OrderQuestion run={run} useTitles={false} labels={labels} onChange={bump} onNext={onNext} />}
      {run.activity === 'blanks' && <BlanksQuestion run={run} labels={labels} onChange={bump} />}
      {run.activity === 'odd' && <OddQuestion run={run} labels={labels} onChange={bump} />}
      {ref && <p class="explore-player__ref">{ref}</p>}
      {showBar && (
        <div class="explore-player__actions">
          {wrongOdd
            ? <button ref={nextBtn} type="button" class="kth-btn kth-btn--primary" onClick={() => onRetry?.()}>{t('explore.activity.tryAnother')}</button>
            : <button ref={nextBtn} type="button" class="kth-btn kth-btn--primary" onClick={onNext}>{labels.next}</button>}
        </div>
      )}
    </section>
  );
}

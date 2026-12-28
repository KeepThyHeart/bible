import { useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { ChoiceQuestion, MatchQuestion, OddPlayQuestion, SequenceQuestion, StatementQuestion, TypedBlanksQuestion } from '@bible/ui';
import type { ExploreQuestionLabels } from '@bible/ui';
import { QuizPractice } from '@bible/core/browser';
import type { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { useQuestionPrompt, withPrompt } from './questionPrompts';

/** What a section review and a badge stage have in common as far as asking goes. */
export interface PlayableRun {
  current(): Explore.PlayQuestion | null;
  answer(a: Explore.PlayAnswer): unknown;
  next(): Explore.PlayQuestion | null;
  readonly finished: boolean;
}

/** The reference shown after an answer: "Genesis 7:1-5". */
export function questionReference(q: Explore.PlayQuestion): string | undefined {
  const text = q.verses.map((v) => QuizPractice.fullLabel(v, getLocalizedBookName)).join('; ');
  return text || undefined;
}

export interface QuestionViewProps {
  question: Explore.PlayQuestion;
  labels: ExploreQuestionLabels;
  autoFocus?: boolean;
  onAnswer: (a: Explore.PlayAnswer) => void;
}

/** One question in the component of its form. Key it by a per-ask counter so each ask starts fresh. */
export function ReviewQuestionView({ question: made, labels, autoFocus, onAnswer }: QuestionViewProps) {
  const question = withPrompt(made, useQuestionPrompt());
  if (typeof window !== 'undefined' && (window as unknown as { __exploreProbe?: boolean }).__exploreProbe) (window as unknown as { __exploreQ?: unknown }).__exploreQ = question;
  const common = { labels, reference: questionReference(question), onAnswer, autoFocus };
  switch (question.form) {
    case 'choice': return <ChoiceQuestion question={question} {...common} />;
    case 'statement': return <StatementQuestion question={question} {...common} />;
    case 'sequence': return <SequenceQuestion question={question} {...common} />;
    case 'match': return <MatchQuestion question={question} {...common} />;
    case 'blanks': return <TypedBlanksQuestion question={question} {...common} />;
    case 'odd': return <OddPlayQuestion question={question} {...common} />;
    default: return null;
  }
}

export interface ReviewPlayerProps {
  run: PlayableRun;
  labels: ExploreQuestionLabels;
  /** Where the bar stands: how many are settled and how many there are. */
  progress: () => { position: number; total: number };
  /** The step bar: a segment per block (stages) or one bar (reviews). */
  blocks?: () => { n: number; of: number; position: number; size: number; canLeave: boolean };
  /** The run has no more questions. */
  onFinished: () => void;
  /** Stages only: shown between blocks next to "Keep going". */
  onStop?: () => void;
  /** Extra line under the bar (for example the review's place in a sitting). */
  note?: string;
}

/**
 * The question view of reviews and stages: progress bar, the question, a sticky Next bar after the answer.
 * Reviews have no suggested reading and no About. A stage stops between blocks and offers to keep going or stop.
 */
export function ReviewPlayer({ run, labels, progress, blocks, onFinished, onStop, note }: ReviewPlayerProps) {
  const { t } = useTranslation();
  const [answered, setAnswered] = useState(false);
  const [nth, setNth] = useState(0);
  const [between, setBetween] = useState(false);
  const moved = useRef(false);
  const live = useRef<HTMLParagraphElement>(null);
  const q = run.current();

  const onAnswer = (a: Explore.PlayAnswer) => { run.answer({ firstTry: a.firstTry }); setAnswered(true); };
  const next = () => {
    moved.current = true;
    run.next();
    if (run.finished) { onFinished(); return; }
    setAnswered(false);
    setNth((n) => n + 1);
    if (blocks && blocks().canLeave) setBetween(true);
  };

  const p = progress();
  const b = blocks?.();
  const pct = p.total ? Math.round((100 * (answered ? Math.min(p.total, p.position) : Math.max(0, p.position - 1))) / p.total) : 0;

  const bar = b ? (
    <div class="explore-steps" role="img" aria-label={t('explore.stage.partOf', { n: b.n, of: b.of })}>
      {Array.from({ length: b.of }, (_, k) => (
        <i key={k} class={`explore-steps__seg${k + 1 < b.n ? ' explore-steps__seg--done' : k + 1 === b.n ? ' explore-steps__seg--current' : ''}`} />
      ))}
    </div>
  ) : (
    <div class="explore-review__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={t('explore.review.progress', { done: p.position, total: p.total })}>
      <i style={{ inlineSize: `${pct}%` }} />
    </div>
  );

  if (between && b) {
    return (
      <div class="explore-player explore-review">
        {bar}
        <div class="explore-section__card explore-review__between" role="status">
          <h2 class="explore-section__done-title">{t('explore.stage.blockDone', { n: b.n - 1 })}</h2>
          <p>{t('explore.stage.canStop')}</p>
          <div class="explore-section__row">
            <button type="button" class="kth-btn kth-btn--primary explore-btn" autoFocus onClick={() => setBetween(false)}>{t('explore.stage.keepGoing')}</button>
            {onStop && <button type="button" class="kth-btn explore-btn" onClick={onStop}>{t('explore.stage.stopNow')}</button>}
          </div>
        </div>
      </div>
    );
  }
  if (!q) return null;
  return (
    <div class="explore-player explore-review">
      {bar}
      <p class="explore-section__label explore-review__count" ref={live} role="status">
        {b ? t('explore.stage.count', { n: b.n, of: b.of, position: b.position, size: b.size }) : t('explore.review.question', { n: p.position, total: p.total })}
        {note ? ` · ${note}` : ''}
      </p>
      {b && <p class="explore-review__hint">{t('explore.stage.canStop')}</p>}
      <div class="explore-section__card">
        <ReviewQuestionView key={`${nth}:${q.id}`} question={q} labels={labels} autoFocus={moved.current} onAnswer={onAnswer} />
      </div>
      {answered && (
        <div class="explore-player__actions">
          <button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={next}>{t('explore.review.next')}</button>
        </div>
      )}
    </div>
  );
}

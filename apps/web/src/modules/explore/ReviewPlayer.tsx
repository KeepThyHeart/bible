import { useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import type { ExploreQuestionLabels } from '@bible/ui';
import { QuizPractice } from '@bible/core/browser';
import type { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { StepQuestion, questionIsBlank } from './StepQuestion';
import { useAutoAdvance } from './useAutoAdvance';
import { useQuestionDetail } from './useQuestionDetail';
import type { VersesOf } from './useQuestionDetail';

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
  seed?: number;
  detail?: Explore.ShownVerse[];
  onAnswer: (a: Explore.PlayAnswer) => void;
}

/** One question in the component of its form. Key it by a per-ask counter so each ask starts fresh. */
export function ReviewQuestionView({ question, labels, autoFocus, seed, detail, onAnswer }: QuestionViewProps) {
  const reference = questionReference(question);
  return <StepQuestion question={question} labels={labels} seed={seed ?? 0} autoFocus={autoFocus ?? true} onAnswer={onAnswer} {...(reference ? { reference } : {})} {...(detail ? { detail } : {})} />;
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
  /** The controller's `versesOf`: the verses shown after a wrong answer. */
  versesOf?: VersesOf;
}

/**
 * The question view of reviews and stages: progress bar, the question, a sticky Next bar after the answer.
 * Reviews have no suggested reading and no About. A stage stops between blocks and offers to keep going or stop.
 */
export function ReviewPlayer({ run, labels, progress, blocks, onFinished, onStop, note, versesOf }: ReviewPlayerProps) {
  const { t } = useTranslation();
  const [answered, setAnswered] = useState(false);
  const [given, setGiven] = useState<Explore.PlayAnswer | null>(null);
  const [announce, setAnnounce] = useState('');
  const [nth, setNth] = useState(0);
  const [between, setBetween] = useState(false);
  const moved = useRef(false);
  const live = useRef<HTMLParagraphElement>(null);
  const q = run.current();

  const token = `${nth}:${q?.id ?? ''}`;
  const onAnswer = (a: Explore.PlayAnswer) => {
    run.answer({ firstTry: a.firstTry });
    setAnswered(true);
    setGiven({ firstTry: a.firstTry });
    setAnnounce(a.firstTry && !q?.explain ? labels.announceRight : '');
  };
  const next = () => {
    moved.current = true;
    run.next();
    if (run.finished) { onFinished(); return; }
    setAnswered(false);
    setGiven(null);
    setNth((n) => n + 1);
    if (blocks && blocks().canLeave) setBetween(true);
  };

  const detail = useQuestionDetail(versesOf, q, token);
  const { auto, area } = useAutoAdvance({ token, question: q, answer: answered ? given : null, advance: next });
  const blank = !!q && questionIsBlank(q);
  const skipBroken = () => { run.answer({ firstTry: false }); next(); };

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
      <p class="kth-visually-hidden" role="status" aria-live="polite" data-fk="live">{announce}</p>
      <div class="explore-section__card" ref={area}>
        {blank ? (
          <div class="explore-section__missing">
            <p role="alert">{t('explore.step.missingQuestion')}</p>
            <button type="button" class="kth-btn" onClick={skipBroken}>{t('explore.step.skipQuestion')}</button>
          </div>
        ) : (
          <ReviewQuestionView key={token} question={q} labels={labels} seed={nth} autoFocus={moved.current} onAnswer={onAnswer} {...(detail ? { detail } : {})} />
        )}
      </div>
      {answered && !auto && (
        <div class="explore-player__actions">
          <button type="button" class="kth-btn kth-btn--primary explore-btn" onClick={next}>{t('explore.review.next')}</button>
        </div>
      )}
    </div>
  );
}

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import type { Explore } from '@bible/core/browser';
import { cx } from '../Quiz/labels';
import { fillLabel } from './labels';
import type { ExploreQuestionLabels } from './labels';
import { RichTextView } from './RichText';

/** Props every Explore question component takes. Key the component by `question.id` so each question starts fresh. */
export interface ExploreQuestionProps<Q extends Explore.PlayQuestion> {
  question: Q;
  labels: ExploreQuestionLabels;
  /** Formatted verse reference shown after the answer (for example "Genesis 7:1-5"). */
  reference?: string;
  /**
   * Called exactly once, when the question is finished: right, or the answer was revealed after a wrong one.
   * `firstTry` is true only when nothing went wrong on the way.
   */
  onAnswer: (answer: Explore.PlayAnswer) => void;
  /** Focus the first control when the question mounts. */
  autoFocus?: boolean;
  /**
   * Called right after the feedback block is shown and focused (it has `tabIndex=-1`, so a screen reader reads
   * it). The page may then move focus on, for example to its Next button. Receives the feedback element.
   */
  onFeedbackShown?: (feedback: HTMLElement | null) => void;
  /** Verses the page supplies (the ones that prove the answer); shown with their references after a wrong answer. */
  detail?: DetailVerse[];
}

/** A verse for the feedback of a wrong answer. */
export interface DetailVerse { id: number; text: string; rich?: Explore.RichText; ref?: string }

export const reducedMotion = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface QuestionResult {
  right: boolean;
  firstTry: boolean;
  /** Plain text of the answer (feedback line and announcement). */
  answerText: string;
}

/**
 * Finish bookkeeping: `finish` is honored once; after the render that shows the feedback block it is focused,
 * `onFeedbackShown` runs, then `onAnswer`. The live region carries the announcement. `lookAt`: what to bring into view after a
 * wrong answer instead of the feedback (the cards, when they themselves show what was wrong).
 */
export function useQuestionResult(labels: ExploreQuestionLabels, onAnswer: ExploreQuestionProps<Explore.PlayQuestion>['onAnswer'], onFeedbackShown?: (el: HTMLElement | null) => void, lookAt?: RefObject<HTMLElement>) {
  const [result, setResult] = useState<QuestionResult | null>(null);
  const [announce, setAnnounce] = useState('');
  const sent = useRef(false);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const cb = useRef({ onAnswer, onFeedbackShown });
  cb.current = { onAnswer, onFeedbackShown };

  const finish = (r: QuestionResult) => {
    if (sent.current) return;
    sent.current = true;
    setResult(r);
    setAnnounce(r.right ? (r.firstTry ? labels.announceRight : labels.correctAfterMiss) : fillLabel(labels.announceWrong, { answer: r.answerText }));
  };

  useLayoutEffect(() => {
    if (!result) return;
    const el = feedbackRef.current;
    // A right result sticks to the bottom of the screen by itself; scrolling would only hide the question.
    if (result.right) el?.focus({ preventScroll: true });
    else {
      const shown = lookAt?.current;
      el?.focus({ preventScroll: !!shown });
      const target = shown ?? el;
      if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: shown ? 'start' : 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
    cb.current.onFeedbackShown?.(el);
    cb.current.onAnswer({ firstTry: result.firstTry });
  }, [result]);

  return { result, announce, finish, feedbackRef, done: result !== null };
}

export interface FeedbackProps {
  labels: ExploreQuestionLabels;
  result: QuestionResult;
  why?: string;
  /** The question is marked to be explained even when answered right. */
  explain?: boolean;
  reference?: string;
  feedbackRef: RefObject<HTMLDivElement>;
  /** Replaces the plain "answer" line after a wrong answer (a list of pairs, the verse with the right words, ...). */
  answer?: ReactNode;
  /** Supplied verses, shown after a wrong answer only. Leave out when the component shows its verse whole. */
  verses?: DetailVerse[];
}

/**
 * The block under a finished question. A right answer is a sticky check banner (the page moves on by itself):
 * the verdict, and `why` only for an `explain` question. A wrong one shows the answer, the verses, `why` and the reference.
 * Not a live region itself (the hidden one announces), so nothing is read twice.
 */
export function Feedback({ labels, result, why, explain, reference, feedbackRef, answer, verses }: FeedbackProps) {
  const right = result.right;
  if (right) {
    // Right after a wrong try is still right, in amber.
    const amber = !result.firstTry;
    return (
      <div
        ref={feedbackRef}
        tabIndex={-1}
        data-testid={amber ? 'amber-check' : 'right-check'}
        className={cx('kth-explore-q__feedback', 'kth-explore-q__feedback--right', 'kth-explore-q__right', amber && 'kth-explore-q__right--amber')}
      >
        <div className="kth-explore-q__right-head">
          <svg className="kth-explore-q__right-disc" viewBox="0 0 56 56" aria-hidden="true" focusable="false">
            <circle cx="28" cy="28" r="28" className="kth-explore-q__right-fill" />
            <path d="M15 29.5 L24.5 39 L41.5 19" className="kth-explore-q__right-tick" pathLength="1" />
          </svg>
          <strong className="kth-explore-q__verdict">{amber ? labels.correctAfterMiss : labels.right}</strong>
        </div>
        {amber && <p className="kth-explore-q__missed">{labels.missedWords}</p>}
        {why && explain && <p className="kth-explore-q__why">{why}</p>}
      </div>
    );
  }
  return (
    <div ref={feedbackRef} tabIndex={-1} className="kth-explore-q__feedback kth-explore-q__feedback--wrong">
      <strong className="kth-explore-q__verdict">{labels.notQuite}</strong>
      {answer ?? <p className="kth-explore-q__answer">{fillLabel(labels.answerLine, { answer: result.answerText })}</p>}
      {verses && verses.length > 0 && (
        <ul className="kth-explore-q__detail">
          {verses.map((v) => (
            <li key={v.id} dir="auto">
              {v.ref && <span className="kth-explore-q__ref">{v.ref} </span>}
              {v.rich ? <RichTextView runs={v.rich} /> : v.text}
            </li>
          ))}
        </ul>
      )}
      {why && <p className="kth-explore-q__why">{why}</p>}
      {reference && <p className="kth-explore-q__ref">{reference}</p>}
    </div>
  );
}

export interface ShellProps {
  ask: string;
  question: Explore.PlayQuestion;
  announce: string;
  /** Extra class on the root. */
  className?: string;
  /** Root key handler (digit keys, T/F). */
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}

/** Prompt, the verses printed above it (`question.show`) and the hidden live region. */
export function Shell({ ask, question, announce, className, onKeyDown, children }: ShellProps) {
  const id = useId();
  return (
    <div className={cx('kth-explore-q', className)} role="group" aria-labelledby={ask ? `${id}-ask` : undefined} onKeyDown={onKeyDown}>
      {question.show && question.show.length > 0 && (
        <blockquote className="kth-explore-q__show">
          {question.show.map((v) => <p key={v.id} dir="auto">{v.rich ? <RichTextView runs={v.rich} /> : v.text}</p>)}
        </blockquote>
      )}
      {ask && <p id={`${id}-ask`} className="kth-explore-q__ask">{ask}</p>}
      {children}
      <div className="kth-visually-hidden" role="status" aria-live="polite" aria-atomic="true">{announce}</div>
    </div>
  );
}

/** A digit key 1-9 as a zero-based index, ignoring modified keys and typing in fields. */
export function digitIndex(e: KeyboardEvent<HTMLElement>): number | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const t = e.target as HTMLElement;
  if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return null;
  return /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : null;
}

export interface ChoiceOption { text: string; sub?: string; rich?: Explore.RichText; /** Printed in front, part of the button's name. */ ref?: string }

export interface ChoiceListProps {
  labels: ExploreQuestionLabels;
  options: ChoiceOption[];
  correct: number;
  picked: number | null;
  onPick: (i: number) => void;
  autoFocus?: boolean;
  /** Show each option's `sub` (a reference): only after a wrong answer. */
  showSub?: boolean;
}

/**
 * Full-width stacked buttons (48 px, text wraps). Keys 1-9 pick; Up/Down move focus; Enter or Space picks the
 * focused one. After the answer the right one and a wrong pick are marked (color, symbol and hidden text).
 * `sub` (an odd verse's reference) shows only with `showSub`.
 */
export function ChoiceList({ labels, options, correct, picked, onPick, autoFocus, showSub }: ChoiceListProps) {
  const first = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (autoFocus) first.current?.focus(); }, [autoFocus]);
  const answered = picked !== null;
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const btns = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const at = btns.indexOf(document.activeElement as HTMLButtonElement);
    const to = btns[at + (e.key === 'ArrowDown' ? 1 : -1)];
    if (at >= 0 && to) { e.preventDefault(); to.focus(); }
  };
  return (
    <div ref={root} className="kth-explore-q__choices" role="group" aria-label={labels.choices} onKeyDown={keys}>
      {options.map((o, i) => {
        const right = answered && i === correct;
        const wrong = answered && i === picked && i !== correct;
        return (
          <button
            key={i}
            ref={i === 0 ? first : undefined}
            type="button"
            className={cx('kth-explore-q__option', right && 'kth-explore-q__option--right', wrong && 'kth-explore-q__option--wrong')}
            aria-disabled={answered || undefined}
            data-index={i}
            onClick={() => { if (!answered) onPick(i); }}
          >
            <span className="kth-explore-q__key" aria-hidden="true">{i + 1}</span>
            <span className="kth-explore-q__option-text" dir="auto">
              <span className="kth-explore-q__option-line">{o.ref && <span className="kth-explore-q__option-ref">({o.ref}) </span>}{o.rich ? <RichTextView runs={o.rich} /> : o.text}</span>
              {answered && showSub && o.sub && <span className="kth-explore-q__option-sub">{o.sub}</span>}
            </span>
            {(right || wrong) && (
              <span className="kth-explore-q__mark">
                <span aria-hidden="true">{right ? '✓' : '✗'}</span>
                <span className="kth-visually-hidden">{right ? labels.markRight : labels.markWrong}</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Root key handler for digit picks on a choice list. */
export function digitPicker(count: number, answered: boolean, onPick: (i: number) => void) {
  return (e: KeyboardEvent<HTMLDivElement>) => {
    if (answered) return;
    const d = digitIndex(e);
    if (d !== null && d < count) { e.preventDefault(); onPick(d); }
  };
}

export interface BlankWordProps {
  /** The finished word as it is printed (rich or plain): the gap reserves exactly its width. */
  content: ReactNode;
  /** null: still a gap. */
  filled: boolean;
  label: string;
  /** Extra classes (active, miss, right, wrong). */
  className?: string;
  /** Visible hint drawn over the gap (for example "g…"); takes no room. */
  hint?: string;
  /** Screen-reader note after a filled word. */
  note?: string;
  gap?: number;
  current?: boolean;
  miss?: boolean;
}

/**
 * One blank of a verse. The gap and the finished word are the same inline element with the same font, padding
 * and margins; in the gap the word is there but hidden, so nothing moves or wraps when it is filled in.
 */
export function BlankWord({ content, filled, label, className, hint, note, gap, current, miss }: BlankWordProps) {
  if (filled) {
    return (
      <span className={cx('kth-explore-q__tw', 'kth-explore-q__tw--filled', miss && 'kth-explore-q__tw--miss', className)} data-miss={miss ? 'true' : undefined}>
        {content}
        {note && <span className="kth-visually-hidden">{note}</span>}
      </span>
    );
  }
  return (
    <span className={cx('kth-explore-q__tw', 'kth-explore-q__tw--gap', current && 'kth-explore-q__tw--active', className)} role="img" aria-label={label} aria-current={current ? 'true' : undefined} data-gap={gap}>
      <span className="kth-explore-q__tw-hidden" aria-hidden="true">{content}</span>
      {hint && <span className="kth-explore-q__tw-hint" aria-hidden="true">{hint}</span>}
    </span>
  );
}

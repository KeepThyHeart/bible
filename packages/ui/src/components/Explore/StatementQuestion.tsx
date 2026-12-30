import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Explore } from '@bible/core/browser';
import { cx } from '../Quiz/labels';
import { Feedback, Shell, digitIndex, useQuestionResult } from './shared';
import type { ExploreQuestionProps } from './shared';

export type StatementQuestionProps = ExploreQuestionProps<Explore.StatementPlay>;

const single = (s: string) => Array.from(s).length === 1;

/**
 * `truefalse`: the statement and two buttons side by side. Keys 1 (true) and 2 (false); also the letters in
 * `labels.trueKey` / `labels.falseKey` when both are single characters (otherwise digits only).
 */
export function StatementQuestion({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown, detail }: StatementQuestionProps) {
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [picked, setPicked] = useState<boolean | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (autoFocus) first.current?.focus(); }, [autoFocus]);
  const rightLabel = question.answer ? labels.trueLabel : labels.falseLabel;
  const pick = (v: boolean) => {
    if (done) return;
    setPicked(v);
    const right = v === question.answer;
    finish({ right, firstTry: right, answerText: rightLabel });
  };
  const letters = single(labels.trueKey) && single(labels.falseKey) && labels.trueKey.toLowerCase() !== labels.falseKey.toLowerCase();
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (done) return;
    const d = digitIndex(e);
    if (d === 0 || d === 1) { e.preventDefault(); pick(d === 0); return; }
    if (letters && !e.ctrlKey && !e.metaKey && !e.altKey && (e.target as HTMLElement).tagName !== 'INPUT') {
      const k = e.key.toLowerCase();
      if (k === labels.trueKey.toLowerCase()) { e.preventDefault(); pick(true); }
      else if (k === labels.falseKey.toLowerCase()) { e.preventDefault(); pick(false); }
    }
  };
  const btn = (v: boolean, text: string, n: number) => {
    const right = done && v === question.answer;
    const wrong = done && picked === v && v !== question.answer;
    return (
      <button
        ref={v ? first : undefined}
        type="button"
        className={cx('kth-explore-q__option', 'kth-explore-q__option--half', right && 'kth-explore-q__option--right', wrong && 'kth-explore-q__option--wrong')}
        aria-disabled={done || undefined}
        onClick={() => pick(v)}
      >
        <span className="kth-explore-q__key" aria-hidden="true">{n}</span>
        <span className="kth-explore-q__option-text">{text}</span>
        {(right || wrong) && (
          <span className="kth-explore-q__mark">
            <span aria-hidden="true">{right ? '✓' : '✗'}</span>
            <span className="kth-visually-hidden">{right ? labels.markRight : labels.markWrong}</span>
          </span>
        )}
      </button>
    );
  };
  return (
    <Shell ask={question.say} question={question} announce={announce} onKeyDown={keys}>
      <div className="kth-explore-q__pair" role="group" aria-label={labels.choices}>
        {btn(true, labels.trueLabel, 1)}
        {btn(false, labels.falseLabel, 2)}
      </div>
      {result && <Feedback labels={labels} result={result} why={question.why} explain={question.explain} reference={reference} feedbackRef={feedbackRef} verses={detail} />}
    </Shell>
  );
}

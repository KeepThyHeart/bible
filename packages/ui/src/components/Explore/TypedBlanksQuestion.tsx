import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { Explore } from '@bible/core/browser';
import { cx } from '../Quiz/labels';
import { fillLabel } from './labels';
import type { ExploreQuestionLabels } from './labels';
import { Feedback, Shell, useQuestionResult } from './shared';
import type { ExploreQuestionProps } from './shared';
import { RichRun } from './RichText';
import { sameWord, typedWordMatches } from './typed';

export type TypedBlanksQuestionProps = ExploreQuestionProps<Explore.BlanksPlay>;

const NO_DETAIL = <></>;

/**
 * `blanks`. `help: 'bank'`: the verse with open blanks and a word bank; a bank word fills the active blank, a
 * filled blank takes its word back, Check is enabled when all are filled. `help: 'letters' | 'none' | 'verse'`:
 * one input at a time under the verse (the verse stays on top; `letters` and `verse` show the first letter);
 * Enter checks the word and moves to the next blank. A wrong word is shown corrected and the run goes on.
 * Either way the question ends with the verse showing the right words; `firstTry` is true only with no wrong
 * word anywhere. Typed words use the slip-tolerant `typedWordMatches` rule; bank picks must match exactly
 * (case, punctuation and accents aside).
 */
export function TypedBlanksQuestion(props: TypedBlanksQuestionProps) {
  // After a miss the same question id comes back with other words hidden: start the inner state afresh.
  const sig = `${props.question.blanks.join('|')}#${(props.question.bank ?? []).join('|')}`;
  return props.question.help === 'bank' ? <BankBlanks key={sig} {...props} /> : <TypedBlanks key={sig} {...props} />;
}

type Mark = boolean | null;

function Verse({ question, render, className }: {
  question: Explore.BlanksPlay;
  render: (blank: number, key: number) => ReactNode;
  className?: string;
}) {
  return (
    <p className={cx('kth-explore-q__verse', className)} dir="auto">
      {question.tokens.map((t, i) => ('text' in t ? <span key={i}>{t.style ? <RichRun run={{ t: t.text, s: t.style }} /> : t.text}</span> : render(t.blank, i)))}
    </p>
  );
}

function Word({ word, ok, labels }: { word: string; ok: boolean; labels: ExploreQuestionLabels }) {
  return (
    <span className={cx('kth-explore-q__word', ok ? 'kth-explore-q__word--right' : 'kth-explore-q__word--wrong')}>
      {word}
      <span className="kth-visually-hidden">{` (${ok ? labels.markRight : labels.markWrong})`}</span>
    </span>
  );
}

function BankBlanks({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown }: TypedBlanksQuestionProps) {
  const bank = question.bank ?? question.blanks;
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [fills, setFills] = useState<Array<number | null>>(() => question.blanks.map(() => null));
  const [active, setActive] = useState(0);
  const firstWord = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (autoFocus) firstWord.current?.focus(); }, [autoFocus]);
  const used = new Set(fills.filter((x): x is number => x !== null));
  const free = bank.map((_, i) => i).filter((i) => !used.has(i));
  const full = fills.every((x) => x !== null);
  const nextEmpty = (a: Array<number | null>, from: number) => {
    for (let k = 0; k < a.length; k++) { const r = (from + k) % a.length; if (a[r] === null) return r; }
    return from;
  };
  const use = (w: number) => {
    if (done) return;
    const a = fills.slice();
    a[active] = w;
    setFills(a);
    setActive(nextEmpty(a, active));
  };
  const take = (b: number) => {
    if (done) return;
    if (fills[b] !== null) { const a = fills.slice(); a[b] = null; setFills(a); }
    setActive(b);
  };
  const marks: Mark[] = fills.map((w, i) => (done && w !== null ? sameWord(bank[w]!, question.blanks[i]!) : null));
  const check = () => {
    if (done || !full) return;
    const ok = fills.every((w, i) => sameWord(bank[w!]!, question.blanks[i]!));
    finish({ right: ok, firstTry: ok, answerText: question.blanks.join(', ') });
  };
  return (
    <Shell ask={question.ask ?? ''} question={question} announce={announce}>
      <Verse
        question={question}
        render={(b, key) => {
          const w = fills[b];
          if (done) return <Word key={key} word={question.blanks[b]!} ok={marks[b] === true} labels={labels} />;
          if (w === null || w === undefined) {
            return (
              <button key={key} type="button" className={cx('kth-explore-q__blank', b === active && 'kth-explore-q__blank--active')} aria-label={labels.blank} aria-current={b === active ? 'true' : undefined} onClick={() => take(b)} />
            );
          }
          return (
            <button key={key} type="button" className={cx('kth-explore-q__blank', 'kth-explore-q__blank--filled', b === active && 'kth-explore-q__blank--active')} aria-label={fillLabel(labels.takeBackWord, { word: bank[w]! })} onClick={() => take(b)}>
              {bank[w]}
            </button>
          );
        }}
      />
      {!done && (
        <div className="kth-explore-q__bank" role="group" aria-label={labels.wordBank}>
          {free.map((w, n) => (
            <button key={w} ref={n === 0 ? firstWord : undefined} type="button" className="kth-explore-q__chip" aria-label={fillLabel(labels.useWord, { word: bank[w]! })} onClick={() => use(w)}>
              {bank[w]}
            </button>
          ))}
        </div>
      )}
      {!done && <button type="button" className="kth-btn kth-btn--primary kth-explore-q__check" aria-disabled={!full || undefined} onClick={check}>{labels.check}</button>}
      {result && <Feedback labels={labels} result={result} why={question.why} explain={question.explain} reference={reference} feedbackRef={feedbackRef} answer={NO_DETAIL} />}
    </Shell>
  );
}

function TypedBlanks({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown }: TypedBlanksQuestionProps) {
  const total = question.blanks.length;
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [at, setAt] = useState(0);
  const [marks, setMarks] = useState<boolean[]>([]);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const hintId = `${question.id}-hint`;
  useEffect(() => { if (autoFocus) input.current?.focus(); }, [autoFocus]);
  const letters = question.help === 'letters' || question.help === 'verse';
  const letter = (b: number) => Array.from(question.blanks[b] ?? '')[0] ?? '';

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (done || !text.trim()) return;
    const ok = typedWordMatches(text, question.blanks[at]!);
    const m = [...marks, ok];
    setMarks(m);
    setText('');
    if (at + 1 >= total) {
      const all = m.every(Boolean);
      finish({ right: all, firstTry: all, answerText: question.blanks.join(', ') });
    } else {
      setAt(at + 1);
    }
  };

  return (
    <Shell ask={question.ask ?? ''} question={question} announce={announce}>
      <Verse
        question={question}
        className="kth-explore-q__verse--sticky"
        render={(b, key) => {
          if (b < marks.length) return <Word key={key} word={question.blanks[b]!} ok={marks[b]!} labels={labels} />;
          const current = !done && b === at;
          return (
            <span key={key} className={cx('kth-explore-q__blank', current && 'kth-explore-q__blank--active')} role="img" aria-label={labels.blank}>
              {current && letters ? `${letter(b)}…` : ''}
            </span>
          );
        }}
      />
      {!done && (
        <form className="kth-explore-q__typed" onSubmit={submit}>
          <label className="kth-explore-q__label">
            {fillLabel(labels.wordOf, { n: at + 1, total })}
            <input
              ref={input}
              className="kth-explore-q__input"
              type="text"
              value={text}
              autoCapitalize="off"
              autoCorrect="off"
              {...({ spellcheck: "false" } as object)}
              autoComplete="off"
              enterKeyHint={at + 1 >= total ? 'done' : 'next'}
              aria-describedby={letters ? hintId : undefined}
              onChange={(e) => setText((e.target as HTMLInputElement).value)}
            />
          </label>
          {letters && <span id={hintId} className="kth-explore-q__hint">{fillLabel(labels.startsWith, { letter: letter(at) })}</span>}
          <button type="submit" className="kth-btn kth-btn--primary" aria-disabled={!text.trim() || undefined}>{labels.check}</button>
        </form>
      )}
      {result && <Feedback labels={labels} result={result} why={question.why} explain={question.explain} reference={reference} feedbackRef={feedbackRef} answer={NO_DETAIL} />}
    </Shell>
  );
}

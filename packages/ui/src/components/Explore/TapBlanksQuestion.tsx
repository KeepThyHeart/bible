import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Explore } from '@bible/core/browser';
import { cx } from '../Quiz/labels';
import { fillLabel } from './labels';
import { Feedback, Shell, useQuestionResult } from './shared';
import type { ExploreQuestionProps } from './shared';
import { RichRun, RichTextView } from './RichText';
import { looseWord } from './typed';

export type TapBlanksQuestionProps = ExploreQuestionProps<Explore.BlanksPlay>;

const NO_ANSWER = <></>;

/** First letter of a word the way letters are compared: no case, accents or leading punctuation. */
const firstLetter = (w: string): string => Array.from(looseWord(w))[0] ?? '';

/**
 * `blanks` with help `tap` or `more`: the verse with gaps (its `ref` in front) and one button per first letter in
 * `question.letters`. The first empty gap is the current one; the right letter puts the whole word in at once, a
 * wrong one is a miss (`firstTry` false), is dimmed for this gap and the person tries again. Buttons are never
 * used up. Keys: the letter itself, digits 1-9 (nth button), Enter/Space on a button. The question ends after the
 * last gap, right when there was no wrong letter; words that had a miss are marked.
 */
export function TapBlanksQuestion(props: TapBlanksQuestionProps) {
  // After a miss the same question id comes back with other words hidden: start the inner state afresh.
  const sig = `${props.question.blanks.join('|')}#${(props.question.letters ?? []).join('')}`;
  return <TapBlanks key={sig} {...props} />;
}

function TapBlanks({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown }: TapBlanksQuestionProps) {
  const total = question.blanks.length;
  const letters = question.letters ?? [];
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [at, setAt] = useState(0);
  const [missed, setMissed] = useState<ReadonlySet<number>>(() => new Set());
  const [dim, setDim] = useState<ReadonlySet<number>>(() => new Set());
  const [msg, setMsg] = useState('');
  const [said, setSaid] = useState('');
  const btns = useRef<Array<HTMLButtonElement | null>>([]);
  const live = useRef({ at, missed, dim, done });
  live.current = { at, missed, dim, done };
  useEffect(() => { if (autoFocus) btns.current[0]?.focus(); }, [autoFocus]);

  const pick = (i: number) => {
    const cur = live.current;
    if (cur.done || cur.at >= total || cur.dim.has(i)) return;
    const letter = letters[i];
    if (letter === undefined) return;
    const word = question.blanks[cur.at]!;
    if (firstLetter(letter) === firstLetter(word) && firstLetter(word) !== '') {
      const next = cur.at + 1;
      live.current = { ...cur, at: next, dim: new Set() };
      setAt(next);
      setDim(new Set());
      setMsg('');
      setSaid(word);
      if (next >= total) {
        const clean = cur.missed.size === 0;
        finish({ right: clean, firstTry: clean, answerText: question.blanks.join(', ') });
      }
    } else {
      const m = new Set(cur.missed).add(cur.at);
      const d = new Set(cur.dim).add(i);
      live.current = { ...cur, missed: m, dim: d };
      setMissed(m);
      setDim(d);
      const text = fillLabel(labels.wrongLetter, { letter });
      setMsg(text);
      setSaid(text);
    }
  };

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (done || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || e.key.length !== 1 || /\s/.test(e.key)) return;
    if (/^[1-9]$/.test(e.key) && !letters.some((l) => l === e.key)) {
      const i = Number(e.key) - 1;
      if (i < letters.length) { e.preventDefault(); pick(i); }
      return;
    }
    const want = firstLetter(e.key);
    // Prefer the exact-case button when both cases exist.
    const i = letters.findIndex((l) => l === e.key) >= 0 ? letters.findIndex((l) => l === e.key) : letters.findIndex((l) => firstLetter(l) === want);
    if (i >= 0 && want !== '') { e.preventDefault(); pick(i); }
  };

  const styleAt = (b: number) => {
    const t = question.tokens.find((x) => 'blank' in x && x.blank === b) as { style?: Explore.RichRun['s'] } | undefined;
    return t?.style;
  };

  return (
    <Shell ask={question.ask ?? ''} question={question} announce={result ? announce : said} onKeyDown={keys}>
      {question.before && <p className="kth-explore-q__context" dir="auto">{question.before.rich ? <RichTextView runs={question.before.rich} /> : question.before.text}</p>}
      <p className="kth-explore-q__verse" dir="auto" data-testid="verse">
        {question.ref && <span className="kth-explore-q__verse-ref">({question.ref}) </span>}
        {question.tokens.map((t, i) => {
          if ('text' in t) return <span key={i}>{t.style ? <RichRun run={{ t: t.text, s: t.style }} /> : t.text}</span>;
          const b = t.blank;
          if (b < at) {
            const word = question.blanks[b]!;
            const miss = missed.has(b);
            const s = styleAt(b);
            return (
              <span key={i} className={cx('kth-explore-q__word', miss && done && 'kth-explore-q__word--miss')} data-miss={miss && done ? 'true' : undefined}>
                {s ? <RichRun run={{ t: word, s }} /> : word}
                {miss && done && <span className="kth-visually-hidden">{` (${labels.markWrong})`}</span>}
              </span>
            );
          }
          const current = b === at && !done;
          return (
            <span key={i} className={cx('kth-explore-q__blank', current && 'kth-explore-q__blank--active')} role="img" aria-label={labels.blank} aria-current={current ? 'true' : undefined} data-gap={b} />
          );
        })}
      </p>
      {question.after && <p className="kth-explore-q__context" dir="auto">{question.after.rich ? <RichTextView runs={question.after.rich} /> : question.after.text}</p>}
      {!done && (
        <div className="kth-explore-q__letters" role="group" aria-label={labels.letters}>
          {letters.map((l, i) => (
            <button
              key={`${l}${i}`}
              ref={(el) => { btns.current[i] = el; }}
              type="button"
              className={cx('kth-explore-q__letter', dim.has(i) && 'kth-explore-q__letter--dim')}
              aria-label={fillLabel(labels.useLetter, { letter: l })}
              aria-disabled={dim.has(i) || undefined}
              onClick={() => pick(i)}
            >
              {l}
            </button>
          ))}
        </div>
      )}
      {!done && msg && <p className="kth-explore-q__miss" data-testid="wrong-letter">{msg}</p>}
      {result && <Feedback labels={labels} result={result} why={question.why} explain={question.explain} reference={reference} feedbackRef={feedbackRef} answer={NO_ANSWER} />}
    </Shell>
  );
}

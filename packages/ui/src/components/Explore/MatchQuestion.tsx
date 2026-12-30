import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Explore } from '@bible/core/browser';
import { cx } from '../Quiz/labels';
import { fillLabel } from './labels';
import { seedOf, shuffledBy } from './seed';
import { Feedback, Shell, digitIndex, useQuestionResult } from './shared';
import type { ExploreQuestionProps } from './shared';

export interface MatchQuestionProps extends ExploreQuestionProps<Explore.MatchPlay> {
  /** Shuffles the chips. Default: derived from `question.id`. */
  seed?: number;
}

/**
 * `match`: one row per left text, the right-hand chips below (no columns, no lines). A tap on a chip fills the
 * active row (the first empty one unless a row was tapped); a tap on a filled row takes its chip back. Check
 * is enabled when every row is filled. Keyboard: Tab to a row, then a digit key picks the numbered chip for
 * that row (when no row has focus, for the active row). Spare chips never match. After Check the rows are
 * marked and, when anything was wrong, the right pairs are listed; `firstTry` is true only for a fully right
 * first Check.
 */
export function MatchQuestion({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown, seed, detail }: MatchQuestionProps) {
  const rows = question.pairs.map((p) => p[0]);
  const chips = useMemo(
    () => {
      const rights = question.pairs.map((p) => p[1]), all = [...rights, ...(question.spareRight ?? [])], base = seed ?? seedOf(question.id);
      // Never in the order of the rows: that would be the answer.
      let out = shuffledBy(all, base);
      for (let k = 1; k < 24 && rights.length > 1 && rights.every((r, i) => out[i] === r); k++) out = shuffledBy(all, base + k * 7919);
      return out;
    },
    [question, seed],
  );
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [assign, setAssign] = useState<Array<number | null>>(() => rows.map(() => null));
  const [active, setActive] = useState(0);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  useEffect(() => { if (autoFocus) rowRefs.current[0]?.focus(); }, [autoFocus]);

  const used = new Set(assign.filter((x): x is number => x !== null));
  const free = chips.map((_, i) => i).filter((i) => !used.has(i));
  const full = assign.every((x) => x !== null);
  const nextEmpty = (a: Array<number | null>, from: number) => {
    for (let k = 0; k < a.length; k++) { const r = (from + k) % a.length; if (a[r] === null) return r; }
    return from;
  };

  const place = (chip: number, row = active) => {
    if (done) return;
    const a = assign.slice();
    a[row] = chip;
    setAssign(a);
    setActive(nextEmpty(a, row));
  };
  const tapRow = (row: number) => {
    if (done) return;
    if (assign[row] !== null) {
      const a = assign.slice();
      a[row] = null;
      setAssign(a);
    }
    setActive(row);
  };
  const check = () => {
    if (done || !full) return;
    const ok = assign.map((c, i) => chips[c!] === question.pairs[i]![1]);
    const right = ok.every(Boolean);
    finish({ right, firstTry: right, answerText: question.pairs.map((p) => fillLabel(labels.pairLine, { left: p[0], right: p[1] })).join('; ') });
  };

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (done) return;
    const d = digitIndex(e);
    if (d === null || d >= free.length) return;
    e.preventDefault();
    const at = (e.target as HTMLElement).closest<HTMLElement>('[data-row]');
    const row = at ? Number(at.dataset.row) : active;
    place(free[d]!, row);
    // Keep the keyboard on the rows: move focus to the next open row.
    if (at) {
      const a = assign.slice();
      a[row] = free[d]!;
      rowRefs.current[nextEmpty(a, row)]?.focus();
    }
  };

  const mark = (i: number) => (done ? chips[assign[i]!] === question.pairs[i]![1] : null);

  return (
    <Shell ask={question.ask} question={question} announce={announce} onKeyDown={keys}>
      <ol className="kth-explore-q__rows">
        {rows.map((left, i) => {
          const chip = assign[i];
          const m = mark(i);
          const rightText = chip !== null && chip !== undefined ? chips[chip]! : null;
          return (
            <li key={i}>
              <button
                ref={(el) => { rowRefs.current[i] = el; }}
                type="button"
                data-row={i}
                className={cx('kth-explore-q__row', i === active && !done && 'kth-explore-q__row--active', m === true && 'kth-explore-q__row--right', m === false && 'kth-explore-q__row--wrong')}
                aria-current={i === active && !done ? 'true' : undefined}
                aria-disabled={done || undefined}
                aria-label={(rightText === null ? `${left}: ${labels.emptyRow}` : fillLabel(labels.filledRow, { left, right: rightText })) + (m === null ? '' : `. ${m ? labels.markRight : labels.markWrong}`)}
                title={rightText === null ? undefined : fillLabel(labels.takeBack, { text: rightText })}
                onClick={() => tapRow(i)}
              >
                <span className="kth-explore-q__row-left">{left}</span>
                <span className={cx('kth-explore-q__slot', rightText === null && 'kth-explore-q__slot--empty')} aria-hidden="true">{rightText ?? ''}</span>
                {m !== null && (
                  <span className="kth-explore-q__mark">
                    <span aria-hidden="true">{m ? '✓' : '✗'}</span>
                    <span className="kth-visually-hidden">{m ? labels.markRight : labels.markWrong}</span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      {!done && (
        <div className="kth-explore-q__chips" role="group" aria-label={labels.chips}>
          {free.map((c, n) => (
            <button key={c} type="button" className="kth-explore-q__chip" aria-label={fillLabel(labels.useChip, { text: chips[c]! })} onClick={() => place(c)}>
              <span className="kth-explore-q__key" aria-hidden="true">{n + 1}</span>
              {chips[c]}
            </button>
          ))}
        </div>
      )}
      {!done && <button type="button" className="kth-btn kth-btn--primary kth-explore-q__check" aria-disabled={!full || undefined} onClick={check}>{labels.check}</button>}
      {result && (
        <Feedback
          labels={labels}
          result={result}
          why={question.why}
          explain={question.explain}
          verses={detail}
          reference={reference}
          feedbackRef={feedbackRef}
          answer={<ul className="kth-explore-q__pairs">{question.pairs.map((p, i) => <li key={i}>{fillLabel(labels.pairLine, { left: p[0], right: p[1] })}</li>)}</ul>}
        />
      )}
    </Shell>
  );
}

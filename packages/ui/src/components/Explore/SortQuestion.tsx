import { useLayoutEffect, useRef, useState } from 'react';
import type { Explore } from '@bible/core/browser';
import { cx } from '../Quiz/labels';
import { fillLabel } from './labels';
import { RichTextView } from './RichText';
import { Feedback, Shell, digitIndex, useQuestionResult } from './shared';
import type { ExploreQuestionProps } from './shared';

const SETTLE_MS = 400;

export type SortQuestionProps = ExploreQuestionProps<Explore.SortPlay>;

/**
 * `sort`: cards dealt one at a time over the buttons of the parts; one tap (or the key of the part's number) puts the card down and brings
 * the next. The card keeps the room of the longest one, so the buttons stay under the finger. When all cards lie, the parts are
 * listed with their cards: a tap on a card takes it up again, Check marks them. `firstTry` is true when every card is in its part.
 */
export function SortQuestion({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown, detail }: SortQuestionProps) {
  const { bins, items, of } = question;
  const n = items.length;
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [at, setAt] = useState<Array<number | null>>(() => items.map(() => null));
  const [card, setCard] = useState<number | null>(0);
  const [said, setSaid] = useState('');
  const first = useRef<HTMLButtonElement>(null);
  const check = useRef<HTMLButtonElement>(null);
  /** When the last card was put down: the cards then appear under the finger, and a second quick tap is not meant for them. */
  const listedAt = useRef(0);
  /** Where the keyboard goes when the view changes: the first part, or Check. */
  const focusTo = useRef<'bins' | 'check' | null>(autoFocus ? 'bins' : null);
  useLayoutEffect(() => {
    const f = focusTo.current;
    focusTo.current = null;
    if (f) (f === 'bins' ? first : check).current?.focus({ preventScroll: true });
  }, [card === null]);

  const put = (bin: number) => {
    if (done || card === null) return;
    const next = at.map((x, i) => (i === card ? bin : x));
    const open = next.indexOf(null);
    setAt(next);
    setCard(open < 0 ? null : open);
    if (open < 0) { focusTo.current = 'check'; listedAt.current = Date.now(); }
    setSaid(`${fillLabel(labels.sortPut, { text: items[card]!, part: bins[bin]! })} ${open < 0 ? labels.sortReady : fillLabel(labels.sortNext, { text: items[open]! })}`);
  };
  const takeUp = (i: number) => {
    if (done) return;
    focusTo.current = 'bins';
    setAt(at.map((x, k) => (k === i ? null : x)));
    setCard(i);
    setSaid(fillLabel(labels.sortNext, { text: items[i]! }));
  };
  const face = (i: number) => (question.itemsRich?.[i] ? <RichTextView runs={question.itemsRich[i]!} /> : items[i]);
  const placed = at.filter((x) => x !== null).length;
  const right = at.every((x, i) => x === of[i]);
  const listed = (b: number, where: ReadonlyArray<number | null>) => items.map((_, i) => i).filter((i) => where[i] === b);

  return (
    <Shell
      ask={question.ask} question={question} announce={result ? announce : said}
      onKeyDown={(e) => { const d = digitIndex(e); if (d !== null && d < bins.length && card !== null && !done) { e.preventDefault(); put(d); } }}
    >
      {card !== null ? (
        <>
          <p className="kth-explore-q__sort-count" aria-hidden="true">{fillLabel(labels.sortOf, { n: Math.min(n, placed + 1), total: n })}</p>
          <div className="kth-explore-q__sort-card" data-testid="sort-card">
            {items.map((_, i) => (
              <p key={i} dir="auto" className={cx('kth-explore-q__sort-face', i !== card && 'kth-explore-q__sort-face--under')} aria-hidden={i !== card || undefined} data-card={i === card ? i : undefined}>{face(i)}</p>
            ))}
          </div>
          <div className="kth-explore-q__sort-bins" role="group" aria-label={labels.sortParts}>
            {bins.map((b, i) => (
              <button key={i} ref={i === 0 ? first : undefined} type="button" className="kth-explore-q__option" data-bin={i} onClick={() => put(i)}>
                <span className="kth-explore-q__key" aria-hidden="true">{i + 1}</span>
                <span className="kth-explore-q__option-text" dir="auto">{b}</span>
                <span className="kth-explore-q__sort-tally" aria-hidden="true">{listed(i, at).length || ''}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          {!done && <p className="kth-explore-q__seq-hint">{labels.sortReady}</p>}
          <div className="kth-explore-q__sort-lists" data-testid="sort-lists">
            {bins.map((b, k) => (
              <section key={k} className="kth-explore-q__sort-list" aria-label={b}>
                <h3 className="kth-explore-q__sort-title" dir="auto">{b}</h3>
                {listed(k, at).map((i) => {
                  const ok = of[i] === k;
                  return (
                    <button
                      key={i} type="button" data-placed={i} dir="auto"
                      className={cx('kth-explore-q__option', done && ok && 'kth-explore-q__option--right', done && !ok && 'kth-explore-q__option--wrong')}
                      aria-disabled={done || undefined}
                      aria-label={done ? undefined : fillLabel(labels.sortTakeBack, { text: items[i]!, part: b })}
                      onClick={(e) => { if (e.detail === 0 || Date.now() - listedAt.current > SETTLE_MS) takeUp(i); }}
                    >
                      <span className="kth-explore-q__option-text">{face(i)}</span>
                      {done && (
                        <span className="kth-explore-q__mark">
                          <span aria-hidden="true">{ok ? '✓' : '✗'}</span>
                          <span className="kth-visually-hidden">{ok ? labels.inPlace : labels.outOfPlace}</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
          {!done && <div className="kth-explore-q__foot"><button ref={check} type="button" className="kth-btn kth-btn--primary kth-explore-q__check" onClick={() => finish({ right, firstTry: right, answerText: bins.map((b, k) => `${b}: ${listed(k, of).map((i) => items[i]).join('; ')}`).join('. ') })}>{labels.check}</button></div>}
        </>
      )}
      {result && (
        <Feedback
          labels={labels} result={result} why={question.why} explain={question.explain} verses={detail} reference={question.itemRefs ? undefined : reference} feedbackRef={feedbackRef}
          // Only what was in the wrong place, under the part it belongs to.
          answer={(
            <ul className="kth-explore-q__pairs">
              {items.map((_, i) => i).filter((i) => at[i] !== of[i]).sort((a, b) => of[a]! - of[b]!).map((i) => (
                <li key={i} dir="auto"><b>{bins[of[i]!]}:</b> {face(i)}{question.itemRefs?.[i] ? <span className="kth-explore-q__ref"> ({question.itemRefs[i]})</span> : null}</li>
              ))}
            </ul>
          )}
        />
      )}
    </Shell>
  );
}

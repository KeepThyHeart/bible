import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Explore } from '@bible/core/browser';
import { cx } from '../Quiz/labels';
import { fillLabel } from './labels';
import { seedOf, shuffledBy } from './seed';
import { RichTextView } from './RichText';
import { Feedback, Shell, reducedMotion, useQuestionResult } from './shared';
import type { ExploreQuestionProps } from './shared';

export interface SequenceQuestionProps extends ExploreQuestionProps<Explore.SequencePlay> {
  /** Shuffles the start order. Default: derived from `question.id`. */
  seed?: number;
}

/** Shuffle of 0..n-1 that is never the right order (for two or more items). */
function startOrder(n: number, seed: number): number[] {
  const idx = Array.from({ length: n }, (_, i) => i);
  const s = shuffledBy(idx, seed);
  return n > 1 && s.every((v, i) => v === i) ? [...s.slice(1), s[0]!] : s;
}

/**
 * `sequence` and `verse_order`: the items start shuffled (by `seed`); move them by dragging the handle or with
 * the up/down buttons (focus stays on the pressed direction, the new place is announced). One Check; the rows
 * are then marked and, when wrong, the right order is listed. `firstTry` is true when the first Check is right.
 * The existing OrderQuestion is tied to the Practice `OrderRun` model, so this is a separate small list.
 */
export function SequenceQuestion({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown, seed }: SequenceQuestionProps) {
  const n = question.items.length;
  const initial = useMemo(() => startOrder(n, seed ?? seedOf(question.id)), [n, seed, question.id]);
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [order, setOrder] = useState<number[]>(initial);
  const [moved, setMoved] = useState('');
  const [drag, setDrag] = useState<number | null>(null);
  const rows = useRef(new Map<number, HTMLElement>());
  const before = useRef<Map<number, number> | null>(null);
  const focusAfter = useRef<{ item: number; dir: 'up' | 'down' } | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (autoFocus) first.current?.focus(); }, [autoFocus]);

  // Slide the rows that moved (skipped with reduced motion), then restore focus to the pressed direction.
  useLayoutEffect(() => {
    const old = before.current;
    before.current = null;
    if (old && !reducedMotion()) {
      rows.current.forEach((el, item) => {
        const top = old.get(item);
        if (top === undefined || typeof el.animate !== 'function') return;
        const dy = top - el.getBoundingClientRect().top;
        if (dy) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: 200, easing: 'ease' });
      });
    }
    const f = focusAfter.current;
    focusAfter.current = null;
    if (!f) return;
    const [up, down] = Array.from(rows.current.get(f.item)?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    (f.dir === 'up' ? (up?.disabled ? down : up) : (down?.disabled ? up : down))?.focus();
  });

  const move = (from: number, to: number, dir?: 'up' | 'down') => {
    if (done || to < 0 || to >= n || from === to) return;
    const snap = new Map<number, number>();
    rows.current.forEach((el, item) => snap.set(item, el.getBoundingClientRect().top));
    before.current = snap;
    const next = order.slice();
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it!);
    if (dir) {
      focusAfter.current = { item: it!, dir };
      setMoved(fillLabel(labels.movedTo, { n: to + 1, total: n }));
    }
    setOrder(next);
  };

  const onDown = (e: ReactPointerEvent<HTMLElement>, item: number) => {
    if (done) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag(item);
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (drag === null) return;
    let to = -1;
    rows.current.forEach((el, item) => {
      const r = el.getBoundingClientRect();
      if (e.clientY >= r.top && e.clientY <= r.bottom) to = order.indexOf(item);
    });
    const from = order.indexOf(drag);
    if (to >= 0 && to !== from) move(from, to);
  };

  const marks = order.map((item, k) => (done ? item === k : null));
  const check = () => {
    if (done) return;
    const right = order.every((item, k) => item === k);
    finish({ right, firstTry: right, answerText: question.items.join('; ') });
  };

  return (
    <Shell ask={question.ask} question={question} announce={moved && !result ? moved : announce}>
      <ol className="kth-explore-q__slot-list" aria-label={labels.yourOrder} onPointerMove={onMove} onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
        {order.map((item, k) => {
          const text = question.items[item]!;
          const rich = question.itemsRich?.[item];
          const m = marks[k];
          return (
            <li
              key={item}
              ref={(el) => { if (el) rows.current.set(item, el); else rows.current.delete(item); }}
              className={cx('kth-explore-q__seq-row', drag === item && 'kth-explore-q__seq-row--dragging', m === true && 'kth-explore-q__seq-row--right', m === false && 'kth-explore-q__seq-row--wrong')}
            >
              {!done && <span className="kth-explore-q__handle" aria-hidden="true" title={labels.dragHint} onPointerDown={(e) => onDown(e, item)}>⠿</span>}
              <span className="kth-explore-q__seq-text" dir="auto">{rich ? <RichTextView runs={rich} /> : text}</span>
              {m !== null && m !== undefined && (
                <span className="kth-explore-q__mark">
                  <span aria-hidden="true">{m ? '✓' : '✗'}</span>
                  <span className="kth-visually-hidden">{m ? labels.inPlace : labels.outOfPlace}</span>
                </span>
              )}
              {!done && (
                <>
                  <button ref={k === 0 ? first : undefined} type="button" className="kth-btn kth-btn--sm kth-explore-q__arrow" aria-label={fillLabel(labels.moveUp, { text })} disabled={k === 0} onClick={() => move(k, k - 1, 'up')}>▲</button>
                  <button type="button" className="kth-btn kth-btn--sm kth-explore-q__arrow" aria-label={fillLabel(labels.moveDown, { text })} disabled={k === n - 1} onClick={() => move(k, k + 1, 'down')}>▼</button>
                </>
              )}
            </li>
          );
        })}
      </ol>
      {!done && <button type="button" className="kth-btn kth-btn--primary kth-explore-q__check" onClick={check}>{labels.check}</button>}
      {result && (
        <Feedback
          labels={labels}
          result={result}
          why={question.why}
          reference={reference}
          feedbackRef={feedbackRef}
          detail={<ol className="kth-explore-q__pairs">{question.items.map((t, i) => <li key={i} dir="auto">{question.itemsRich?.[i] ? <RichTextView runs={question.itemsRich[i]!} /> : t}</li>)}</ol>}
        />
      )}
    </Shell>
  );
}

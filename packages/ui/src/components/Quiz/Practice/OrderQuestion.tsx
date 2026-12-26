import { useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { QuizPractice } from '@bible/core/browser';
import { cx, fillLabel } from './labels';
import type { PracticeLabels } from './labels';

export interface OrderQuestionProps {
  run: QuizPractice.OrderRun;
  useTitles: boolean;
  labels: PracticeLabels;
  /** The run changed: re-render. */
  onChange: () => void;
  onNext: () => void;
}

const reducedMotion = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * "Put in order". The easier step shows the whole list with a slot of 3-4 cards out of order, reordered in place
 * (drag, or the up/down buttons; the swap animates unless reduced motion is on), then Submit. "Order from the start"
 * offers a few next choices at a time. "Done." and Next appear where the user was working.
 */
export function OrderQuestion({ run, useTitles, labels, onChange, onNext }: OrderQuestionProps) {
  const { item } = run;
  const cards = item.cards;
  const gap = run.mode === 'gap';
  const shown = (c: QuizPractice.OrderCard) => (useTitles && c.title ? c.title : c.text);
  const rows = useRef(new Map<number, HTMLElement>());
  const before = useRef<Map<number, number> | null>(null);
  const focusAfter = useRef<{ card: number; dir: 'up' | 'down' } | null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [announce, setAnnounce] = useState('');

  const snapshot = () => {
    const m = new Map<number, number>();
    rows.current.forEach((el, card) => m.set(card, el.getBoundingClientRect().top));
    before.current = m;
  };

  // FLIP: slide the cards that moved from where they were to where they are.
  useLayoutEffect(() => {
    const old = before.current;
    before.current = null;
    if (!old || reducedMotion()) return;
    rows.current.forEach((el, card) => {
      const top = old.get(card);
      if (top === undefined) return;
      const dy = top - el.getBoundingClientRect().top;
      if (!dy || typeof el.animate !== 'function') return;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: 250, easing: 'ease' });
    });
  });

  useLayoutEffect(() => {
    const f = focusAfter.current;
    if (!f) return;
    focusAfter.current = null;
    const el = rows.current.get(f.card);
    const btns = el?.querySelectorAll<HTMLButtonElement>('button');
    if (!btns) return;
    const [up, down] = [btns[0], btns[1]];
    (f.dir === 'up' ? (up?.disabled ? down : up) : (down?.disabled ? up : down))?.focus();
  });

  useLayoutEffect(() => {
    if (run.done) nextRef.current?.focus();
  }, [run.done]);

  // Long lists: bring the working box into view when the question opens and as it moves down with each pick
  // (the slot of a long book can start far below the fold).
  useLayoutEffect(() => {
    const el = run.done ? nextRef.current : boxRef.current;
    if (typeof el?.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [run, run.placed, run.done]);

  // After a right pick, keep the keyboard in the box: focus its first choice.
  const refocusBox = useRef(false);
  useLayoutEffect(() => {
    if (!refocusBox.current || run.done) return;
    refocusBox.current = false;
    boxRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  });

  const move = (from: number, to: number, focus?: 'up' | 'down') => {
    snapshot();
    const card = run.arrangement[from]!;
    if (!run.move(from, to)) { before.current = null; return; }
    if (focus) {
      focusAfter.current = { card, dir: focus };
      setAnnounce(fillLabel(labels.movedTo, { n: to + 1, total: run.arrangement.length }));
    }
    onChange();
  };

  // Pointer drag (mouse, pen and touch): the dragged card takes the place of the card under the pointer.
  const onPointerDown = (e: ReactPointerEvent<HTMLElement>, card: number) => {
    if (run.done) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag(card);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (drag === null) return;
    const from = run.arrangement.indexOf(drag);
    let to = -1;
    rows.current.forEach((el, card) => {
      const r = el.getBoundingClientRect();
      if (e.clientY >= r.top && e.clientY <= r.bottom) to = run.arrangement.indexOf(card);
    });
    if (to >= 0 && to !== from) move(from, to);
  };
  const endDrag = () => setDrag(null);

  const submit = () => {
    run.submit();
    onChange();
  };
  const pick = (i: number) => {
    if (run.pick(i)) refocusBox.current = true;
    onChange();
  };

  const row = (c: QuizPractice.OrderCard, kind: 'shown' | 'mine', key: number) => (
    <li key={key} className={cx('kth-practice__line', kind === 'mine' && 'kth-practice__line--mine')}>
      <span className="kth-practice__line-text">{shown(c)}</span>
      {c.ref && <span className="kth-practice__line-ref">{c.ref}</span>}
    </li>
  );
  const placed = gap ? cards.slice(0, run.done ? run.end : run.start) : cards.slice(0, run.placed);
  const after = gap ? cards.slice(run.end) : [];
  const unit = item.unit;
  const pickPrompt = gap ? labels.gapBox
    : run.placed === 0 ? (unit === 'passage' ? labels.firstPassage : unit === 'part' ? labels.firstPart : labels.firstPhrase)
      : (unit === 'passage' ? labels.nextPassage : unit === 'part' ? labels.nextPart : labels.nextPhrase);
  const choices = run.choices();
  const wrongMarks = gap && run.marks && !run.marks.every(Boolean);

  return (
    <div className="kth-practice__order">
      {placed.length > 0 && (
        <ol className="kth-practice__lines">
          {placed.map((c, i) => row(c, gap && i < run.start ? 'shown' : 'mine', i))}
        </ol>
      )}
      {!run.done && (
        <div className="kth-practice__box" ref={boxRef}>
          {(pickPrompt || (gap && run.end - run.start < cards.length)) && (
            <div className="kth-practice__box-head">
              {pickPrompt && <strong>{pickPrompt}</strong>}
              {gap && run.end - run.start < cards.length && <span className="kth-practice__muted">{fillLabel(labels.gapNote, { n: run.end - run.start })}</span>}
            </div>
          )}
          {!gap && choices.map((i) => (
            <button
              key={i}
              type="button"
              className={cx('kth-practice__option', run.wrong === i && 'kth-practice__option--wrong')}
              onClick={() => pick(i)}
            >
              {shown(cards[i]!)}
            </button>
          ))}
          {gap && (
            <ol className="kth-practice__slot" onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
              {run.arrangement.map((card, k) => {
                const c = cards[card]!;
                const mark = run.marks?.[k];
                return (
                  <li
                    key={card}
                    data-card={card}
                    ref={(el) => { if (el) rows.current.set(card, el); else rows.current.delete(card); }}
                    className={cx(
                      'kth-practice__slot-row',
                      drag === card && 'kth-practice__slot-row--dragging',
                      mark === true && 'kth-practice__slot-row--right',
                      mark === false && 'kth-practice__slot-row--wrong',
                    )}
                  >
                    <span className="kth-practice__handle" aria-hidden="true" title={labels.dragHint} onPointerDown={(e) => onPointerDown(e, card)}>⠿</span>
                    <span className="kth-practice__line-text">{shown(c)}</span>
                    {mark !== undefined && mark !== null && (
                      <span className={cx('kth-practice__slot-mark', !mark && 'kth-practice__slot-mark--wrong')}>
                        <span aria-hidden="true">{mark ? '✓' : '✗'}</span>
                        <span className="kth-visually-hidden">{mark ? labels.inPlace : labels.outOfPlace}</span>
                      </span>
                    )}
                    <button type="button" className="kth-btn kth-btn--sm kth-practice__arrow" aria-label={fillLabel(labels.moveUp, { text: shown(c) })} disabled={k === 0} onClick={() => move(k, k - 1, 'up')}>▲</button>
                    <button type="button" className="kth-btn kth-btn--sm kth-practice__arrow" aria-label={fillLabel(labels.moveDown, { text: shown(c) })} disabled={k === run.arrangement.length - 1} onClick={() => move(k, k + 1, 'down')}>▼</button>
                  </li>
                );
              })}
            </ol>
          )}
          {gap && (
            <div className="kth-practice__box-foot">
              <strong role="status" className="kth-practice__box-status">{wrongMarks ? labels.moveMarked : ''}</strong>
              <button type="button" className="kth-btn kth-btn--primary" onClick={submit}>{labels.submit}</button>
            </div>
          )}
        </div>
      )}
      {run.done && (
        <div className="kth-practice__done-here">
          <strong role="status">{labels.doneShort}</strong>
          <button ref={nextRef} type="button" className="kth-btn kth-btn--primary" onClick={onNext}>{labels.next}</button>
        </div>
      )}
      {after.length > 0 && <ol className="kth-practice__lines">{after.map((c, i) => row(c, 'shown', run.end + i))}</ol>}
      <p className="kth-practice__result" role="status">{!gap && run.wrong !== null ? labels.notThatOne : ''}</p>
      <span className="kth-visually-hidden" aria-live="polite">{announce}</span>
    </div>
  );
}

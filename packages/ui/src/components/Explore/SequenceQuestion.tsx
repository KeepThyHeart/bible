import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Explore } from '@bible/core/browser';
import { cx } from '../Quiz/labels';
import { fillLabel } from './labels';
import { seedOf, shuffledBy } from './seed';
import { RichTextView } from './RichText';
import { Feedback, Shell, reducedMotion, useQuestionResult } from './shared';
import type { ExploreQuestionProps } from './shared';

export interface SequenceQuestionProps extends ExploreQuestionProps<Explore.SequencePlay> {
  /**
   * Shuffles the start order, the same way every time for the same seed. Default: a new seed for each time the
   * question is shown (each attempt, replay and retry starts in another order).
   */
  seed?: number;
}

/** Shuffle of 0..n-1 that is never the right order (for two or more items). */
export function startOrder(n: number, seed: number): number[] {
  const idx = Array.from({ length: n }, (_, i) => i);
  const s = shuffledBy(idx, seed);
  return n > 1 && s.every((v, i) => v === i) ? [...s.slice(1), s[0]!] : s;
}

// A seed per showing when the page passes none: the question id, a per-load base and a count of showings.
const LOAD_BASE = (Math.random() * 0x100000000) >>> 0;
let showings = 0;
export function showingSeed(id: string): number {
  showings += 1;
  return (seedOf(id) ^ Math.imul(LOAD_BASE + showings, 0x9e3779b1)) >>> 0;
}

/** Words of a row's text from which its arrow buttons stack (to leave the text more width). */
const LONG_ROW_WORDS = 12;
/** Distance from the screen edge (px) at which a drag scrolls the page. */
const EDGE = 56;

interface Drag {
  item: number;
  pointer: number;
  /** Pointer offset from the row's top at the start. */
  grab: number;
  /** Last pointer y (client). */
  y: number;
  moved: boolean;
}

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

/**
 * `sequence` and `verse_order`: the items start shuffled (by `seed`, never in the right order); move them by
 * dragging (the handle on touch, anywhere on the row with a mouse) or with the up/down buttons (focus stays on the
 * pressed direction, the new place is announced). A long item shows a short form with a Show whole button. One
 * Check; the rows are then marked and, when wrong, the right order is listed. `firstTry` is true when the first
 * Check is right. The existing OrderQuestion is tied to the Practice `OrderRun` model, so this is a separate list.
 */
export function SequenceQuestion({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown, seed, detail }: SequenceQuestionProps) {
  const n = question.items.length;
  const [auto] = useState(() => showingSeed(question.id));
  const s = seed ?? auto;
  const initial = useMemo(() => startOrder(n, s), [n, s]);
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [order, setOrder] = useState<number[]>(initial);
  const [moved, setMoved] = useState('');
  const [drag, setDrag] = useState<number | null>(null);
  const [whole, setWhole] = useState<ReadonlySet<number>>(() => new Set());
  const list = useRef<HTMLOListElement>(null);
  const rows = useRef(new Map<number, HTMLElement>());
  const before = useRef<Map<number, number> | null>(null);
  const focusAfter = useRef<{ item: number; dir: 'up' | 'down' } | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  const live = useRef({ order, done });
  live.current = { order, done };
  const dragging = useRef<Drag | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { if (autoFocus) first.current?.focus(); }, [autoFocus]);
  useEffect(() => () => stopDrag.current?.(), []);

  // The dragged row's top inside the list (layout coordinates, no transforms) for the pointer at `y`.
  const dragTop = (d: Drag) => {
    const el = list.current;
    if (!el) return 0;
    return d.y - el.getBoundingClientRect().top - el.clientTop - d.grab;
  };
  // Keep the dragged row under the pointer.
  const place = () => {
    const d = dragging.current;
    const el = d && rows.current.get(d.item);
    if (d && el) el.style.transform = `translateY(${dragTop(d) - el.offsetTop}px)`;
  };

  // Slide the rows that moved (not the dragged one; skipped with reduced motion), then restore focus to the pressed direction.
  useLayoutEffect(() => {
    const old = before.current;
    before.current = null;
    if (old && !reducedMotion()) {
      rows.current.forEach((el, item) => {
        const top = old.get(item);
        if (top === undefined || item === dragging.current?.item || typeof el.animate !== 'function') return;
        const dy = top - el.getBoundingClientRect().top;
        if (dy) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: 200, easing: 'ease' });
      });
    }
    place();
    const f = focusAfter.current;
    focusAfter.current = null;
    if (!f) return;
    const [up, down] = Array.from(rows.current.get(f.item)?.querySelectorAll<HTMLButtonElement>('.kth-explore-q__arrow') ?? []);
    (f.dir === 'up' ? (up?.disabled ? down : up) : (down?.disabled ? up : down))?.focus();
  });

  const move = (from: number, to: number, dir?: 'up' | 'down') => {
    const { order: cur, done: over } = live.current;
    if (over || to < 0 || to >= n || from === to) return;
    const snap = new Map<number, number>();
    rows.current.forEach((el, item) => snap.set(item, el.getBoundingClientRect().top));
    before.current = snap;
    const next = cur.slice();
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it!);
    if (dir) {
      focusAfter.current = { item: it!, dir };
      setMoved(fillLabel(labels.movedTo, { n: to + 1, total: n }));
    }
    live.current = { order: next, done: over };
    setOrder(next);
  };

  // The place for the dragged row: how many other rows have their middle above its top, measured with it taken
  // out of the list. Depends only on the pointer, so a move never flips back on the next pointer event.
  const slotFor = (d: Drag): number => {
    const cur = live.current.order;
    const self = rows.current.get(d.item);
    if (!self) return cur.indexOf(d.item);
    const at = cur.indexOf(d.item);
    const a = rows.current.get(cur[0]!), b = rows.current.get(cur[1]!);
    const gap = a && b ? Math.max(0, b.offsetTop - a.offsetTop - a.offsetHeight) : 0;
    const top = dragTop(d);
    let slot = 0;
    cur.forEach((item, k) => {
      const el = rows.current.get(item);
      if (item === d.item || !el) return;
      const mid = el.offsetTop - (k > at ? self.offsetHeight + gap : 0) + el.offsetHeight / 2;
      if (mid < top) slot++;
    });
    return slot;
  };

  const follow = () => {
    const d = dragging.current;
    if (!d) return;
    const from = live.current.order.indexOf(d.item), to = slotFor(d);
    if (to !== from) { d.moved = true; move(from, to); }
    place();
  };

  const onDown = (e: ReactPointerEvent<HTMLElement>, item: number) => {
    if (live.current.done || dragging.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const t = e.target as HTMLElement;
    // Touch and pen drag by the handle only, so the rest of the row still scrolls the page; a mouse drags the whole row.
    if (!t.closest('.kth-explore-q__handle') && (e.pointerType !== 'mouse' || t.closest('button, a, input'))) return;
    const row = rows.current.get(item);
    if (!row) return;
    e.preventDefault();
    const d: Drag = { item, pointer: e.pointerId, grab: e.clientY - row.getBoundingClientRect().top, y: e.clientY, moved: false };
    dragging.current = d;
    setDrag(item);
    let raf = 0;
    const scroller = scrollParent(list.current);
    const tick = () => {
      raf = 0;
      const cur = dragging.current;
      if (!cur || !scroller) return;
      const h = window.innerHeight;
      const by = cur.y < EDGE ? -Math.ceil((EDGE - cur.y) / 4) : cur.y > h - EDGE ? Math.ceil((cur.y - (h - EDGE)) / 4) : 0;
      if (!by) return;
      const was = scroller.scrollTop;
      scroller.scrollTop = was + by;
      if (scroller.scrollTop !== was) follow();
      raf = requestAnimationFrame(tick);
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== d.pointer) return;
      ev.preventDefault();
      d.y = ev.clientY;
      follow();
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const end = (ev?: PointerEvent) => {
      if (ev && ev.pointerId !== d.pointer) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (raf) cancelAnimationFrame(raf);
      stopDrag.current = null;
      const el = rows.current.get(d.item);
      const shift = el?.style.transform ?? '';
      if (el) el.style.transform = '';
      if (el && shift && !reducedMotion() && typeof el.animate === 'function') el.animate([{ transform: shift }, { transform: 'translateY(0)' }], { duration: 150, easing: 'ease-out' });
      dragging.current = null;
      setDrag(null);
      if (d.moved) setMoved(fillLabel(labels.movedTo, { n: live.current.order.indexOf(d.item) + 1, total: n }));
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    stopDrag.current = () => end();
  };

  const marks = order.map((item, k) => (done ? item === k : null));
  const check = () => {
    if (done) return;
    const right = order.every((item, k) => item === k);
    finish({ right, firstTry: right, answerText: question.items.join('; ') });
  };
  // Long rows stack their arrow buttons (more width for the text); then every row does, so the rows line up.
  const tall = question.items.some((t) => t.split(/\s+/).length > LONG_ROW_WORDS);
  const toggle = (item: number) => setWhole((w) => {
    const next = new Set(w);
    if (!next.delete(item)) next.add(item);
    return next;
  });

  return (
    <Shell ask={question.ask} question={question} announce={moved && !result ? moved : announce}>
      <ol ref={list} className={cx('kth-explore-q__slot-list', 'kth-explore-q__seq-list', tall && 'kth-explore-q__seq-list--tall', drag !== null && 'kth-explore-q__seq-list--dragging')} aria-label={labels.yourOrder}>
        {order.map((item, k) => {
          const text = question.items[item]!;
          const rich = question.itemsRich?.[item];
          const short = question.itemsShort?.[item] ?? null;
          const open = !short || whole.has(item);
          const m = marks[k];
          return (
            <li
              key={item}
              data-item={item}
              ref={(el) => { if (el) rows.current.set(item, el); else rows.current.delete(item); }}
              onPointerDown={(e) => onDown(e, item)}
              className={cx('kth-explore-q__seq-row', !done && 'kth-explore-q__seq-row--movable', drag === item && 'kth-explore-q__seq-row--dragging', m === true && 'kth-explore-q__seq-row--right', m === false && 'kth-explore-q__seq-row--wrong')}
            >
              <span className={cx('kth-explore-q__handle', done && 'kth-explore-q__still')} aria-hidden="true" title={labels.dragHint}>⠿</span>
              <span className="kth-explore-q__seq-body">
                <span className="kth-explore-q__seq-text" dir="auto">
                  {open ? (rich ? <RichTextView runs={rich} /> : text) : <RichTextView runs={short!} />}
                </span>
                {short && (
                  <button type="button" className="kth-explore-q__more" aria-expanded={open} onClick={() => toggle(item)}>
                    {open ? labels.showLess : labels.showWhole}
                  </button>
                )}
              </span>
              {m !== null && m !== undefined && (
                <span className="kth-explore-q__mark kth-explore-q__mark--over">
                  <span aria-hidden="true">{m ? '✓' : '✗'}</span>
                  <span className="kth-visually-hidden">{m ? labels.inPlace : labels.outOfPlace}</span>
                </span>
              )}
              <span className={cx('kth-explore-q__arrows', done && 'kth-explore-q__still')}>
                <button ref={k === 0 ? first : undefined} type="button" className="kth-btn kth-btn--sm kth-explore-q__arrow" aria-label={fillLabel(labels.moveUp, { text })} disabled={k === 0} onClick={() => move(k, k - 1, 'up')}>▲</button>
                <button type="button" className="kth-btn kth-btn--sm kth-explore-q__arrow" aria-label={fillLabel(labels.moveDown, { text })} disabled={k === n - 1} onClick={() => move(k, k + 1, 'down')}>▼</button>
              </span>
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
          explain={question.explain}
          verses={detail}
          reference={reference}
          feedbackRef={feedbackRef}
          answer={<ol className="kth-explore-q__pairs">{question.items.map((t, i) => <li key={i} dir="auto">{question.itemsRich?.[i] ? <RichTextView runs={question.itemsRich[i]!} /> : t}</li>)}</ol>}
        />
      )}
    </Shell>
  );
}

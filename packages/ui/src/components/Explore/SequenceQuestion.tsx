import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { Explore } from '@bible/core/browser';
import { cx } from '../Quiz/labels';
import { fillLabel } from './labels';
import { seedOf, shuffledBy } from './seed';
import { RichTextView } from './RichText';
import { OrderArrows } from './OrderArrows';
import { assignSides, orderMoves } from './orderMoves';
import type { Move } from './orderMoves';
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

/** A press this long (ms) lifts the card on touch; moving further than `HOLD_SLOP` px before that is a scroll. */
const HOLD_MS = 250;
const HOLD_SLOP = 8;
/** Mouse travel (px) before a press becomes a drag; less is a click. */
const MOUSE_SLOP = 4;
/** Distance from the edge of the scrolling area (px) at which a drag scrolls it. */
const EDGE = 56;
/** For this long (ms) a tap within `SPOT` px of the last one goes on moving the same card: another card has slid under the finger. */
const AGAIN_MS = 4000;
const SPOT = 24;
/** Most moves drawn as arrows; more than this are hard to follow at phone width, so the cards show their right number instead. */
export const MAX_ARROWS = 3;
/** Words of a card's text used to name it in "belongs between ...". */
const NAME_WORDS = 5;

/** The same for a text that has no spaces between its words. */
const NAME_CHARS = 40;

function shortName(text: string): string {
  const w = text.trim().split(/\s+/);
  const name = [...w.slice(0, NAME_WORDS).join(' ')].slice(0, NAME_CHARS).join('');
  return name.length < w.join(' ').length ? `${name}\u2026` : name;
}

type Dir = 'up' | 'down';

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
 * `sequence` and `verse_order`: the items start shuffled (by `seed`, never in the right order). Each card has "up" on its
 * start edge and "down" on its end edge, as tall as the card. Dragging: with a mouse anywhere on the card, at once; on touch after
 * a short hold, so that the same spot still scrolls the page. Repeated taps on one spot keep moving the same card, which stays
 * outlined, though its neighbor lies under the finger by then. With keys the focus stays on the pressed direction; the new place is
 * announced. A long item shows a short form with a Show whole button. One Check; the rows are then marked and, when wrong, the
 * right order is listed. `firstTry` is true when the first Check is right.
 */
export function SequenceQuestion({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown, seed, detail }: SequenceQuestionProps) {
  const n = question.items.length;
  const [auto] = useState(() => showingSeed(question.id));
  const s = seed ?? auto;
  const initial = useMemo(() => startOrder(n, s), [n, s]);
  const list = useRef<HTMLOListElement>(null);
  // The arrows are on the cards: after a wrong order these come into view, from the top.
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown, list);
  const [order, setOrder] = useState<number[]>(initial);
  const [moved, setMoved] = useState('');
  const [drag, setDrag] = useState<number | null>(null);
  const [whole, setWhole] = useState<ReadonlySet<number>>(() => new Set());
  const rows = useRef(new Map<number, HTMLElement>());
  const before = useRef<Map<number, number> | null>(null);
  const focusAfter = useRef<{ item: number; dir: Dir; keys: boolean } | null>(null);
  /** The card the last tap moved, with the tap's place inside the list and the cards it has passed since. */
  const tapped = useRef<{ item: number; dir: Dir; x: number; y: number; at: number; passed: number[] } | null>(null);
  const [carried, setCarried] = useState<number | null>(null);
  const forget = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragEnded = useRef(0);
  const first = useRef<HTMLButtonElement>(null);
  const live = useRef({ order, done });
  live.current = { order, done };
  const dragging = useRef<Drag | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { if (autoFocus) first.current?.focus(); }, [autoFocus]);
  useEffect(() => () => { stopDrag.current?.(); if (forget.current) clearTimeout(forget.current); }, []);
  // What a touch may do is settled when the finger lands, so this listener is there from the start (and not passive): once a card
  // is lifted the page must not scroll. Before that it leaves the touch to the browser.
  useEffect(() => {
    const el = list.current;
    const hold = (e: TouchEvent) => { if (dragging.current && e.cancelable) e.preventDefault(); };
    el?.addEventListener('touchmove', hold, { passive: false });
    return () => el?.removeEventListener('touchmove', hold);
  }, []);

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
    if (!d || !el || !list.current) return;
    // Never out of the list: a card hanging below it would make the page longer, and the scrolling at the edge would never end.
    const top = Math.max(0, Math.min(list.current.clientHeight - el.offsetHeight, dragTop(d)));
    el.style.transform = `translateY(${top - el.offsetTop}px)`;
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
    const off = (b?: HTMLButtonElement) => b?.getAttribute('aria-disabled') === 'true';
    (f.dir === 'up' ? (off(up) ? down : up) : (off(down) ? up : down))?.focus({ preventScroll: !f.keys });
  });

  const move = (from: number, to: number, dir?: Dir, keys = false) => {
    const { order: cur, done: over } = live.current;
    if (over || to < 0 || to >= n || from === to) return;
    const snap = new Map<number, number>();
    rows.current.forEach((el, item) => snap.set(item, el.getBoundingClientRect().top));
    before.current = snap;
    const next = cur.slice();
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it!);
    if (dir) {
      focusAfter.current = { item: it!, dir, keys };
      setMoved(fillLabel(labels.movedTo, { n: to + 1, total: n }));
    }
    live.current = { order: next, done: over };
    setOrder(next);
  };

  const letGo = () => {
    tapped.current = null;
    if (forget.current) clearTimeout(forget.current);
    setCarried(null);
  };
  const step = (item: number, dir: Dir, e: ReactMouseEvent<HTMLElement>) => {
    const from = live.current.order.indexOf(item);
    // No pointer (Enter, Space, most screen readers): the focus travels with the card, so there is no spot to remember.
    const keys = e.detail === 0, to = from + (dir === 'up' ? -1 : 1);
    const passed = [...(tapped.current?.item === item ? tapped.current.passed : []), live.current.order[to] ?? item];
    move(from, to, dir, keys);
    if (keys || !list.current) { letGo(); return; }
    const box = list.current.getBoundingClientRect();
    tapped.current = { item, dir, x: e.clientX - box.left, y: e.clientY - box.top, at: Date.now(), passed };
    setCarried(item);
    if (forget.current) clearTimeout(forget.current);
    forget.current = setTimeout(letGo, AGAIN_MS);
  };
  // Before any button of the list hears of it: a second tap on the spot belongs to the card moved by the first. On the card now
  // under the finger it would only undo that.
  const onClickCapture = (e: ReactMouseEvent<HTMLElement>) => {
    if (Date.now() - dragEnded.current < 80) { e.stopPropagation(); e.preventDefault(); return; }
    const t = tapped.current;
    if (!t || done) return;
    const box = e.currentTarget.getBoundingClientRect();
    // Only the card itself, one it has passed, or the gap between: a tap on a card beyond means that card.
    const row = (e.target as Element).closest<HTMLElement>('[data-item]'), under = row ? Number(row.dataset.item) : t.item;
    if ((under === t.item || t.passed.includes(under)) && e.detail > 0 && Date.now() - t.at < AGAIN_MS && Math.abs(e.clientX - box.left - t.x) <= SPOT && Math.abs(e.clientY - box.top - t.y) <= SPOT) {
      e.stopPropagation();
      step(t.item, t.dir, e);
    } else letGo();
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

  const lift = (item: number, pointer: number, y: number, downY: number) => {
    const row = rows.current.get(item);
    if (!row || live.current.done) return;
    letGo();
    const d: Drag = { item, pointer, grab: downY - row.getBoundingClientRect().top, y, moved: false };
    dragging.current = d;
    setDrag(item);
    let raf = 0;
    const scroller = scrollParent(list.current);
    const most = scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
    const tick = () => {
      raf = 0;
      const cur = dragging.current;
      if (!cur || !scroller) return;
      // The edges of what scrolls, not of the window: a bar may lie below it.
      const box = scroller === document.scrollingElement ? null : scroller.getBoundingClientRect();
      const top = Math.max(0, box?.top ?? 0), bottom = Math.min(window.innerHeight, box?.bottom ?? Infinity);
      const by = cur.y < top + EDGE ? -Math.ceil((top + EDGE - cur.y) / 4) : cur.y > bottom - EDGE ? Math.ceil((cur.y - (bottom - EDGE)) / 4) : 0;
      if (!by) return;
      const was = scroller.scrollTop;
      scroller.scrollTop = Math.min(most, was + Math.max(-20, Math.min(20, by)));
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
      // A card held and put back is no drag: on a button that is still a tap.
      if (d.moved || Math.abs(d.y - downY) > HOLD_SLOP) dragEnded.current = Date.now();
      if (d.moved) setMoved(fillLabel(labels.movedTo, { n: live.current.order.indexOf(d.item) + 1, total: n }));
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    stopDrag.current = () => end();
    follow();
  };

  const onDown = (e: ReactPointerEvent<HTMLElement>, item: number) => {
    if (live.current.done || dragging.current || stopDrag.current) return;
    const mouse = e.pointerType === 'mouse';
    if (mouse && e.button !== 0) return;
    const pointer = e.pointerId, sx = e.clientX, sy = e.clientY;
    let y = sy;
    const wait = () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      stopDrag.current = null;
    };
    const stop = (ev: PointerEvent) => { if (ev.pointerId === pointer) wait(); };
    const begin = () => { wait(); lift(item, pointer, y, sy); };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      y = ev.clientY;
      const far = Math.hypot(ev.clientX - sx, ev.clientY - sy);
      if (mouse ? far < MOUSE_SLOP : far <= HOLD_SLOP) return;
      if (mouse) begin(); else wait();
    };
    const timer = mouse ? null : setTimeout(begin, HOLD_MS);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    stopDrag.current = wait;
  };
  // The menu a long press opens would end the drag. (A right click keeps its menu.)
  const onMenu = (e: ReactMouseEvent<HTMLElement>) => { if (dragging.current || stopDrag.current) e.preventDefault(); };

  // After a wrong Check only the cards that have to move are wrong; the others are in order among themselves.
  const plan = useMemo(() => (done ? orderMoves(order) : null), [done, order]);
  const sides = plan && plan.moves.length <= MAX_ARROWS ? assignSides(plan.moves) : null;
  const form = !plan || !plan.moves.length ? null : sides ? 'arrows' : 'numbers';
  const moveAt = new Map<number, Move>();
  plan?.moves.forEach((m) => { for (let k = 0; k < m.len; k++) moveAt.set(m.from + k, m); });
  // By number, a card that stands at its number already is not wrong, even if others have to pass it.
  const marks = order.map((item, k) => (plan ? !moveAt.has(k) || (form === 'numbers' && item === k) : null));
  const belongs = (m: Move) => {
    // With several moves into one gap, the neighbor is the card that goes there next to it.
    const beside = (turn: number) => plan?.moves.find((x) => x.gap === m.gap && x.order === turn);
    const prev = beside(m.order - 1), next = beside(m.order + 1);
    const before = prev ? prev.from + prev.len - 1 : m.after, behind = next ? next.from : m.before;
    const a = before === null ? null : shortName(question.items[order[before]!]!);
    const b = behind === null ? null : shortName(question.items[order[behind]!]!);
    return a === null ? fillLabel(labels.belongsFirst, { next: b ?? '' }) : b === null ? fillLabel(labels.belongsLast, { previous: a }) : fillLabel(labels.belongsBetween, { previous: a, next: b });
  };
  const check = () => {
    if (done) return;
    const right = order.every((item, k) => item === k);
    finish({ right, firstTry: right, answerText: question.items.join('; ') });
  };
  const toggle = (item: number) => setWhole((w) => {
    const next = new Set(w);
    if (!next.delete(item)) next.add(item);
    return next;
  });

  return (
    <Shell ask={question.ask} question={question} announce={moved && !result ? moved : announce}>
      {!done && <p className="kth-explore-q__seq-hint">{labels.dragHint}</p>}
      <div className="kth-explore-q__seq-wrap">
      <ol ref={list} className={cx('kth-explore-q__slot-list', 'kth-explore-q__seq-list', drag !== null && 'kth-explore-q__seq-list--dragging')} aria-label={labels.yourOrder} data-form={form ?? undefined} onClickCapture={onClickCapture} onContextMenu={onMenu}>
        {order.map((item, k) => {
          const text = question.items[item]!;
          const rich = question.itemsRich?.[item];
          const short = question.itemsShort?.[item] ?? null;
          const open = !short || whole.has(item);
          const m = marks[k];
          const go = moveAt.get(k);
          return (
            <li
              key={item}
              data-item={item}
              ref={(el) => { if (el) rows.current.set(item, el); else rows.current.delete(item); }}
              onPointerDown={(e) => onDown(e, item)}
              className={cx('kth-explore-q__seq-row', !done && 'kth-explore-q__seq-row--movable', drag === item && 'kth-explore-q__seq-row--dragging', carried === item && !done && 'kth-explore-q__seq-row--carried', m === true && 'kth-explore-q__seq-row--right', m === false && 'kth-explore-q__seq-row--wrong')}
            >
              <button type="button" className={cx('kth-explore-q__arrow', 'kth-explore-q__arrow--up', done && 'kth-explore-q__still')} aria-label={fillLabel(labels.moveUp, { text })} aria-disabled={k === 0 || undefined} onClick={(e) => { if (k > 0) step(item, 'up', e); }}><span aria-hidden="true">▲</span></button>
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
                <span className={cx('kth-explore-q__mark', 'kth-explore-q__mark--over', form && 'kth-explore-q__mark--quiet')}>
                  {/* With a wrong order the cards that stay carry no glyph (it would sit under the arrows). */}
                  {!form && <span aria-hidden="true">{m ? '✓' : '✗'}</span>}
                  {form === 'numbers' && go && !m && <span aria-hidden="true" className="kth-explore-q__target">{item > k ? '▼' : '▲'} {item + 1}</span>}
                  <span className="kth-visually-hidden">{m ? labels.inPlace : `${labels.outOfPlace}. ${go ? belongs(go) : ''}`}</span>
                </span>
              )}
              <button ref={k === 0 ? first : undefined} type="button" className={cx('kth-explore-q__arrow', 'kth-explore-q__arrow--down', done && 'kth-explore-q__still')} aria-label={fillLabel(labels.moveDown, { text })} aria-disabled={k === n - 1 || undefined} onClick={(e) => { if (k < n - 1) step(item, 'down', e); }}><span aria-hidden="true">▼</span></button>
            </li>
          );
        })}
      </ol>
      {form === 'arrows' && plan && sides && <OrderArrows list={list.current} row={(k) => rows.current.get(order[k]!)} n={n} moves={plan.moves} sides={sides} />}
      </div>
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

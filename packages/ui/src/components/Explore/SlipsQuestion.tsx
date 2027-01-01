import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { Explore } from '@bible/core/browser';
import { cx } from '../Quiz/labels';
import { fillLabel } from './labels';
import { seedOf, shuffledBy } from './seed';
import { RichTextView, richPlain } from './RichText';
import { Feedback, Shell, reducedMotion, useQuestionResult } from './shared';
import type { ExploreQuestionProps } from './shared';
import { showingSeed } from './SequenceQuestion';

export interface SlipsQuestionProps extends ExploreQuestionProps<Explore.SlipsPlay> {
  /** Shuffles the loose slips and their looks, the same way every time for the same seed. Default: new for each showing. */
  seed?: number;
}

/** Pointer travel (px) before a press on a placed slip becomes a drag. */
const DRAG_START = 6;
const SPILL_MS = 600;
const SPILL_EACH = 380;
const FLY_MS = 220;

/** Slips that read the same apart from case are interchangeable. */
const same = (a: string | undefined, b: string | undefined): boolean => a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();

/** Loose order for `texts`: shuffled by `seed`, never the right order (unless every slip reads the same). */
export function looseOrder(texts: readonly string[], seed: number): number[] {
  const idx = Array.from({ length: texts.length }, (_, i) => i);
  if (idx.length < 2) return idx;
  let s = shuffledBy(idx, seed);
  for (let k = 1; k < 24 && s.every((v, i) => same(texts[v], texts[i])); k++) s = shuffledBy(idx, seed + k * 7919);
  return s;
}

interface Look { rot: number; dy: number }

/** The line runs as its words do (`dir="auto"`), whatever the direction of the page: by the first letter. */
const runsRtl = (text: string): boolean => /^\P{L}*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/u.test(text);

/**
 * `slips`: a verse cut into slips of paper. Loose slips lie on the board (they spill out on start); a tap puts a
 * slip at the end of the line, or after the selected placed slip. A tap on a placed slip selects it (toolbar:
 * earlier, later, back); a second tap, Delete/Backspace or dropping it on the board takes it back; dragging
 * moves it within the line; Left/Right arrows move it (mirrored in right-to-left). "Scatter again" brings all
 * slips back. The place of a slip on the board stays empty until "Tidy up" closes the gaps; a slip taken back returns to its own place. Check compares texts position by position (texts equal apart from case are interchangeable); a wrong line is
 * marked and the whole verse is shown. `firstTry` is true only for a right first Check.
 */
export function SlipsQuestion({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown, seed }: SlipsQuestionProps) {
  const texts = question.slips;
  const n = texts.length;
  const [auto] = useState(() => showingSeed(question.id));
  const base = seed ?? auto ?? seedOf(question.id);
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [gen, setGen] = useState(0);
  /** Placed slips whose empty place on the board was closed by "Tidy up". */
  const [closed, setClosed] = useState<ReadonlySet<number>>(() => new Set());
  const [line, setLine] = useState<number[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const [said, setSaid] = useState('');
  const [dragId, setDragId] = useState<number | null>(null);
  const [spill, setSpill] = useState(0);
  const board = useMemo(() => looseOrder(texts, base + gen * 104729), [texts, base, gen]);
  const looks = useMemo<Look[]>(() => {
    const rnd = Explore.mulberry32(base + gen * 31 + 5);
    return Array.from({ length: n }, () => ({ rot: (rnd() - 0.5) * 4.4, dy: (rnd() - 0.5) * 4 }));
  }, [n, base, gen]);

  const els = useRef(new Map<number, HTMLElement>());
  const boardEl = useRef<HTMLDivElement>(null);
  const checkEl = useRef<HTMLButtonElement>(null);
  const snap = useRef<Map<number, DOMRect> | null>(null);
  const focusAfter = useRef<number | 'check' | null>(null);
  const anims = useRef<Animation[]>([]);
  const stopDrag = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppress = useRef(false);
  const live = useRef({ line, sel, done, board });
  live.current = { line, sel, done, board };

  const canAnimate = (el: HTMLElement | undefined): el is HTMLElement => !!el && typeof el.animate === 'function' && !reducedMotion();
  const run = (el: HTMLElement, frames: Keyframe[], opts: KeyframeAnimationOptions) => {
    const a = el.animate(frames, opts);
    anims.current.push(a);
    return a;
  };
  const takeSnap = () => {
    if (snap.current) return;
    const m = new Map<number, DOMRect>();
    els.current.forEach((el, id) => m.set(id, el.getBoundingClientRect()));
    snap.current = m;
  };

  // Slips that moved fly from where they were; then keep the keyboard focus on the slip (or Check) it belongs to.
  useLayoutEffect(() => {
    const old = snap.current;
    snap.current = null;
    if (old) {
      els.current.forEach((el, id) => {
        const o = old.get(id);
        if (!o || !canAnimate(el)) return;
        const r = el.getBoundingClientRect();
        const dx = o.left - r.left, dy = o.top - r.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
        const rot = `rotate(${looks[id]?.rot ?? 0}deg)`;
        run(el, [{ transform: `translate(${dx}px, ${dy}px) ${rot}` }, { transform: rot }], { duration: FLY_MS, easing: 'ease-out' });
      });
    }
    const f = focusAfter.current;
    focusAfter.current = null;
    if (f === null) return;
    (f === 'check' ? checkEl.current : els.current.get(f))?.focus();
  });

  // The spill: all loose slips start in a pile at the top middle of the board and fan out one after another.
  useLayoutEffect(() => {
    const b = boardEl.current;
    if (!b) return;
    const loose = Array.from(b.querySelectorAll<HTMLElement>('[data-slip]'));
    if (!loose.length || !canAnimate(loose[0])) return;
    const br = b.getBoundingClientRect();
    const px = br.left + br.width / 2, py = br.top + 12;
    const each = Math.min(40, (SPILL_MS - SPILL_EACH) / loose.length);
    loose.forEach((el, k) => {
      const r = el.getBoundingClientRect();
      const id = Number(el.dataset.slip);
      const rot = looks[id]?.rot ?? 0;
      run(el, [
        { transform: `translate(${px - (r.left + r.width / 2)}px, ${py - (r.top + r.height / 2)}px) rotate(${rot * 4}deg) scale(0.85)`, opacity: 0 },
        { transform: `rotate(${rot}deg)`, opacity: 1 },
      ], { duration: SPILL_EACH, delay: k * each, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)', fill: 'backwards' });
    });
  }, [spill]);

  useEffect(() => {
    if (autoFocus) boardEl.current?.querySelector<HTMLElement>('[data-slip]')?.focus();
  }, [autoFocus]);
  useEffect(() => () => {
    stopDrag.current?.();
    if (timer.current) clearTimeout(timer.current);
    anims.current.forEach((a) => { try { a.cancel(); } catch { /* already gone */ } });
  }, []);

  // Gaps behind the last loose slip are not worth a button: closing them would move nothing.
  const canTidy = board.some((id, i) => line.includes(id) && !closed.has(id) && board.slice(i + 1).some((x) => !line.includes(x)));
  const full = line.length === n;
  const name = (id: number) => texts[id]!;

  const commit = (next: number[], nextSel: number | null) => {
    live.current = { ...live.current, line: next, sel: nextSel };
    setLine(next);
    setSel(nextSel);
  };
  const place = (id: number) => {
    const c = live.current;
    if (c.done || c.line.includes(id)) return;
    takeSnap();
    const at = c.sel !== null ? c.line.indexOf(c.sel) + 1 : c.line.length;
    const next = [...c.line.slice(0, at), id, ...c.line.slice(at)];
    const loose = c.board.filter((x) => !c.line.includes(x));
    const pos = loose.indexOf(id);
    // Keep the keyboard on the board: the next loose slip, else the one before, else Check.
    focusAfter.current = document.activeElement === els.current.get(id) ? (loose[pos + 1] ?? loose[pos - 1] ?? 'check') : null;
    commit(next, null);
    setSaid(fillLabel(labels.placedSlip, { text: name(id), n: at + 1, total: n }));
  };
  const takeBack = (id: number) => {
    const c = live.current;
    if (c.done || !c.line.includes(id)) return;
    takeSnap();
    focusAfter.current = id;
    setClosed((g) => (g.has(id) ? new Set([...g].filter((x) => x !== id)) : g));
    commit(c.line.filter((x) => x !== id), c.sel === id ? null : c.sel);
    setSaid(fillLabel(labels.slipBack, { text: name(id) }));
  };
  const move = (id: number, to: number, refocus = true) => {
    const c = live.current;
    const from = c.line.indexOf(id);
    if (c.done || from < 0) return;
    const clamped = Math.max(0, Math.min(c.line.length - 1, to));
    if (clamped === from) return;
    takeSnap();
    if (refocus) focusAfter.current = id;
    const next = c.line.filter((x) => x !== id);
    next.splice(clamped, 0, id);
    commit(next, c.sel);
    setSaid(fillLabel(labels.placedSlip, { text: name(id), n: clamped + 1, total: n }));
  };
  const tidy = () => {
    if (live.current.done) return;
    takeSnap();
    setClosed(new Set(live.current.line));
    setSaid(labels.tidied);
    // The button goes when nothing is left to tidy.
    boardEl.current?.querySelector<HTMLElement>('[data-slip]')?.focus({ preventScroll: true });
  };
  const scatter = () => {
    if (live.current.done) return;
    snap.current = null;
    live.current = { ...live.current, line: [], sel: null };
    setLine([]);
    setSel(null);
    setClosed(new Set());
    setGen((g) => g + 1);
    setSpill((s) => s + 1);
    setSaid(labels.scattered);
  };
  const check = () => {
    const c = live.current;
    if (c.done || c.line.length !== n) return;
    const right = c.line.every((id, k) => same(texts[id], texts[k]));
    commit(c.line, null);
    finish({ right, firstTry: right, answerText: richPlain(question.text) });
  };

  const onPlacedClick = (id: number) => {
    if (suppress.current || done) return;
    if (live.current.sel === id) takeBack(id);
    else { setSel(id); live.current = { ...live.current, sel: id }; }
  };
  const onPlacedKey = (e: KeyboardEvent<HTMLElement>, id: number) => {
    if (done || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const at = live.current.line.indexOf(id);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const back = (e.key === 'ArrowLeft') !== runsRtl(question.slips[0] ?? '');
      move(id, at + (back ? -1 : 1));
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      takeBack(id);
    }
  };

  // Where a slip dropped at (x, y) goes: before the first other slip that is not already behind the pointer.
  const slotAt = (id: number, x: number, y: number, rtl: boolean): number => {
    const others = live.current.line.filter((k) => k !== id);
    for (let k = 0; k < others.length; k++) {
      const r = els.current.get(others[k]!)?.getBoundingClientRect();
      if (!r) continue;
      const behind = y > r.bottom ? true : y < r.top ? false : (rtl ? x < r.left + r.width / 2 : x > r.left + r.width / 2);
      if (!behind) return k;
    }
    return others.length;
  };

  const onPlacedDown = (e: ReactPointerEvent<HTMLElement>, id: number) => {
    if (live.current.done || stopDrag.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = e.currentTarget;
    const pid = e.pointerId, sx = e.clientX, sy = e.clientY;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < DRAG_START) return;
      if (!moved) { moved = true; setDragId(id); }
      ev.preventDefault();
      el.style.setProperty('translate', `${dx}px ${dy}px`);
    };
    const end = (ev?: PointerEvent) => {
      if (ev && ev.pointerId !== pid) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      stopDrag.current = null;
      if (!moved) return;
      suppress.current = true;
      timer.current = setTimeout(() => { suppress.current = false; }, 0);
      // Fly from where it was let go, not from where it was picked up.
      takeSnap();
      el.style.removeProperty('translate');
      const x = ev?.clientX ?? sx, y = ev?.clientY ?? sy;
      const b = boardEl.current?.getBoundingClientRect();
      if (ev && ev.type !== 'pointercancel' && b && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) takeBack(id);
      else if (ev && ev.type !== 'pointercancel') {
        const to = slotAt(id, x, y, runsRtl(question.slips[0] ?? ''));
        move(id, to);
      }
      setDragId(null);
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    stopDrag.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      stopDrag.current = null;
    };
  };

  const style = (id: number): CSSProperties => ({ '--slip-rot': `${looks[id]!.rot.toFixed(2)}deg`, '--slip-dy': `${looks[id]!.dy.toFixed(1)}px`, ...(reducedMotion() ? { transform: 'none' } : { transform: `rotate(${looks[id]!.rot.toFixed(2)}deg)` }) } as unknown as CSSProperties);
  const setRef = (id: number) => (el: HTMLElement | null) => { if (el) els.current.set(id, el); else els.current.delete(id); };

  // All slips, unseen, behind the line and in two orders: the line has the height of the finished verse from the start, and the board
  // below it stays where it is.
  const room = (ids: readonly number[], key: string) => (
    <span key={key} className="kth-explore-q__line-room" aria-hidden="true" dir="auto">
      {ids.map((id) => <span key={id} className="kth-explore-q__slip">{name(id)}</span>)}
    </span>
  );
  const rightAt = (k: number) => done && same(texts[line[k]!], texts[k]);
  const iconFlip = 'kth-explore-q__flip';

  return (
    <Shell ask={question.ask} question={question} announce={result ? announce : said}>
      {question.ref && <p className="kth-explore-q__slip-ref">({question.ref})</p>}
      <div className="kth-explore-q__line-box">
      {room(texts.map((_, i) => i), 'right')}
      {room(board, 'board')}
      <div className={cx('kth-explore-q__line', dragId !== null && 'kth-explore-q__line--dragging')} role="group" aria-label={labels.slipLine} data-testid="slip-line" dir="auto">
        {line.length === 0 && <span className="kth-explore-q__line-hint">{labels.slipHint}</span>}
        {line.map((id, k) => {
          const mark = done ? (rightAt(k) ? true : false) : null;
          return (
            <button
              key={id}
              ref={setRef(id)}
              type="button"
              data-placed={k}
              data-id={id}
              className={cx('kth-explore-q__slip', 'kth-explore-q__slip--placed', sel === id && 'kth-explore-q__slip--selected', dragId === id && 'kth-explore-q__slip--dragging', mark === true && 'kth-explore-q__slip--right', mark === false && 'kth-explore-q__slip--wrong')}
              style={style(id)}
              aria-pressed={done ? undefined : sel === id}
              aria-disabled={done || undefined}
              aria-label={fillLabel(labels.placedSlip, { text: name(id), n: k + 1, total: n }) + (mark === null ? '' : `. ${mark ? labels.markRight : labels.markWrong}`)}
              onClick={() => onPlacedClick(id)}
              onKeyDown={(e) => onPlacedKey(e, id)}
              onPointerDown={(e) => onPlacedDown(e, id)}
            >
              <span aria-hidden="true">{name(id)}</span>
              {mark === false && <span className="kth-explore-q__slip-mark" aria-hidden="true">✗</span>}
              {mark === true && <span className="kth-explore-q__slip-mark" aria-hidden="true">✓</span>}
            </button>
          );
        })}
      </div>
      </div>
      {!done && (
        <div ref={boardEl} className="kth-explore-q__board" role="group" aria-label={labels.slipBoard} data-testid="slip-board" dir="auto">
          {board.map((id) => (line.includes(id) ? (closed.has(id) ? null : (
            // The slip's place stays empty: the others lie still while slips are picked up.
            <span key={id} data-gap={id} className="kth-explore-q__slip kth-explore-q__slip--gone" aria-hidden="true">{name(id)}</span>
          )) : (
            <button
              key={id}
              ref={setRef(id)}
              type="button"
              data-slip={id}
              className="kth-explore-q__slip"
              style={style(id)}
              aria-label={fillLabel(labels.placeSlip, { text: name(id) })}
              onClick={() => place(id)}
            >
              <span aria-hidden="true">{name(id)}</span>
            </button>
          )))}
        </div>
      )}
      {!done && (
        <div className="kth-explore-q__slip-actions kth-explore-q__foot">
          {/* In place of the other buttons, not above the board: nothing moves when a slip is chosen. */}
          {sel !== null && line.includes(sel) ? (
        <div className="kth-explore-q__slip-tools" role="group" data-testid="slip-tools">
          <button type="button" className="kth-btn kth-explore-q__tool" aria-label={fillLabel(labels.slipEarlier, { text: name(sel) })} aria-disabled={line.indexOf(sel) === 0 || undefined} onClick={() => move(sel, line.indexOf(sel) - 1, false)}><span className={iconFlip} aria-hidden="true">←</span></button>
          <button type="button" className="kth-btn kth-explore-q__tool" aria-label={fillLabel(labels.slipLater, { text: name(sel) })} aria-disabled={line.indexOf(sel) === line.length - 1 || undefined} onClick={() => move(sel, line.indexOf(sel) + 1, false)}><span className={iconFlip} aria-hidden="true">→</span></button>
          <button type="button" className="kth-btn kth-explore-q__tool" aria-label={fillLabel(labels.slipBack, { text: name(sel) })} onClick={() => takeBack(sel)}><span aria-hidden="true">↓</span></button>
        </div>
      ) : (
            <>
              <button type="button" className="kth-btn kth-explore-q__scatter" onClick={scatter}>{labels.scatter}</button>
              {canTidy && <button type="button" className="kth-btn kth-explore-q__scatter" data-testid="tidy" onClick={tidy}>{labels.tidy}</button>}
            </>
          )}
          <button ref={checkEl} type="button" className="kth-btn kth-btn--primary kth-explore-q__check" aria-disabled={!full || undefined} onClick={check}>{labels.check}</button>
        </div>
      )}
      {result && (
        <Feedback
          labels={labels}
          result={result}
          why={question.why}
          explain={question.explain}
          reference={reference}
          feedbackRef={feedbackRef}
          answer={<p className="kth-explore-q__verse" dir="auto"><RichTextView runs={question.text} /></p>}
        />
      )}
    </Shell>
  );
}

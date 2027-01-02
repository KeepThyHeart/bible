import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import type { Explore } from '@bible/core/browser';
import { DEFAULT_EXPLORE_QUESTION_LABELS as L, SequenceQuestion } from './index';
import { startOrder } from './SequenceQuestion';
import { orderMoves } from './orderMoves';

afterEach(cleanup);

const items = ['First event', 'Second event', 'Third event', 'Fourth event'];
const seq = (over: Partial<Explore.SequencePlay> = {}): Explore.SequencePlay => ({
  tier: 2, verses: [], id: 'o1', kind: 'sequence', form: 'sequence', ask: 'Put in order', items, ...over,
});
/** The rows as indexes into `items` (the right order is 0, 1, 2, ...). */
const rowOrder = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('.kth-explore-q__seq-row')).map((e) => Number(e.dataset.item));
const live = (c: HTMLElement) => c.querySelector('[aria-live]')?.textContent ?? '';

describe('start order', () => {
  it('is never the right order, for any seed and length', () => {
    for (let n = 2; n <= 6; n++) for (let s = 0; s < 400; s++) {
      const o = startOrder(n, s);
      expect(o.slice().sort()).toEqual(o.map((_, i) => i));
      expect(o.every((v, i) => v === i)).toBe(false);
    }
  });

  it('is the same for the same seed', () => {
    const a = render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} seed={11} />);
    const first = rowOrder(a.container);
    cleanup();
    const b = render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} seed={11} />);
    expect(rowOrder(b.container)).toEqual(first);
  });

  it('without a seed, differs between showings of the same question and is never right', () => {
    const seen = new Set<string>();
    for (let k = 0; k < 10; k++) {
      const { container } = render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} />);
      const o = rowOrder(container);
      expect(o).not.toEqual([0, 1, 2, 3]);
      seen.add(o.join(','));
      cleanup();
    }
    expect(seen.size).toBeGreaterThan(2);
  });
});

describe('long items', () => {
  const long = Array.from({ length: 45 }, (_, i) => `w${i}`).join(' ');
  const q = () => seq({ items: [items[0]!, long, items[2]!], itemsShort: [null, [{ t: 'w0 w1 w2 \u2026' }], null] });

  it('show a short form with Show whole, which opens and closes it', () => {
    const { container } = render(<SequenceQuestion question={q()} labels={L} onAnswer={() => {}} seed={2} />);
    const row = container.querySelector<HTMLElement>('[data-item="1"]')!;
    expect(row.querySelector('.kth-explore-q__seq-text')!.textContent).toBe('w0 w1 w2 \u2026');
    const btn = screen.getByRole('button', { name: L.showWhole });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    expect(row.querySelector('.kth-explore-q__seq-text')!.textContent).toBe(long);
    expect(screen.getByRole('button', { name: L.showLess }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: L.showLess }));
    expect(row.querySelector('.kth-explore-q__seq-text')!.textContent).toBe('w0 w1 w2 \u2026');
    // Only the long item has the button; the move buttons still name the whole item.
    expect(screen.getAllByRole('button', { name: L.showWhole })).toHaveLength(1);
    expect(screen.getByRole('button', { name: `Move down: ${long}` })).toBeTruthy();
  });

  it('pressing Show whole with a mouse does not start a drag', () => {
    const { container } = render(<SequenceQuestion question={q()} labels={L} onAnswer={() => {}} seed={2} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: L.showWhole }), { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 10 });
    expect(container.querySelector('.kth-explore-q__seq-row--dragging')).toBeNull();
  });
});

describe('drag', () => {
  // jsdom has no layout: rows are 50 px tall with 10 px between them, the list starts at y = 100.
  const ROW = 50, GAP = 10, TOP = 100;
  const idx = (el: HTMLElement) => Array.from(el.parentElement!.children).indexOf(el);
  const isRow = (el: HTMLElement) => el.classList?.contains('kth-explore-q__seq-row');
  let restore: Array<() => void> = [];
  const stub = <K extends keyof HTMLElement>(key: K, get: (el: HTMLElement) => unknown) => {
    const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key);
    Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get() { return get(this as HTMLElement); } });
    restore.push(() => { if (d) Object.defineProperty(HTMLElement.prototype, key, d); });
  };
  beforeEach(() => {
    stub('offsetTop', (el) => (isRow(el) ? idx(el) * (ROW + GAP) : 0));
    stub('offsetHeight', (el) => (isRow(el) ? ROW : 0));
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const top = this.tagName === 'OL' ? TOP : isRow(this) ? TOP + idx(this) * (ROW + GAP) : 0;
      return { top, bottom: top + ROW, left: 0, right: 300, width: 300, height: ROW, x: 0, y: top, toJSON() {} } as DOMRect;
    };
    restore.push(() => { Element.prototype.getBoundingClientRect = rect; });
  });
  afterEach(() => { restore.forEach((r) => r()); restore = []; });

  /** The words of a card: no grip to aim at. */
  const handle = (c: HTMLElement, item: number) => c.querySelector<HTMLElement>(`[data-item="${item}"] .kth-explore-q__seq-text`)!;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  /** Touch: the press that lifts the card. Mouse: the first few pixels. */
  const lift = (pointerType: string, y: number) => { if (pointerType === 'touch') act(() => { vi.advanceTimersByTime(260); }); else moveTo(y + 5, pointerType); };
  const moveTo = (y: number, pointerType: string) => act(() => { fireEvent.pointerMove(window, { pointerId: 1, pointerType, clientY: y }); });

  for (const pointerType of ['touch', 'mouse']) {
    it(`anywhere on the card (${pointerType}): the row goes where it is dropped, without flipping back, and the move is announced`, () => {
      const { container } = render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} seed={5} />);
      const start = rowOrder(container);
      const item = start[0]!;
      // Grab the first row 20 px below its top, then drag down in small steps to the third place.
      fireEvent.pointerDown(handle(container, item), { pointerId: 1, pointerType, button: 0, clientY: TOP + 20 });
      lift(pointerType, TOP + 20);
      expect(container.querySelector(`[data-item="${item}"]`)!.className).toContain('--dragging');
      for (let y = TOP + 20; y <= TOP + 20 + 2 * (ROW + GAP); y += 7) moveTo(y, pointerType);
      // Hovering in place does not move it back and forth.
      for (let k = 0; k < 5; k++) moveTo(TOP + 20 + 2 * (ROW + GAP), pointerType);
      act(() => { fireEvent.pointerUp(window, { pointerId: 1, pointerType, clientY: TOP + 20 + 2 * (ROW + GAP) }); });
      const want = start.slice(1, 3).concat(item, start.slice(3));
      expect(rowOrder(container)).toEqual(want);
      expect(container.querySelector('.kth-explore-q__seq-row--dragging')).toBeNull();
      expect(live(container)).toBe('Moved to 3 of 4');
      // And back up to the top.
      fireEvent.pointerDown(handle(container, item), { pointerId: 1, pointerType, button: 0, clientY: TOP + 2 * (ROW + GAP) + 20 });
      lift(pointerType, TOP + 2 * (ROW + GAP) + 20);
      for (let y = TOP + 2 * (ROW + GAP) + 20; y >= TOP; y -= 9) moveTo(y, pointerType);
      act(() => { fireEvent.pointerUp(window, { pointerId: 1, pointerType, clientY: TOP }); });
      expect(rowOrder(container)[0]).toBe(item);
    });
  }

  it('touch: moving before the hold is up is a scroll, not a drag; a mouse needs no hold', () => {
    const { container } = render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} seed={5} />);
    const start = rowOrder(container), text = handle(container, start[0]!);
    fireEvent.pointerDown(text, { pointerId: 1, pointerType: 'touch', clientY: TOP + 20 });
    moveTo(TOP + 40, 'touch');
    act(() => { vi.advanceTimersByTime(600); });
    expect(container.querySelector('.kth-explore-q__seq-row--dragging')).toBeNull();
    act(() => { fireEvent.pointerUp(window, { pointerId: 1, pointerType: 'touch' }); });
    expect(rowOrder(container)).toEqual(start);
    fireEvent.pointerDown(text, { pointerId: 2, pointerType: 'mouse', button: 0, clientY: TOP + 20 });
    expect(container.querySelector('.kth-explore-q__seq-row--dragging'), 'a press alone is a click').toBeNull();
    act(() => { fireEvent.pointerMove(window, { pointerId: 2, pointerType: 'mouse', clientY: TOP + 30 }); });
    expect(container.querySelector('.kth-explore-q__seq-row--dragging')).not.toBeNull();
    act(() => { fireEvent.pointerUp(window, { pointerId: 2, pointerType: 'mouse' }); });
    expect(container.querySelector('.kth-explore-q__seq-row--dragging')).toBeNull();
  });

  it('once a card is lifted the page cannot scroll; before that it can', () => {
    const { container } = render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} seed={5} />);
    const text = handle(container, rowOrder(container)[0]!);
    const touchMove = () => { const e = new Event('touchmove', { bubbles: true, cancelable: true }); text.dispatchEvent(e); return e.defaultPrevented; };
    fireEvent.pointerDown(text, { pointerId: 1, pointerType: 'touch', clientY: TOP + 20 });
    expect(touchMove()).toBe(false);
    act(() => { vi.advanceTimersByTime(260); });
    expect(touchMove()).toBe(true);
    act(() => { fireEvent.pointerUp(window, { pointerId: 1, pointerType: 'touch' }); });
    expect(touchMove()).toBe(false);
  });

  it('a Check right after a drag counts the dragged order', () => {
    const onAnswer = vi.fn();
    const { container } = render(<SequenceQuestion question={seq({ items: ['A one', 'B two'] })} labels={L} onAnswer={onAnswer} seed={1} />);
    expect(rowOrder(container)).toEqual([1, 0]);
    fireEvent.pointerDown(handle(container, 1), { pointerId: 1, pointerType: 'touch', clientY: TOP + 10 });
    lift('touch', TOP + 10);
    moveTo(TOP + 10 + ROW, 'touch');
    act(() => { fireEvent.pointerUp(window, { pointerId: 1, pointerType: 'touch' }); });
    expect(rowOrder(container)).toEqual([0, 1]);
    fireEvent.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
  });

  describe('taps on one spot', () => {
    const arrow = (c: HTMLElement, place: number, dir: 'up' | 'down') => c.querySelectorAll<HTMLElement>('.kth-explore-q__seq-row')[place]!.querySelector<HTMLElement>(`.kth-explore-q__arrow--${dir}`)!;
    /** A tap on the arrow of the card that lies at `place` now, at that place's middle. */
    const tap = (c: HTMLElement, place: number, dir: 'up' | 'down', dy = 0) =>
      act(() => { fireEvent.click(arrow(c, place, dir), { detail: 1, clientX: dir === 'up' ? 26 : 274, clientY: TOP + place * (ROW + GAP) + ROW / 2 + dy }); });

    it('go on moving the card of the first tap, though another card lies under the finger', () => {
      const { container } = render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} seed={5} />);
      const start = rowOrder(container), item = start[3]!;
      tap(container, 3, 'up'); tap(container, 3, 'up', 6); tap(container, 3, 'up', -8);
      expect(rowOrder(container)).toEqual([item, ...start.slice(0, 3)]);
      expect(container.querySelector(`[data-item="${item}"]`)!.className).toContain('--carried');
      // At the top another tap does nothing; the neighbor is not moved.
      tap(container, 3, 'up');
      expect(rowOrder(container)).toEqual([item, ...start.slice(0, 3)]);
    });

    it('a tap near the spot but on a card beyond belongs to that card', () => {
      const { container } = render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} seed={5} />);
      const s0 = rowOrder(container);
      tap(container, 2, 'up', 22);
      // 16 px lower, but on the next card, which was not passed.
      tap(container, 3, 'up', -22);
      expect(rowOrder(container)).toEqual([s0[0], s0[2], s0[3], s0[1]]);
    });

    it('a tap elsewhere, or after the pause, belongs to the card under the finger', () => {
      const { container } = render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} seed={5} />);
      const s0 = rowOrder(container);
      tap(container, 2, 'up');
      tap(container, 0, 'down');
      expect(rowOrder(container)).toEqual([s0[2], s0[0], s0[1], s0[3]]);
      act(() => { vi.advanceTimersByTime(4100); });
      expect(container.querySelector('.kth-explore-q__seq-row--carried')).toBeNull();
      tap(container, 0, 'down');
      expect(rowOrder(container)).toEqual([s0[0], s0[2], s0[1], s0[3]]);
    });
  });
});

describe('after a wrong Check', () => {
  const words = ['Alpha card', 'Bravo card', 'Charlie card', 'Delta card', 'Echo card', 'Foxtrot card', 'Golf card'];
  const seedWith = (n: number, ok: (moves: number) => boolean) => {
    for (let k = 0; k < 2000; k++) if (ok(orderMoves(startOrder(n, k)).moves.length)) return k;
    throw new Error('no seed');
  };
  const check = (n: number, seed: number) => {
    const r = render(<SequenceQuestion question={seq({ items: words.slice(0, n) })} labels={L} onAnswer={() => {}} seed={seed} />);
    fireEvent.click(screen.getByRole('button', { name: L.check }));
    return r.container;
  };

  it('marks only the cards that move and says where each belongs', () => {
    const seed = seedWith(5, (m) => m === 1);
    const c = check(5, seed);
    const cards = orderMoves(startOrder(5, seed)).moves.reduce((t, m) => t + m.len, 0);
    expect(c.querySelectorAll('.kth-explore-q__seq-row--wrong')).toHaveLength(cards);
    expect(c.querySelectorAll('.kth-explore-q__seq-row--right')).toHaveLength(5 - cards);
    expect(c.querySelector('.kth-explore-q__seq-list')!.getAttribute('data-form')).toBe('arrows');
    expect(c.querySelector('svg.kth-explore-q__arrows')!.getAttribute('aria-hidden')).toBe('true');
    const said = c.querySelector('.kth-explore-q__seq-row--wrong .kth-visually-hidden')!.textContent!;
    expect(said).toMatch(/^Out of place\. Belongs (first, before|last, after|between) /);
    // The staying cards carry no glyph under the arrows.
    expect(c.querySelector('.kth-explore-q__seq-row--right .kth-explore-q__mark [aria-hidden]')).toBeNull();
  });

  it('shows the right number on each moving card, and no arrows, when there are too many moves', () => {
    const seed = seedWith(7, (m) => m >= 4);
    const c = check(7, seed);
    expect(c.querySelector('.kth-explore-q__seq-list')!.getAttribute('data-form')).toBe('numbers');
    expect(c.querySelector('svg.kth-explore-q__arrows')).toBeNull();
    const wrong = Array.from(c.querySelectorAll<HTMLElement>('.kth-explore-q__seq-row--wrong'));
    expect(wrong.length).toBeGreaterThanOrEqual(4);
    const rows = Array.from(c.querySelectorAll<HTMLElement>('.kth-explore-q__seq-row'));
    for (const row of wrong) {
      const place = Number(row.dataset.item), at = rows.indexOf(row);
      expect(place).not.toBe(at);
      expect(row.querySelector('.kth-explore-q__target')!.textContent).toBe(`${place > at ? '\u25bc' : '\u25b2'} ${place + 1}`);
    }
  });

  it('brings the cards into view after a wrong order, not the feedback below them', () => {
    const seen: Array<[Element, unknown]> = [];
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, o?: unknown) { seen.push([this, o]); };
    try {
      const c = check(5, seedWith(5, (m) => m === 1));
      expect(seen).toHaveLength(1);
      expect(seen[0]![0]).toBe(c.querySelector('.kth-explore-q__seq-list'));
      expect(seen[0]![1]).toMatchObject({ block: 'start' });
    } finally { Element.prototype.scrollIntoView = was; }
  });

  it('keeps the tick on every card after a right answer', () => {
    const r = render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} seed={3} />);
    for (let pass = 0; pass < 20; pass++) {
      const o = rowOrder(r.container), at = o.findIndex((v, k) => v !== k);
      if (at < 0) break;
      const from = o.indexOf(at);
      fireEvent.click(r.container.querySelector(`[data-item="${at}"] .kth-explore-q__arrow--up`)!, { detail: 0 });
      expect(from).toBeGreaterThan(at);
    }
    fireEvent.click(screen.getByRole('button', { name: L.check }));
    expect(r.container.querySelectorAll('.kth-explore-q__seq-row--right')).toHaveLength(4);
    expect(r.container.querySelector('.kth-explore-q__seq-list')!.getAttribute('data-form')).toBeNull();
  });
});

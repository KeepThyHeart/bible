import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Explore } from '@bible/core/browser';
import { DEFAULT_EXPLORE_QUESTION_LABELS as L, SlipsQuestion } from './index';
import { looseOrder } from './SlipsQuestion';

afterEach(() => { cleanup(); vi.restoreAllMocks(); delete (Element.prototype as { animate?: unknown }).animate; });

const WORDS = ['and', 'the', 'heaven', 'and', 'the', 'earth'];
const q = (over: Partial<Explore.SlipsPlay> = {}): Explore.SlipsPlay => ({
  tier: 1, verses: [], id: 'slips.1001001.1', kind: 'slips', form: 'slips', ask: 'Put the verse together.', slips: WORDS, ref: 'Genesis 1:1, KJV',
  text: [{ t: 'and the heaven and the earth' }], ...over,
});
const loose = () => screen.queryAllByRole('button', { name: /^Place: / });
const named = (text: string) => loose().filter((b) => b.getAttribute('aria-label') === `Place: ${text}`);
const placed = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-placed]'));
const lineText = (c: HTMLElement) => placed(c).map((b) => b.textContent);
const live = (c: HTMLElement) => c.querySelector('[aria-live]')!.textContent;
const check = () => screen.getByRole('button', { name: L.check });
const tapAll = async (u: ReturnType<typeof userEvent.setup>, words = WORDS) => { for (const w of words) await u.click(named(w)[0]!); };

describe('SlipsQuestion capitals', () => {
  const CAP = ['In', 'the', 'beginning', 'in', 'the', 'end'];
  it('slips that differ only in case are interchangeable', async () => {
    const u = userEvent.setup();
    const onAnswer = vi.fn();
    render(<SlipsQuestion question={q({ slips: CAP, text: [{ t: 'In the beginning in the end' }] })} labels={L} onAnswer={onAnswer} seed={3} />);
    await tapAll(u, ['in', 'the', 'beginning', 'In', 'the', 'end']);
    await u.click(check());
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
    expect(screen.getByTestId('right-check')).toBeInTheDocument();
  });

  it('never starts in the right order, counting case-only differences as equal', () => {
    const w = ['In', 'in'];
    for (let seed = 0; seed < 30; seed++) {
      const order = looseOrder(w, seed);
      expect(order).toHaveLength(2);
    }
    const x = ['In', 'in', 'x'];
    for (let seed = 0; seed < 60; seed++) {
      expect(looseOrder(x, seed).map((i) => x[i]!.toLowerCase()).join(' ')).not.toBe('in in x');
    }
  });
});

describe('SlipsQuestion layout and start', () => {
  it('shows the ref, an empty line with its hint, all slips loose, never in the right order, Check disabled', () => {
    for (let seed = 0; seed < 30; seed++) {
      expect(looseOrder(WORDS, seed).map((i) => WORDS[i]).join(' ')).not.toBe(WORDS.join(' '));
    }
    const { container } = render(<SlipsQuestion question={q()} labels={L} onAnswer={() => {}} seed={4} />);
    expect(screen.getByText('(Genesis 1:1, KJV)')).toBeInTheDocument();
    expect(screen.getByText(L.slipHint)).toBeInTheDocument();
    expect(loose()).toHaveLength(6);
    expect(placed(container)).toHaveLength(0);
    expect(check()).toHaveAttribute('aria-disabled', 'true');
    expect(container.querySelectorAll('button.kth-explore-q__slip').length).toBe(6);
  });

  it('is the same for the same seed', () => {
    const a = render(<SlipsQuestion question={q({ slips: ['a', 'b', 'c', 'd', 'e'] })} labels={L} onAnswer={() => {}} seed={9} />);
    const first = loose().map((b) => b.getAttribute('aria-label'));
    a.unmount();
    render(<SlipsQuestion question={q({ slips: ['a', 'b', 'c', 'd', 'e'] })} labels={L} onAnswer={() => {}} seed={9} />);
    expect(loose().map((b) => b.getAttribute('aria-label'))).toEqual(first);
  });
});

describe('SlipsQuestion: the board lies still', () => {
  const DIFF = ['one', 'two', 'three', 'four', 'five'];
  const spots = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-testid="slip-board"] > *')).map((e) => (e.dataset.slip !== undefined ? `slip ${e.dataset.slip}` : `gap ${e.dataset.gap}`));
  const tidy = () => screen.queryByRole('button', { name: L.tidy });
  const setup = () => render(<SlipsQuestion question={q({ slips: DIFF })} labels={L} onAnswer={() => {}} seed={2} />);

  it('a tapped slip leaves its place empty and the others keep theirs; taken back it lies there again', async () => {
    const u = userEvent.setup();
    const { container } = setup();
    const start = spots(container);
    await u.click(loose()[1]!);
    const id = start[1]!.split(' ')[1]!;
    expect(spots(container)).toEqual(start.map((s, i) => (i === 1 ? `gap ${id}` : s)));
    await u.click(placed(container)[0]!);
    await u.click(placed(container)[0]!);
    expect(spots(container)).toEqual(start);
  });

  it('Tidy up shows only while there are gaps before a slip, closes them, and a slip taken back goes to its own place', async () => {
    const u = userEvent.setup();
    const { container } = setup();
    const start = spots(container);
    expect(tidy()).toBeNull();
    await u.click(loose()[4]!);
    expect(tidy(), 'a gap at the end is no gap to close').toBeNull();
    await u.click(loose()[1]!);
    await u.click(tidy()!);
    expect(spots(container)).toEqual([start[0], start[2], start[3]]);
    expect(live(container)).toBe(L.tidied);
    expect(tidy()).toBeNull();
    // The next slip leaves a gap again; the one taken back stands between its old neighbors.
    await u.click(loose()[2]!);
    await u.click(placed(container)[1]!);
    await u.click(placed(container)[1]!);
    expect(spots(container)).toEqual([start[0], start[1], start[2], `gap ${start[3]!.split(' ')[1]}`]);
  });

  it('the tools of a chosen slip take the place of Scatter again; the line holds the room of all slips', async () => {
    const u = userEvent.setup();
    const { container } = setup();
    for (const r of container.querySelectorAll('.kth-explore-q__line-room')) { expect(r.children).toHaveLength(5); expect(r).toHaveAttribute('aria-hidden', 'true'); }
    await u.click(loose()[0]!);
    await u.click(placed(container)[0]!);
    expect(screen.queryByRole('button', { name: L.scatter })).toBeNull();
    expect(screen.getByTestId('slip-tools')).toBeInTheDocument();
  });
});

describe('SlipsQuestion placing', () => {
  it('a tap puts a loose slip at the end of the line, the board closes up, the move is announced', async () => {
    const u = userEvent.setup();
    const { container } = render(<SlipsQuestion question={q()} labels={L} onAnswer={() => {}} seed={4} />);
    await u.click(named('heaven')[0]!);
    await u.click(named('earth')[0]!);
    expect(lineText(container)).toEqual(['heaven', 'earth']);
    expect(loose()).toHaveLength(4);
    expect(screen.queryByText(L.slipHint)).toBeNull();
    expect(live(container)).toBe('earth, 2 of 6');
    expect(placed(container)[0]).toHaveAttribute('aria-label', 'heaven, 1 of 6');
  });

  it('tapping a placed slip selects it with a toolbar; the next loose slip goes right after it', async () => {
    const u = userEvent.setup();
    const { container } = render(<SlipsQuestion question={q()} labels={L} onAnswer={() => {}} seed={4} />);
    await u.click(named('and')[0]!);
    await u.click(named('earth')[0]!);
    await u.click(placed(container)[0]!);
    expect(screen.getByTestId('slip-tools')).toBeInTheDocument();
    expect(placed(container)[0]).toHaveAttribute('aria-pressed', 'true');
    await u.click(named('heaven')[0]!);
    expect(lineText(container)).toEqual(['and', 'heaven', 'earth']);
    expect(screen.queryByTestId('slip-tools')).toBeNull();
  });

  it('toolbar: earlier, later and back (each at least a button with its own name); second tap takes back', async () => {
    const u = userEvent.setup();
    const { container } = render(<SlipsQuestion question={q({ slips: ['one', 'two', 'three'] })} labels={L} onAnswer={() => {}} seed={4} />);
    for (const w of ['one', 'two', 'three']) await u.click(named(w)[0]!);
    await u.click(placed(container)[2]!);
    await u.click(screen.getByRole('button', { name: 'Move earlier: three' }));
    expect(lineText(container)).toEqual(['one', 'three', 'two']);
    expect(live(container)).toBe('three, 2 of 3');
    await u.click(screen.getByRole('button', { name: 'Move later: three' }));
    expect(lineText(container)).toEqual(['one', 'two', 'three']);
    await u.click(screen.getByRole('button', { name: 'Take back: three' }));
    expect(lineText(container)).toEqual(['one', 'two']);
    expect(named('three')).toHaveLength(1);
    await u.click(placed(container)[0]!);
    await u.click(placed(container)[0]!); // second tap on the selected slip
    expect(lineText(container)).toEqual(['two']);
  });

  it('scatter again: everything returns, a new arrangement, announced', async () => {
    const u = userEvent.setup();
    const slips = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const { container } = render(<SlipsQuestion question={q({ slips })} labels={L} onAnswer={() => {}} seed={3} />);
    const before = loose().map((b) => b.getAttribute('aria-label'));
    await u.click(loose()[0]!);
    await u.click(screen.getByRole('button', { name: L.scatter }));
    expect(placed(container)).toHaveLength(0);
    expect(loose()).toHaveLength(7);
    expect(live(container)).toBe(L.scattered);
    expect(loose().map((b) => b.getAttribute('aria-label'))).not.toEqual(before);
  });
});

describe('SlipsQuestion keyboard', () => {
  it('Enter places a slip and focus goes to the next loose slip; at the end to Check', async () => {
    const u = userEvent.setup();
    const { container } = render(<SlipsQuestion question={q({ slips: ['one', 'two', 'three'] })} labels={L} onAnswer={() => {}} seed={4} autoFocus />);
    expect(loose()[0]).toHaveFocus();
    for (let k = 0; k < 3; k++) {
      await u.keyboard('{Enter}');
      expect(document.activeElement).not.toBe(document.body);
    }
    expect(placed(container)).toHaveLength(3);
    expect(check()).toHaveFocus();
  });

  it('Arrow keys move a placed slip, Delete takes it back; focus stays on it', async () => {
    const u = userEvent.setup();
    const { container } = render(<SlipsQuestion question={q({ slips: ['one', 'two', 'three'] })} labels={L} onAnswer={() => {}} seed={4} />);
    for (const w of ['one', 'two', 'three']) await u.click(named(w)[0]!);
    placed(container)[0]!.focus();
    await u.keyboard('{ArrowRight}');
    expect(lineText(container)).toEqual(['two', 'one', 'three']);
    expect(placed(container)[1]).toHaveFocus();
    await u.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(lineText(container)).toEqual(['one', 'two', 'three']);
    await u.keyboard('{Delete}');
    expect(lineText(container)).toEqual(['two', 'three']);
    expect(named('one')[0]).toHaveFocus();
  });

  it('arrows follow the direction of the verse, not of the page', async () => {
    const u = userEvent.setup();
    const HE = ['\u05d0\u05d7\u05d3', '\u05e9\u05e0\u05d9\u05dd', '\u05e9\u05dc\u05d5\u05e9\u05d4'];
    for (const [page, slips, key] of [['ltr', HE, '{ArrowLeft}'], ['rtl', ['one', 'two', 'three'], '{ArrowRight}']] as const) {
      const { container, unmount } = render(<div dir={page}><SlipsQuestion question={q({ slips: [...slips] })} labels={L} onAnswer={() => {}} seed={4} /></div>);
      for (const w of slips) await u.click(named(w)[0]!);
      placed(container)[0]!.focus();
      await u.keyboard(key);
      expect(lineText(container)).toEqual([slips[1], slips[0], slips[2]]);
      unmount();
    }
  });
});

describe('SlipsQuestion check', () => {
  it('equal slips are interchangeable; a right line is brief and firstTry true', async () => {
    const u = userEvent.setup();
    const onAnswer = vi.fn();
    const { container } = render(<SlipsQuestion question={q({ why: 'Because.' })} labels={L} reference="Genesis 1:1" onAnswer={onAnswer} seed={4} />);
    // The second "and" slip is used first and the first one last.
    await u.click(named('and')[1]!);
    await tapAll(u, ['the', 'heaven', 'and', 'the', 'earth']);
    expect(placed(container)).toHaveLength(6);
    expect(check()).not.toHaveAttribute('aria-disabled');
    await u.click(check());
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
    expect(live(container)).toBe('Right');
    expect(screen.queryByText('Because.')).toBeNull();
    expect(container.querySelector('.kth-explore-q__feedback--right')).not.toBeNull();
  });

  it('Check does nothing until all are placed', async () => {
    const u = userEvent.setup();
    const onAnswer = vi.fn();
    render(<SlipsQuestion question={q()} labels={L} onAnswer={onAnswer} seed={4} />);
    await u.click(named('earth')[0]!);
    await u.click(check());
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('a wrong line: firstTry false, wrong slips marked, the whole verse shown with the divine name in small caps', async () => {
    const u = userEvent.setup();
    const onAnswer = vi.fn();
    const text = [{ t: 'And ' }, { t: 'Lord', s: 'divine_name' as const }, { t: ' said.' }];
    const { container } = render(<SlipsQuestion question={q({ slips: ['And', 'Lord', 'said.'], text })} labels={L} onAnswer={onAnswer} seed={4} />);
    await tapAll(u, ['And', 'said.', 'Lord']);
    await u.click(check());
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: false });
    const wrong = container.querySelectorAll('.kth-explore-q__slip--wrong');
    expect(wrong).toHaveLength(2);
    expect(wrong[0]!.getAttribute('aria-label')).toContain(L.markWrong);
    expect(container.querySelector('.kth-explore-q__feedback--wrong .divine-name')).toHaveTextContent('Lord');
    expect(container.querySelector('.kth-explore-q__feedback--wrong')!.textContent).toContain('And Lord said.');
    expect(loose()).toHaveLength(0);
  });
});

describe('SlipsQuestion drag', () => {
  const rect = (l: number, t: number, w: number, h: number) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON() {} }) as DOMRect;
  const mockRects = () => vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const k = this.getAttribute('data-placed');
    if (k !== null) return rect(Number(k) * 100, 0, 90, 44);
    if (this.getAttribute('data-testid') === 'slip-board') return rect(0, 100, 400, 100);
    return rect(0, 0, 0, 0);
  });
  const drag = (el: HTMLElement, to: { x: number; y: number }, type = 'mouse') => {
    fireEvent.pointerDown(el, { pointerId: 1, pointerType: type, button: 0, clientX: 45, clientY: 20 });
    act(() => { fireEvent.pointerMove(window, { pointerId: 1, pointerType: type, clientX: to.x, clientY: to.y }); });
    act(() => { fireEvent.pointerUp(window, { pointerId: 1, pointerType: type, clientX: to.x, clientY: to.y }); });
  };
  const setup = async () => {
    const u = userEvent.setup();
    const r = render(<SlipsQuestion question={q({ slips: ['one', 'two', 'three'] })} labels={L} onAnswer={() => {}} seed={4} />);
    for (const w of ['one', 'two', 'three']) await u.click(named(w)[0]!);
    mockRects();
    return { u, ...r };
  };

  for (const type of ['mouse', 'touch']) {
    it(`dragging a placed slip (${type}) moves it within the line and does not toggle selection`, async () => {
      const { container } = await setup();
      drag(placed(container)[0]!, { x: 260, y: 20 }, type);
      expect(lineText(container)).toEqual(['two', 'three', 'one']);
      expect(screen.queryByTestId('slip-tools')).toBeNull();
    });
  }

  it('dropping on the board takes the slip back', async () => {
    const { container } = await setup();
    drag(placed(container)[1]!, { x: 100, y: 150 });
    expect(lineText(container)).toEqual(['one', 'three']);
    expect(named('two')).toHaveLength(1);
  });

  it('a small movement is a tap, not a drag', async () => {
    const { container } = await setup();
    drag(placed(container)[0]!, { x: 47, y: 21 });
    expect(lineText(container)).toEqual(['one', 'two', 'three']);
  });
});

describe('SlipsQuestion motion', () => {
  const stub = () => {
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    (Element.prototype as { animate?: unknown }).animate = animate;
    return { animate, cancel };
  };
  const reduce = (on: boolean) => { window.matchMedia = ((query: string) => ({ matches: on && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia; };
  afterEach(() => { delete (window as { matchMedia?: unknown }).matchMedia; });

  it('spills with the Web Animations API, flies a placed slip, and cancels on unmount', async () => {
    const { animate, cancel } = stub();
    reduce(false);
    const u = userEvent.setup();
    const { unmount } = render(<SlipsQuestion question={q()} labels={L} onAnswer={() => {}} seed={4} />);
    expect(animate).toHaveBeenCalledTimes(6);
    const calls = (animate.mock.calls as unknown as Array<[Array<Record<string, unknown>>, { duration: number }]>);
    expect(Object.keys(calls[0]![0][0]!).sort()).toEqual(['opacity', 'transform']);
    unmount();
    expect(cancel).toHaveBeenCalled();
    cleanup();
    reduce(false);
    render(<SlipsQuestion question={q()} labels={L} onAnswer={() => {}} seed={4} />);
    await u.click(named('earth')[0]!);
  });

  it('prefers-reduced-motion: no animate calls and no rotation', async () => {
    const { animate } = stub();
    reduce(true);
    const u = userEvent.setup();
    const { container } = render(<SlipsQuestion question={q()} labels={L} onAnswer={() => {}} seed={4} />);
    await u.click(named('earth')[0]!);
    await u.click(screen.getByRole('button', { name: L.scatter }));
    expect(animate).not.toHaveBeenCalled();
    for (const s of container.querySelectorAll<HTMLElement>('button.kth-explore-q__slip')) expect(s.style.transform).toBe('none');
  });

  it('works where element.animate is missing', async () => {
    reduce(false);
    const u = userEvent.setup();
    render(<SlipsQuestion question={q()} labels={L} onAnswer={() => {}} seed={4} />);
    await u.click(named('earth')[0]!);
    await u.click(screen.getByRole('button', { name: L.scatter }));
    expect(loose()).toHaveLength(6);
  });
});

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Explore } from '@bible/core/browser';
import { DEFAULT_EXPLORE_QUESTION_LABELS as L, TapBlanksQuestion } from './index';

afterEach(cleanup);

// "In the beginning God created the heaven and the earth." with gaps for beginning, God, heaven, earth.
const q = (over: Partial<Explore.BlanksPlay> = {}): Explore.BlanksPlay => ({
  tier: 1, verses: [], id: 'blanks.1001001.tap.1', kind: 'blanks', form: 'blanks', help: 'tap',
  ref: 'Genesis 1:1, KJV',
  tokens: [{ text: 'In the ' }, { blank: 0 }, { text: ' ' }, { blank: 1 }, { text: ' created the ' }, { blank: 2 }, { text: ' and the ' }, { blank: 3 }, { text: '.' }],
  blanks: ['beginning', 'God', 'heaven', 'earth'],
  letters: ['h', 'e', 'G', 'w', 'b'],
  ...over,
});
const btn = (l: string) => screen.getByRole('button', { name: L.useLetter.replace('{letter}', l) });
const live = (c: HTMLElement) => c.querySelector('[aria-live]')!.textContent;
// The text a reader gets: the hidden words inside gaps do not count.
const verse = (c: HTMLElement) => {
  const el = c.querySelector<HTMLElement>('[data-testid="verse"]')!.cloneNode(true) as HTMLElement;
  el.querySelectorAll('.kth-explore-q__tw-hidden').forEach((n) => n.remove());
  return el.textContent;
};

describe('TapBlanksQuestion', () => {
  it('shows the ref in front, the context verses, and one 44px-class button per letter', () => {
    const { container } = render(<TapBlanksQuestion question={q({ before: { id: 1, text: 'Before verse.' }, after: { id: 2, text: 'After verse.' } })} labels={L} onAnswer={() => {}} />);
    expect(verse(container)).toMatch(/^\(Genesis 1:1, KJV\) In the /);
    expect(container.querySelectorAll('.kth-explore-q__context')).toHaveLength(2);
    expect(container.querySelectorAll('.kth-explore-q__letter')).toHaveLength(5);
    expect(container.querySelector('[aria-current="true"]')).toHaveAttribute('data-gap', '0');
  });

  it('a right letter puts the whole word in, moves the mark on, and announces the word', async () => {
    const u = userEvent.setup();
    const { container } = render(<TapBlanksQuestion question={q()} labels={L} onAnswer={() => {}} />);
    await u.click(btn('b'));
    expect(verse(container)).toContain('In the beginning');
    expect(container.querySelector('[aria-current="true"]')).toHaveAttribute('data-gap', '1');
    expect(live(container)).toBe('beginning');
  });

  it('compares without case: the capital G button matches God, and typing g works', async () => {
    const u = userEvent.setup();
    const { container } = render(<TapBlanksQuestion question={q()} labels={L} onAnswer={() => {}} />);
    await u.click(btn('b'));
    await u.click(btn('G'));
    expect(verse(container)).toContain('beginning God created');
    await u.click(btn('h')); // focus is in the question now
    expect(verse(container)).toContain('the heaven and');
    await u.keyboard('E');
    expect(container.querySelector('[data-gap]')).toBeNull();
  });

  it('wrong letter: a miss, a message, that button dimmed for this gap only, and the buttons are never used up', async () => {
    const u = userEvent.setup();
    const onAnswer = vi.fn();
    const { container } = render(<TapBlanksQuestion question={q()} labels={L} onAnswer={onAnswer} />);
    await u.click(btn('w'));
    expect(screen.getByTestId('wrong-letter')).toHaveTextContent('Not w. Try again.');
    expect(live(container)).toBe('Not w. Try again.');
    expect(btn('w')).toHaveAttribute('aria-disabled', 'true');
    await u.click(btn('w'));
    expect(verse(container)).not.toContain('beginning');
    await u.click(btn('b'));
    expect(screen.queryByTestId('wrong-letter')).toBeNull();
    expect(btn('w')).not.toHaveAttribute('aria-disabled');
    expect(container.querySelectorAll('.kth-explore-q__letter')).toHaveLength(5);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('wrong then right ends with firstTry false, marks the missed word and keeps the whole verse', async () => {
    const u = userEvent.setup();
    const onAnswer = vi.fn();
    const { container } = render(<TapBlanksQuestion question={q()} labels={L} onAnswer={onAnswer} />);
    await u.click(btn('b'));
    await u.click(btn('e')); // miss on God
    await u.click(btn('G'));
    await u.click(btn('h'));
    await u.click(btn('e'));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: false });
    expect(verse(container)!.replace(` (${L.markWrong})`, '')).toContain('In the beginning God created the heaven and the earth.');
    const missed = container.querySelectorAll('[data-miss="true"]');
    expect(missed).toHaveLength(1);
    expect(missed[0]).toHaveTextContent('God');
    expect(missed[0]!.querySelector('.kth-explore-q__tw-hidden')).toBeNull();
    expect(missed[0]!.textContent).toContain(L.markWrong); // not by color alone
    expect(container.querySelector('.kth-explore-q__feedback--wrong')).toBeNull();
    expect(screen.queryByText(L.notQuite)).toBeNull();
    expect(screen.getByTestId('amber-check')).toHaveTextContent(L.correctAfterMiss);
    expect(screen.getByTestId('amber-check')).toHaveTextContent(L.missedWords);
    expect(screen.queryByTestId('right-check')).toBeNull();
    expect(live(container)).toBe(L.correctAfterMiss);
    expect(container.querySelectorAll('.kth-explore-q__letter')).toHaveLength(0);
  });

  it('a clean run shows the green check', async () => {
    const u = userEvent.setup();
    render(<TapBlanksQuestion question={q()} labels={L} onAnswer={() => {}} />);
    for (const l of ['b', 'G', 'h', 'e']) await u.click(btn(l));
    expect(screen.getByTestId('right-check')).toHaveTextContent(L.right);
    expect(screen.queryByTestId('amber-check')).toBeNull();
  });

  it('a gap keeps its word hidden, out of the accessible name, and has the same structure as the filled word', async () => {
    const u = userEvent.setup();
    const { container } = render(<TapBlanksQuestion question={q()} labels={L} onAnswer={() => {}} />);
    const gap = container.querySelector<HTMLElement>('[data-gap="0"]')!;
    expect(gap).toHaveAttribute('role', 'img');
    expect(gap).toHaveAttribute('aria-label', L.blank);
    const hidden = gap.querySelector('.kth-explore-q__tw-hidden')!;
    expect(hidden).toHaveAttribute('aria-hidden', 'true');
    expect(hidden.textContent).toBe('beginning');
    expect(screen.queryByRole('img', { name: /beginning/ })).toBeNull();
    expect(screen.getAllByRole('img', { name: L.blank })).toHaveLength(4);
    const gaps = Array.from(container.querySelectorAll('.kth-explore-q__tw')).map((e) => e.tagName + e.classList[0]);
    await u.click(btn('b'));
    const filled = container.querySelectorAll('.kth-explore-q__tw')[0]!;
    expect(filled.tagName).toBe(gap.tagName);
    expect(filled.classList[0]).toBe(gap.classList[0]);
    expect(Array.from(container.querySelectorAll('.kth-explore-q__tw')).map((e) => e.tagName + e.classList[0])).toEqual(gaps);
    expect(filled).toHaveTextContent('beginning');
    expect(filled).not.toHaveAttribute('role');
  });

  it('the wrong-letter line is there before any miss so the buttons do not move', () => {
    const { container } = render(<TapBlanksQuestion question={q()} labels={L} onAnswer={() => {}} />);
    expect(container.querySelector('.kth-explore-q__miss')).not.toBeNull();
  });

  it('all right: firstTry true and a brief feedback', async () => {
    const u = userEvent.setup();
    const onAnswer = vi.fn();
    const { container } = render(<TapBlanksQuestion question={q({ why: 'Because.' })} labels={L} reference="Genesis 1:1" onAnswer={onAnswer} />);
    for (const l of ['b', 'G', 'h', 'e']) await u.click(btn(l));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
    expect(live(container)).toBe('Right');
    expect(screen.queryByText('Because.')).toBeNull();
    expect(screen.queryByText('Genesis 1:1')).toBeNull();
  });

  it('the same letter fills two gaps; the button stays', async () => {
    const u = userEvent.setup();
    const question = q({ tokens: [{ blank: 0 }, { text: ' and ' }, { blank: 1 }], blanks: ['light', 'life'], letters: ['l', 'x'] });
    const { container } = render(<TapBlanksQuestion question={question} labels={L} onAnswer={() => {}} />);
    await u.click(btn('l'));
    expect(btn('l')).toBeInTheDocument();
    await u.click(btn('l'));
    expect(verse(container)).toContain('light and life');
  });

  it('keys: digits pick the nth button, typed letters pick, modifier keys are ignored, Enter works on a focused button', async () => {
    const u = userEvent.setup();
    const { container } = render(<TapBlanksQuestion question={q()} labels={L} onAnswer={() => {}} autoFocus />);
    expect(btn('h')).toHaveFocus();
    await u.keyboard('{Control>}b{/Control}');
    expect(verse(container)).not.toContain('beginning');
    await u.keyboard('5'); // the fifth button: b
    expect(verse(container)).toContain('In the beginning');
    await u.keyboard('{Tab}{Tab}'); // h -> e -> G
    expect(btn('G')).toHaveFocus();
    await u.keyboard('{Enter}');
    expect(verse(container)).toContain('beginning God');
    fireEvent.keyDown(btn('h'), { key: 'h', altKey: true });
    expect(verse(container)).not.toContain('heaven and');
  });

  it('a wrong typed letter counts as a miss like a tap', async () => {
    const u = userEvent.setup();
    const onAnswer = vi.fn();
    render(<TapBlanksQuestion question={q()} labels={L} onAnswer={onAnswer} autoFocus />);
    await u.keyboard('w');
    expect(screen.getByTestId('wrong-letter')).toBeInTheDocument();
    for (const l of ['b', 'G', 'h', 'e']) await u.click(btn(l));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: false });
  });
});

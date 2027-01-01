import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Explore } from '@bible/core/browser';
import {
  ChoiceQuestion, MatchQuestion, OddPlayQuestion, SequenceQuestion, StatementQuestion, TypedBlanksQuestion,
  DEFAULT_EXPLORE_QUESTION_LABELS as L, EXPLORE_QUESTION_LABEL_KEYS, typedAnswerMatches,
} from './index';
import type { ExploreQuestionLabels } from './index';

afterEach(cleanup);

const base = { tier: 1, verses: [] as Explore.VerseRange[] };
const choice = (over: Partial<Explore.ChoicePlay> = {}): Explore.ChoicePlay => ({
  ...base, id: 'q1', kind: 'choice', form: 'choice', ask: 'Who built the ark?', choices: ['Moses', 'Noah', 'Abraham', 'David'], correct: 1, why: 'Noah obeyed.', ...over,
});
const statement = (): Explore.StatementPlay => ({ ...base, id: 's1', kind: 'truefalse', form: 'statement', say: 'It rained forty days.', answer: true });
const match = (spare?: string[]): Explore.MatchPlay => ({
  ...base, id: 'm1', kind: 'match', form: 'match', ask: 'Match them', pairs: [['Noah', 'ark'], ['Moses', 'law'], ['David', 'harp']], spareRight: spare,
});
const seq = (): Explore.SequencePlay => ({ ...base, id: 'o1', kind: 'sequence', form: 'sequence', ask: 'Put in order', items: ['First event', 'Second event', 'Third event', 'Fourth event'] });
const blanks = (help: Explore.BlanksPlay['help'], extra: Partial<Explore.BlanksPlay> = {}): Explore.BlanksPlay => ({
  ...base, id: 'b1', kind: 'blanks', form: 'blanks', help,
  tokens: [{ text: 'In the ' }, { blank: 0 }, { text: ' God made the ' }, { blank: 1 }, { text: '.' }],
  blanks: ['beginning', 'heaven'], bank: ['heaven', 'earth', 'beginning', 'light'], ...extra,
});
const odd = (): Explore.OddPlay => ({
  ...base, id: 'd1', kind: 'odd', form: 'odd', ask: 'Which is different?', correct: 2,
  options: [{ text: 'Verse A', ref: 'Ref A' }, { text: 'Verse B', ref: 'Ref B' }, { text: 'Verse C', ref: 'Ref C' }, { text: 'Verse D', ref: 'Ref D' }],
});

const live = (c: HTMLElement) => c.querySelector('[aria-live]')!.textContent;
const marker = Object.fromEntries(EXPLORE_QUESTION_LABEL_KEYS.map((k) => [k, `\u27e6${k}\u27e7`])) as unknown as ExploreQuestionLabels;

describe('ChoiceQuestion', () => {
  it('a choice with supplied words is one text flow: the runs sit inline in a single line element', () => {
    const rich = [{ t: 'And this ' }, { t: 'is', s: 'supplied' as const }, { t: ' the fashion which thou shalt make it' }];
    const { container } = render(<ChoiceQuestion question={choice({ choicesRich: [rich, [{ t: 'B' }], [{ t: 'C' }], [{ t: 'D' }]] })} labels={L} onAnswer={() => {}} />);
    const text = container.querySelector('.kth-explore-q__option-text')!;
    const lines = Array.from(text.children).filter((c) => c.classList.contains('kth-explore-q__option-line'));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe('And this is the fashion which thou shalt make it');
    expect(lines[0]!.querySelector('.supplied')!.textContent).toBe('is');
    // Nothing but the line (and the answer note) is a direct item of the flex column.
    expect(Array.from(text.childNodes).every((n) => n === lines[0] || (n as Element).classList?.contains('kth-explore-q__option-sub'))).toBe(true);
  });
  it('plays by digit key, reports once, focuses the feedback and announces', async () => {
    const onAnswer = vi.fn();
    const onShown = vi.fn();
    const u = userEvent.setup();
    const { container } = render(<ChoiceQuestion question={choice()} labels={L} reference="Genesis 6:14" onAnswer={onAnswer} onFeedbackShown={onShown} autoFocus />);
    expect(screen.getAllByRole('button')[0]).toHaveFocus();
    await u.keyboard('2');
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
    expect(live(container)).toBe('Right');
    // A right first-try answer is brief: no reason, no reference.
    expect(screen.queryByText('Noah obeyed.')).toBeNull();
    expect(screen.queryByText('Genesis 6:14')).toBeNull();
    const fb = container.querySelector('.kth-explore-q__feedback') as HTMLElement;
    expect(fb).toHaveFocus();
    expect(onShown).toHaveBeenCalledWith(fb);
    await u.keyboard('1');
    await u.click(screen.getByText('Moses'));
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it('a wrong pick reveals the answer with firstTry false', async () => {
    const onAnswer = vi.fn();
    const { container } = render(<ChoiceQuestion question={choice()} labels={L} onAnswer={onAnswer} autoFocus />);
    await userEvent.setup().keyboard('3');
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: false });
    expect(live(container)).toBe('Not quite. The answer is Noah.');
    expect(screen.getByText('The answer: Noah')).toBeInTheDocument();
    expect(screen.getByText('Right answer')).toBeInTheDocument();
    expect(screen.getByText('Your answer')).toBeInTheDocument();
  });

  it('arrows move focus and Enter picks', async () => {
    const onAnswer = vi.fn();
    render(<ChoiceQuestion question={choice()} labels={L} onAnswer={onAnswer} autoFocus />);
    const u = userEvent.setup();
    await u.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: /Noah/ })).toHaveFocus();
    await u.keyboard('{Enter}');
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
  });

  it('typed form: accents, case, article and one slip are accepted; no choices shown', async () => {
    const q = choice({ mode: 'typed', typed: ['The Ark of Noé', 'Methuselah'], choices: ['x', 'y', 'z', 'w'], correct: 0 });
    const u = userEvent.setup();
    for (const [typed, ok] of [['ark of NOE', true], ['methuselah', true], ['Methusalah', true], ['Moses', false]] as const) {
      const onAnswer = vi.fn();
      const { unmount } = render(<ChoiceQuestion question={q} labels={L} onAnswer={onAnswer} autoFocus />);
      expect(screen.queryByText('x')).toBeNull();
      const input = screen.getByLabelText(L.typedAnswer);
      expect(input).toHaveAttribute('autocapitalize', 'off');
      expect(input).toHaveAttribute('autocorrect', 'off');
      expect(input).toHaveAttribute('spellcheck', 'false');
      expect(input).toHaveAttribute('enterkeyhint', 'done');
      await u.type(input, `${typed}{Enter}`);
      expect(onAnswer).toHaveBeenCalledTimes(1);
      expect(onAnswer).toHaveBeenCalledWith({ firstTry: ok });
      unmount();
    }
  });

  it('typedAnswerMatches ignores a leading article either way', () => {
    expect(typedAnswerMatches('a lamp', ['the lamp'])).toBe(true);
    expect(typedAnswerMatches('lamp', ['The Lamp'])).toBe(true);
    expect(typedAnswerMatches('', ['x'])).toBe(false);
    expect(typedAnswerMatches('café', ['Cafe'])).toBe(true);
    expect(typedAnswerMatches('lam', ['lamp'])).toBe(false);
  });
});

describe('OddPlayQuestion', () => {
  it('shows references only after a wrong answer', async () => {
    const onAnswer = vi.fn();
    render(<OddPlayQuestion question={odd()} labels={L} onAnswer={onAnswer} autoFocus />);
    expect(screen.queryByText('Ref A')).toBeNull();
    await userEvent.setup().keyboard('1');
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: false });
    expect(screen.getByText('Ref A')).toBeInTheDocument();
  });
});

describe('StatementQuestion', () => {
  it.each([['1', true], ['t', true], ['2', false], ['F', false]])('key %s', async (key, firstTry) => {
    const onAnswer = vi.fn();
    const { container } = render(<StatementQuestion question={statement()} labels={L} onAnswer={onAnswer} autoFocus />);
    await userEvent.setup().keyboard(key);
    expect(onAnswer).toHaveBeenCalledWith({ firstTry });
    expect(live(container)).toBe(firstTry ? 'Right' : 'Not quite. The answer is True.');
  });

  it('letters are off when the labels give no single letters', async () => {
    const onAnswer = vi.fn();
    render(<StatementQuestion question={statement()} labels={{ ...L, trueKey: 'Verdadero', falseKey: 'Falso' }} onAnswer={onAnswer} autoFocus />);
    await userEvent.setup().keyboard('tf');
    expect(onAnswer).not.toHaveBeenCalled();
    await userEvent.setup().keyboard('1');
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });
});

describe('MatchQuestion', () => {
  const chipNames = () => Array.from(document.querySelectorAll('.kth-explore-q__chips button')).map((b) => b.textContent!.replace(/^\d/, ''));

  it('the chips never lie in the order of the rows', () => {
    for (let seed = 1; seed < 40; seed++) {
      const { unmount } = render(<MatchQuestion question={match()} labels={L} seed={seed} onAnswer={() => {}} />);
      expect(chipNames()).not.toEqual(match().pairs.map((p) => p[1]));
      unmount();
    }
  });

  it('taps fill the active row, taps on a filled row take back, Check waits for every row', async () => {
    const onAnswer = vi.fn();
    render(<MatchQuestion question={match(['spare'])} labels={L} onAnswer={onAnswer} />);
    const u = userEvent.setup();
    expect(chipNames().sort()).toEqual(['ark', 'harp', 'law', 'spare']);
    await u.click(screen.getByRole('button', { name: 'Use: ark' }));
    await u.click(screen.getByRole('button', { name: 'Use: law' }));
    expect(screen.getByRole('button', { name: 'Noah: ark' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Moses: law' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).not.toHaveBeenCalled();
    await u.click(screen.getByRole('button', { name: 'Moses: law' }));
    expect(screen.getByRole('button', { name: 'Moses: Empty' })).toBeInTheDocument();
    expect(chipNames()).toContain('law');
    await u.click(screen.getByRole('button', { name: 'Use: law' }));
    await u.click(screen.getByRole('button', { name: 'Use: harp' }));
    const { container } = { container: document.body };
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
    expect(live(container)).toBe('Right');
  });

  it('keyboard only: Tab to a row, digit keys pick; a wrong Check marks rows and lists the pairs', async () => {
    const onAnswer = vi.fn();
    const { container } = render(<MatchQuestion question={match()} labels={L} onAnswer={onAnswer} />);
    const u = userEvent.setup();
    // Put the chips in the order shown (digit 1 each time); the first row gets chip 1, etc.
    await u.tab();
    expect(screen.getByRole('button', { name: /^Noah: Empty/ })).toHaveFocus();
    await u.keyboard('1');
    await u.keyboard('1');
    await u.keyboard('1');
    expect(screen.queryByText(/Empty/)).toBeNull();
    // Check by keyboard: tab through the chips group (now empty) to Check.
    const check = screen.getByRole('button', { name: L.check });
    check.focus();
    await u.keyboard('{Enter}');
    expect(onAnswer).toHaveBeenCalledTimes(1);
    const right = onAnswer.mock.calls[0][0].firstTry;
    if (!right) {
      expect(container.querySelectorAll('.kth-explore-q__pairs li')).toHaveLength(3);
      expect(live(container)).toMatch(/^Not quite\. The answer is Noah: ark; /);
    }
  });

  it('a wrong first Check gives firstTry false', async () => {
    const onAnswer = vi.fn();
    render(<MatchQuestion question={match()} labels={L} onAnswer={onAnswer} />);
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Use: law' }));
    await u.click(screen.getByRole('button', { name: 'Use: ark' }));
    await u.click(screen.getByRole('button', { name: 'Use: harp' }));
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: false });
    expect(screen.getByRole('button', { name: /^Noah: law\. Your answer/ })).toBeInTheDocument();
    expect(document.querySelectorAll('.kth-explore-q__pairs li')).toHaveLength(3);
  });
});

describe('TypedBlanksQuestion', () => {
  it('bank: fills, takes back, Check, shows the verse with right words', async () => {
    const onAnswer = vi.fn();
    const { container } = render(<TypedBlanksQuestion question={blanks('bank')} labels={L} onAnswer={onAnswer} autoFocus />);
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Use: beginning' }));
    await u.click(screen.getByRole('button', { name: 'Use: earth' }));
    await u.click(screen.getByRole('button', { name: 'Take back: earth' }));
    expect(screen.getByRole('button', { name: 'Use: earth' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).not.toHaveBeenCalled();
    await u.click(screen.getByRole('button', { name: 'Use: heaven' }));
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
    expect(container.querySelector('.kth-explore-q__verse')!.textContent).toContain('beginning');
  });

  it('bank: a wrong word ends the question with firstTry false and the right words shown', async () => {
    const onAnswer = vi.fn();
    const { container } = render(<TypedBlanksQuestion question={blanks('bank')} labels={L} onAnswer={onAnswer} />);
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Use: earth' }));
    await u.click(screen.getByRole('button', { name: 'Use: heaven' }));
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: false });
    expect(container.querySelector('.kth-explore-q__verse')!.textContent).toContain('In the beginning');
  });

  it('bank: the same question id with other hidden words (after a miss) starts clean and does not crash', async () => {
    const q1 = blanks('bank');
    const q2 = blanks('bank', {
      tokens: [{ text: 'God made the ' }, { blank: 0 }, { text: '.' }], blanks: ['heaven'], bank: ['earth', 'light', 'heaven'],
    });
    const { rerender } = render(<TypedBlanksQuestion question={q1} labels={L} onAnswer={() => {}} />);
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Use: earth' }));
    await u.click(screen.getByRole('button', { name: 'Use: heaven' }));
    rerender(<TypedBlanksQuestion question={q2} labels={L} onAnswer={() => {}} />);
    await u.click(screen.getByRole('button', { name: 'Use: heaven' }));
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(screen.queryByRole('button', { name: 'Use: heaven' })).toBeNull();
  });

  it('letters: one input at a time, Enter moves on, slip and accents accepted', async () => {
    const onAnswer = vi.fn();
    const { container } = render(<TypedBlanksQuestion question={blanks('letters')} labels={L} onAnswer={onAnswer} autoFocus />);
    const u = userEvent.setup();
    const input = screen.getByLabelText('Word 1 of 2');
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('autocapitalize', 'off');
    expect(input).toHaveAttribute('autocorrect', 'off');
    expect(screen.getByText('Starts with b')).toBeInTheDocument();
    await u.keyboard('Beginnig{Enter}');
    expect(screen.getByLabelText('Word 2 of 2')).toHaveFocus();
    await u.keyboard('HEAVÉN{Enter}');
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
    expect(live(container)).toBe('Right');
    expect(container.querySelector('.kth-explore-q__feedback')).toHaveFocus();
  });

  it('none: no letter hint; a wrong word counts and is shown corrected', async () => {
    const onAnswer = vi.fn();
    const { container } = render(<TypedBlanksQuestion question={blanks('none')} labels={L} onAnswer={onAnswer} autoFocus />);
    expect(screen.queryByText(/Starts with/)).toBeNull();
    await userEvent.setup().keyboard('start{Enter}heaven{Enter}');
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: false });
    expect(container.querySelector('.kth-explore-q__verse')!.textContent).toContain('In the beginning');
    expect(live(container)).toBe('Not quite. The answer is beginning, heaven.');
  });

  it('verse: first letter shown in the blank', () => {
    const { container } = render(<TypedBlanksQuestion question={blanks('verse')} labels={L} onAnswer={() => {}} />);
    expect(container.querySelector('.kth-explore-q__tw--active .kth-explore-q__tw-hint')!.textContent).toBe('b\u2026');
  });
});

describe('SequenceQuestion', () => {
  const order = (c: HTMLElement) => Array.from(c.querySelectorAll('.kth-explore-q__seq-text')).map((e) => e.textContent!);

  it('starts shuffled (never in order), is stable for a seed, and a wrong Check reveals the order', async () => {
    const onAnswer = vi.fn();
    const { container } = render(<SequenceQuestion question={seq()} labels={L} onAnswer={onAnswer} seed={7} />);
    const start = order(container);
    expect(start).not.toEqual(seq().items);
    expect(start.slice().sort()).toEqual(seq().items.slice().sort());
    cleanup();
    const again = render(<SequenceQuestion question={seq()} labels={L} onAnswer={onAnswer} seed={7} />);
    expect(order(again.container)).toEqual(start);
    await userEvent.setup().click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: false });
    expect(again.container.querySelectorAll('.kth-explore-q__pairs li')).toHaveLength(4);
  });

  it('keyboard: up buttons sort it; focus stays on the moved row and the move is announced', async () => {
    const onAnswer = vi.fn();
    const { container } = render(<SequenceQuestion question={seq()} labels={L} onAnswer={onAnswer} seed={3} autoFocus />);
    const u = userEvent.setup();
    const target = seq().items;
    for (let k = 0; k < target.length; k++) {
      let j = order(container).indexOf(target[k]!);
      while (j > k) {
        const btn = screen.getByRole('button', { name: `Move up: ${target[k]}` });
        btn.focus();
        await u.keyboard('{Enter}');
        expect(document.activeElement!.closest('li')).toBe(screen.getByRole("button", { name: `Move down: ${target[k]}` }).closest("li"));
        j -= 1;
        expect(live(container)).toBe(`Moved to ${j + 1} of 4`);
      }
    }
    expect(order(container)).toEqual(target);
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
    expect(live(container)).toBe('Right');
  });
});

describe('labels', () => {
  it('shows no text that did not come from labels or the question', async () => {
    const u = userEvent.setup();
    const cases: Array<[string, () => ReturnType<typeof render>, string[]]> = [
      ['choice', () => render(<ChoiceQuestion question={choice()} labels={marker} reference="REF" onAnswer={() => {}} />), ['Who built the ark?', 'Moses', 'Noah', 'Abraham', 'David', 'Noah obeyed.', 'REF']],
      ['odd', () => render(<OddPlayQuestion question={odd()} labels={marker} onAnswer={() => {}} />), ['Which is different?', 'Verse A', 'Verse B', 'Verse C', 'Verse D', 'Ref A', 'Ref B', 'Ref C', 'Ref D']],
      ['statement', () => render(<StatementQuestion question={statement()} labels={marker} onAnswer={() => {}} />), ['It rained forty days.']],
      ['match', () => render(<MatchQuestion question={match(['spare'])} labels={marker} onAnswer={() => {}} />), ['Match them', 'Noah', 'Moses', 'David', 'ark', 'law', 'harp', 'spare']],
      ['bank', () => render(<TypedBlanksQuestion question={blanks('bank')} labels={marker} onAnswer={() => {}} />), ['In the ', ' God made the ', '.', 'heaven', 'earth', 'beginning', 'light']],
      ['letters', () => render(<TypedBlanksQuestion question={blanks('letters')} labels={marker} onAnswer={() => {}} />), ['In the ', ' God made the ', '.', 'b\u2026', 'beginning', 'heaven']],
      ['sequence', () => render(<SequenceQuestion question={seq()} labels={marker} onAnswer={() => {}} />), ['Put in order', 'First event', 'Second event', 'Third event', 'Fourth event']],
    ];
    for (const [name, mount, known] of cases) {
      const { container, unmount } = mount();
      // Answer something so the feedback block is on screen too.
      const clickables = container.querySelectorAll<HTMLElement>('button, input');
      if (name === 'letters') { await u.type(container.querySelector('input')!, 'zzz{Enter}zzz{Enter}'); }
      else if (name === 'choice' || name === 'odd' || name === 'statement') { await u.click(clickables[0]!); }
      else if (name === 'sequence') { await u.click(screen.getByRole('button', { name: `${marker.check}` })); }
      let text = container.textContent ?? '';
      container.querySelectorAll('[aria-label],[title]').forEach((el) => { text += ` ${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`; });
      for (const k of [...known].sort((a, b) => b.length - a.length)) text = text.split(k).join(' ');
      text = text.replace(/\u27e6[A-Za-z]+\u27e7/g, ' ').replace(/[\s\d:;,.()\u2713\u2717\u25b2\u25bc\u283f\u2026]+/g, '');
      expect({ name, leftover: text }).toEqual({ name, leftover: '' });
      unmount();
    }
  });

  it('default labels cover every key', () => {
    for (const k of EXPLORE_QUESTION_LABEL_KEYS) expect(L[k]).toBeTruthy();
  });
});

describe('right-to-left', () => {
  it('keeps the logical DOM order of controls', async () => {
    const { container } = render(<div dir="rtl"><ChoiceQuestion question={choice()} labels={L} onAnswer={() => {}} /></div>);
    const names = within(container).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['1Moses', '2Noah', '3Abraham', '4David']);
    cleanup();
    const m = render(<div dir="rtl"><MatchQuestion question={match()} labels={L} onAnswer={() => {}} /></div>);
    const rows = Array.from(m.container.querySelectorAll('[data-row]')).map((r) => r.getAttribute('data-row'));
    expect(rows).toEqual(['0', '1', '2']);
    // Rows come before the chips, which come before Check.
    const all = Array.from(m.container.querySelectorAll('button'));
    expect(all.indexOf(m.container.querySelector('[data-row="2"]') as HTMLButtonElement)).toBeLessThan(all.indexOf(m.container.querySelector('.kth-explore-q__chip') as HTMLButtonElement));
    expect(all.at(-1)!.textContent).toBe(L.check);
  });

  it('uses logical CSS only', () => {
    const css = readFileSync(join(__dirname, '..', '..', '..', 'css', 'kth-explore-questions.css'), 'utf8');
    expect(css).not.toMatch(/\b(margin|padding|border)-(left|right)\b|\b(left|right)\s*:|text-align\s*:\s*(left|right)|float\s*:|border-(top|bottom)-(left|right)-radius/);
  });
});

describe('reduced motion', () => {
  it('does not animate sequence moves', async () => {
    const animate = vi.fn();
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = animate;
    const prev = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
    render(<SequenceQuestion question={seq()} labels={L} onAnswer={() => {}} seed={3} />);
    const ups = screen.getAllByRole('button', { name: /^Move up/ });
    fireEvent.click(ups[1]!);
    expect(animate).not.toHaveBeenCalled();
    window.matchMedia = prev;
    delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
  });
});

describe('Rich Bible text', () => {
  const kjv: Explore.RichText = [{ t: 'And the ' }, { t: 'Lord', s: 'divine_name' }, { t: ' said ' }, { t: 'unto', s: 'supplied' }, { t: ' _____.' }];
  const bsb: Explore.RichText = [{ t: 'Then ' }, { t: 'LORD', s: 'divine_name' }, { t: ' spoke.' }, { t: ' Come', s: 'words_of_christ' }];

  it('a passage shows the divine name in small caps, italics and red, with an accessible gap', () => {
    const { container } = render(<ChoiceQuestion question={choice({ passage: kjv })} labels={L} onAnswer={() => {}} />);
    const dn = container.querySelector('.kth-explore-q__passage .divine-name')!;
    expect(dn.textContent).toBe('Lord');
    expect(container.querySelector('.kth-explore-q__passage .supplied')!.textContent).toBe('unto');
    expect(screen.getByRole('img', { name: L.blank })).toHaveClass('kth-explore-q__gap');
    expect(container.querySelector('.kth-explore-q__passage')!.textContent).toBe('And the Lord said unto .');
  });

  it('BSB "LORD" is drawn as Lord (initial capital, small caps by CSS) and words of Christ get their class', () => {
    const { container } = render(<ChoiceQuestion question={choice({ passage: bsb })} labels={L} onAnswer={() => {}} />);
    expect(container.querySelector('.divine-name')!.textContent).toBe('Lord');
    expect(container.querySelector('.christ-words')!.textContent).toBe(' Come');
  });

  it('choices, sequence items, odd options and blank tokens draw rich text', () => {
    const lord: Explore.RichText = [{ t: 'The ' }, { t: 'LORD', s: 'divine_name' }, { t: ' is my shepherd' }];
    const a = render(<ChoiceQuestion question={choice({ choicesRich: [lord, [{ t: 'B' }], [{ t: 'C' }], [{ t: 'D' }]] })} labels={L} onAnswer={() => {}} />);
    expect(a.container.querySelector('.kth-explore-q__option .divine-name')!.textContent).toBe('Lord');
    cleanup();
    const b = render(<SequenceQuestion question={{ ...seq(), itemsRich: [lord, [{ t: 'x' }], [{ t: 'y' }], [{ t: 'z' }]] }} labels={L} onAnswer={() => {}} />);
    expect(b.container.querySelector('.kth-explore-q__seq-text .divine-name')).not.toBeNull();
    cleanup();
    const o = odd();
    o.options[0] = { ...o.options[0]!, rich: lord };
    const c = render(<OddPlayQuestion question={o} labels={L} onAnswer={() => {}} />);
    expect(c.container.querySelector('.kth-explore-q__option .divine-name')).not.toBeNull();
    cleanup();
    const q = blanks('bank', { tokens: [{ text: 'The ' }, { text: 'Lord', style: 'divine_name' }, { text: ' made the ' }, { blank: 0 }, { text: ' and ' }, { blank: 1 }] });
    const d = render(<TypedBlanksQuestion question={q} labels={L} onAnswer={() => {}} />);
    expect(d.container.querySelector('.kth-explore-q__verse .divine-name')!.textContent).toBe('Lord');
  });

  it('typed name and number questions take several forms and digits', () => {
    expect(typedAnswerMatches('150', ['150'])).toBe(true);
    expect(typedAnswerMatches('7th', ['7th', 'seventh'])).toBe(true);
    expect(typedAnswerMatches('seventh', ['7th', 'seventh'])).toBe(true);
    expect(typedAnswerMatches('Jacob', ['Israel', 'Jacob'])).toBe(true);
    expect(typedAnswerMatches('151', ['150'])).toBe(false);
  });
});

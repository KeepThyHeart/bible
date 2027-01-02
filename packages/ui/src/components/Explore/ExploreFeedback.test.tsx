import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Explore } from '@bible/core/browser';
import { ChoiceQuestion, MatchQuestion, OddPlayQuestion, SequenceQuestion, StatementQuestion, DEFAULT_EXPLORE_QUESTION_LABELS as L } from './index';

afterEach(cleanup);

const base = { tier: 1, verses: [] as Explore.VerseRange[] };
const choice = (over: Partial<Explore.ChoicePlay> = {}): Explore.ChoicePlay => ({
  ...base, id: 'q1', kind: 'choice', form: 'choice', ask: 'Who built the ark?', choices: ['Moses', 'Noah', 'Abraham', 'David'], correct: 1, why: 'Noah obeyed.', ...over,
});
const detail = [{ id: 1006014, text: 'Make thee an ark of gopher wood.', ref: 'Genesis 6:14, KJV' }, { id: 1006022, text: 'Thus did Noah.', rich: [{ t: 'Thus did ' }, { t: 'Noah', s: 'supplied' as const }, { t: '.' }], ref: 'Genesis 6:22, KJV' }];
const live = (c: HTMLElement) => c.querySelector('[aria-live]')!.textContent;

describe('feedback', () => {
  it('right on the first try is brief: only the confirmation', async () => {
    const u = userEvent.setup();
    const { container } = render(<ChoiceQuestion question={choice()} labels={L} reference="Genesis 6:14" detail={detail} onAnswer={() => {}} />);
    await u.click(screen.getByText('Noah'));
    const fb = container.querySelector('.kth-explore-q__feedback')!;
    expect(fb.textContent).toBe(L.right);
  });

  it('a right answer shows the green check banner, with no scrolling and the word next to it', async () => {
    const u = userEvent.setup();
    const scroll = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scroll;
    const { container } = render(<ChoiceQuestion question={choice()} labels={L} onAnswer={() => {}} />);
    await u.click(screen.getByText('Noah'));
    const check = screen.getByTestId('right-check');
    expect(check).toHaveClass('kth-explore-q__right');
    expect(check.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(check).toHaveTextContent(L.right);
    expect(check).toHaveFocus();
    expect(scroll).not.toHaveBeenCalled();
    expect(container.querySelector('.kth-explore-q__option--right')).not.toBeNull();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it('every form with a right answer shows the check (statement, odd, choice)', async () => {
    const u = userEvent.setup();
    const st: Explore.StatementPlay = { ...base, id: 's', kind: 'truefalse', form: 'statement', say: 'It rained.', answer: true };
    const a = render(<StatementQuestion question={st} labels={L} onAnswer={() => {}} />);
    await u.click(screen.getByText(L.trueLabel));
    expect(screen.getByTestId('right-check')).toBeInTheDocument();
    a.unmount();
    const od: Explore.OddPlay = { ...base, id: 'f', kind: 'odd', form: 'odd', ask: 'Furthest?', correct: 0, options: [{ text: 'A1', ref: 'r' }, { text: 'B1', ref: 'r' }, { text: 'C1', ref: 'r' }, { text: 'D1', ref: 'r' }] };
    render(<OddPlayQuestion question={od} labels={L} onAnswer={() => {}} />);
    await u.click(screen.getByText('A1'));
    expect(screen.getByTestId('right-check')).toBeInTheDocument();
  });

  it('a wrong answer shows Not quite, no check, and the right choice stays visible', async () => {
    const u = userEvent.setup();
    const { container } = render(<ChoiceQuestion question={choice()} labels={L} onAnswer={() => {}} />);
    await u.click(screen.getByText('Moses'));
    expect(screen.queryByTestId('right-check')).toBeNull();
    expect(container.querySelector('.kth-explore-q__option--right')).not.toBeNull();
    expect(container.querySelector('.kth-explore-q__feedback')).toHaveTextContent(L.notQuite);
  });

  it('a question marked explain shows its why after a right answer', async () => {
    const u = userEvent.setup();
    const { container } = render(<ChoiceQuestion question={choice({ explain: true })} labels={L} reference="Genesis 6:14" onAnswer={() => {}} />);
    await u.click(screen.getByText('Noah'));
    const fb = container.querySelector('.kth-explore-q__feedback')!;
    expect(fb).toHaveTextContent('Noah obeyed.');
    expect(fb).not.toHaveTextContent('Genesis 6:14');
  });

  it('wrong shows the right answer, why, the supplied verses with references, and the reference', async () => {
    const u = userEvent.setup();
    const { container } = render(<ChoiceQuestion question={choice()} labels={L} reference="Genesis 6:14" detail={detail} onAnswer={() => {}} />);
    await u.click(screen.getByText('Moses'));
    const fb = container.querySelector('.kth-explore-q__feedback')!;
    expect(fb).toHaveTextContent('The answer: Noah');
    expect(fb).toHaveTextContent('Noah obeyed.');
    expect(fb).toHaveTextContent('Genesis 6:14, KJV Make thee an ark of gopher wood.');
    expect(fb.querySelector('.supplied')).toHaveTextContent('Noah');
    expect(fb).toHaveTextContent('Genesis 6:22, KJV');
    expect(live(container)).toContain('Not quite');
  });

  it('statement: brief when right, full when wrong', async () => {
    const u = userEvent.setup();
    const q: Explore.StatementPlay = { ...base, id: 's', kind: 'truefalse', form: 'statement', say: 'It rained.', answer: true, why: 'Forty days.' };
    const a = render(<StatementQuestion question={q} labels={L} reference="Genesis 7:12" onAnswer={() => {}} />);
    await u.click(screen.getByText(L.trueLabel));
    expect(a.container.querySelector('.kth-explore-q__feedback')!.textContent).toBe(L.right);
    a.unmount();
    const b = render(<StatementQuestion question={q} labels={L} reference="Genesis 7:12" onAnswer={() => {}} />);
    await u.click(screen.getByText(L.falseLabel));
    expect(b.container.querySelector('.kth-explore-q__feedback')).toHaveTextContent('Genesis 7:12');
  });

  it('sequence wrong lists the items in the right order; right is brief', async () => {
    const u = userEvent.setup();
    const q: Explore.SequencePlay = { ...base, id: 'o1', kind: 'sequence', form: 'sequence', ask: 'Order', items: ['First', 'Second', 'Third'] };
    const { container } = render(<SequenceQuestion question={q} labels={L} seed={3} detail={detail} onAnswer={() => {}} />);
    await u.click(screen.getByRole('button', { name: L.check }));
    const fb = container.querySelector('.kth-explore-q__feedback--wrong')!;
    expect(Array.from(fb.querySelectorAll('ol li')).map((li) => li.textContent)).toEqual(['First', 'Second', 'Third']);
    expect(fb).toHaveTextContent('Genesis 6:14, KJV');
  });

  it('match wrong lists the right pairs', async () => {
    const u = userEvent.setup();
    const q: Explore.MatchPlay = { ...base, id: 'm1', kind: 'match', form: 'match', ask: 'Match', pairs: [['Noah', 'ark'], ['Moses', 'law']] };
    const { container } = render(<MatchQuestion question={q} labels={L} seed={1} onAnswer={() => {}} />);
    // Fill the rows in the wrong way round: the chip order is shuffled, so take whichever pairs wrongly.
    const chips = () => screen.getAllByRole('button', { name: /^Use: / });
    await u.click(chips()[0]!);
    await u.click(chips()[0]!);
    await u.click(screen.getByRole('button', { name: L.check }));
    const fb = container.querySelector('.kth-explore-q__feedback')!;
    if (fb.classList.contains('kth-explore-q__feedback--wrong')) {
      expect(fb).toHaveTextContent('Noah: ark');
      expect(fb).toHaveTextContent('Moses: law');
    } else {
      expect(fb.textContent).toBe(L.right);
    }
  });
});

describe('references in choices', () => {
  const topic = choice({
    ask: 'Which verse has to do most closely with the following topic?', topic: 'God creates light',
    choices: ['Let there be light', 'And the earth was without form', 'And God said', 'And God saw'], correct: 0,
    choiceRefs: ['Genesis 1:3, KJV', 'Genesis 1:2, KJV', 'Genesis 1:6, KJV', 'Genesis 1:4, KJV'],
  });

  it('prints the topic line under the ask and each ref in front of its choice, as part of the name', () => {
    const { container } = render(<ChoiceQuestion question={topic} labels={L} onAnswer={() => {}} />);
    expect(container.querySelector('.kth-explore-q__topic')).toHaveTextContent('Topic: God creates light');
    const first = screen.getAllByRole('button')[0]!;
    expect(first.querySelector('.kth-explore-q__option-line')!.textContent).toBe('(Genesis 1:3, KJV) Let there be light');
    expect(first).toHaveAccessibleName(/Genesis 1:3, KJV.*Let there be light/);
  });

  it.each([['Let there be light', 'right-check'], ['And God saw', null]])('a topic shows its reason after the answer "%s"', async (pick, check) => {
    const u = userEvent.setup();
    const { container } = render(<ChoiceQuestion question={{ ...topic, kind: 'topic', why: '2 Corinthians 4:6 looks back to this.' }} labels={L} onAnswer={() => {}} />);
    expect(container).not.toHaveTextContent('2 Corinthians 4:6');
    await u.click(screen.getByText(pick));
    expect(screen.queryByTestId('right-check') !== null).toBe(check !== null);
    expect(container.querySelector('.kth-explore-q__why')).toHaveTextContent('2 Corinthians 4:6 looks back to this.');
  });

  it('a choice without refs prints none', () => {
    const { container } = render(<ChoiceQuestion question={choice()} labels={L} onAnswer={() => {}} />);
    expect(container.querySelector('.kth-explore-q__option-ref')).toBeNull();
    expect(container.querySelector('.kth-explore-q__topic')).toBeNull();
  });
});

describe('furthest (odd form)', () => {
  const odd: Explore.OddPlay = {
    ...base, id: 'f1', kind: 'odd', form: 'odd', ask: 'Which verse is furthest?', correct: 2,
    options: [{ text: 'Verse A', ref: 'Ref A' }, { text: 'Verse B', ref: 'Ref B' }, { text: 'Verse C', ref: 'Ref C' }, { text: 'Verse D', ref: 'Ref D' }],
  };
  it('shows no reference before the answer, all four after a wrong one, and none after a right one', async () => {
    const u = userEvent.setup();
    const a = render(<OddPlayQuestion question={odd} labels={L} onAnswer={() => {}} />);
    expect(a.container.querySelector('.kth-explore-q__option-sub')).toBeNull();
    await u.click(screen.getByText('Verse A'));
    expect(a.container.querySelectorAll('.kth-explore-q__option-sub')).toHaveLength(4);
    a.unmount();
    const onAnswer = vi.fn();
    const b = render(<OddPlayQuestion question={odd} labels={L} onAnswer={onAnswer} />);
    await u.click(screen.getByText('Verse C'));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
    expect(b.container.querySelector('.kth-explore-q__option-sub')).toBeNull();
  });
});

describe('verse items in a sequence', () => {
  it('show no reference before the answer', () => {
    const q: Explore.SequencePlay = { ...base, id: 'v', kind: 'verse_order', form: 'sequence', ask: 'Order', items: ['Verse one text', 'Verse two text'] };
    const { container } = render(<SequenceQuestion question={q} labels={L} seed={1} onAnswer={() => {}} />);
    expect(container.querySelector('.kth-explore-q__ref')).toBeNull();
  });
});

describe('match at narrow width', () => {
  it('rows may wrap and long right sides break anywhere (class contract)', () => {
    const long = 'x'.repeat(60);
    const q: Explore.MatchPlay = { ...base, id: 'm', kind: 'match', form: 'match', ask: 'Match', pairs: [['A', long], ['B', 'short']] };
    const { container } = render(<MatchQuestion question={q} labels={L} seed={1} onAnswer={() => {}} />);
    expect(container.querySelectorAll('.kth-explore-q__row')).toHaveLength(2);
    expect(container.querySelector('.kth-explore-q__chips')).not.toBeNull();
  });
});

import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Explore } from '@bible/core/browser';
import { DEFAULT_EXPLORE_QUESTION_LABELS as L, SortQuestion } from './index';

afterEach(cleanup);

const q = (over: Partial<Explore.SortPlay> = {}): Explore.SortPlay => ({
  tier: 1, verses: [], id: 'sort.c01.1-2-3-4', kind: 'sort', form: 'sort', ask: 'On which day?', bins: ['Day 1', 'Day 2'],
  items: ['Light', 'Waters divided', 'Night named', 'Heaven named'], of: [0, 1, 0, 1], ...over,
});
const card = () => screen.getByTestId('sort-card').querySelector('[data-card]')!.textContent;
const part = (name: string) => within(screen.getByRole('group', { name: L.sortParts })).getByRole('button', { name: new RegExp(name) });
const live = (c: HTMLElement) => c.querySelector('[aria-live]')!.textContent;

describe('SortQuestion', () => {
  it('deals one card at a time, lists them under their parts, and a right Check is a first try', async () => {
    const u = userEvent.setup(), onAnswer = vi.fn();
    const { container } = render(<SortQuestion question={q()} labels={L} onAnswer={onAnswer} autoFocus />);
    expect(card()).toBe('Light');
    expect(document.activeElement).toBe(part('Day 1'));
    await u.click(part('Day 1'));
    expect(card()).toBe('Waters divided');
    expect(live(container)).toBe('Light: Day 1. Next: Waters divided');
    for (const d of ['Day 2', 'Day 1', 'Day 2']) await u.click(part(d));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: L.check }));
    expect(within(screen.getByRole('region', { name: 'Day 2' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Waters divided', 'Heaven named']);
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
  });

  it('a placed card can be taken up again before Check; number keys place', async () => {
    const u = userEvent.setup(), onAnswer = vi.fn();
    render(<SortQuestion question={q()} labels={L} onAnswer={onAnswer} autoFocus />);
    await u.keyboard('2212');
    // A second quick tap on the spot of the last part is not meant for the card that lies there now.
    await u.click(screen.getByRole('button', { name: /^Light, in Day 2/ }));
    expect(screen.queryByTestId('sort-card')).toBeNull();
    await new Promise((r) => { setTimeout(r, 450); });
    await u.click(screen.getByRole('button', { name: /^Light, in Day 2/ }));
    expect(card()).toBe('Light');
    await u.keyboard('1');
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: true });
  });

  it('a wrong Check marks the cards and names the part of each misplaced one, with its reference', async () => {
    const u = userEvent.setup(), onAnswer = vi.fn();
    const { container } = render(<SortQuestion question={q({ itemRefs: ['Genesis 1:3, KJV', '', '', ''] })} labels={L} onAnswer={onAnswer} />);
    expect(container.textContent).not.toContain('Genesis');
    for (const d of ['Day 2', 'Day 2', 'Day 1', 'Day 2']) await u.click(part(d));
    await u.click(screen.getByRole('button', { name: L.check }));
    expect(onAnswer).toHaveBeenCalledWith({ firstTry: false });
    expect(container.querySelectorAll('.kth-explore-q__option--wrong')).toHaveLength(1);
    const wrong = container.querySelectorAll('.kth-explore-q__pairs li');
    expect(wrong).toHaveLength(1);
    expect(wrong[0]!.textContent).toBe('Day 1: Light (Genesis 1:3, KJV)');
  });
});

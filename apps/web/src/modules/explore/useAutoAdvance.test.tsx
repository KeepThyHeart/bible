import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import type { Explore } from '@bible/core/browser';
import { AUTO_BASE_MS, AUTO_MAX_MS, AUTO_PER_WORD_MS, autoPauseMs, finishedWords, useAutoAdvance } from './useAutoAdvance';
import { setReducedMotion } from './motionKit';

const choice = (o: Partial<Explore.ChoicePlay> = {}): Explore.PlayQuestion => ({
  id: 'q1', kind: 'choice', tier: 1, verses: [], form: 'choice', ask: 'Ask', choices: ['a', 'b'], correct: 0, ...o,
});

/** One question area; the buttons stand for the question's own controls. `n` counts the advances. */
function Probe({ q, onAdvance, onPick, rightAnswer = true }: { q: Explore.PlayQuestion; onAdvance: () => void; onPick?: () => void; rightAnswer?: boolean }) {
  return <Inner q={q} onAdvance={onAdvance} onPick={onPick} rightAnswer={rightAnswer} />;
}
import { useState } from 'preact/hooks';
function Inner({ q, onAdvance, onPick, rightAnswer }: { q: Explore.PlayQuestion; onAdvance: () => void; onPick?: () => void; rightAnswer: boolean }) {
  const [answer, setAnswer] = useState<Explore.PlayAnswer | null>(null);
  const [n, setN] = useState(0);
  const { auto, area } = useAutoAdvance({ token: `${n}:${q.id}`, question: q, answer, advance: () => { onAdvance(); setAnswer(null); setN((x) => x + 1); } });
  return (
    <div>
      <div ref={area} data-testid="area">
        <button type="button" onClick={() => { onPick?.(); if (!answer) setAnswer({ firstTry: rightAnswer }); }}>pick</button>
      </div>
      {answer && !auto ? <button type="button">Continue</button> : null}
      <span data-testid="n">{n}</span>
    </div>
  );
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); setReducedMotion(false); });
afterEach(() => { cleanup(); vi.useRealTimers(); delete (window as unknown as { matchMedia?: unknown }).matchMedia; });

const answer = () => fireEvent.click(screen.getByText('pick'));
const advanceBy = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe('the pause', () => {
  it('is 1200 ms for a choice and grows 60 ms a word for a finished verse, to 3000 ms', () => {
    expect(autoPauseMs(choice())).toBe(AUTO_BASE_MS);
    expect(autoPauseMs({ ...choice(), why: 'Not shown after a right answer.' })).toBe(AUTO_BASE_MS);
    expect(autoPauseMs({ ...choice(), kind: 'topic', why: 'Four words are read.' })).toBe(AUTO_BASE_MS + 4 * AUTO_PER_WORD_MS);
    const slips: Explore.PlayQuestion = { id: 's', kind: 'slips', tier: 1, verses: [], form: 'slips', ask: '', slips: ['In the beginning', 'God created'], ref: '', text: [] };
    expect(finishedWords(slips)).toBe(5);
    expect(autoPauseMs(slips)).toBe(AUTO_BASE_MS + 5 * AUTO_PER_WORD_MS);
    const long: Explore.PlayQuestion = { ...(slips as Explore.SlipsPlay), slips: [Array(100).fill('w').join(' '), 'x'] };
    expect(autoPauseMs(long)).toBe(AUTO_MAX_MS);
    const blanks: Explore.PlayQuestion = { id: 'b', kind: 'blanks', tier: 1, verses: [], form: 'blanks', help: 'tap', tokens: [{ text: 'In the' }, { blank: 0 }], blanks: ['beginning'] };
    expect(finishedWords(blanks)).toBe(3);
  });
});

describe('useAutoAdvance', () => {
  it('moves on by itself after a right first try, once, with no Continue', async () => {
    const adv = vi.fn();
    render(<Probe q={choice()} onAdvance={adv} />);
    answer();
    expect(screen.queryByText('Continue')).toBeNull();
    await advanceBy(AUTO_BASE_MS - 10);
    expect(adv).not.toHaveBeenCalled();
    await advanceBy(20);
    expect(adv).toHaveBeenCalledTimes(1);
    await advanceBy(10000);
    expect(adv).toHaveBeenCalledTimes(1);
  });

  it('a click in the question area skips the pause, reaches nothing else, and cannot advance twice', async () => {
    const adv = vi.fn();
    const pick = vi.fn();
    render(<Probe q={choice()} onAdvance={adv} onPick={pick} />);
    answer();
    expect(pick).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('pick'));
    expect(adv).toHaveBeenCalledTimes(1);
    expect(pick).toHaveBeenCalledTimes(1);
    await advanceBy(10000);
    expect(adv).toHaveBeenCalledTimes(1);
  });

  it('pointerdown alone does not skip; Enter and Space do, a key repeat does not', async () => {
    const adv = vi.fn();
    render(<Probe q={choice()} onAdvance={adv} />);
    answer();
    fireEvent.pointerDown(screen.getByText('pick'));
    expect(adv).not.toHaveBeenCalled();
    fireEvent.pointerUp(screen.getByText('pick'));
    fireEvent.keyDown(screen.getByText('pick'), { key: 'Enter', repeat: true });
    expect(adv).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByText('pick'), { key: ' ' });
    expect(adv).toHaveBeenCalledTimes(1);
  });

  it('a press that began before the change does not pick on the new question', async () => {
    const adv = vi.fn();
    const pick = vi.fn();
    render(<Probe q={choice()} onAdvance={adv} onPick={pick} />);
    answer();
    fireEvent.pointerDown(screen.getByText('pick'));
    await advanceBy(AUTO_BASE_MS + 10);
    expect(adv).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(screen.getByText('pick'));
    fireEvent.click(screen.getByText('pick'));
    expect(pick).toHaveBeenCalledTimes(1);
    // The next press is a real one.
    fireEvent.pointerDown(screen.getByText('pick'));
    fireEvent.pointerUp(screen.getByText('pick'));
    fireEvent.click(screen.getByText('pick'));
    expect(pick).toHaveBeenCalledTimes(2);
  });

  it('the new question takes a tap at once (no dead time)', async () => {
    const adv = vi.fn();
    const pick = vi.fn();
    render(<Probe q={choice()} onAdvance={adv} onPick={pick} />);
    answer();
    fireEvent.click(screen.getByText('pick'));
    answer();
    expect(pick).toHaveBeenCalledTimes(2);
  });

  it('a wrong answer stops and shows Continue', async () => {
    const adv = vi.fn();
    render(<Probe q={choice()} onAdvance={adv} rightAnswer={false} />);
    answer();
    expect(screen.getByText('Continue')).toBeTruthy();
    await advanceBy(10000);
    expect(adv).not.toHaveBeenCalled();
  });

  it('a question marked explain stops after a right answer', async () => {
    const adv = vi.fn();
    render(<Probe q={choice({ explain: true })} onAdvance={adv} />);
    answer();
    expect(screen.getByText('Continue')).toBeTruthy();
    await advanceBy(10000);
    expect(adv).not.toHaveBeenCalled();
  });

  it('reduced motion: Continue shows and nothing moves by itself', async () => {
    setReducedMotion(true);
    const adv = vi.fn();
    render(<Probe q={choice()} onAdvance={adv} />);
    answer();
    expect(screen.getByText('Continue')).toBeTruthy();
    await advanceBy(10000);
    expect(adv).not.toHaveBeenCalled();
  });

  it('the timer is cleared on unmount', async () => {
    const adv = vi.fn();
    const { unmount } = render(<Probe q={choice()} onAdvance={adv} />);
    answer();
    unmount();
    await advanceBy(10000);
    expect(adv).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits while the tab is hidden', async () => {
    const adv = vi.fn();
    render(<Probe q={choice()} onAdvance={adv} />);
    answer();
    const hide = async (v: boolean) => { await act(async () => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); }); };
    await hide(true);
    await advanceBy(10000);
    expect(adv).not.toHaveBeenCalled();
    await hide(false);
    await advanceBy(AUTO_BASE_MS + 10);
    expect(adv).toHaveBeenCalledTimes(1);
  });

  it('an open dialog stops the change and Continue shows', async () => {
    const adv = vi.fn();
    render(<Probe q={choice()} onAdvance={adv} />);
    answer();
    await act(async () => { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); document.body.appendChild(d); await Promise.resolve(); });
    await advanceBy(10000);
    expect(adv).not.toHaveBeenCalled();
    expect(screen.getByText('Continue')).toBeTruthy();
    document.querySelector('[role="dialog"]')?.remove();
  });
});

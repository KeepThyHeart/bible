import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';
import type { Explore } from '@bible/core/browser';

vi.mock('react-i18next', async () => (await import('./StepTestKit')).i18nMock());
vi.mock('../../host/appHost', () => ({ appRegistry: { setBusy: vi.fn() }, backToStudy: vi.fn(async () => undefined) }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { navigateToPreview: vi.fn(async () => undefined) } }));
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
vi.mock('./VersionPicker', () => ({ VersionPicker: () => <div data-testid="version-picker" /> }));
// One stand-in for every form: three buttons answer it, and it prints the `detail` it was given.
const picked = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('@bible/ui', async (orig) => {
  const actual = await orig<typeof import('@bible/ui')>();
  const Stub = ({ question, detail, onAnswer }: { question: { id: string }; detail?: Array<{ text: string; ref?: string }>; onAnswer: (a: { firstTry: boolean }) => void }): ComponentChildren => (
    <div data-testid="q" data-id={question.id}>
      <button type="button" onClick={() => onAnswer({ firstTry: true })}>Answer right</button>
      <button type="button" onClick={() => onAnswer({ firstTry: false })}>Answer wrong</button>
      <button type="button" onClick={() => picked.ids.push(question.id)}>Pick</button>
      {detail && <ul data-testid="detail">{detail.map((v, i) => <li key={i}>{v.ref}: {v.text}</li>)}</ul>}
    </div>
  );
  return {
    ...actual, ChoiceQuestion: Stub, StatementQuestion: Stub, MatchQuestion: Stub, TypedBlanksQuestion: Stub, SequenceQuestion: Stub,
    OddPlayQuestion: Stub, SlipsQuestion: Stub, TapBlanksQuestion: Stub,
  };
});
import { B, fixture, makeNav } from './StepTestKit';
import { StepPage } from './StepPage';
import { setReducedMotion } from './motionKit';

type Fx = Awaited<ReturnType<typeof fixture>>;
const id = () => screen.getByTestId('q').getAttribute('data-id');
const advanceBy = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

async function open(fx: Fx): Promise<Explore.StepRun> {
  render(<StepPage ctl={fx.ctl} nav={makeNav()} badgeKey={B} sectionKey="a" stepKey="one" mode="play" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
  await screen.findByTestId('q');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await advanceBy(0); // the mount's own effects run before the first tap, as they do for a person
  return fx.runs[fx.runs.length - 1]!;
}

/** Answer right until a question that is not blanks or slips is on screen (those show their own verse). */
async function toNonBlank(r: Explore.StepRun): Promise<void> {
  for (let i = 0; i < 10 && ['blanks', 'slips'].includes(r.current()!.form); i++) {
    fireEvent.click(screen.getByText('Answer right'));
    await advanceBy(3100);
  }
  expect(['blanks', 'slips']).not.toContain(r.current()!.form);
}

beforeEach(() => { picked.ids = []; setReducedMotion(false); });
afterEach(() => { cleanup(); vi.useRealTimers(); delete (window as unknown as { matchMedia?: unknown }).matchMedia; });

describe('StepPage after an answer', () => {
  it('a right first try moves to the next question by itself, with no Continue, and the progress is saved as with Continue', async () => {
    const fx = await fixture();
    const r = await open(fx);
    const first = id();
    const done0 = r.counter().done;
    fireEvent.click(screen.getByText('Answer right'));
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(r.counter().done).toBe(done0 + 1);
    await advanceBy(3100);
    expect(id()).not.toBe(first);
    // the live region of the page outlives the change of question
    expect(document.querySelector('[role="status"][aria-live="polite"]')).toBeTruthy();
  });

  it('the confirmation sits in a page live region that stays while the question changes', async () => {
    const fx = await fixture();
    await open(fx);
    const region = () => document.querySelector('.explore-step > p[role="status"][aria-live="polite"]') as HTMLElement;
    const el = region();
    fireEvent.click(screen.getByText('Answer right'));
    expect(region().textContent).toBe('Right');
    await advanceBy(3100);
    expect(region()).toBe(el);
    expect(region().textContent).toMatch(/^Question 2 of/);
  });

  it('a click in the question area skips the pause, does not pick on the question it came from, and the next question takes taps at once', async () => {
    const fx = await fixture();
    await open(fx);
    const first = id();
    fireEvent.click(screen.getByText('Answer right'));
    fireEvent.click(screen.getByText('Pick'));
    expect(picked.ids).toEqual([]);
    expect(id()).not.toBe(first);
    const second = id();
    fireEvent.click(screen.getByText('Pick'));
    expect(picked.ids).toEqual([second]);
    // the skipped pause's timer must not move the second question on
    await advanceBy(5000);
    expect(id()).toBe(second);
  });

  it('a wrong answer stops: Continue shows, nothing moves, and the verses come with it', async () => {
    const fx = await fixture();
    const versesOf = vi.fn(async (_q: Explore.PlayQuestion) => [{ id: 1001001, text: 'In the beginning', ref: 'Genesis 1:1' }]);
    (fx.ctl as unknown as { versesOf: typeof versesOf }).versesOf = versesOf;
    const r = await open(fx);
    await toNonBlank(r);
    const first = id();
    await advanceBy(0);
    expect(versesOf).toHaveBeenCalledTimes(1);
    expect(versesOf.mock.calls[0]![0].id).toBe(first);
    fireEvent.click(screen.getByText('Answer wrong'));
    await advanceBy(5000);
    expect(id()).toBe(first);
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
    expect(screen.getByTestId('detail').textContent).toContain('Genesis 1:1: In the beginning');
  });

  it('asks for no verses on a blanks question (it shows its own verse)', async () => {
    const fx = await fixture();
    const versesOf = vi.fn(async (_q: Explore.PlayQuestion) => []);
    (fx.ctl as unknown as { versesOf: typeof versesOf }).versesOf = versesOf;
    const r = await open(fx);
    expect(r.current()!.form).toBe('blanks');
    await advanceBy(0);
    expect(versesOf).not.toHaveBeenCalled();
  });

  it('ignores a late result for an older question', async () => {
    const fx = await fixture();
    const waiting = new Map<string, (v: Array<{ id: number; text: string; ref: string }>) => void>();
    (fx.ctl as unknown as { versesOf: unknown }).versesOf = (q: Explore.PlayQuestion) => new Promise((res) => { waiting.set(q.id, res); });
    const r = await open(fx);
    await toNonBlank(r);
    const a = id()!;
    fireEvent.click(screen.getByText('Answer right'));
    await advanceBy(3100);
    await toNonBlank(r);
    const b = id()!;
    expect(b).not.toBe(a);
    fireEvent.click(screen.getByText('Answer wrong'));
    await act(async () => { waiting.get(a)!([{ id: 1, text: 'OLD', ref: 'X 1:1' }]); await Promise.resolve(); });
    expect(screen.queryByTestId('detail')).toBeNull();
    await act(async () => { waiting.get(b)!([{ id: 2, text: 'NEW', ref: 'Y 2:2' }]); await Promise.resolve(); });
    expect(screen.getByTestId('detail').textContent).toContain('NEW');
  });

  it('a question marked explain stops after a right answer', async () => {
    const fx = await fixture();
    const r = await open(fx);
    (r.current() as { explain?: boolean }).explain = true;
    const first = id();
    fireEvent.click(screen.getByText('Answer right'));
    await advanceBy(5000);
    expect(id()).toBe(first);
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
  });

  it('an answer that ended right after a miss (amber Correct) keeps Next and does not move on by itself', async () => {
    const fx = await fixture();
    await open(fx);
    const first = id();
    fireEvent.click(screen.getByText('Answer wrong'));
    await advanceBy(5000);
    expect(id()).toBe(first);
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
    expect(document.querySelector('.explore-step--bar')).toBeTruthy();
  });

  it('with reduced motion Continue shows and nothing moves by itself', async () => {
    setReducedMotion(true);
    const fx = await fixture();
    await open(fx);
    const first = id();
    fireEvent.click(screen.getByText('Answer right'));
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
    await advanceBy(5000);
    expect(id()).toBe(first);
  });

  it('leaving the step clears the timer: the run is not moved on afterwards', async () => {
    const fx = await fixture();
    const r = await open(fx);
    const first = r.current()!.id;
    fireEvent.click(screen.getByText('Answer right'));
    cleanup();
    await advanceBy(5000);
    expect(r.current()!.id).toBe(first);
    expect(vi.getTimerCount()).toBe(0);
  });
});

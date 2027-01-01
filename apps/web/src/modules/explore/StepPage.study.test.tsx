import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';
import type { Explore } from '@bible/core/browser';

vi.mock('react-i18next', async () => (await import('./StepTestKit')).i18nMock());
vi.mock('../../host/appHost', () => ({ appRegistry: { setBusy: vi.fn() }, backToStudy: vi.fn(async () => undefined) }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { navigateToPreview: vi.fn(async () => undefined) } }));
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
vi.mock('../../host/useIsMobile', () => ({ useIsMobile: () => true }));
vi.mock('./VersionPicker', () => ({ VersionPicker: () => <div data-testid="version-picker" /> }));
vi.mock('@bible/ui', async (orig) => {
  const actual = await orig<typeof import('@bible/ui')>();
  const Stub = ({ question, onAnswer }: { question: { id: string }; onAnswer: (a: { firstTry: boolean }) => void }): ComponentChildren => (
    <div data-testid="q" data-id={question.id}>
      <button type="button" onClick={() => onAnswer({ firstTry: true })}>Answer right</button>
    </div>
  );
  return { ...actual, ChoiceQuestion: Stub, StatementQuestion: Stub, MatchQuestion: Stub, TypedBlanksQuestion: Stub, SequenceQuestion: Stub, OddPlayQuestion: Stub, SlipsQuestion: Stub, TapBlanksQuestion: Stub };
});
import { B, fixture, makeNav } from './StepTestKit';
import { StepPage } from './StepPage';
import { setReducedMotion } from './motionKit';

beforeEach(() => setReducedMotion(true));
afterEach(() => { cleanup(); delete (window as unknown as { matchMedia?: unknown }).matchMedia; });

type Fx = Awaited<ReturnType<typeof fixture>>;
const show = (fx: Fx) => render(<StepPage ctl={fx.ctl} nav={makeNav()} badgeKey={B} sectionKey="a" stepKey="one" mode="play" />);
const spyAnswer = (fx: Fx): ReturnType<typeof vi.fn> => {
  const run = fx.runs[fx.runs.length - 1]!;
  const orig = run.answer.bind(run);
  const spy = vi.fn((a: Explore.PlayAnswer) => orig(a));
  run.answer = spy as unknown as typeof run.answer;
  return spy;
};

describe('the opening card', () => {
  it('shows the purpose, what to read with Read it here and Open in Bible, Start and a quiet "I know this part", before any question', async () => {
    const fx = await fixture();
    show(fx);
    expect(await screen.findByRole('button', { name: 'Start' })).toBeTruthy();
    expect(screen.getByText('Read this part closely.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Read it here' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open in Bible' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'I know this part' })).toBeTruthy();
    expect(screen.queryByTestId('q')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('opening the Study sheet from the card flags nothing', async () => {
    const fx = await fixture();
    show(fx);
    fireEvent.click(await screen.findByRole('button', { name: 'Read it here' }));
    expect(await screen.findByRole('tab', { name: 'Passage' })).toBeTruthy();
    expect(screen.queryByText('This question will come back once.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Passage' })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    const spy = spyAnswer(fx);
    fireEvent.click(await screen.findByText('Answer right'));
    expect(spy).toHaveBeenCalledWith({ firstTry: true });
  });
});

describe('Study over an open question', () => {
  it('keeps the question mounted, says it will come back, passes studied with the answer, and returns focus to Study', async () => {
    const fx = await fixture();
    show(fx);
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    const q = await screen.findByTestId('q');
    const spy = spyAnswer(fx);
    const studyBtn = screen.getAllByRole('button', { name: 'Study' })[0]!;
    fireEvent.click(studyBtn);
    expect(await screen.findByText('This question will come back once.')).toBeTruthy();
    expect(screen.getByTestId('q')).toBe(q); // the same node: nothing was rebuilt
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Passage' })).toBeNull());
    expect(screen.getByTestId('q')).toBe(q);
    await waitFor(() => expect(document.activeElement).toBe(studyBtn));
    fireEvent.click(screen.getByText('Answer right'));
    expect(spy).toHaveBeenCalledWith({ firstTry: true, studied: true });
  });

  it('a question answered first is not flagged when Study is opened afterwards', async () => {
    const fx = await fixture();
    show(fx);
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await screen.findByTestId('q');
    const spy = spyAnswer(fx);
    fireEvent.click(screen.getByText('Answer right'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Study' })[0]!);
    expect(await screen.findByRole('tab', { name: 'Passage' })).toBeTruthy();
    expect(screen.queryByText('This question will come back once.')).toBeNull();
    expect(spy).toHaveBeenCalledWith({ firstTry: true });
  });
});

import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';

vi.mock('react-i18next', async () => {
  const { englishT } = await import('./HomeTestT');
  const t = await englishT();
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }), initReactI18next: { type: '3rdParty', init: vi.fn() } };
});
vi.mock('../../stores/moduleStore', () => ({ moduleStore: { availableModules: [], subscribe: () => () => {} } }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { getActiveTab: () => ({ moduleAbbr: 'KJV' }), subscribe: () => () => {} } }));
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
const offer = vi.hoisted(() => ({ value: { available: false, signedIn: false } as { available: boolean; signedIn: boolean; open?: () => void } }));
vi.mock('./signIn', () => ({ useSignInOffer: () => offer.value }));
// One stand-in for every question form: the question components have their own tests. Two buttons answer it.
const policy = vi.hoisted(() => ({ asked: 0, wrong: ((_n: number) => false) as (n: number) => boolean }));
vi.mock('@bible/ui', async (orig) => {
  const actual = await orig<typeof import('@bible/ui')>();
  const Stub = ({ question, reference, onAnswer }: { question: { id: string }; reference?: string; onAnswer: (a: { firstTry: boolean }) => void }): ComponentChildren => {
    const n = policy.asked;
    return (
      <div data-testid="q" data-id={question.id}>
        <button type="button" onClick={() => { policy.asked++; onAnswer({ firstTry: !policy.wrong(n) }); }}>Answer</button>
        {reference && <p data-testid="ref">{reference}</p>}
      </div>
    );
  };
  return { ...actual, ChoiceQuestion: Stub, StatementQuestion: Stub, MatchQuestion: Stub, TypedBlanksQuestion: Stub, SequenceQuestion: Stub, OddPlayQuestion: Stub };
});

import { Explore } from '@bible/core/browser';
import { harness, playOut, playSection } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';
import type { Harness } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';
import { DueReviewsPage } from './DueReviewsPage';
import { SectionReviewPage } from './SectionReviewPage';
import { StagePage } from './StagePage';
import { TestingBar } from './TestingBar';
import { TestingPage } from './TestingPage';
import { routeTo } from './routes';
import { reduceMotionForTests } from './motionKit';

// The fixture's days follow UTC, so the day words in the sentences must too.
beforeAll(() => { process.env.TZ = 'UTC'; });
afterEach(() => { cleanup(); policy.asked = 0; policy.wrong = () => false; offer.value = { available: false, signedIn: false }; });
const KEY = 'kth.test';
const nav = () => ({ go: vi.fn(), replace: vi.fn(), back: vi.fn() });
const btn = (name: string | RegExp) => screen.getByRole('button', { name });

/** Answer questions (through the stand-in) until the page stops asking; the break between blocks is taken. */
async function drain(o: { stopAfter?: number } = {}): Promise<number> {
  let n = 0;
  for (;;) {
    if (o.stopAfter !== undefined && n >= o.stopAfter) return n;
    let b: HTMLElement;
    try { b = await waitFor(() => screen.getByRole('button', { name: /^(Answer|Keep going)$/ }), { timeout: 2000 }); } catch { return n; }
    if (b.textContent === 'Keep going') { fireEvent.click(b); continue; }
    fireEvent.click(b);
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    n++;
  }
}

async function twoSections(h: Harness) { await playSection(h.ctl, KEY, 'a'); await playSection(h.ctl, KEY, 'b'); }
async function reviewsDone(h: Harness, n = 1) {
  for (let i = 0; i < n; i++) for (const s of ['a', 'b']) { const r = await h.ctl.openSectionReview(KEY, s); await playOut(r); await r.finish(); }
}
async function readyForStage1(): Promise<Harness> {
  const h = await harness();
  await twoSections(h);
  h.clock.plusDays(1);
  await reviewsDone(h);
  return h;
}
async function playStageApi(ctl: Explore.ExploreController, level: number, stage: number) {
  const run = await ctl.openStage(KEY, level, stage);
  await playOut(run);
  return run.finish();
}

reduceMotionForTests();
describe('SectionReviewPage', () => {
  it('asks the questions with a reference after each answer, then says Review done and when the next one is due', async () => {
    const h = await harness();
    await twoSections(h);
    h.clock.plusDays(1);
    const n = nav();
    render(<SectionReviewPage ctl={h.ctl} nav={n} badgeKey={KEY} sectionKey="a" />);
    expect(await screen.findByText(/about 5 minutes/)).toBeTruthy();
    expect(screen.queryByText(/Suggested reading/)).toBeNull();
    expect(screen.queryByRole('button', { name: /About/ })).toBeNull();
    policy.wrong = (i) => i === 0; // the first answer misses: the question comes back at the end
    fireEvent.click(await screen.findByRole('button', { name: 'Answer' }));
    expect((await screen.findByTestId('ref')).textContent).toMatch(/B1 1:/);
    fireEvent.click(btn('Next'));
    const total = 13; // 12 questions and one return
    await drain({ stopAfter: total - 1 });
    expect(await screen.findByRole('heading', { name: 'Review done' })).toBeTruthy();
    expect(screen.getByText('11 of 12 right on the first try.')).toBeTruthy();
    expect(screen.getByText(/^Next review (on \w+day|tomorrow|on \w+ \d+)\.$/)).toBeTruthy();
    fireEvent.click(btn(/^Back to /));
    expect(n.go).toHaveBeenCalledWith(routeTo.badge(KEY));
    expect(h.ctl.progress.reviews.size).toBe(1);
  });

  it('says when the next review is, when the one asked for is not due', async () => {
    const h = await harness();
    await twoSections(h);
    render(<SectionReviewPage ctl={h.ctl} nav={nav()} badgeKey={KEY} sectionKey="a" />);
    expect(await screen.findByText('Next review tomorrow.')).toBeTruthy();
  });

  it('shows the not found page for an unknown section', async () => {
    const h = await harness();
    render(<SectionReviewPage ctl={h.ctl} nav={nav()} badgeKey={KEY} sectionKey="zzz" />);
    expect(screen.getByText('This badge was not found.')).toBeTruthy();
  });
});

describe('DueReviewsPage', () => {
  it('runs every ready review as one sitting with a quiet separator and an end screen', async () => {
    const h = await harness();
    await twoSections(h);
    h.clock.plusDays(1);
    const n = nav();
    render(<DueReviewsPage ctl={h.ctl} nav={n} />);
    expect(screen.getByText('2 short reviews, about 10 minutes.')).toBeTruthy();
    fireEvent.click(btn('Start'));
    await drain({ stopAfter: 12 });
    // The separator names the next review; nothing else is said.
    expect(await screen.findByRole('heading', { name: 'Review 2 of 2 is next' })).toBeTruthy();
    fireEvent.click(btn('Continue'));
    await drain();
    expect(await screen.findByRole('heading', { name: 'Reviews done' })).toBeTruthy();
    expect(screen.getByText('2 reviews finished.')).toBeTruthy();
    expect(h.ctl.dueReviews()).toHaveLength(0);
    fireEvent.click(btn('Back to Explore'));
    expect(n.go).toHaveBeenCalledWith(routeTo.home());
  });

  it('says so when nothing is ready', async () => {
    const h = await harness();
    render(<DueReviewsPage ctl={h.ctl} nav={nav()} />);
    expect(screen.getByText('No reviews are ready.')).toBeTruthy();
  });
});

describe('StagePage', () => {
  it('runs in blocks of 12, can be left between blocks, and carries on from where it stopped', async () => {
    const h = await readyForStage1();
    const n = nav();
    const first = render(<StagePage ctl={h.ctl} nav={n} badgeKey={KEY} level={1} stage={1} practise={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    expect(screen.getAllByText('You can stop after any part and carry on later.').length).toBeGreaterThan(0);
    expect(await screen.findByText(/^Part 1 of \d+, question 1 of 12$/)).toBeTruthy();
    await drain({ stopAfter: 12 });
    expect(await screen.findByRole('heading', { name: 'Part 1 done' })).toBeTruthy();
    fireEvent.click(btn('Stop for now'));
    await waitFor(() => expect(n.go).toHaveBeenCalledWith(routeTo.badge(KEY)));
    first.unmount();
    // Back later, on another device.
    const ctl2 = await h.another();
    render(<StagePage ctl={ctl2} nav={nav()} badgeKey={KEY} level={1} stage={1} practise={false} />);
    expect(await screen.findByText(/^You were in part 2 of \d+\. Carry on where you left off\.$/)).toBeTruthy();
    fireEvent.click(btn('Carry on'));
    expect(await screen.findByText(/^Part 2 of \d+, question 1 of 12$/)).toBeTruthy();
  });

  it('passed, not the last part: says what comes next in plain words', async () => {
    const h = await readyForStage1();
    render(<StagePage ctl={h.ctl} nav={nav()} badgeKey={KEY} level={1} stage={1} practise={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await drain();
    expect(await screen.findByRole('heading', { name: 'Part 1 done' })).toBeTruthy();
    expect(screen.getByText(/right on the first try \(100%\)\.$/)).toBeTruthy();
    expect(screen.getByText(/^Next review (on \w+day|tomorrow|on \w+ \d+)\.$/)).toBeTruthy();
    expect(h.ctl.progress.stages.size).toBe(1);
  });

  it('passed, with the next part waiting: names the day it opens', async () => {
    const h = await harness();
    await twoSections(h);
    h.clock.plusDays(1);
    await reviewsDone(h);
    h.clock.plusDays(2);
    await reviewsDone(h);
    render(<StagePage ctl={h.ctl} nav={nav()} badgeKey={KEY} level={1} stage={1} practise={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await drain();
    expect(await screen.findByText('Part 1 done. Part 2 opens on Saturday. A little time between them helps it stay.')).toBeTruthy();
  });

  it('not passed: names the parts to go over, offers Practise now, and a practice run stores nothing', async () => {
    const h = await readyForStage1();
    const n = nav();
    policy.wrong = () => true;
    const view = render(<StagePage ctl={h.ctl} nav={n} badgeKey={KEY} level={1} stage={1} practise={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await drain();
    expect(await screen.findByRole('heading', { name: 'Not through yet' })).toBeTruthy();
    expect(screen.getByText(/^0 of \d+ right on the first try \(0%\)\.$/)).toBeTruthy();
    expect(screen.getByText(/^Most of it is there\. 2 parts to go over again: .+ The questions on them open tomorrow\.$/)).toBeTruthy();
    expect(screen.getByText('A practice run stores nothing.')).toBeTruthy();
    fireEvent.click(btn('Practise now'));
    expect(n.replace).toHaveBeenCalledWith(routeTo.stage(KEY, 1, 1, true));
    view.unmount();
    // The practice route: opens (the weak parts wait until tomorrow) and stores nothing.
    const tries = JSON.stringify([...h.ctl.progress.tries]);
    policy.wrong = () => false;
    render(<StagePage ctl={h.ctl} nav={n} badgeKey={KEY} level={1} stage={1} practise />);
    expect(await screen.findByText('A practice run stores nothing.')).toBeTruthy();
    fireEvent.click(btn('Start'));
    await drain();
    expect(await screen.findByRole('heading', { name: 'Practice done' })).toBeTruthy();
    expect(JSON.stringify([...h.ctl.progress.tries])).toBe(tries);
    expect(h.ctl.progress.stages.size).toBe(0);
    fireEvent.click(btn('Practice again'));
    expect(await screen.findByText('A practice run stores nothing.')).toBeTruthy();
  });

  it('says why a part is not open, with a way back', async () => {
    const h = await harness();
    await twoSections(h);
    const n = nav();
    render(<StagePage ctl={h.ctl} nav={n} badgeKey={KEY} level={1} stage={1} practise={false} />);
    expect(await screen.findByText('The badge review opens when the section reviews are done.')).toBeTruthy();
    fireEvent.click(btn(/^Back to /));
    expect(n.go).toHaveBeenCalledWith(routeTo.badge(KEY));
  });

  it('the last part shows the award screen with the facts', async () => {
    const h = await harness();
    expect(await h.ctl.enableTesting('open-sesame')).toBe(true);
    await twoSections(h);
    await reviewsDone(h, 3);
    await playStageApi(h.ctl, 1, 1);
    await playStageApi(h.ctl, 1, 2);
    const n = nav();
    render(<StagePage ctl={h.ctl} nav={n} badgeKey={KEY} level={1} stage={3} practise={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await drain();
    expect(await screen.findByRole('heading', { name: 'Patch earned' })).toBeTruthy();
    expect(screen.getByText('3 review parts passed')).toBeTruthy();
    expect(h.ctl.progress.awards.size).toBe(1);
    fireEvent.click(btn('See badges'));
    expect(n.go).toHaveBeenCalledWith(routeTo.home());
  });
});

describe('TestingPage and TestingBar', () => {
  it('a wrong key shows the normal not found page and turns nothing on', async () => {
    const h = await harness();
    const n = nav();
    render(<TestingPage ctl={h.ctl} nav={n} keyText="wrong" />);
    expect(await screen.findByText('This badge was not found.')).toBeTruthy();
    expect(screen.queryByText(/esting/)).toBeNull();
    expect(h.ctl.testing).toBe(false);
    expect(n.replace).not.toHaveBeenCalled();
  });

  it('the right key turns the switch on once, says so, and goes home', async () => {
    const h = await harness();
    const n = nav();
    const spy = vi.spyOn(h.ctl, 'enableTesting');
    render(<TestingPage ctl={h.ctl} nav={n} keyText="open-sesame" />);
    expect(await screen.findByText('Testing is on.')).toBeTruthy();
    await waitFor(() => expect(n.replace).toHaveBeenCalledWith(routeTo.home()), { timeout: 3000 });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(h.ctl.testing).toBe(true);
  });

  it('with the switch off, test rows left behind can still be deleted from the home page', async () => {
    const h = await harness();
    await h.ctl.enableTesting('open-sesame');
    await playSection(h.ctl, KEY, 'a');
    await h.ctl.disableTesting();
    // Test rows are not real progress.
    expect(h.ctl.progress.sections.size).toBe(0);
    const elsewhere = render(<TestingBar ctl={h.ctl} nav={nav()} />);
    expect(elsewhere.container.textContent).toBe('');
    elsewhere.unmount();
    render(<TestingBar ctl={h.ctl} nav={nav()} showLeftover />);
    await waitFor(() => expect(btn('Delete test progress')).toBeTruthy());
    expect(screen.queryByText('Turn off')).toBeNull();
    fireEvent.click(btn('Delete test progress'));
    fireEvent.click(btn('Delete'));
    await waitFor(() => expect(screen.getByText(/test rows? deleted\./)).toBeTruthy());
    expect(await h.ctl.hasTestProgress()).toBe(false);
  });

  it('the bar shows only while testing is on; Turn off works; Delete asks first and removes test rows', async () => {
    const h = await harness();
    const view = render(<TestingBar ctl={h.ctl} nav={nav()} />);
    expect(view.container.textContent).toBe('');
    await h.ctl.enableTesting('open-sesame');
    await playSection(h.ctl, KEY, 'a');
    expect(h.ctl.progress.sections.size).toBe(1);
    await waitFor(() => expect(screen.getByText('Testing: waits are off')).toBeTruthy());
    fireEvent.click(btn('Delete test progress'));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(h.ctl.progress.sections.size).toBe(1);
    fireEvent.click(btn('Keep it'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(h.ctl.progress.sections.size).toBe(1);
    fireEvent.click(btn('Delete test progress'));
    fireEvent.click(btn('Delete'));
    await waitFor(() => expect(screen.getByText(/test rows? deleted\./)).toBeTruthy());
    expect(h.ctl.progress.sections.size).toBe(0);
    fireEvent.click(btn('Turn off'));
    await waitFor(() => expect(screen.queryByText('Testing: waits are off')).toBeNull());
    expect(h.ctl.testing).toBe(false);
  });
});

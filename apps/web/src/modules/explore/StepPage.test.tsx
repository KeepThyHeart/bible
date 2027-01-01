import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/preact';
import { Explore } from '@bible/core/browser';
import { playOut, playSection } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';
import { stepSectionContent } from '../../../../../packages/core/src/Explore/__tests__/helpers';

vi.mock('react-i18next', async () => (await import('./StepTestKit')).i18nMock());
vi.mock('../../host/appHost', () => ({ appRegistry: { setBusy: vi.fn() }, backToStudy: vi.fn(async () => undefined) }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { navigateToPreview: vi.fn(async () => undefined) } }));
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
vi.mock('./VersionPicker', () => ({ VersionPicker: () => <div data-testid="version-picker" /> }));
import { B, Flow, answerCurrent, autoStart, fixture, makeNav } from './StepTestKit';
import { routeTo } from './routes';
import { SectionPage } from './SectionPage';
import { StepPage } from './StepPage';
import { reduceMotionForTests } from './motionKit';

afterEach(cleanup);

type Fx = Awaited<ReturnType<typeof fixture>>;
const view = (fx: Fx, nav: ReturnType<typeof makeNav>, step = 'one', mode: 'play' | 'replay' | 'testout' = 'play', section = 'a', start = true) => {
  const out = render(<Flow ctl={fx.ctl} nav={nav} first={routeTo.step(B, section, step, mode)} StepPage={StepPage} SectionPage={SectionPage} />);
  if (start) autoStart();
  return out;
};

/** Play every question until the end screen; `wrongFirst` questions are answered wrongly, and `stubborn` questions wrongly once (they come back). */
async function playThrough(fx: Fx, o: { wrongFirst?: number; stubborn?: number } = {}): Promise<{ asked: number }> {
  let asked = 0;
  const stubborn = new Set<string>();
  const missed = new Set<string>();
  for (let guard = 0; guard < 80; guard++) {
    await waitFor(() => expect(fx.runs.length).toBeGreaterThan(0));
    const run = fx.runs[fx.runs.length - 1]!;
    const q = await waitFor(() => {
      const cur = run.current();
      if (!cur) throw new Error('no question');
      return cur;
    }).catch(() => null);
    if (!q) break;
    await waitFor(() => expect(document.querySelector('.explore-player')).toBeTruthy());
    if (stubborn.size < (o.stubborn ?? 0) && !stubborn.has(q.id)) stubborn.add(q.id);
    const wrong = asked < (o.wrongFirst ?? 0) || (stubborn.has(q.id) && !missed.has(q.id));
    if (wrong) missed.add(q.id);
    await answerCurrent(q, wrong);
    asked++;
    const next = await screen.findByRole('button', { name: 'Next' });
    await waitFor(() => expect(document.activeElement).toBe(next));
    fireEvent.click(next);
  }
  return { asked };
}

reduceMotionForTests();
describe('StepPage', () => {
  it('plays a whole step with the keyboard to the end screen: Perfect, best score, Next step', async () => {
    const fx = await fixture();
    const nav = makeNav();
    view(fx, nav);
    expect(await screen.findByText(/^1 of \d+$/)).toBeTruthy();
    expect(document.querySelector('[role="progressbar"]')).toBeTruthy();
    const { asked } = await playThrough(fx);
    expect(asked).toBeGreaterThanOrEqual(6);
    await waitFor(() => expect(document.querySelector('.explore-end__result')?.textContent).toMatch(/right on the first try · 100%/));
    expect(document.querySelector('.explore-perfect__word')?.textContent).toBe('Perfect');
    expect(screen.getByText('Best: 100%')).toBeTruthy();
    expect(fx.ctl.progress.steps.has(Explore.stepKey(B, 'a', 'one'))).toBe(true);
    // The result stands on top of the section page, with the steps below it, and has the focus.
    expect(nav.go).toHaveBeenLastCalledWith(routeTo.section(B, 'a'));
    await waitFor(() => expect(document.querySelectorAll('.explore-steprow').length).toBeGreaterThan(2));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Step done' }));
    // One way on, not two: the bar at the bottom is away while the message has the button.
    expect(document.querySelector('[data-fk="continue"]')).toBeNull();
    fireEvent.click(document.querySelector('[data-fk="next-step"]')!);
    expect(nav.go).toHaveBeenLastCalledWith(routeTo.step(B, 'a', 'two'));
  });

  it('the message goes with the page: opened again, the section has its Continue bar and no message', async () => {
    const fx = await fixture(), nav = makeNav();
    const first = view(fx, nav);
    await playThrough(fx);
    fireEvent.click(await screen.findByRole('button', { name: 'Play again' }));
    expect(nav.go).toHaveBeenLastCalledWith(routeTo.step(B, 'a', 'one', 'replay'));
    first.unmount();
    render(<SectionPage ctl={fx.ctl} nav={nav} badgeKey={B} sectionKey="a" />);
    await waitFor(() => expect(document.querySelector('[data-fk="continue"]')).toBeTruthy());
    expect(document.querySelector('[data-step-end]')).toBeNull();
  });

  it('leaving while the result is saved: the page gone to stays', async () => {
    const fx = await fixture(), nav = makeNav();
    const open = fx.ctl.openStep;
    let release = () => {};
    fx.ctl.openStep = async (...a) => { const run = await open(...a); const fin = run.finish.bind(run); run.finish = async () => { await new Promise<void>((ok) => { release = ok; }); return fin(); }; return run; };
    const out = view(fx, nav);
    await playThrough(fx);
    out.unmount();
    nav.go.mockClear();
    release();
    await waitFor(() => expect(fx.ctl.progress.steps.has(Explore.stepKey(B, 'a', 'one'))).toBe(true));
    expect(nav.go).not.toHaveBeenCalled();
  });

  it('a missed question comes back; a low score is a number, not Perfect', async () => {
    const fx = await fixture();
    view(fx, makeNav());
    const { asked } = await playThrough(fx, { stubborn: 5 });
    expect(asked).toBeGreaterThan(fx.runs[0]!.counter().total);
    const result = await waitFor(() => { const e = document.querySelector('.explore-end__result'); if (!e) throw new Error('no result'); return e; });
    expect(result.textContent).toMatch(/right on the first try · \d+%/);
    expect(result.textContent).not.toMatch(/100%/);
    expect(document.querySelector('.explore-perfect')).toBeNull();
    expect(screen.getByRole('button', { name: 'Play again' })).toBeTruthy();
  });

  it('after the last step of the section: Section done and the review date in plain words', async () => {
    const fx = await fixture();
    for (const k of ['one', 'two']) { const r = await fx.ctl.openStep(B, 'a', k); await playOut(r); await r.finish(); }
    const nav = makeNav();
    fx.runs.length = 0;
    view(fx, nav, 'check');
    await playThrough(fx);
    expect(await screen.findByText('Section done')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText(/Next review/)).toHaveLength(1));
    expect(document.querySelector('[data-fk="to-badge"]')).toBeTruthy();
  });

  it('replay: free practice note, plays again, the page offers the section afterwards', async () => {
    const fx = await fixture();
    const r = await fx.ctl.openStep(B, 'a', 'one'); await playOut(r); await r.finish();
    fx.runs.length = 0;
    const nav = makeNav();
    view(fx, nav, 'one', 'replay');
    expect(await screen.findByText('Playing again: your best score stays unless you beat it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I know this part' })).toBeNull();
    await playThrough(fx);
    expect(await screen.findByText('Played again')).toBeTruthy();
    expect(fx.ctl.progress.steps.has(Explore.stepKey(B, 'a', 'one'))).toBe(true);
  });

  it('a finished step opens on the card with its best score; Play again goes to the replay route', async () => {
    const fx = await fixture();
    const r = await fx.ctl.openStep(B, 'a', 'one'); await playOut(r); await r.finish();
    const nav = makeNav();
    view(fx, nav, 'one', 'play', 'a', false);
    expect(await screen.findByText(/^Best score: \d+%$/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    expect(nav.replace).toHaveBeenCalledWith(routeTo.step(B, 'a', 'one', 'replay'));
  });

  it('"I know this part" is on the first question of a normal run only, and opens the test-out route', async () => {
    const fx = await fixture();
    const nav = makeNav();
    view(fx, nav, 'one', 'play', 'a', false);
    const know = await screen.findByRole('button', { name: 'I know this part' });
    fireEvent.click(know);
    expect(nav.replace).toHaveBeenCalledWith(routeTo.step(B, 'a', 'one', 'testout'));
  });

  it('the section check has no "I know this part"', async () => {
    const fx = await fixture();
    for (const k of ['one', 'two']) { const r = await fx.ctl.openStep(B, 'a', k); await playOut(r); await r.finish(); }
    view(fx, makeNav(), 'check', 'play', 'a', false);
    await screen.findByRole('button', { name: 'Start' });
    expect(screen.queryByRole('button', { name: 'I know this part' })).toBeNull();
  });

  it('test-out that fails says "Go through it" and starts the normal step', async () => {
    const fx = await fixture();
    const nav = makeNav();
    view(fx, nav, 'one', 'testout');
    if (screen.queryByText(/used for today/)) throw new Error('test-out was refused');
    expect(await screen.findByText('Eight questions. Seven right on the first try finishes this step.')).toBeTruthy();
    await playThrough(fx, { wrongFirst: 99 });
    expect(await screen.findByText("Go through it")).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Start the step' }));
    expect(nav.go).toHaveBeenLastCalledWith(routeTo.step(B, 'a', 'one'));
    expect(fx.ctl.progress.steps.has(Explore.stepKey(B, 'a', 'one'))).toBe(false);
  });

  it('test-out that passes finishes the step', async () => {
    const fx = await fixture();
    view(fx, makeNav(), 'one', 'testout');
    await playThrough(fx);
    expect(await screen.findByText('You know this part')).toBeTruthy();
    expect(fx.ctl.progress.steps.has(Explore.stepKey(B, 'a', 'one'))).toBe(true);
  });

  it('leaving in the middle is safe: the run resumes at the next question', async () => {
    const fx = await fixture();
    const nav = makeNav();
    const first = view(fx, nav);
    await screen.findByText(/^1 of \d+$/);
    for (let i = 0; i < 3; i++) {
      const q = fx.runs[0]!.current()!;
      await answerCurrent(q);
      const next = await screen.findByRole('button', { name: 'Next' });
      fireEvent.click(next);
      await screen.findByText(new RegExp(`^${i + 2} of \\d+$`));
    }
    await fx.runs[0]!.settled();
    fireEvent.click(document.querySelectorAll('.explore-crumbs__link')[2]!);
    expect(nav.go).toHaveBeenCalledWith(routeTo.section(B, 'a'));
    first.unmount();
    const again = view(fx, nav);
    expect(await screen.findByText(/^4 of \d+$/)).toBeTruthy();
    expect(fx.runs[fx.runs.length - 1]!.resumed).toBe(true);
    again.unmount();
  });

  it('the check is held back: the waiting sentence and a way back', async () => {
    const fx = await fixture();
    await playSection(fx.ctl, B, 'a');
    await playSection(fx.ctl, B, 'b');
    for (const k of ['one', 'two']) { const r = await fx.ctl.openStep(B, 'c', k); await playOut(r); await r.finish(); }
    const nav = makeNav();
    view(fx, nav, 'check', 'play', 'c');
    expect(await screen.findByText(/Two sections finished today/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    fireEvent.click(document.querySelectorAll('.explore-crumbs__link')[2]!);
    expect(nav.go).toHaveBeenCalledWith(routeTo.section(B, 'c'));
  });

  it('the check before the other steps says it opens after them', async () => {
    const fx = await fixture();
    view(fx, makeNav(), 'check');
    expect(await screen.findByText('The Review opens after the other steps.')).toBeTruthy();
  });

  it('a step this language cannot play finishes quietly and moves on', async () => {
    const fx = await fixture();
    const fake = {
      skipped: true, finished: true, testOutFailed: false, counter: () => ({ position: 1, total: 1, done: 0 }),
      finish: async () => ({ mode: 'normal', skipped: true, passed: true, right: 0, asked: 0, score: 0, perfect: false, best: undefined, raised: false, newStep: false, sectionDone: false }),
    } as unknown as Explore.StepRun;
    fx.ctl.openStep = async () => fake;
    const nav = makeNav();
    view(fx, nav, 'one');
    await waitFor(() => expect(nav.replace).toHaveBeenCalled());
    expect(nav.replace.mock.calls[0]![0]).toBe(routeTo.section(B, 'a'));
  });

  it('a load error offers Try again', async () => {
    let fail = true;
    const fx = await fixture({ content: (b, s) => { if (fail) throw new Error('offline'); return stepSectionContent(b, s); } });
    view(fx, makeNav());
    expect(await screen.findByText(/could not be loaded/)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/^1 of \d+$/)).toBeTruthy();
  });

  it('prints the verses a question shows, read only, and survives a question without words', async () => {
    const fx = await fixture();
    const q1: Explore.PlayQuestion = { form: 'choice', id: 'x1', kind: 'choice', tier: 1, verses: [{ start: 1001002, end: 1001003 }], ask: 'Who was there?', choices: ['A', 'B'], correct: 0, show: [{ id: 1001002, text: 'Invented verse words here' }] };
    const q2: Explore.PlayQuestion = { form: 'statement', id: 'x2', kind: 'truefalse', tier: 1, verses: [], say: '', answer: true };
    let i = 0;
    const qs = [q1, q2];
    const fake = {
      section: 'a', step: 'one', mode: 'normal', seed: 3, resumed: false, skipped: false, phase: 'main', get finished() { return i >= qs.length; },
      current: () => qs[i] ?? null, info: () => ({ own: true, returning: false, carry: false }), counter: () => ({ position: i + 1, total: 2 }),
      answer: vi.fn(() => ({ right: true, returnsLater: false })), next: () => { i++; return qs[i] ?? null; }, settled: async () => undefined,
      finish: async () => ({ mode: 'normal', skipped: false, passed: true, right: 1, asked: 2, score: 50, perfect: false, best: 50, raised: true, newStep: true, sectionDone: false }),
    } as unknown as Explore.StepRun;
    fx.ctl.openStep = async () => fake;
    view(fx, makeNav());
    expect(await screen.findByText('Invented verse words here')).toBeTruthy();
    await answerCurrent(q1, true);
    expect(await screen.findByText('B1 1:2-3')).toBeTruthy(); // the reference after a wrong answer
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText('This question could not be shown.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip this question' }));
    await waitFor(() => expect(document.querySelector('.explore-end__result')?.textContent).toMatch(/1 of 2 right on the first try · 50%/));
  });

  it('renders right to left without sideways overflow classes', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    try {
      const fx = await fixture();
      view(fx, makeNav());
      await screen.findByText(/^1 of \d+$/);
      expect(document.querySelector('.explore-stephead')).toBeTruthy();
      expect(document.querySelectorAll('[style*="width"]:not([style*="inline-size"])').length).toBe(0);
    } finally { document.documentElement.removeAttribute('dir'); }
  });

  it('the stylesheets use logical properties and no fixed widths', () => {
    for (const f of ['step.scss', 'section.scss']) {
      const css = readFileSync(join(__dirname, f), 'utf8').replace(/\/\/.*$/gm, '');
      expect(css).not.toMatch(/(?<![\w-])(width|height|left|right|margin-left|margin-right|padding-left|padding-right|border-left|border-right)\s*:/);
    }
  });

  it('a step that does not exist is not found', () => {
    const fx = { ctl: { badge: () => undefined, subscribe: () => () => undefined, getVersion: () => 0 } } as unknown as Fx;
    render(<StepPage ctl={fx.ctl} nav={makeNav()} badgeKey="zzz" sectionKey="a" stepKey="one" mode="play" />);
    expect(screen.getByText('This section was not found.')).toBeTruthy();
  });
});


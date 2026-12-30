/** Round 3: the step page's way around (breadcrumb, Previous / Next step), resume with Start over, and a steady bar. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/preact';
import { playOut } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';

vi.mock('react-i18next', async () => (await import('./StepTestKit')).i18nMock());
vi.mock('../../host/appHost', () => ({ appRegistry: { setBusy: vi.fn() }, backToStudy: vi.fn(async () => undefined) }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { navigateToPreview: vi.fn(async () => undefined) } }));
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
vi.mock('./VersionPicker', () => ({ VersionPicker: () => <div data-testid="version-picker" /> }));
import { B, answerCurrent, fixture, makeNav } from './StepTestKit';
import { routeTo } from './routes';
import { StepPage } from './StepPage';
import { reduceMotionForTests } from './motionKit';

afterEach(cleanup);
type Fx = Awaited<ReturnType<typeof fixture>>;
const view = (fx: Fx, nav: ReturnType<typeof makeNav>, step = 'one') =>
  render(<StepPage ctl={fx.ctl} nav={nav} badgeKey={B} sectionKey="a" stepKey={step} mode="play" />);
const fk = (k: string) => document.querySelector<HTMLButtonElement>(`[data-fk="${k}"]`)!;

reduceMotionForTests();
describe('StepPage navigation', () => {
  it('reaches the badge and the section in one tap, and moves to the previous or next step in place', async () => {
    const fx = await fixture();
    const nav = makeNav();
    view(fx, nav, 'two');
    await screen.findByText(/^1 of \d+$/);
    expect(screen.getByText('Step 2 of 3')).toBeTruthy();
    fireEvent.click(fk('step-badge'));
    expect(nav.go).toHaveBeenCalledWith(routeTo.badge(B));
    fireEvent.click(fk('step-section'));
    expect(nav.go).toHaveBeenCalledWith(routeTo.section(B, 'a'));
    fireEvent.click(screen.getByRole('button', { name: /Previous step/ }));
    expect(nav.replace).toHaveBeenCalledWith(routeTo.step(B, 'a', 'one'));
    fireEvent.click(screen.getByRole('button', { name: /Next step/ }));
    expect(nav.replace).toHaveBeenCalledWith(routeTo.step(B, 'a', 'check'));
  });

  it('the first step has no Previous step', async () => {
    const fx = await fixture();
    view(fx, makeNav(), 'one');
    await screen.findByText(/^1 of \d+$/);
    expect(fk('prev-step').disabled).toBe(true);
    expect(fk('next-step').disabled).toBe(false);
  });

  it('opens a step left part-way where it was, and Start over begins a fresh run', async () => {
    const fx = await fixture();
    const left = await fx.ctl.openStep(B, 'a', 'one');
    for (let i = 0; i < 3; i++) { left.answer({ firstTry: i !== 1 }); left.next(); }
    await left.settled();
    const total = left.counter().total;
    view(fx, makeNav(), 'one');
    expect(await screen.findByText('Picked up where you left off.')).toBeTruthy();
    expect(screen.getByText(`4 of ${total}`)).toBeTruthy();
    fireEvent.click(fk('start-over'));
    await waitFor(() => expect(screen.getByText(`1 of ${total}`)).toBeTruthy());
    expect(fx.runs[fx.runs.length - 1]!.resumed).toBe(false);
    expect(screen.queryByText('Picked up where you left off.')).toBeNull();
    expect(await fx.ctl.stepPlaces(B, 'a')).toEqual([]);
  });

  it('the shown total never changes and the bar never goes back, with carry-ins and misses', async () => {
    const fx = await fixture();
    // Misses in step one: step two gets carry-ins.
    const one = await fx.ctl.openStep(B, 'a', 'one');
    let k = 0;
    await playOut(one, { wrongWhen: () => k++ < 4 });
    await one.finish();
    view(fx, makeNav(), 'two');
    const first = await screen.findByText(/^1 of \d+$/);
    const total = first.textContent!.split(' of ')[1];
    let last = -1;
    for (let guard = 0, n = 0; guard < 80; guard++) {
      const run = fx.runs[fx.runs.length - 1]!;
      const q = run.current();
      if (!q || !document.querySelector('.explore-player')) break;
      expect(document.querySelector('.explore-step__count')!.textContent!.split(' of ')[1]).toBe(total);
      const now = Number(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow'));
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
      await answerCurrent(q, n++ % 3 === 0 && !run.info()!.returning);
      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    }
    expect(Number(total)).toBe(fx.runs[fx.runs.length - 1]!.counter().total);
  });
});

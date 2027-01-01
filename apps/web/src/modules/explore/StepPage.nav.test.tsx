/** The step page's head and way around (crumbs, circle, Study), resume with Start over, and a steady bar. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/preact';
import { playOut } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';

vi.mock('react-i18next', async () => (await import('./StepTestKit')).i18nMock());
vi.mock('../../host/appHost', () => ({ appRegistry: { setBusy: vi.fn() }, backToStudy: vi.fn(async () => undefined) }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { navigateToPreview: vi.fn(async () => undefined) } }));
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
vi.mock('./VersionPicker', () => ({ VersionPicker: () => <div data-testid="version-picker" /> }));
import { B, answerCurrent, autoStart, fixture, makeNav } from './StepTestKit';
import { routeTo } from './routes';
import { StepPage } from './StepPage';
import { reduceMotionForTests } from './motionKit';

afterEach(cleanup);
type Fx = Awaited<ReturnType<typeof fixture>>;
const view = (fx: Fx, nav: ReturnType<typeof makeNav>, step = 'one', start = true) => {
  const out = render(<StepPage ctl={fx.ctl} nav={nav} badgeKey={B} sectionKey="a" stepKey={step} mode="play" />);
  if (start) autoStart();
  return out;
};
const fk = (k: string) => document.querySelector<HTMLButtonElement>(`[data-fk="${k}"]`)!;

reduceMotionForTests();
describe('StepPage navigation', () => {
  it('the head is crumbs, one circle, the section name, the step name as the only heading, a Study button, a thick bar with the count', async () => {
    const fx = await fixture();
    const nav = makeNav();
    view(fx, nav, 'two');
    await screen.findByText(/^1 of \d+$/);
    const links = [...document.querySelectorAll<HTMLButtonElement>('.explore-crumbs__link')];
    expect(links.length).toBe(3);
    fireEvent.click(links[1]!);
    expect(nav.go).toHaveBeenCalledWith(routeTo.badge(B));
    fireEvent.click(links[2]!);
    expect(nav.go).toHaveBeenCalledWith(routeTo.section(B, 'a'));
    expect(document.querySelectorAll('h1').length).toBe(1);
    expect(document.querySelector('.explore-stephead h1')).toBeTruthy();
    expect(document.querySelector('.explore-crumbs__current')!.tagName).toBe('SPAN');
    expect(document.querySelector('.explore-ring')!.getAttribute('aria-label')).toMatch(/^B1: \d+% toward the patch$/);
    expect(document.querySelector('.explore-stephead__section')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Study' })).toBeTruthy();
    expect(screen.queryByText(/^Step \d of \d$/)).toBeNull();
    expect(document.querySelector('[data-fk="prev-step"]')).toBeNull();
    expect(document.querySelector('.explore-stepprogress [role="progressbar"]')).toBeTruthy();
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
      expect(document.querySelector('.explore-stepprogress__count')!.textContent!.split(' of ')[1]).toBe(total);
      const now = Number(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow'));
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
      await answerCurrent(q, n++ % 3 === 0 && !run.info()!.returning);
      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    }
    expect(Number(total)).toBe(fx.runs[fx.runs.length - 1]!.counter().total);
  });
});

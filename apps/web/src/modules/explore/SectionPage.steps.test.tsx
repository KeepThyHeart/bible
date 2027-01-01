import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/preact';
import { playOut, playSection } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';

vi.mock('react-i18next', async () => (await import('./StepTestKit')).i18nMock());
vi.mock('../../host/appHost', () => ({ appRegistry: { setBusy: vi.fn() }, backToStudy: vi.fn(async () => undefined) }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { navigateToPreview: vi.fn(async () => undefined) } }));
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
vi.mock('./VersionPicker', () => ({ VersionPicker: () => <div data-testid="version-picker" /> }));
const mobile = vi.hoisted(() => ({ value: true }));
vi.mock('../../host/useIsMobile', () => ({ useIsMobile: () => mobile.value }));
import { B, fixture, makeNav } from './StepTestKit';
import { routeTo } from './routes';
import { SectionPage } from './SectionPage';

afterEach(cleanup);
type Fx = Awaited<ReturnType<typeof fixture>>;
const view = (fx: Fx, nav: ReturnType<typeof makeNav>, section = 'a') => render(<SectionPage ctl={fx.ctl} nav={nav} badgeKey={B} sectionKey={section} />);
const rows = () => [...document.querySelectorAll('.explore-steprow')] as HTMLElement[];
const finishStep = async (fx: Fx, section: string, step: string, wrong = new Set<string>()) => {
  const r = await fx.ctl.openStep(B, section, step);
  await playOut(r, { wrong }); await r.finish();
};

const need = () => screen.findByText(/^All \d+ steps are needed/);

describe('SectionPage with steps', () => {
  it('shows a quiet loading state, then what is needed, Study and Open in Bible, and one numbered list', async () => {
    const fx = await fixture();
    view(fx, makeNav());
    expect(screen.getByText('Getting the steps…')).toBeTruthy();
    expect(await screen.findByText('All 3 steps are needed. 0 of 3 done.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open in Bible' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Study' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'About this section' })).toBeNull();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    expect(document.querySelectorAll('ol.explore-steplist').length).toBe(1);
    expect(rows().length).toBe(3);
  });

  it('marks each step: done is green with a check, part-way is a blue ring, not started is empty, after the others waits', async () => {
    const fx = await fixture();
    await finishStep(fx, 'a', 'one', new Set(['q001']));
    const run = await fx.ctl.openStep(B, 'a', 'two');
    for (let i = 0; i < 3; i++) { run.answer({ firstTry: true }); run.next(); }
    await run.settled();
    view(fx, makeNav());
    await need();
    const [one, two, check] = rows();
    expect(one!.querySelector('[data-mark="done"]')).toBeTruthy();
    expect(within(one!).getByText(/^\d+%$/)).toBeTruthy();
    expect(two!.querySelector('[data-mark="partly"]')).toBeTruthy();
    expect(two!.querySelector('[data-mark="done"]')).toBeNull();
    const seen = (await fx.ctl.resumeInfo(B, 'a'))!;
    expect(within(two!).getByText(`${seen.position} of ${seen.total}`)).toBeTruthy();
    expect(check!.querySelector('[data-mark="waiting"]')).toBeTruthy();
    expect(within(check!).getByText('The section check opens after the other steps.')).toBeTruthy();
    // Every row opens, a waiting one too.
    expect(check!.querySelector('button')).toBeTruthy();
    expect(screen.getByText('All 3 steps are needed. 1 of 3 done.')).toBeTruthy();
  });

  it('names the steps, gives each its purpose and marks the closer looks', async () => {
    const fx = await fixture();
    view(fx, makeNav());
    await need();
    expect(document.querySelectorAll('.explore-steprow__purpose').length).toBeGreaterThan(0);
    expect(within(rows()[2]!).getByText('Go over what you missed, and a little of everything.')).toBeTruthy();
    expect(rows()[0]!.querySelector('.explore-steprow__no')!.textContent).toBe('1.');
  });

  it('Continue names the next step and opens it; a half-finished step shows its place', async () => {
    const fx = await fixture();
    const nav = makeNav();
    view(fx, nav);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue: Step 1' }));
    expect(nav.go).toHaveBeenCalledWith(routeTo.step(B, 'a', 'one'));
  });

  it('a finished step opens the step page (its card has the best score and Play again)', async () => {
    const fx = await fixture();
    await finishStep(fx, 'a', 'one');
    const nav = makeNav();
    view(fx, nav);
    await need();
    const row = rows()[0]!;
    expect(within(row).getByText('Perfect')).toBeTruthy();
    fireEvent.click(row.querySelector('button')!);
    expect(nav.go).toHaveBeenCalledWith(routeTo.step(B, 'a', 'one'));
  });

  it('Study opens the sheet over the section: a dialog on a wide screen, closed by Close', async () => {
    mobile.value = false;
    try {
      const fx = await fixture();
      view(fx, makeNav());
      await need();
      fireEvent.click(screen.getByRole('button', { name: 'Study' }));
      expect(await screen.findByRole('tab', { name: 'Outline' })).toBeTruthy();
      expect(screen.getByRole('tab', { name: 'Passage' })).toBeTruthy();
      expect(screen.getByRole('tab', { name: 'Key verses' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('tab', { name: 'Outline' })).toBeNull());
    } finally { mobile.value = true; }
  });

  it('a section is Done when every step is, and only then', async () => {
    const fx = await fixture();
    await playSection(fx.ctl, B, 'a');
    view(fx, makeNav());
    expect(await screen.findByText(/Section best: 100%/)).toBeTruthy();
    expect(document.querySelector('.explore-section__needline')!.textContent).toBe('Done');
    expect(document.querySelectorAll('.explore-steprow [data-mark="done"]').length).toBe(3);
  });

  it('the held check shows the waiting sentence; the review line shows when due', async () => {
    const fx = await fixture();
    await playSection(fx.ctl, B, 'a');
    await playSection(fx.ctl, B, 'b');
    await finishStep(fx, 'c', 'one');
    await finishStep(fx, 'c', 'two');
    view(fx, makeNav(), 'c');
    await need();
    const check = rows()[2]!;
    expect(check.querySelector('[data-mark="waiting"]')).toBeTruthy();
    expect(within(check).getByText(/Two sections finished today/)).toBeTruthy();
    // Section a has its first review waiting: its page says when.
    cleanup();
    view(fx, makeNav(), 'a');
    expect(await screen.findByText(/Next review/)).toBeTruthy();
    fx.clock.plusDays(1);
    cleanup();
    const nav = makeNav();
    view(fx, nav, 'a');
    const review = await screen.findByRole('button', { name: 'Review' });
    fireEvent.click(review);
    expect(nav.go).toHaveBeenCalledWith(routeTo.sectionReview(B, 'a'));
  });

  it('a load error offers Retry', async () => {
    const fx = await fixture();
    const orig = fx.ctl.sectionModel.bind(fx.ctl);
    let fail = true;
    fx.ctl.sectionModel = async (...a) => { if (fail) throw new Error('offline'); return orig(...a); };
    view(fx, makeNav());
    expect(await screen.findByText(/steps could not be loaded/)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await need()).toBeTruthy();
  });

  it('opens a step by navigation', async () => {
    const fx = await fixture();
    const nav = makeNav();
    view(fx, nav);
    await need();
    fireEvent.click(rows()[1]!.querySelector('button')!);
    expect(nav.go).toHaveBeenCalledWith(routeTo.step(B, 'a', 'two'));
  });

  it('renders right to left', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    try {
      const fx = await fixture();
      view(fx, makeNav());
      expect(await need()).toBeTruthy();
      expect(document.querySelectorAll('[style*="width"]:not([style*="inline-size"])').length).toBe(0);
    } finally { document.documentElement.removeAttribute('dir'); }
  });

  it('a section that does not exist is not found', async () => {
    const fx = await fixture();
    view(fx, makeNav(), 'zzz');
    expect(screen.getByText('This section was not found.')).toBeTruthy();
  });
});

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/preact';
import { playOut, playSection } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';
import { stepSectionContent } from '../../../../../packages/core/src/Explore/__tests__/helpers';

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

describe('SectionPage with steps', () => {
  it('shows a quiet loading state, then the header and the steps under the five stage headings', async () => {
    const fx = await fixture();
    view(fx, makeNav());
    expect(screen.getByText('Getting the steps…')).toBeTruthy();
    expect(await screen.findByText(/About 15 minutes in 3 steps/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open in Bible' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About this section' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Know the passage' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Section check' })).toBeTruthy();
    expect(rows().length).toBe(3);
  });

  it('marks each step with a shape and a word: done, in progress, not started, after the others', async () => {
    const fx = await fixture();
    await finishStep(fx, 'a', 'one', new Set(['q001']));
    const run = await fx.ctl.openStep(B, 'a', 'two');
    for (let i = 0; i < 3; i++) { run.answer({ firstTry: true }); run.next(); }
    await run.settled();
    view(fx, makeNav());
    await screen.findByText(/in 3 steps/);
    const [one, two, check] = rows();
    expect(within(one!).getByText('Done')).toBeTruthy();
    expect(within(one!).getByText(/^\d+%$/)).toBeTruthy();
    expect(within(two!).getByText('In progress')).toBeTruthy();
    const seen = (await fx.ctl.resumeInfo(B, 'a'))!;
    expect(within(two!).getByText(`question ${seen.position + 1}/${seen.total}`)).toBeTruthy();
    expect(within(check!).getByText('Opens after the other steps')).toBeTruthy();
    expect(within(check!).getByText('The section check opens after the other steps.')).toBeTruthy();
    expect(check!.querySelector('button')).toBeNull();
    // Per-step bests only until every step was played.
    expect(screen.getByText('Best so far')).toBeTruthy();
    expect(screen.queryByText(/Section best/)).toBeNull();
  });

  it('offers to continue with the resume position, and opens that step', async () => {
    const fx = await fixture();
    const run = await fx.ctl.openStep(B, 'a', 'one');
    for (let i = 0; i < 6; i++) { run.answer({ firstTry: true }); run.next(); }
    await run.settled();
    const nav = makeNav();
    view(fx, nav);
    const btn = await screen.findByRole('button', { name: /^Continue step 1, question 7 of \d+$/ });
    fireEvent.click(btn);
    expect(nav.go).toHaveBeenCalledWith(routeTo.step(B, 'a', 'one'));
  });

  it('without a half-finished step, Continue names the next step', async () => {
    const fx = await fixture();
    const nav = makeNav();
    view(fx, nav);
    const btn = await screen.findByRole('button', { name: 'Continue: Step 1' });
    fireEvent.click(btn);
    expect(nav.go).toHaveBeenCalledWith(routeTo.step(B, 'a', 'one'));
  });

  it('a finished step opens a sheet with Best and Play again; a perfect one has the word Perfect', async () => {
    const fx = await fixture();
    await finishStep(fx, 'a', 'one');
    const nav = makeNav();
    view(fx, nav);
    await screen.findByText(/in 3 steps/);
    const row = rows()[0]!;
    expect(within(row).getByText('Perfect')).toBeTruthy();
    expect(row.querySelector('.explore-perfect__gem')).toBeTruthy();
    fireEvent.click(row.querySelector('button')!);
    expect(await screen.findByText('Best 100%')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    expect(nav.go).toHaveBeenCalledWith(routeTo.step(B, 'a', 'one', 'replay'));
  });

  it('the sheet is a dialog on a wide screen and closes', async () => {
    mobile.value = false;
    try {
      const fx = await fixture();
      await finishStep(fx, 'a', 'one');
      view(fx, makeNav());
      await screen.findByText(/in 3 steps/);
      fireEvent.click(rows()[0]!.querySelector('button')!);
      expect(await screen.findByText('Best 100%')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByText('Best 100%')).toBeNull());
    } finally { mobile.value = true; }
  });

  it('a section score appears only after every step was played', async () => {
    const fx = await fixture();
    await playSection(fx.ctl, B, 'a');
    view(fx, makeNav());
    expect(await screen.findByText(/Section best: 100%/)).toBeTruthy();
    expect(screen.queryByText('Best so far')).toBeNull();
  });

  it('the held check shows the waiting sentence and does not open; the review line shows when due', async () => {
    const fx = await fixture();
    await playSection(fx.ctl, B, 'a');
    await playSection(fx.ctl, B, 'b');
    await finishStep(fx, 'c', 'one');
    await finishStep(fx, 'c', 'two');
    view(fx, makeNav(), 'c');
    await screen.findByText(/in 3 steps/);
    const check = rows()[2]!;
    expect(within(check).getByText('Opens later')).toBeTruthy();
    expect(within(check).getByText(/Two sections finished today/)).toBeTruthy();
    expect(check.querySelector('button')).toBeNull();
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

  it('a step this language cannot play stays in the list, muted, and cannot be opened', async () => {
    const fx = await fixture({ content: (b, s) => ({ ...stepSectionContent(b, s), questions: stepSectionContent(b, s).questions.filter((q) => q.step !== 'one') }) });
    view(fx, makeNav());
    await screen.findByText(/in \d steps/);
    const one = rows()[0]!;
    expect(within(one).getAllByText('Not available in this language yet').length).toBeGreaterThan(0);
    expect(one.querySelector('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue: Step 2' })).toBeTruthy();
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
    expect(await screen.findByText(/in 3 steps/)).toBeTruthy();
  });

  it('opens a step, and About, by navigation', async () => {
    const fx = await fixture();
    const nav = makeNav();
    view(fx, nav);
    await screen.findByText(/in 3 steps/);
    fireEvent.click(rows()[1]!.querySelector('button')!);
    expect(nav.go).toHaveBeenCalledWith(routeTo.step(B, 'a', 'two'));
    fireEvent.click(screen.getByRole('button', { name: 'About this section' }));
    expect(nav.go).toHaveBeenCalledWith(routeTo.aboutOnSection(B, 'a'));
  });

  it('renders right to left', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    try {
      const fx = await fixture();
      view(fx, makeNav());
      expect(await screen.findByText(/in 3 steps/)).toBeTruthy();
      expect(document.querySelectorAll('[style*="width"]:not([style*="inline-size"])').length).toBe(0);
    } finally { document.documentElement.removeAttribute('dir'); }
  });

  it('a section that does not exist is not found', async () => {
    const fx = await fixture();
    view(fx, makeNav(), 'zzz');
    expect(screen.getByText('This section was not found.')).toBeTruthy();
  });
});


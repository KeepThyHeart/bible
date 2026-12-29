/** Round 3: browse a badge before starting (items 2) and each step's own reading (item 3). */
import { getReturnNote } from '../../host/returnTo';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/preact';

vi.mock('react-i18next', async () => (await import('./StepTestKit')).i18nMock());
const host = vi.hoisted(() => ({ backToStudy: vi.fn(async () => undefined), navigateToPreview: vi.fn(async () => undefined) }));
vi.mock('../../host/appHost', () => ({ appRegistry: { setBusy: vi.fn() }, backToStudy: host.backToStudy }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { navigateToPreview: host.navigateToPreview, getActiveTab: () => ({ moduleAbbr: 'KJV' }), subscribe: () => () => {} } }));
vi.mock('../../stores/moduleStore', () => ({ moduleStore: { availableModules: [], subscribe: () => () => {} } }));
vi.mock('../../stores/settingsStore', () => ({ settingsStore: { getDefaultBible: () => 'KJV' } }));
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
vi.mock('./VersionPicker', () => ({ VersionPicker: () => <div data-testid="version-picker" /> }));
vi.mock('./signIn', () => ({ useSignInOffer: () => ({ available: false, signedIn: false }) }));
import { stepBadge } from '../../../../../packages/core/src/Explore/__tests__/helpers';
import { B, answerCurrent, fixture, makeNav } from './StepTestKit';
import { BadgePage } from './BadgePage';
import { HomePage } from './HomePage';
import { routeTo } from './routes';
import { SectionPage } from './SectionPage';
import { StepPage } from './StepPage';

afterEach(() => { cleanup(); host.backToStudy.mockClear(); host.navigateToPreview.mockClear(); });

describe('starting a badge lands on its page', () => {
  it('Work on this on Home opens the badge page, and its Start opens the badge page too', async () => {
    const fx = await fixture();
    const nav = makeNav();
    render(<HomePage ctl={fx.ctl} nav={nav} />);
    fireEvent.click(screen.getByRole('button', { name: /^Work on/ }));
    expect(nav.go).toHaveBeenCalledWith(routeTo.badge(B));
    const working = (await screen.findByRole('heading', { name: 'Working on' })).closest('section')!;
    const start = await waitFor(() => within(working).getByRole('button', { name: /^Start/ }));
    nav.go.mockClear();
    fireEvent.click(start);
    expect(nav.go).toHaveBeenCalledWith(routeTo.badge(B));
  });

  it('the badge page\'s main button opens the first section, never a step, while nothing is played', async () => {
    const fx = await fixture();
    await fx.ctl.workOn(B);
    const nav = makeNav();
    render(<BadgePage ctl={fx.ctl} nav={nav} badgeKey={B} />);
    fireEvent.click(screen.getByRole('button', { name: /^Start with / }));
    expect(nav.go).toHaveBeenCalledWith(routeTo.section(B, 'a'));
  });

  it('a section that opens after another can still be opened and looked through, and says why', async () => {
    const def = stepBadge();
    def.sections[1] = { ...def.sections[1]!, after: [{ section: 'a', locked: true }] };
    const fx = await fixture({ def });
    const nav = makeNav();
    render(<BadgePage ctl={fx.ctl} nav={nav} badgeKey={B} />);
    const go = document.querySelector('[data-fk="s:b"]') as HTMLButtonElement;
    expect(go.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(go);
    expect(nav.go).toHaveBeenCalledWith(routeTo.section(B, 'b'));
    cleanup();
    render(<SectionPage ctl={fx.ctl} nav={makeNav()} badgeKey={B} sectionKey="b" />);
    await waitFor(() => expect(document.querySelectorAll('.explore-steprow').length).toBe(3));
    expect(document.querySelector('[data-fk="locked"]')!.textContent).toMatch(/^Opens after /);
    expect(document.querySelector('[data-fk="continue"]')).toBeNull();
    expect(document.querySelectorAll('.explore-steprow__btn').length).toBe(0);
  });
});

describe('each step gives its own reading', () => {
  it('the section list shows each step\'s reference under its title', async () => {
    const fx = await fixture();
    render(<SectionPage ctl={fx.ctl} nav={makeNav()} badgeKey={B} sectionKey="a" />);
    await waitFor(() => expect(document.querySelectorAll('.explore-steprow').length).toBe(3));
    const refs = [...document.querySelectorAll('.explore-steprow__ref')].map((e) => e.textContent);
    // The check is stored over the whole passage: it says so rather than repeating the reference.
    expect(refs).toEqual(['B1 1:1-4', 'B1 1:5-8', 'Whole section']);
  });

  it('the step opens with a card naming its verses and Open in Bible; it goes after the first answer', async () => {
    const fx = await fixture();
    render(<StepPage ctl={fx.ctl} nav={makeNav()} badgeKey={B} sectionKey="a" stepKey="two" mode="play" />);
    const card = await waitFor(() => { const c = document.querySelector('[data-fk="step-reading"]'); if (!c) throw new Error('no card'); return c as HTMLElement; });
    expect(card.textContent).toContain('Read B1 1:5-8');
    expect(document.querySelector('.explore-player')).toBeTruthy();
    window.location.hash = '#/@explore/b/B/s/a/two';
    fireEvent.click(within(card).getByRole('button', { name: 'Open in Bible' }));
    await waitFor(() => expect(host.navigateToPreview).toHaveBeenCalledWith(1, 1, 5, 1001008));
    expect(getReturnNote()).toMatchObject({ appId: 'explore', route: 'b/B/s/a/two' });
    expect(getReturnNote()!.label).toContain('explore.notFound.home');
    await waitFor(() => expect(host.backToStudy).toHaveBeenCalled());
    const run = fx.runs[fx.runs.length - 1]!;
    await answerCurrent(run.current()!);
    await waitFor(() => expect(document.querySelector('[data-fk="step-reading"]')).toBeNull());
  });

  it('the quick check (test out) has no reading card', async () => {
    const fx = await fixture();
    render(<StepPage ctl={fx.ctl} nav={makeNav()} badgeKey={B} sectionKey="a" stepKey="one" mode="testout" />);
    await waitFor(() => expect(document.querySelector('.explore-player')).toBeTruthy());
    expect(document.querySelector('[data-fk="step-reading"]')).toBeNull();
  });
});

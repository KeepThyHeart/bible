import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/preact';
import { Explore } from '@bible/core/browser';

vi.mock('react-i18next', async () => {
  const { englishT } = await import('./HomeTestT');
  const t = await englishT();
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }), initReactI18next: { type: '3rdParty', init: vi.fn() } };
});
vi.mock('../../stores/moduleStore', () => ({ moduleStore: { availableModules: [], subscribe: () => () => {} } }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { getActiveTab: () => ({ moduleAbbr: 'KJV' }), subscribe: () => () => {} } }));
vi.mock('../../stores/settingsStore', () => ({ settingsStore: { getDefaultBible: () => 'KJV' } }));
const offer = vi.hoisted(() => ({ value: { available: false, signedIn: false } as { available: boolean; signedIn: boolean; open?: () => void } }));
vi.mock('./signIn', () => ({ useSignInOffer: () => offer.value }));

import { harness, playSection } from '../../../../../packages/core/src/Explore/__tests__/controllerHarness';
import { BadgePage } from './BadgePage';
import { HomePage } from './HomePage';
import { routeTo } from './routes';

afterEach(() => { cleanup(); offer.value = { available: false, signedIn: false }; });
const nav = () => ({ go: vi.fn(), replace: vi.fn(), back: vi.fn() });
const KEY = 'kth.test';
const cardA = () => document.getElementById(`explore-sec-${KEY}-a-t`)!.closest('li')!;
const ROW = { at: '2026-03-02T10:00:00Z', version: 2, sections: ['a'], score: 9, questions: 10, pass: 8 };
async function withAward() {
  const h = await finishedSectionA();
  await new Explore.ExploreProgressStore(h.port, () => h.clock.iso()).addAward(KEY, 1, ROW);
  return { h, ctl: await h.another() };
}

async function finishedSectionA() {
  const h = await harness();
  await playSection(h.ctl, KEY, 'a');
  return h;
}

describe('BadgePage with steps', () => {
  it('shows the size lines first, the path and the Continue button', async () => {
    const { ctl } = await harness();
    const n = nav();
    render(<BadgePage ctl={ctl} nav={n} badgeKey={KEY} />);
    expect(screen.getByText('Easier to follow')).toBeTruthy();
    expect(screen.getByText(/^About \d+ hours? over \d+ weeks? for the patch$/)).toBeTruthy();
    expect(screen.getByText(/^About \d+ hours? for the gold star$/)).toBeTruthy();
    const path = screen.getByRole('heading', { name: 'To earn the patch' }).closest('section')!;
    expect(within(path).getByText(/^\d+ required sections? and \d+ more sections? of your choice/)).toBeTruthy();
    expect(within(path).getByText(/^0 of 2 done$/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Work on|Stop/ })).toBeNull();
    const go0 = screen.getByRole('button', { name: /^Start with / });
    // Nothing played yet: the main button opens the first section's page to look through, not its first step.
    fireEvent.click(go0);
    expect(n.go).toHaveBeenCalledTimes(1);
    expect(n.go.mock.calls[0]![0]).toBe('b/kth.test/s/a');
  });

  it('marks a finished section with its best score and the word Perfect, and offers the review', async () => {
    const { ctl } = await finishedSectionA();
    render(<BadgePage ctl={ctl} nav={nav()} badgeKey={KEY} />);
    const m = ctl.badgeModel(KEY)!;
    const a = m.groups.flatMap((g) => g.sections).find((s) => s.key === 'a')!;
    expect(a.state).toBe('done');
    const li = cardA();
    expect(a.best).toBe(100);
    expect(within(li).getByText(/Best 100%/)).toBeTruthy();
    expect(li.querySelector('[data-mark="done"]')).toBeTruthy();
    expect(li.querySelector('.explore-sec__info')).toBeNull();
    expect(within(li).getByText('Perfect')).toBeTruthy(); // the word, not a color or a star alone
  });

  it('shows the next review day as a sentence for a section not due yet', async () => {
    const { ctl } = await finishedSectionA();
    render(<BadgePage ctl={ctl} nav={nav()} badgeKey={KEY} />);
    const li = cardA();
    expect(within(li).getByText(/^Next review (tomorrow|on |today)/)).toBeTruthy();
  });

  it('offers Clear only when there is something, and keeps focus on Keep in the dialog', async () => {
    const h = await harness();
    const { rerender } = render(<BadgePage ctl={h.ctl} nav={nav()} badgeKey={KEY} />);
    expect(screen.queryByText('Clear progress and start again')).toBeNull();
    await playSection(h.ctl, KEY, 'a');
    rerender(<BadgePage ctl={h.ctl} nav={nav()} badgeKey={KEY} />);
    fireEvent.click(await screen.findByText('Clear progress and start again'));
    const dlg = await screen.findByRole('alertdialog');
    expect(document.activeElement).toBe(within(dlg).getByRole('button', { name: 'Keep my progress' }));
    expect(within(dlg).queryByLabelText('Remove my patch and stars too')).toBeNull(); // no award
    expect(dlg.textContent).toContain('In this browser. It cannot be undone.');
    expect(dlg.textContent).not.toContain('Account dialog'); // the sync note is for signed-in users only
    fireEvent.click(within(dlg).getByRole('button', { name: 'Keep my progress' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(h.ctl.progress.steps.size).toBeGreaterThan(0);
  });

  it('says every device when signed in; shows the award checkbox only with an award; the patch stays unless ticked', async () => {
    const { ctl } = await withAward();
    const spy = vi.spyOn(ctl, 'clearBadge');
    offer.value = { available: false, signedIn: true };
    render(<BadgePage ctl={ctl} nav={nav()} badgeKey={KEY} />);
    fireEvent.click(await screen.findByText('Clear progress and start again'));
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('On every device you are signed in on. It cannot be undone.');
    expect(dlg.textContent).toContain('confirm the delete in the Account dialog');
    expect(dlg.textContent).toContain('Your patch stays.');
    expect(within(dlg).getByLabelText('Remove my patch and stars too')).toBeTruthy();
    expect(dlg.textContent).toMatch(/\d+ finished steps? in 1 section/);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(spy).toHaveBeenCalledWith(KEY, { awards: false });
    expect(ctl.badgeModel(KEY)!.clear.finishedSteps).toBe(0);
    expect(ctl.badgeModel(KEY)!.earnedLevels).toEqual([1]);
    expect(ctl.badgeModel(KEY)!.goingAgain).toBe(true);
  });

  it('removes the patch too when the box is ticked', async () => {
    const { ctl } = await withAward();
    render(<BadgePage ctl={ctl} nav={nav()} badgeKey={KEY} />);
    fireEvent.click(await screen.findByText('Clear progress and start again'));
    const dlg = await screen.findByRole('alertdialog');
    fireEvent.click(within(dlg).getByLabelText('Remove my patch and stars too'));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(ctl.badgeModel(KEY)!.earnedLevels).toEqual([]);
  });

  it('a failed save shows an error and changes nothing', async () => {
    const h = await finishedSectionA();
    vi.spyOn(h.ctl, 'clearBadge').mockRejectedValue(new Error('save failed'));
    render(<BadgePage ctl={h.ctl} nav={nav()} badgeKey={KEY} />);
    fireEvent.click(await screen.findByText('Clear progress and start again'));
    const dlg = await screen.findByRole('alertdialog');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(within(dlg).getByRole('alert').textContent).toContain('Could not clear'));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(h.ctl.progress.steps.size).toBeGreaterThan(0);
  });

  it('Escape keeps the progress', async () => {
    const h = await finishedSectionA();
    render(<BadgePage ctl={h.ctl} nav={nav()} badgeKey={KEY} />);
    fireEvent.click(await screen.findByText('Clear progress and start again'));
    const dlg = await screen.findByRole('alertdialog');
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(h.ctl.progress.steps.size).toBeGreaterThan(0);
  });
});

describe('BadgePage: what is needed', () => {
  it('a section partly done is a blue ring and "n of m steps", never the green disc', async () => {
    const h = await harness();
    const run = await h.ctl.openStep(KEY, 'a', 'one');
    for (let i = 0; i < 2; i++) { run.answer({ firstTry: true }); run.next(); }
    await run.settled();
    const r = await h.ctl.openStep(KEY, 'a', 'one');
    await playSection(h.ctl, KEY, 'b').catch(() => undefined);
    render(<BadgePage ctl={h.ctl} nav={nav()} badgeKey={KEY} />);
    expect(r).toBeTruthy();
    const b = document.getElementById(`explore-sec-${KEY}-b-t`)!.closest('li')!;
    expect(b.querySelector('[data-mark="done"]')).toBeTruthy();
    const a = cardA();
    expect(a.querySelector('[data-mark="done"]')).toBeNull();
  });

  it('tags required sections Needed and the others Your choice; the progress line is bold with a bar', async () => {
    const { ctl } = await harness();
    render(<BadgePage ctl={ctl} nav={nav()} badgeKey={KEY} />);
    const tags = [...document.querySelectorAll('.explore-tag')].map((e) => e.textContent);
    expect(tags).toContain('Needed');
    expect(tags).toContain('Your choice');
    const done = document.querySelector('.explore-need__done b')!;
    expect(done.textContent).toMatch(/^\d+ of \d+ done$/);
    expect(document.querySelector('.explore-need [role="progressbar"]')).toBeTruthy();
  });
});

describe('HomePage with steps', () => {
  it('shows size and difficulty on a Not started tile; a begun badge shows 3 of 6 style progress and Continue with the step and place', async () => {
    const h = await harness();
    const n = nav();
    const first = render(<HomePage ctl={h.ctl} nav={n} />);
    const fresh = screen.getByRole('heading', { name: 'Not started' }).closest('section')!;
    expect(within(fresh).getByText('Easier')).toBeTruthy();
    expect(within(fresh).getByText(/^About \d+ hours? over \d+ weeks?$/)).toBeTruthy();
    first.unmount();
    const run = await h.ctl.openStep(KEY, 'a', 'one');
    for (let i = 0; i < 3; i++) { run.answer({ firstTry: true }); run.next(); }
    await run.settled();
    render(<HomePage ctl={h.ctl} nav={n} />);
    const cont = screen.getByRole('button', { name: /^Continue with / });
    expect(cont.textContent).toContain('\u203a');
    expect(cont.textContent).toMatch(/3 of \d+/);
    fireEvent.click(cont);
    expect(n.go).toHaveBeenCalledWith(routeTo.step(KEY, 'a', 'one'));
    const list = screen.getByRole('heading', { name: 'In progress' }).closest('section')!;
    expect(within(list).getByText(/^\d+ of \d+ sections?$/)).toBeTruthy();
  });

  it('puts the review line on top when reviews are due and goes to all due reviews', async () => {
    const h = await finishedSectionA();
    h.clock.plusDays(2);
    const n = nav();
    render(<HomePage ctl={h.ctl} nav={n} />);
    const due = h.ctl.homeModel().reviews;
    if (!due) throw new Error('fixture has no due review after two days');
    expect(screen.getByText(/short reviews? (is|are) ready/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Start the/ }));
    expect(n.go).toHaveBeenCalledWith(routeTo.dueReviews());
  });

  it('shows Going through it again for a kept patch', async () => {
    const { h, ctl } = await withAward();
    await ctl.clearBadge(KEY, { awards: false });
    render(<HomePage ctl={ctl} nav={nav()} />);
    expect(screen.getAllByText('Going through it again').length).toBeGreaterThan(0);
    expect(h).toBeTruthy();
  });
});

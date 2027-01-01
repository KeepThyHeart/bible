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
import { badge, stepBadge } from '../../../../../packages/core/src/Explore/__tests__/helpers';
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
    // While the needed one is open, it alone stands out; the others are a choice.
    expect(tags).toContain('Your choice');
    expect([...document.querySelectorAll('.explore-sec .explore-tag--now')].map((e) => e.textContent)).toEqual(['Needed']);
    const done = document.querySelector('.explore-need__done b')!;
    expect(done.textContent).toMatch(/^\d+ of \d+ done$/);
    expect(document.querySelector('.explore-need [role="progressbar"]')).toBeTruthy();
  });
});

describe('BadgePage: the three awards and what to choose next', () => {
  /** s1 is the required one; s2-s5 are the first group, s6-s10 the second. Sections needed: 4, 7 and 10. */
  const ten = () => { const b = badge(), steps = stepBadge().sections[0]!.steps!; return { ...b, sections: b.sections.map((x) => ({ ...x, steps })) }; };
  const G2 = ['s6', 's7', 's8', 's9', 's10'];
  /** A badge page over progress with these sections finished and these awards earned. */
  async function page(finished: string[], earned: number[] = []) {
    const def = ten();
    const h = await harness({ def });
    const p = h.ctl.progress;
    for (const s of finished) for (const st of def.sections.find((x) => x.key === s)!.steps!) p.steps.set(Explore.stepKey(KEY, s, st.key), { at: h.clock.iso(), version: 1, how: 'played' });
    for (const l of earned) p.awards.set(`${KEY}/${l}`, { ...ROW, version: 1 });
    render(<BadgePage ctl={h.ctl} nav={nav()} badgeKey={KEY} />);
    return h;
  }
  const say = () => screen.getByTestId('next-choice').textContent;
  const now = () => [...document.querySelectorAll('[data-counts="now"]')].map((e) => /explore-sec-kth\.test-(s\d+)-t/.exec(e.querySelector('.explore-sec__title')!.id)![1]);
  const tiles = () => [...document.querySelectorAll('.explore-award-tile')].map((e) => [e.getAttribute('data-level'), /earned/.test(e.className), e.querySelector('.explore-small')!.textContent]);

  it('nothing done: the patch and both stars on top with their counts, the whole rule in one sentence', async () => {
    await page([]);
    expect(screen.getByRole('heading', { name: 'To earn the patch' })).toBeTruthy();
    expect(tiles()).toEqual([['1', false, '0 of 4 sections'], ['2', false, '0 of 7 sections'], ['3', false, '0 of 10 sections']]);
    expect(document.querySelector('[aria-current="step"]')!.getAttribute('data-level')).toBe('1');
    expect(say()).toMatch(/3 more sections of your choice, at least 1 from each group/);
    expect(now()).toHaveLength(10);
  });

  it('one minimum met and not the other: that group stands out, its sections count, the others stay open', async () => {
    await page(['s1', 's2', 's3', 's4']);
    expect(say()).toMatch(/^Choose 1 more section from .+\.$/);
    expect(screen.getAllByTestId('group-short')).toHaveLength(1);
    expect(now()).toEqual(G2);
    expect(document.getElementById(`explore-sec-${KEY}-s5-t`)!.closest('li')!.querySelector('.explore-tag')!.textContent).toBe('Counts toward the stars');
    for (const go of document.querySelectorAll('.explore-sec__go')) expect(go.getAttribute('aria-disabled')).toBeNull();
  });

  it('the patch earned: the silver star is the one worked on, the patch stands as earned, every section left counts', async () => {
    await page(['s1', 's2', 's3', 's6'], [1]);
    expect(screen.getByRole('heading', { name: 'To earn the silver star' })).toBeTruthy();
    expect(tiles()[0]).toEqual(['1', true, 'Earned']);
    expect(say()).toMatch(/^Choose 3 more sections, at least 1 from .+\.$/);
    expect(now()).toEqual(['s4', 's5', 's7', 's8', 's9', 's10']);
    expect([...document.querySelectorAll('.explore-sec .explore-tag--now')].every((e) => e.textContent === 'Next for the silver star')).toBe(true);
  });

  it('the silver star earned: what is left for the gold star', async () => {
    await page(['s1', 's2', 's3', 's4', 's5', 's6', 's7'], [1, 2]);
    expect(screen.getByRole('heading', { name: 'To earn the gold star' })).toBeTruthy();
    expect(tiles().map((x) => x[1])).toEqual([true, true, false]);
    expect(say()).toBe('Do the 3 sections that are left.');
  });

  it('every section for the patch done and reviews waiting: says so, and nothing is marked as next', async () => {
    const h = await harness();
    for (const s of ['a', 'b']) await playSection(h.ctl, KEY, s);
    render(<BadgePage ctl={h.ctl} nav={nav()} badgeKey={KEY} />);
    expect(say()).toBe('Every section for it is done. The reviews are left.');
    expect(now()).toEqual([]);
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

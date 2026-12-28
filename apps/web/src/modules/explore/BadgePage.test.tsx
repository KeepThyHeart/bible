import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/preact';
import { Explore } from '@bible/core/browser';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, a?: Record<string, unknown>) => (a ? `${k}${JSON.stringify(a)}` : k), i18n: { language: 'en' } }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));
vi.mock('../../stores/moduleStore', () => ({ moduleStore: { availableModules: [], subscribe: () => () => {} } }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { getActiveTab: () => ({ moduleAbbr: 'KJV' }), subscribe: () => () => {} } }));
vi.mock('../../stores/settingsStore', () => ({ settingsStore: { getDefaultBible: () => 'KJV' } }));
const offer = vi.hoisted(() => ({ value: { available: false, signedIn: false } as { available: boolean; signedIn: boolean; open?: () => void } }));
vi.mock('./signIn', () => ({ useSignInOffer: () => offer.value }));

import { getLocalizedBookName } from '../../utils/bookNames';
import { BadgePage } from './BadgePage';
import { routeTo } from './routes';

const vid = (b: number, c: number, v: number) => b * 1_000_000 + c * 1000 + v;

function makeBadge(opts: { tour?: boolean; after?: boolean } = {}): Explore.ExploreBadge {
  const tour = opts.tour !== false;
  const sec = (n: number, o: Partial<Explore.SectionDef> = {}): Explore.SectionDef => ({
    key: `s${n}`, required: n === 1, group: n === 1 ? 'g1' : n <= 3 ? 'g1' : 'g2', sortOrder: n, ranges: [{ start: vid(1, n, 1), end: vid(1, n, 999) }],
    keyVerses: [], points: [], activities: [{ key: 'order', kind: 'order' }, { key: 'blanks', kind: 'blanks' }], after: [], ...o,
  });
  const sections = [
    sec(1), sec(2), sec(3), sec(4, { after: opts.after ? [{ section: 's2', locked: true }] : [] }),
    sec(5, { after: [{ section: 's3', locked: false }] }), sec(6, { activities: [{ key: 'x', kind: 'future' }] }),
  ];
  return {
    def: {
      key: 'a', version: 1, questions: 6, pass: 5,
      levels: [{ level: 1, electives: 2 }, { level: 2, electives: 4 }],
      groups: [{ key: 'g1', sortOrder: 1, minimum: { 1: 1 } }, { key: 'g2', sortOrder: 2, minimum: {} }], sections,
    },
    books: [1], sortOrder: 0, artKey: 'a', emblems: [], requires: [], moduleUuid: 'u',
    strings: {
      badge: { title: 'Genesis' }, groups: { g2: { title: 'Fathers' } },
      sections: tour ? Object.fromEntries(sections.map((s) => [s.key, { title: `T${s.key}`, ...(s.key === 's2' ? { summary: 'Sum two' } : {}) }])) : {},
      points: {}, levels: {}, steps: {}, people: {},
    },
  };
}

function memoryPort() {
  const rows = new Map<string, Explore.ExploreRow>();
  return {
    async list(c: string) { return [...rows.values()].filter((r) => r.collection === c).map((r) => ({ key: r.key, value: r.value })); },
    async put(rs: Explore.ExploreRow[]) { for (const r of rs) rows.set(`${r.collection}\n${r.key}`, JSON.parse(JSON.stringify(r))); },
    async remove(rs: Array<{ collection: string; key: string }>) { for (const r of rs) rows.delete(`${r.collection}\n${r.key}`); },
  };
}
async function make(b: Explore.ExploreBadge) {
  let n = 0;
  const ctl = new Explore.ExploreController({
    loadBadges: async () => [b], store: new Explore.ExploreProgressStore(memoryPort()), text: { getChapter: async () => [] },
    bookName: (x) => `B${x}`, readerBible: () => 'KJV', now: () => `2026-01-01T00:00:${String(++n).padStart(2, '0')}Z`,
  });
  await ctl.load('en');
  return ctl;
}
const nav = () => ({ go: vi.fn(), replace: vi.fn(), back: vi.fn() });
const cardOf = (title: string) => screen.getByText(title).closest('li')!;

describe('BadgePage', () => {
  it('shows a not-found message with a way home', async () => {
    const ctl = await make(makeBadge());
    const n = nav();
    render(<BadgePage ctl={ctl} nav={n} badgeKey="nope" />);
    fireEvent.click(screen.getByRole('button', { name: 'explore.notFound.home' }));
    expect(n.go).toHaveBeenCalledWith('');
  });

  it('lists levels, progress and sections under group headings, required first', async () => {
    const ctl = await make(makeBadge());
    await ctl.finishActivity('a', 's1', 'order'); await ctl.finishActivity('a', 's1', 'blanks');
    render(<BadgePage ctl={ctl} nav={nav()} badgeKey="a" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Genesis');
    expect(screen.getByText(/explore\.badge\.levelNeeds\{"count":2\}, explore\.badge\.levelGroup\{"min":1,"group":"explore\.badge\.part\{\\"n\\":1\}"\}/)).toBeTruthy();
    expect(screen.getByText('explore.home.progress{"done":0,"total":5}')).toBeTruthy();
    const heads = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(heads).toEqual(['explore.badge.required', 'explore.badge.part{"n":1}', 'Fathers']);
    expect(screen.getByText('Fathers').closest('div')!.textContent).toContain('explore.badge.groupCounts{"done":0,"total":3}');
  });

  it('marks states with words, opens a section, About, and keeps a locked or unplayable one shut', async () => {
    const ctl = await make(makeBadge({ after: true }));
    await ctl.finishActivity('a', 's1', 'order'); await ctl.finishActivity('a', 's1', 'blanks');
    await ctl.finishActivity('a', 's3', 'order');
    const n = nav();
    render(<BadgePage ctl={ctl} nav={n} badgeKey="a" />);
    expect(within(cardOf('Ts1')).getByText('explore.badge.done')).toBeTruthy();
    expect(within(cardOf('Ts3')).getByText('explore.badge.inProgressCount{"done":1,"total":2}')).toBeTruthy();
    expect(within(cardOf('Ts2')).getByText('explore.badge.notStarted')).toBeTruthy();
    expect(within(cardOf('Ts2')).getByText('Sum two')).toBeTruthy();
    // s2 is not locked; click opens it
    fireEvent.click(within(cardOf('Ts2')).getByRole('button', { name: 'Ts2' }));
    expect(n.go).toHaveBeenLastCalledWith(routeTo.section('a', 's2'));
    // About
    fireEvent.click(within(cardOf('Ts2')).getByRole('button', { name: /explore\.badge\.aboutAria/ }));
    expect(n.go).toHaveBeenLastCalledWith(routeTo.aboutOnBadge('a', 's2'));
    // locked s4 (after s2 not done)
    const locked = cardOf('Ts4');
    expect(within(locked).getByText(/explore\.badge\.opensAfter\{"section":"Ts2"\}/)).toBeTruthy();
    const btn = within(locked).getByRole('button', { name: 'Ts4' });
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    n.go.mockClear();
    fireEvent.click(btn);
    expect(n.go).not.toHaveBeenCalled();
    // advisory
    expect(within(cardOf('Ts5')).getByText(/explore\.badge\.bestAfter/)).toBeTruthy();
    // unplayable
    expect(within(cardOf('Ts6')).getByText('explore.badge.needsNewer')).toBeTruthy();
    expect(within(cardOf('Ts6')).getByRole('button', { name: 'Ts6' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('shows a reference as the title and no reference line when there is no tour text', async () => {
    const ctl = await make(makeBadge({ tour: false }));
    render(<BadgePage ctl={ctl} nav={nav()} badgeKey="a" />);
    const b = ctl.badge('a')!;
    const ref = Explore.sectionRef(b.def.sections[1]!, getLocalizedBookName);
    const card = screen.getByText(ref, { selector: 'b' }).closest('li')!;
    expect(card.querySelectorAll('.explore-muted').length).toBe(0);
  });

  it('offers Continue for a started section and Work on / Stop', async () => {
    const ctl = await make(makeBadge());
    await ctl.finishActivity('a', 's3', 'order');
    const n = nav();
    render(<BadgePage ctl={ctl} nav={n} badgeKey="a" />);
    fireEvent.click(screen.getByRole('button', { name: 'explore.badge.continue{"title":"Ts3"}' }));
    expect(n.go).toHaveBeenCalledWith(routeTo.section('a', 's3'));
    expect(screen.getByText('explore.badge.workingOnThis')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'explore.home.stop' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'explore.home.workOn' })).toBeTruthy());
  });

  it('offers the final review and the next section when a level is ready', async () => {
    const ctl = await make(makeBadge());
    for (const s of ['s1', 's2', 's3']) { await ctl.finishActivity('a', s, 'order'); await ctl.finishActivity('a', s, 'blanks'); }
    const n = nav();
    render(<BadgePage ctl={ctl} nav={n} badgeKey="a" />);
    expect(screen.getByText('explore.badge.reviewReady{"questions":6,"pass":5,"level":"explore.badge.level1"}')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'explore.badge.startReview' }));
    expect(n.go).toHaveBeenCalledWith(routeTo.review('a', 1));
    expect(screen.getByRole('button', { name: /explore\.badge\.next/ })).toBeTruthy();
  });

  it('shows the sign-in line only when it can be offered, before and after an award', async () => {
    const ctl = await make(makeBadge());
    const open = vi.fn();
    offer.value = { available: false, signedIn: false };
    const { unmount } = render(<BadgePage ctl={ctl} nav={nav()} badgeKey="a" />);
    expect(screen.queryByText('explore.badge.staysHere')).toBeNull();
    unmount();
    offer.value = { available: true, signedIn: false, open };
    const first = render(<BadgePage ctl={ctl} nav={nav()} badgeKey="a" />);
    expect(screen.getByText('explore.badge.staysHere')).toBeTruthy();
    first.unmount();
    ctl.progress.awards.set('a/1', { at: '2026-01-01T00:00:00Z', version: 1, sections: ['s1'], score: 5, questions: 6, pass: 5 });
    render(<BadgePage ctl={ctl} nav={nav()} badgeKey="a" />);
    fireEvent.click(screen.getByRole('button', { name: 'explore.badge.signInKeep' }));
    expect(open).toHaveBeenCalled();
    offer.value = { available: false, signedIn: false };
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/preact';
import { Explore } from '@bible/core/browser';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, a?: Record<string, unknown>) => (a ? `${k}${JSON.stringify(a)}` : k), i18n: { language: 'en' } }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));
vi.mock('../../stores/moduleStore', () => ({
  moduleStore: {
    availableModules: [{ module_id: 1, abbreviation: 'KJV', name: 'King James', type: 'bible', language_code: 'en' }, { module_id: 2, abbreviation: 'ASV', name: 'American Standard', type: 'bible', language_code: 'en' }],
    subscribe: () => () => {},
  },
}));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { getActiveTab: () => ({ moduleAbbr: 'KJV' }), subscribe: () => () => {} } }));
vi.mock('../../stores/settingsStore', () => ({ settingsStore: { getDefaultBible: () => 'KJV' } }));

import { HomePage } from './HomePage';
import { VersionPicker } from './VersionPicker';
import { routeTo } from './routes';

const vid = (b: number, c: number, v: number) => b * 1_000_000 + c * 1000 + v;
const strings = (t: string) => ({ badge: { title: t }, groups: {}, sections: { s1: { title: 'Overview' }, s2: { title: 'Creation' }, s3: { title: 'Fall' } }, points: {}, levels: {}, steps: {}, people: {} });

function badge(key: string, title: string): Explore.ExploreBadge {
  const sections = [1, 2, 3].map((n) => ({
    key: `s${n}`, required: n === 1, group: 'g', sortOrder: n, ranges: [{ start: vid(1, n, 1), end: vid(1, n, 999) }], keyVerses: [],
    points: [], activities: [{ key: 'order', kind: 'order' }, { key: 'blanks', kind: 'blanks' }], after: [],
  }));
  return {
    def: { key, version: 1, levels: [{ level: 1, electives: 1 }, { level: 2, electives: 2 }], groups: [{ key: 'g', sortOrder: 1, minimum: {} }], sections },
    books: [1], sortOrder: 0, artKey: key, emblems: [], requires: [], moduleUuid: 'u', strings: strings(title),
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

async function make(badges: Explore.ExploreBadge[]) {
  let n = 0;
  const ctl = new Explore.ExploreController({
    loadBadges: async () => badges, store: new Explore.ExploreProgressStore(memoryPort()), text: { getChapter: async () => [] },
    bookName: (b) => `B${b}`, readerBible: () => 'KJV', now: () => `2026-01-01T00:00:${String(++n).padStart(2, '0')}Z`,
  });
  await ctl.load('en');
  return ctl;
}
const choose = (sel: HTMLSelectElement, value: string) => { sel.value = value; sel.dispatchEvent(new Event('change', { bubbles: true })); };
const nav = () => ({ go: vi.fn(), replace: vi.fn(), back: vi.fn() });

describe('HomePage', () => {
  beforeEach(() => { vi.useRealTimers(); });

  it('lists an unworked badge under Available and moves it to Working on', async () => {
    const ctl = await make([badge('a', 'Genesis')]);
    render(<HomePage ctl={ctl} nav={nav()} />);
    expect(screen.getByText('explore.home.workingOnEmpty')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /explore\.home\.workOnAria/ }));
    await waitFor(() => expect(screen.queryByText('explore.home.workingOnEmpty')).toBeNull());
    const working = screen.getByRole('heading', { name: 'explore.home.workingOn' }).closest('section')!;
    expect(within(working).getByText('Genesis')).toBeTruthy();
    expect(within(working).getByRole('button', { name: /explore\.home\.startAria/ })).toBeTruthy();
  });

  it('Stop keeps progress, announces it and Undo brings the badge back', async () => {
    const ctl = await make([badge('a', 'Genesis')]);
    await ctl.finishActivity('a', 's2', 'order');
    render(<HomePage ctl={ctl} nav={nav()} />);
    fireEvent.click(screen.getByRole('button', { name: /explore\.home\.stopAria/ }));
    const status = screen.getByRole('status');
    await waitFor(() => expect(status.textContent).toContain('explore.home.stopped'));
    expect(ctl.progress.activities.size).toBe(1);
    expect(screen.queryByRole('button', { name: /explore\.home\.continueAria/ })).toBeNull();
    // Progress is kept: the badge shows in Available again.
    expect(screen.getByRole('heading', { name: 'explore.home.available' }).closest('section')!.textContent).toContain('Genesis');
    fireEvent.click(within(status).getByRole('button', { name: 'explore.home.undo' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /explore\.home\.continueAria/ })).toBeTruthy());
    expect(status.textContent).toBe('');
  });

  it('Continue goes straight to the section of the primary action; a patch opens the badge page', async () => {
    const ctl = await make([badge('a', 'Genesis')]);
    await ctl.finishActivity('a', 's2', 'order');
    const n = nav();
    render(<HomePage ctl={ctl} nav={n} />);
    fireEvent.click(screen.getByRole('button', { name: /explore\.home\.continueAria/ }));
    expect(n.go).toHaveBeenCalledWith(routeTo.section('a', 's2'));
    expect(screen.getByText(/explore\.home\.next\{"title":"Creation"\}/)).toBeTruthy();
  });

  it('shows Earned badges with their level words and offers Work on this while levels are left', async () => {
    const ctl = await make([badge('a', 'Genesis'), badge('b', 'Exodus')]);
    ctl.progress.awards.set('a/1', { at: '2026-01-01T00:00:00Z', version: 1, sections: ['s1'], score: 9, questions: 10, pass: 8 });
    const n = nav();
    render(<HomePage ctl={ctl} nav={n} />);
    const earned = screen.getByRole('heading', { name: 'explore.home.earned' }).closest('section')!;
    expect(within(earned).getByText('explore.home.levelPatch')).toBeTruthy();
    fireEvent.click(within(earned).getByRole('button', { name: /explore\.home\.workOnAria/ }));
    await waitFor(() => expect(within(earned).queryByRole('button', { name: /explore\.home\.workOnAria/ })).toBeNull());
    fireEvent.click(within(earned).getByText('Genesis'));
    expect(n.go).toHaveBeenCalledWith(routeTo.badge('a'));
  });
});

describe('VersionPicker', () => {
  it('defaults to the Bible app and stores a choice', async () => {
    const ctl = await make([badge('a', 'Genesis')]);
    render(<VersionPicker ctl={ctl} />);
    const sel = screen.getByLabelText('explore.version.label') as HTMLSelectElement;
    expect(sel.value).toBe('');
    expect(within(sel).getByText('explore.version.same{"name":"KJV"}')).toBeTruthy();
    const seen = vi.fn(); sel.addEventListener('change', seen);
    choose(sel, 'ASV');
    expect(seen.mock.calls.length).toBe(1);
    await waitFor(() => expect(ctl.settings.bible).toBe('ASV'));
    await waitFor(() => expect((screen.getByLabelText('explore.version.label') as HTMLSelectElement).value).toBe('ASV'));
    choose(sel, '');
    await waitFor(() => expect(ctl.settings.bible).toBeUndefined());
  });
});

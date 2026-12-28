import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';
import { Explore } from '@bible/core/browser';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, a?: Record<string, unknown>) => (a ? `${k}${JSON.stringify(a)}` : k), i18n: { language: 'en' } }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));
const mobile = vi.hoisted(() => ({ value: false }));
vi.mock('../../host/useIsMobile', () => ({ useIsMobile: () => mobile.value }));

import { AboutSection, litChapters, runsLabel } from './AboutSection';
import { routeTo } from './routes';

const vid = (b: number, c: number, v: number) => b * 1_000_000 + c * 1000 + v;

function makeBadge(): Explore.ExploreBadge {
  const section: Explore.SectionDef = {
    key: 's1', required: false, group: 'g', sortOrder: 1,
    ranges: [{ start: vid(1, 6, 5), end: vid(1, 9, 17) }, { start: vid(1, 12, 1), end: vid(1, 12, 9) }],
    keyVerses: [],
    points: [
      { key: 'p1', range: { start: vid(1, 6, 14), end: vid(1, 6, 14) } },
      { key: 'p2', range: { start: vid(1, 9, 13), end: vid(1, 9, 13) } },
    ],
    activities: [{ key: 'order', kind: 'order' }, { key: 'blanks', kind: 'blanks' }, { key: 'wh', kind: 'who_said' }, { key: 'z', kind: 'mystery' }],
    after: [],
  };
  return {
    def: { key: 'a', version: 1, levels: [{ level: 1, electives: 1 }], groups: [], sections: [section] },
    books: [1], sortOrder: 0, artKey: 'a', emblems: [], requires: [], moduleUuid: 'u',
    strings: {
      badge: { title: 'Genesis' }, groups: {}, sections: { s1: { title: 'Noah', summary: 'The flood.' } },
      points: { 's1/p1': { title: 'Make an ark' } }, levels: {}, steps: {}, people: {},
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
async function make(b = makeBadge()) {
  const ctl = new Explore.ExploreController({
    loadBadges: async () => [b], store: new Explore.ExploreProgressStore(memoryPort()),
    text: { getChapter: async (_t, book, chapter) => [{ id: vid(book, chapter, 13), book, chapter, verse: 13, text: 'I do set my bow in the cloud' }] as never },
    bookName: (x) => `B${x}`, readerBible: () => 'KJV',
  });
  await ctl.load('en');
  return ctl;
}
const nav = () => ({ go: vi.fn(), replace: vi.fn(), back: vi.fn() });

describe('litChapters / runsLabel', () => {
  it('lights chapters per book across ranges and books', () => {
    const r = litChapters([{ start: vid(1, 49, 1), end: vid(2, 2, 5) }, { start: vid(2, 5, 1), end: vid(2, 5, 9) }]);
    expect(r.map((x) => [x.book, runsLabel(x.lit)])).toEqual([[1, '49-50'], [2, '1-2, 5']]);
  });
});

describe('AboutSection', () => {
  it('draws one strip per book with a text alternative, points, and chips for known kinds only', async () => {
    const ctl = await make();
    render(<AboutSection ctl={ctl} nav={nav()} badgeKey="a" sectionKey="s1" onClose={() => {}} fromBadge />);
    expect(screen.getByRole('dialog').textContent).toContain('The flood.');
    const strip = screen.getByRole('img');
    expect(strip.getAttribute('aria-label')).toMatch(/explore\.about\.stripLabel\{"passage":"Genesis 6-9, 12","book":"Genesis","total":50\}/);
    expect(strip.querySelectorAll('.explore-strip__on').length).toBe(5);
    expect(screen.getByText('Make an ark')).toBeTruthy();
    // the label of p2 comes from the verse text once loaded
    await waitFor(() => expect(screen.getByText(/I do set my bow/)).toBeTruthy());
    expect(screen.getByText('explore.about.kind.order')).toBeTruthy();
    expect(screen.getAllByText('explore.about.kind.odd').length).toBe(1);
    expect(screen.queryByText(/mystery/)).toBeNull();
  });

  it('Open section replaces the route (badge page only); Close and Escape call onClose', async () => {
    const ctl = await make();
    const n = nav(); const close = vi.fn();
    const first = render(<AboutSection ctl={ctl} nav={n} badgeKey="a" sectionKey="s1" onClose={close} fromBadge />);
    fireEvent.click(screen.getByRole('button', { name: 'explore.about.openSection' }));
    expect(n.replace).toHaveBeenCalledWith(routeTo.section('a', 's1'));
    fireEvent.click(screen.getByRole('button', { name: 'explore.about.close' }));
    expect(close).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(close.mock.calls.length).toBeGreaterThan(1);
    first.unmount();
    render(<AboutSection ctl={ctl} nav={n} badgeKey="a" sectionKey="s1" onClose={close} />);
    expect(screen.queryByRole('button', { name: 'explore.about.openSection' })).toBeNull();
  });

  it('uses a bottom sheet on phones and renders nothing for an unknown section', async () => {
    const ctl = await make();
    mobile.value = true;
    const { container, unmount } = render(<AboutSection ctl={ctl} nav={nav()} badgeKey="a" sectionKey="s1" onClose={() => {}} />);
    expect(document.querySelector('.explore-about-sheet')).toBeTruthy();
    unmount();
    const r = render(<AboutSection ctl={ctl} nav={nav()} badgeKey="a" sectionKey="nope" onClose={() => {}} />);
    expect(r.container.textContent).toBe('');
    expect(container).toBeTruthy();
    mobile.value = false;
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/preact';
import { Explore } from '@bible/core/browser';
import { DEFAULT_PRACTICE_LABELS } from '@bible/ui';
import { badge, finish, memoryPort, section, T } from '../../../../../packages/core/src/Explore/__tests__/helpers';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: object) => (o ? `${key} ${JSON.stringify(o)}` : key), i18n: { language: 'en' } }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));
vi.mock('../../host/appHost', () => ({ appRegistry: { setBusy: vi.fn() }, backToStudy: vi.fn(async () => undefined) }));
vi.mock('../../stores/bibleStore', () => ({ bibleStore: { navigateToPreview: vi.fn(async () => undefined) } }));
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
vi.mock('../../utils/apiUrl', () => ({ API_BASE: '' }));
vi.mock('./VersionPicker', () => ({ VersionPicker: () => null }));
vi.mock('./questionLabels', () => ({ useQuestionLabels: () => DEFAULT_PRACTICE_LABELS }));
const offer = { available: true, signedIn: false, open: vi.fn() };
vi.mock('./signIn', () => ({ useSignInOffer: () => offer }));
import { ReviewPage } from './ReviewPage';
import { routeTo } from './routes';
import { reduceMotionForTests } from './motionKit';

const text: Explore.ExploreTextPort = {
  async getChapter(_t, book, chapter) {
    return Array.from({ length: 30 }, (_, i) => ({
      id: book * 1_000_000 + chapter * 1000 + i + 1, book, chapter, verse: i + 1,
      text: `In ${chapter} ${i + 1} the people walked toward mountain${i + 1} and spoke about river${chapter} gently`,
    }));
  },
};

function makeBadge(): Explore.ExploreBadge {
  const sections = Array.from({ length: 10 }, (_, i) => section(`s${i + 1}`, {
    sortOrder: i + 1, group: i < 5 ? 'g1' : 'g2', required: i === 0,
    ranges: [{ start: 1_000_000 + (i + 1) * 1000 + 1, end: 1_000_000 + (i + 1) * 1000 + 30 }],
    keyVerses: [{ start: 1_000_000 + (i + 1) * 1000 + 3, end: 1_000_000 + (i + 1) * 1000 + 3 }],
    points: [1, 2, 3, 4].map((n) => ({ key: `p${n}`, range: { start: 1_000_000 + (i + 1) * 1000 + n, end: 1_000_000 + (i + 1) * 1000 + n } })),
    activities: [{ key: 'order', kind: 'order' }, { key: 'blanks', kind: 'blanks' }, { key: 'odd', kind: 'odd' }],
  }));
  return { def: badge({ sections, questions: 6, pass: 5 }), books: [1], sortOrder: 0, artKey: 'x', emblems: [], requires: [], moduleUuid: 'u', strings: { badge: {}, groups: {}, sections: {}, points: {}, levels: {}, steps: {}, people: {} } };
}

async function make() {
  const port = memoryPort();
  let n = 0;
  const ctl = new Explore.ExploreController({
    loadBadges: async () => [makeBadge()], store: new Explore.ExploreProgressStore(port), text, bookName: (b) => `B${b}`,
    readerBible: () => 'KJV', rng: () => Explore.mulberry32(5), now: () => T(++n),
  });
  await ctl.load('en');
  finish(ctl.progress, ctl.badge('kth.test')!.def, ['s1', 's2', 's3', 's7']);
  const seen: Explore.ExploreItem[] = [];
  const orig = ctl.makeItem.bind(ctl);
  ctl.makeItem = async (...a: Parameters<typeof orig>) => { const r = await orig(...a); if (r.ok) seen.push(r.item); return r; };
  const nav = { go: vi.fn(), replace: vi.fn(), back: vi.fn() };
  return { ctl, port, seen, nav };
}

const view = (ctl: Explore.ExploreController, nav: object, level = 1) =>
  render(<ReviewPage ctl={ctl} nav={nav as never} badgeKey="kth.test" level={level} />);

async function sortOrder(submitWrongFirst: boolean) {
  if (submitWrongFirst) fireEvent.click(screen.getByRole('button', { name: 'explore.activity.check' }));
  const labels = () => screen.getAllByRole('button', { name: /^Move up: / }).map((b) => b.getAttribute('aria-label')!.replace('Move up: ', ''));
  for (let guard = 0; guard < 12; guard++) {
    const cur = labels();
    const k = cur.findIndex((x, i) => i > 0 && x < cur[i - 1]!);
    if (k < 0) break;
    fireEvent.click(screen.getByRole('button', { name: `Move up: ${cur[k]}` }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'explore.activity.check' }));
}

const words = () => screen.getAllByRole('button').filter((b) => b.className.includes('kth-practice__word'));

/** Answer the question on screen: right on the first try, or wrong first (then right), then press Next. */
async function answer(item: Explore.ExploreItem, right: boolean) {
  if (item.activity === 'order') await sortOrder(!right);
  else if (item.activity === 'blanks') {
    if (!right) {
      fireEvent.click(words().find((b) => b.textContent !== item.answers[0])!);
      fireEvent.click(screen.getAllByRole('button').find((b) => b.className.includes('kth-practice__blank--filled'))!);
    }
    for (const a of item.answers) fireEvent.click(words().find((b) => b.textContent === a)!);
  } else {
    const opts = Array.from(document.querySelectorAll<HTMLElement>('.kth-practice__option'));
    fireEvent.click(opts[item.options.findIndex((o) => o.odd === right)]!);
  }
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
}

async function playAll(seen: Explore.ExploreItem[], total: number, right: boolean) {
  for (let q = 0; q < total; q++) {
    await waitFor(() => expect(seen.length).toBe(q + 1));
    await screen.findByText(new RegExp(`explore.review.question.*"n":${q + 1},`));
    await answer(seen[q]!, right);
  }
}

beforeEach(() => { cleanup(); vi.clearAllMocks(); });

reduceMotionForTests();
describe('ReviewPage', () => {
  it('passes: stores the award and shows the award screen', async () => {
    const { ctl, seen, nav } = await make();
    expect(ctl.reviewReady('kth.test')).toBe(1);
    view(ctl, nav);
    await screen.findByText(/explore.review.question.*"n":1,"total":6/);
    await playAll(seen, 6, true);
    await screen.findByRole('heading', { name: 'explore.award.earned1' });
    expect(ctl.progress.awards.size).toBe(1);
    expect([...ctl.progress.awards.keys()]).toEqual(['kth.test/1']);
    expect(screen.getByText(/explore.award.score.*"score":6/)).toBeTruthy();
    // Sign-in line when offered; See badges goes home.
    fireEvent.click(screen.getByRole('button', { name: 'explore.award.signIn' }));
    expect(offer.open).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'explore.award.seeBadges' }));
    expect(nav.go).toHaveBeenCalledWith(routeTo.home());
    // Keep working: the badge is put back on Working on, then the badge page replaces this one.
    fireEvent.click(screen.getByRole('button', { name: /explore.award.keepWorking/ }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith(routeTo.badge('kth.test')));
    expect(ctl.progress.badges.get('kth.test')?.on).toBe(true);
  });

  it('fails: shows the mark, the missed sections as links, and Try again at once; stores nothing', async () => {
    const { ctl, port, seen, nav } = await make();
    view(ctl, nav);
    await screen.findByText(/explore.review.question/);
    await playAll(seen, 6, false);
    await screen.findByRole('heading', { name: 'explore.review.notYet' });
    expect(screen.getByText(/explore.review.score.*"score":0,"questions":6,"pass":5/)).toBeTruthy();
    expect(ctl.progress.awards.size).toBe(0);
    expect([...port.rows.keys()].some((k) => k.startsWith('award'))).toBe(false);
    const links = document.querySelectorAll<HTMLButtonElement>('.explore-missed__link');
    expect(links.length).toBeGreaterThan(0);
    fireEvent.click(links[0]!);
    expect(nav.go.mock.calls[0]![0]).toMatch(/^b\/kth\.test\/s\/s[1237]$/);
    // A new attempt with new questions starts at question 1.
    seen.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'explore.review.tryAgain' }));
    await screen.findByText(/explore.review.question.*"n":1,"total":6/);
    await waitFor(() => expect(seen.length).toBe(1));
  });

  it('leaving part-way stores nothing', async () => {
    const { ctl, port, seen, nav } = await make();
    const writes = port.writes;
    const { unmount } = view(ctl, nav);
    await waitFor(() => expect(seen.length).toBe(1));
    await answer(seen[0]!, true);
    await waitFor(() => expect(seen.length).toBe(2));
    fireEvent.click(screen.getByRole('button', { name: 'B1' }));
    expect(nav.go).toHaveBeenCalledWith(routeTo.badge('kth.test'));
    unmount();
    expect(ctl.progress.awards.size).toBe(0);
    expect(port.writes).toBe(writes);
  });

  it('is not ready: a message and a link back to the badge', async () => {
    const { ctl, nav } = await make();
    ctl.progress.sections.clear();
    ctl.progress.activities.clear();
    view(ctl, nav);
    await screen.findByText('explore.review.notReady');
    fireEvent.click(screen.getByRole('button', { name: /explore.review.toBadge/ }));
    expect(nav.go).toHaveBeenCalledWith(routeTo.badge('kth.test'));
  });
});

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
vi.mock('./VersionPicker', () => ({ VersionPicker: () => <div data-testid="version-picker" /> }));
vi.mock('./questionLabels', () => ({ useQuestionLabels: () => DEFAULT_PRACTICE_LABELS }));
import { appRegistry, backToStudy } from '../../host/appHost';
import { bibleStore } from '../../stores/bibleStore';
import { routeTo } from './routes';
import { SectionPage } from './SectionPage';
import { reduceMotionForTests } from './motionKit';

let present = true;
const text: Explore.ExploreTextPort = {
  async getChapter(_t, book, chapter) {
    if (!present) return [];
    return Array.from({ length: 30 }, (_, i) => ({
      id: book * 1_000_000 + chapter * 1000 + i + 1, book, chapter, verse: i + 1,
      text: `In ${chapter} ${i + 1} the people walked toward mountain${i + 1} and spoke about river${chapter} gently`,
    }));
  },
};

function makeBadge(): Explore.ExploreBadge {
  const sections = Array.from({ length: 10 }, (_, i) => section(`s${i + 1}`, {
    sortOrder: i + 1, group: i < 5 ? 'g1' : 'g2', required: i === 0,
    ranges: [{ start: (1 * 1_000_000) + (i + 1) * 1000 + 1, end: (1 * 1_000_000) + (i + 1) * 1000 + 30 }],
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
  const seen: Explore.ExploreItem[] = [];
  const orig = ctl.makeItem.bind(ctl);
  ctl.makeItem = async (...a: Parameters<typeof orig>) => { const r = await orig(...a); if (r.ok) seen.push(r.item); return r; };
  const nav = { go: vi.fn(), replace: vi.fn(), back: vi.fn() };
  return { ctl, port, seen, nav };
}

const view = (ctl: Explore.ExploreController, nav: ReturnType<typeof vi.fn> | object, sectionKey = 's2') =>
  render(<SectionPage ctl={ctl} nav={nav as never} badgeKey="kth.test" sectionKey={sectionKey} />);

const prompt = async (re: RegExp) => screen.findByRole('heading', { level: 2, name: re });

async function sortOrder() {
  const labels = () => screen.getAllByRole('button', { name: /^Move up: / }).map((b) => b.getAttribute('aria-label')!.replace('Move up: ', ''));
  for (let guard = 0; guard < 12; guard++) {
    const cur = labels();
    const k = cur.findIndex((x, i) => i > 0 && x < cur[i - 1]!);
    if (k < 0) break;
    fireEvent.click(screen.getByRole('button', { name: `Move up: ${cur[k]}` }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'explore.activity.check' }));
}

function fillBlanks(item: Explore.ExploreItem) {
  if (item.activity !== 'blanks') throw new Error('not blanks');
  for (const a of item.answers) {
    const w = screen.getAllByRole('button').find((b) => b.className.includes('kth-practice__word') && b.textContent === a)!;
    fireEvent.click(w);
  }
}

function chooseOdd(item: Explore.ExploreItem, right: boolean) {
  if (item.activity !== 'odd') throw new Error('not odd');
  const opts = Array.from(document.querySelectorAll<HTMLElement>('.kth-practice__option'));
  const k = item.options.findIndex((o) => o.odd === right);
  fireEvent.click(opts[k]!);
}

beforeEach(() => { cleanup(); present = true; vi.clearAllMocks(); });

reduceMotionForTests();
describe('SectionPage', () => {
  it('plays order, blanks and odd, stores each at once and ends on the done screen', async () => {
    const { ctl, port, seen, nav } = await make();
    view(ctl, nav);
    await prompt(/Put these in order/);
    expect(screen.queryByText('explore.section.warmUp')).toBeNull(); // nothing else finished: no warm-up
    expect(screen.getByRole('img', { name: /explore.section.step.*"n":1.*"total":3/ })).toBeTruthy();
    expect(screen.getByTestId('version-picker')).toBeTruthy();
    expect(screen.getByText(/explore.section.suggestedReading/)).toBeTruthy();
    await sortOrder();
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await waitFor(() => expect(ctl.progress.activities.has('kth.test/s2/order')).toBe(true));

    await prompt(/explore.activity.fillBlanks/);
    fillBlanks(seen[seen.length - 1]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));

    await prompt(/Three of these are from the same passage/);
    chooseOdd(seen[seen.length - 1]!, true);
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));

    await screen.findByText(/explore.section.done /);
    expect(ctl.sectionState('kth.test', ctl.badge('kth.test')!.def.sections[1]!).state).toBe('done');
    expect([...port.rows.keys()].filter((k) => k.includes('s2')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /explore.section.backTo/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /explore.section.backTo/ }));
    expect(nav.go).toHaveBeenCalledWith(routeTo.badge('kth.test'));
    expect(vi.mocked(appRegistry.setBusy)).toHaveBeenCalledWith('explore', true);
  });

  it('resumes at the first unfinished activity and skips the warm-up', async () => {
    const { ctl, seen, nav } = await make();
    await ctl.finishActivity('kth.test', 's2', 'order');
    view(ctl, nav);
    await prompt(/explore.activity.fillBlanks/);
    expect(seen.map((i) => i.activity)).toEqual(['blanks']);
    expect(screen.queryByText('explore.section.warmUp')).toBeNull();
  });

  it('shows a warm-up only with another finished elective, and does not store it', async () => {
    const { ctl, port, nav } = await make();
    finish(ctl.progress, ctl.badge('kth.test')!.def, ['s3']);
    const before = { a: ctl.progress.activities.size, s: ctl.progress.sections.size, w: port.writes };
    view(ctl, nav);
    await screen.findByText('explore.section.warmUp');
    expect(ctl.progress.activities.size).toBe(before.a);
    expect(ctl.progress.sections.size).toBe(before.s);
    expect(port.writes).toBe(before.w);
    // The step bar still counts only the section's own activities.
    expect(screen.getByRole('img', { name: /"total":3/ })).toBeTruthy();
  });

  it('lets a wrong order be tried again until right, and only then offers Next', async () => {
    const { ctl, nav } = await make();
    view(ctl, nav);
    await prompt(/Put these in order/);
    fireEvent.click(screen.getByRole('button', { name: 'explore.activity.check' })); // as shuffled: wrong
    await screen.findByText(DEFAULT_PRACTICE_LABELS.moveMarked);
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(ctl.progress.activities.has('kth.test/s2/order')).toBe(false);
    await sortOrder();
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await waitFor(() => expect(ctl.progress.activities.has('kth.test/s2/order')).toBe(true));
  });

  it('lets a wrong blank be taken back; odd offers Try another when wrong, with a fresh question', async () => {
    const { ctl, seen, nav } = await make();
    await ctl.finishActivity('kth.test', 's2', 'order');
    view(ctl, nav);
    await prompt(/explore.activity.fillBlanks/);
    const item = seen[seen.length - 1]!;
    if (item.activity !== 'blanks') throw new Error('x');
    const wrong = screen.getAllByRole('button').find((b) => b.className.includes('kth-practice__word') && b.textContent !== item.answers[0])!;
    fireEvent.click(wrong);
    fireEvent.click(screen.getAllByRole('button').find((b) => b.className.includes('kth-practice__blank--filled'))!);
    fillBlanks(item);
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));

    await prompt(/Three of these are from the same passage/);
    chooseOdd(seen[seen.length - 1]!, false);
    expect(ctl.progress.activities.has('kth.test/s2/odd')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    const first = seen[seen.length - 1]!.key;
    fireEvent.click(await screen.findByRole('button', { name: 'explore.activity.tryAnother' }));
    await waitFor(() => expect(seen.length).toBeGreaterThan(2));
    expect(seen[seen.length - 1]!.key).not.toBe(first);
    chooseOdd(seen[seen.length - 1]!, true);
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await screen.findByText(/explore.section.done /);
  });

  it('blanks never shows the verse reference before the answer, then shows it; order says Check, with no second heading', async () => {
    const { ctl, nav, seen } = await make();
    view(ctl, nav);
    await prompt(/Put these in order/);
    expect(screen.queryByText('Put these in order', { selector: 'strong' })).toBeNull(); // the prompt says it once
    await sortOrder();
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    const h = await prompt(/explore.activity.fillBlanks/);
    const item = seen[seen.length - 1]!;
    if (item.activity !== 'blanks') throw new Error('not blanks');
    expect(h.textContent).toBe('explore.activity.fillBlanks');
    expect(screen.queryByText(item.ref)).toBeNull();
    fillBlanks(item);
    expect(await screen.findByText(item.ref)).toBeTruthy();
  });

  it('a version that lacks the whole passage says so, offers the picker, stores nothing, and restarts on another version', async () => {
    const { ctl, nav, port } = await make();
    present = false;
    view(ctl, nav);
    await screen.findByText('explore.section.missingText');
    expect(screen.getByText('explore.section.missingPick')).toBeTruthy();
    expect(screen.getByTestId('version-picker')).toBeTruthy();
    expect([...port.rows.keys()].some((k) => k.startsWith('activities') || k.startsWith('sections'))).toBe(false);
    present = true;
    await ctl.setBible('ASV');
    await prompt(/Put these in order/);
  });

  it('skips an activity this version cannot make, finishes the section by the others, and does not store the skipped one', async () => {
    const { ctl, nav, port, seen } = await make();
    // Only the section's own chapter has text, so odd (which needs verses of another section) cannot be made.
    const orig = text.getChapter;
    (text as { getChapter: typeof text.getChapter }).getChapter = async (t, b, c) => (c === 2 ? orig(t, b, c) : []);
    try {
      view(ctl, nav);
      await prompt(/Put these in order/);
      await sortOrder();
      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
      await prompt(/explore.activity.fillBlanks/);
      fillBlanks(seen[seen.length - 1]!);
      fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
      await screen.findByText(/explore.section.done /);
      expect(screen.getByText(/explore.section.skippedNote/)).toBeTruthy();
      expect(port.rows.has('sections\nkth.test/s2')).toBe(true);
      expect(port.rows.has('activities\nkth.test/s2/odd')).toBe(false);
    } finally { (text as { getChapter: typeof text.getChapter }).getChapter = orig; }
  });

  it('a network error is not "unplayable": it offers Retry and skips nothing', async () => {
    const { ctl, nav, port } = await make();
    const orig = text.getChapter;
    let fail = true;
    (text as { getChapter: typeof text.getChapter }).getChapter = async (t, b, c) => { if (fail) throw new Error('network'); return orig(t, b, c); };
    try {
      view(ctl, nav);
      await screen.findByText('explore.section.loadError');
      expect(port.rows.size).toBe(0);
      fail = false;
      fireEvent.click(screen.getByRole('button', { name: 'explore.section.retry' }));
      await prompt(/Put these in order/);
    } finally { (text as { getChapter: typeof text.getChapter }).getChapter = orig; }
  });

  it('opens the reading in the Bible, About through the router, and unknown ids as not found', async () => {
    const { ctl, nav } = await make();
    view(ctl, nav);
    await prompt(/Put these in order/);
    fireEvent.click(screen.getByRole('button', { name: 'explore.section.openInBible' }));
    await waitFor(() => expect(backToStudy).toHaveBeenCalled());
    expect(bibleStore.navigateToPreview).toHaveBeenCalledWith(1, 2, 1, 1_002_030);
    fireEvent.click(screen.getByRole('button', { name: 'explore.section.about' }));
    expect(nav.go).toHaveBeenCalledWith(routeTo.aboutOnSection('kth.test', 's2'));
    cleanup();
    view(ctl, nav, 'nope');
    expect(screen.getByText('explore.section.notFound')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'explore.notFound.home' }));
    expect(nav.go).toHaveBeenLastCalledWith(routeTo.home());
  });
});

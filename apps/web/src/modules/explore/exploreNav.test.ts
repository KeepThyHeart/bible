import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExploreNav, exploreFrom, routeFromHash, writeRoute } from './exploreNav';
import type { ExploreHistoryNav } from './exploreNav';
import { parentRoute, parseRoute, routeTo } from './routes';

const wait = (ms = 40) => new Promise<void>((r) => setTimeout(r, ms));
const badge = routeTo.badge('g');
const section = routeTo.section('g', 'c');
const step = routeTo.step('g', 'c', 'one');

let shown: string[];
let nav: ExploreHistoryNav;
let onPop: () => void;

beforeEach(() => {
  shown = [];
  history.replaceState(null, '', '#/@explore');
  nav = createExploreNav({ setRoute: (r) => shown.push(r) });
  onPop = () => nav.onHistory();
  window.addEventListener('popstate', onPop);
});
afterEach(() => { window.removeEventListener('popstate', onPop); nav.dispose(); vi.useRealTimers(); });

describe('Explore navigation over the browser history', () => {
  it('goes down by pushing entries that remember where they came from, and up by Back when the entry below is that page', async () => {
    nav.go(badge); nav.go(section); nav.go(step);
    expect(exploreFrom()).toBe(section);
    const len = history.length;
    nav.go(section);
    await wait();
    expect(routeFromHash()).toBe(section);
    expect(history.length).toBe(len); // Back, not a new entry
    expect(exploreFrom()).toBe(badge);
  });

  it('a crumb after Open in Bible and back does not leave Explore (the entry below is the reader)', async () => {
    nav.go(badge); nav.go(section);
    // Open in Bible: a duplicate entry without state, then the reader takes the top one.
    history.pushState(null, '', window.location.href);
    history.replaceState(null, '', '#/1/1');
    // Back to Explore lands on the duplicate, which is the section.
    history.replaceState(null, '', '#/@explore/b/g/s/c');
    const len = history.length;
    nav.go(badge);
    await wait();
    expect(routeFromHash()).toBe(badge);
    expect(shown.at(-1)).toBe(badge);
    expect(history.length).toBe(len); // replaced, no Back
  });

  it('when Back lands outside Explore anyway, the wanted page is put on screen inside Explore', async () => {
    history.replaceState(null, '', '#/1/1'); // the reader
    history.pushState({ exploreFrom: badge }, '', '#/@explore/b/g/s/c'); // says the badge is below, but the reader is
    nav.go(badge);
    await wait();
    expect(routeFromHash()).toBe(badge);
    expect(shown.at(-1)).toBe(badge);
  });

  it('with no popstate at all (nothing below), the page is still shown after a moment', () => {
    vi.useFakeTimers();
    const back = vi.spyOn(history, 'back').mockImplementation(() => undefined);
    history.replaceState({ exploreFrom: badge }, '', '#/@explore/b/g/s/c');
    nav.go(badge);
    expect(back).toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    expect(routeFromHash()).toBe(badge);
    expect(shown.at(-1)).toBe(badge);
    back.mockRestore();
  });

  it('every way up replaces the entry when the entry below is unknown: home from a step, the badge from a review, the section from a stage', () => {
    const cases: Array<[string, string]> = [
      [step, routeTo.home()], [step, badge], [routeTo.sectionReview('g', 'c'), badge], [routeTo.stage('g', 1, 4), badge],
      [routeTo.dueReviews(), routeTo.home()], [routeTo.aboutOnSection('g', 'c'), section], [routeTo.aboutOnBadge('g', 'c'), badge],
    ];
    for (const [from, to] of cases) {
      history.replaceState(null, '', `#/@explore${from ? `/${from}` : ''}`);
      const len = history.length;
      expect(parentRoute(parseRoute(from)) !== null, from).toBe(true);
      nav.go(to);
      expect(routeFromHash() ?? '', from).toBe(to);
      expect(history.length, from).toBe(len);
    }
  });

  it('replace keeps what the entry knows about the one below, unless that is now the page itself', () => {
    nav.go(badge); nav.go(section);
    nav.replace(step);
    expect(exploreFrom()).toBe(badge);
    nav.replace(badge);
    expect(exploreFrom()).toBeUndefined();
    writeRoute(section, 'push', badge);
    expect(exploreFrom()).toBe(badge);
  });
});

describe('routes', () => {
  it('a badge review stage may be 1 to 9, a level only 1 to 3', () => {
    expect(parseRoute('b/g/r/1/4')).toMatchObject({ page: 'stage', level: 1, stage: 4 });
    expect(parseRoute('b/g/r/2/9/practise')).toMatchObject({ page: 'stage', level: 2, stage: 9, practise: true });
    expect(parseRoute('b/g/r/4/1').page).toBe('badge');
  });
});

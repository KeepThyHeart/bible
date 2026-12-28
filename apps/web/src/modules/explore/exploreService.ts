/**
 * Web wiring for Explore: badges over `/api/explore`, Bible text from the shell's providers (one chapter at a
 * time), progress in the browser's user store (`getUserData()`, IndexedDB when signed out: the same approved
 * exception to the no-saved-content rule that Practice has), and the controller singleton.
 */
import { Explore, QuizPractice } from '@bible/core/browser';
import type { VerseData } from '../../types';
import { getShellContext } from '../../host/appHost';
import { bibleStore } from '../../stores/bibleStore';
import { getLocalizedBookName } from '../../utils/bookNames';
import { getUserData } from '../../userdata/userData';
import { API_BASE } from '../../utils/apiUrl';

const stripTags = (s: string): string => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

export interface ChapterSource {
  getChapter(module: string, book: number, chapter: number): Promise<{ verses: VerseData[] }>;
}

/** Chapters from the Bible provider, remembered per version. A chapter the version lacks gives []; a failed fetch throws. */
export function createExploreTextPort(source: () => ChapterSource): Explore.ExploreTextPort {
  const cache = new Map<string, Promise<QuizPractice.PracticeVerse[]>>();
  return {
    getChapter(translation, book, chapter) {
      const key = `${translation}|${book}|${chapter}`;
      let hit = cache.get(key);
      if (!hit) {
        hit = source().getChapter(translation, book, chapter).then((r) => (r.verses ?? []).map((v) => ({
          id: v.verse_id, book, chapter: v.chapter, verse: v.verse, text: stripTags(v.text),
          paragraphStart: !!v.is_paragraph_start,
        }))).catch((e) => { cache.delete(key); throw e; }); // a failed fetch is not remembered (Retry asks again) and is not "the passage is missing"
        cache.set(key, hit);
      }
      return hit;
    },
  };
}

/** Badges of every installed explore module, strings in `lang`: `GET /api/explore/badges`. */
export function createBadgeLoader(baseUrl: string = API_BASE, fetchFn: typeof fetch = (...a) => fetch(...a)) {
  return async (lang: string): Promise<Explore.ExploreBadge[]> => {
    const res = await fetchFn(`${baseUrl}/api/explore/badges?lang=${encodeURIComponent(lang || 'en')}`);
    if (!res.ok) throw new Error(`API error ${res.status}`);
    const body = (await res.json()) as { badges?: Explore.ExploreBadge[] };
    return body.badges ?? [];
  };
}

/**
 * One section's questions: `GET /api/explore/badges/<key>/sections/<section>?lang=&v=` gives `{ section }`.
 * 404 means the server has none (null); any other failure throws, so the caller can ask again.
 */
export function createSectionLoader(baseUrl: string = API_BASE, fetchFn: typeof fetch = (...a) => fetch(...a)) {
  return async (badge: string, section: string, lang: string, version: number): Promise<Explore.SectionContent | null> => {
    const url = `${baseUrl}/api/explore/badges/${encodeURIComponent(badge)}/sections/${encodeURIComponent(section)}?lang=${encodeURIComponent(lang || 'en')}&v=${encodeURIComponent(String(version))}`;
    const res = await fetchFn(url);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`API error ${res.status}`);
    const body = (await res.json()) as { section?: Explore.SectionContent };
    return body.section ?? null;
  };
}

/** Ask the server whether a testing key is right: `POST /api/explore/testing { key }`, 200 `{ ok: true }` or 404. Never throws. */
export function createTestingKeyVerifier(baseUrl: string = API_BASE, fetchFn: typeof fetch = (...a) => fetch(...a)) {
  return async (key: string): Promise<boolean> => {
    try {
      const res = await fetchFn(`${baseUrl}/api/explore/testing`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
      });
      if (!res.ok) return false;
      const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      return body?.ok === true;
    } catch {
      return false;
    }
  };
}

export const TESTING_STORAGE_KEY = 'kth.explore.testing';

/** The testing switch in local storage of this browser: never synced. Unavailable storage means off (and a switch that lives in memory only). */
export function createTestingStorage(storage: () => Storage | undefined = () => (typeof localStorage === 'undefined' ? undefined : localStorage)) {
  return {
    get(): boolean {
      try { return storage()?.getItem(TESTING_STORAGE_KEY) === '1'; } catch { return false; }
    },
    set(on: boolean): void {
      try {
        const s = storage();
        if (!s) return;
        if (on) s.setItem(TESTING_STORAGE_KEY, '1'); else s.removeItem(TESTING_STORAGE_KEY);
      } catch { /* storage full or blocked: the switch still works for this page view */ }
    },
  };
}

/** `?exploreNoWait=1`: turn the testing switch on without a key. Development and test builds only. */
export function exploreNoWaitFromUrl(search: string = typeof location === 'undefined' ? '' : location.search): boolean {
  if (!(import.meta.env.DEV || import.meta.env.MODE === 'test')) return false;
  return new URLSearchParams(search).get('exploreNoWait') === '1';
}

/** Records over the user-data store, which opens lazily. */
export function lazyExploreRecordPort(open: () => Promise<{ items: Parameters<typeof Explore.exploreRecordPort>[0] }>): Explore.ExploreRecordPort {
  let port: Promise<Explore.ExploreRecordPort> | null = null;
  const get = () => (port ??= open().then((s) => Explore.exploreRecordPort(s.items)));
  return {
    list: async (c) => (await get()).list(c),
    put: async (rows) => (await get()).put(rows),
    remove: async (rows) => (await get()).remove(rows),
  };
}

/** `?exploreSeed=<n>` for deterministic questions; honoured in dev and test builds only. */
export function exploreSeedFromUrl(search: string = typeof location === 'undefined' ? '' : location.search): number | undefined {
  if (!(import.meta.env.DEV || import.meta.env.MODE === 'test')) return undefined;
  const raw = new URLSearchParams(search).get('exploreSeed');
  const n = raw === null || raw === '' ? NaN : Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

let controller: Explore.ExploreController | null = null;

export function getExploreController(): Explore.ExploreController {
  if (controller) return controller;
  const seed = exploreSeedFromUrl();
  let n = 0;
  controller = new Explore.ExploreController({
    loadBadges: createBadgeLoader(),
    store: new Explore.ExploreProgressStore(lazyExploreRecordPort(getUserData)),
    text: createExploreTextPort(() => getShellContext().providers.bible),
    bookName: getLocalizedBookName,
    readerBible: () => bibleStore.getActiveModule(),
    loadSection: createSectionLoader(),
    verifyTestingKey: createTestingKeyVerifier(),
    testingStorage: createTestingStorage(),
    ...(seed !== undefined ? { rng: () => Explore.mulberry32(seed + n++) } : {}),
  });
  if (exploreNoWaitFromUrl()) controller.forceTesting(true);
  return controller;
}

export function resetExploreForTests(): void {
  controller = null;
}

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
import i18n from 'i18next';
import { moduleStore } from '../../stores/moduleStore';
import { promptsFrom } from './questionPrompts';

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
        hit = source().getChapter(translation, book, chapter).then((r) => (r.verses ?? []).map((v) => {
          // Styles of the words (divine name, supplied, words of Christ) come from the markup the Bible pane draws.
          const spans = v.text_html && v.text_html.includes('<span') ? Explore.spansFromHtml(v.text_html) : [];
          return {
            id: v.verse_id, book, chapter: v.chapter, verse: v.verse, text: stripTags(v.text),
            paragraphStart: !!v.is_paragraph_start, ...(spans.length > 0 ? { spans } : {}),
          };
        })).catch((e) => { cache.delete(key); throw e; }); // a failed fetch is not remembered (Retry asks again) and is not "the passage is missing"
        cache.set(key, hit);
      }
      return hit;
    },
  };
}

/**
 * The layout of the content this app version reads, part of the catalog's URL: a catalog kept by the service worker from before an
 * update is never read by new code. Raise it with the module schema's middle number.
 */
const CONTENT_LAYOUT = 4;

/** Badges of every installed explore module, strings in `lang`: `GET /api/explore/badges`. */
export function createBadgeLoader(baseUrl: string = API_BASE, fetchFn: typeof fetch = (...a) => fetch(...a)) {
  return async (lang: string): Promise<Explore.ExploreBadge[]> => {
    const res = await fetchFn(`${baseUrl}/api/explore/badges?lang=${encodeURIComponent(lang || 'en')}&layout=${CONTENT_LAYOUT}`);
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

/** `bible=` takes a module uuid only (the server refuses anything else); an abbreviation asks for the forms of every Bible. */
const BIBLE_UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/**
 * A badge's catalog (names, numbers, spoken words), loaded once per badge and kept by the controller:
 * `GET /api/explore/badges/<key>/catalog?lang=&v=&bible=<uuid>` gives `{ catalog }`; `bible` keeps the payload small.
 * 404 means the server has none (null); any other failure throws so the caller can ask again.
 */
export function createCatalogLoader(baseUrl: string = API_BASE, fetchFn: typeof fetch = (...a) => fetch(...a)) {
  return async (badge: string, lang: string, version: number, bibleUuid: string): Promise<Explore.BadgeCatalog | null> => {
    const bible = BIBLE_UUID.test(bibleUuid) ? `&bible=${encodeURIComponent(bibleUuid)}` : '';
    const url = `${baseUrl}/api/explore/badges/${encodeURIComponent(badge)}/catalog?lang=${encodeURIComponent(lang || 'en')}&v=${encodeURIComponent(String(version))}${bible}`;
    const res = await fetchFn(url);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`API error ${res.status}`);
    const body = (await res.json()) as { catalog?: Explore.BadgeCatalog };
    return body.catalog ?? null;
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

/** The module uuid of a Bible (the key of catalog forms), when the module list carries it; else its abbreviation. */
function bibleUuidOf(translation: string): string {
  const m = moduleStore.availableModules.find((x) => x.abbreviation === translation) as ({ module_uuid?: string } | undefined);
  return m?.module_uuid ?? translation;
}

/**
 * An installed Bible module by its uuid (the official version of a language: blanks, slips and numbers are asked from it):
 * the translation id the text provider takes and the label printed with its verses. Null when it is not installed.
 */
export function installedBibleOf(uuid: string, modules: ReadonlyArray<{ module_uuid?: string; abbreviation: string }> = moduleStore.availableModules as ReadonlyArray<{ module_uuid?: string; abbreviation: string }>): { translation: string; label: string } | null {
  const m = modules.find((x) => x.module_uuid === uuid);
  return m ? { translation: m.abbreviation, label: m.abbreviation } : null;
}

/** The Bible is in the language of the catalog's words: an entry without rows for it may try every known form. */
function sameLanguageAsUi(translation: string): boolean {
  const code = moduleStore.availableModules.find((x) => x.abbreviation === translation)?.language_code;
  const ui = (i18n.language || 'en').split('-')[0]!.toLowerCase();
  return !!code && code.split('-')[0]!.toLowerCase() === ui;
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
    loadCatalog: createCatalogLoader(),
    prompts: promptsFrom((key) => i18n.t(key)),
    bibleUuid: bibleUuidOf,
    installedBible: (uuid) => installedBibleOf(uuid),
    formsFallback: sameLanguageAsUi,
    verifyTestingKey: createTestingKeyVerifier(),
    testingStorage: createTestingStorage(),
    ...(seed !== undefined ? { rng: () => Explore.mulberry32(seed + n++) } : {}),
  });
  if (exploreNoWaitFromUrl()) void controller.forceTesting(true);
  return controller;
}

export function resetExploreForTests(): void {
  controller = null;
}

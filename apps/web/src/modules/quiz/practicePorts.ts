/**
 * Web wiring for Quiz Practice (task 0284): the text port over the Bible data provider, the device id, and the
 * `PracticeService` singleton. Practice progress goes through `getUserData()` (IndexedDB when signed out) -- the
 * approved exception to the web's no-saved-content policy, practice only.
 */
import { QuizPractice, ReadingPlans } from '@bible/core/browser';
import type { VerseData } from '../../types';
import { getShellContext } from '../../host/appHost';
import { moduleStore } from '../../stores/moduleStore';
import { getLocalizedBookName } from '../../utils/bookNames';
import { getUserData } from '../../userdata/userData';
import { API_BASE } from '../../utils/apiUrl';
import i18n from '../../i18n';

export const DEVICE_ID_KEY = 'kth.practice.deviceId';
const CONCURRENCY = 4;

const stripTags = (s: string): string => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

export interface ChapterSource {
  getChapter(module: string, book: number, chapter: number): Promise<{ verses: VerseData[] }>;
}

export function createTextPort(
  source: () => ChapterSource,
  chapterCount: (book: number) => number,
): QuizPractice.PracticeTextPort {
  const cache = new Map<string, Promise<QuizPractice.PracticeVerse[]>>();
  return {
    getBook(translation, book) {
      const key = `${translation}|${book}`;
      let hit = cache.get(key);
      if (!hit) {
        hit = load(source(), translation, book, chapterCount(book));
        hit.catch(() => cache.delete(key));
        cache.set(key, hit);
      }
      return hit;
    },
  };
}

async function load(src: ChapterSource, translation: string, book: number, chapters: number): Promise<QuizPractice.PracticeVerse[]> {
  const results: VerseData[][] = new Array(chapters);
  let next = 0;
  const worker = async () => {
    while (next < chapters) {
      const i = next++;
      results[i] = (await src.getChapter(translation, book, i + 1)).verses;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chapters) }, worker));
  const out: QuizPractice.PracticeVerse[] = [];
  for (const verses of results) {
    for (const v of verses ?? []) {
      out.push({
        id: v.verse_id, book, chapter: v.chapter, verse: v.verse, text: stripTags(v.text),
        paragraphStart: !!v.is_paragraph_start, heading: v.section_heading || undefined,
      });
    }
  }
  return out;
}

let memoryId: string | null = null;

/** This device's id: localStorage, with an in-memory fallback when storage throws. */
export function getDeviceId(): string {
  try {
    const have = localStorage.getItem(DEVICE_ID_KEY);
    if (have) return have;
    const id = randomId();
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return (memoryId ??= randomId());
  }
}

function randomId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** Records over the user-data store, which opens lazily. */
export function lazyRecordPort(open: () => Promise<{ items: Parameters<typeof QuizPractice.userDataRecordPort>[0] }>): QuizPractice.PracticeRecordPort {
  let port: Promise<QuizPractice.PracticeRecordPort> | null = null;
  const get = () => (port ??= open().then((s) => QuizPractice.userDataRecordPort(s.items)));
  return {
    list: async (c) => (await get()).list(c),
    put: async (rows) => (await get()).put(rows),
  };
}

/** Installed practice packs for a UI language: `GET /api/quiz/practice-packs`, kept per language; a failure is not remembered. */
export function createPackLoader(
  language: () => string,
  baseUrl: string = API_BASE,
  fetchFn: typeof fetch = (...a) => fetch(...a),
): () => Promise<readonly QuizPractice.PackDef[]> {
  const cache = new Map<string, Promise<readonly QuizPractice.PackDef[]>>();
  return () => {
    const lang = language() || 'en';
    let hit = cache.get(lang);
    if (!hit) {
      hit = (async () => {
        const res = await fetchFn(`${baseUrl}/api/quiz/practice-packs?lang=${encodeURIComponent(lang)}`);
        if (!res.ok) throw new Error(`API error ${res.status}`);
        const body = (await res.json()) as { packs?: QuizPractice.PackDef[] };
        return body.packs ?? [];
      })();
      hit.catch(() => cache.delete(lang));
      cache.set(lang, hit);
    }
    return hit;
  };
}

let service: QuizPractice.PracticeService | null = null;
let persistenceDenied = false;
let persistenceAsked: Promise<void> | null = null;

export function getPracticeService(): QuizPractice.PracticeService {
  return (service ??= new QuizPractice.PracticeService({
    text: createTextPort(() => getShellContext().providers.bible, chapterCountOf),
    records: lazyRecordPort(getUserData),
    device: { get: getDeviceId },
    bookName: getLocalizedBookName,
    chapterCount: chapterCountOf,
    loadPacks: createPackLoader(() => i18n.language),
  }));
}

function chapterCountOf(book: number): number {
  return moduleStore.getBookByNumber(book)?.chapter_count ?? ReadingPlans.chapterCount(book);
}

/** Asks the browser to keep storage (once); resolves when answered. */
export function ensurePersistenceRequested(): Promise<void> {
  return (persistenceAsked ??= getUserData()
    .then((s) => s.requestPersistence())
    .then((r) => { persistenceDenied = r.supported ? !r.persisted : true; })
    .catch(() => { persistenceDenied = true; }));
}

/** True once the browser has refused (or cannot give) persistent storage. */
export function wasPersistenceDenied(): boolean {
  return persistenceDenied;
}

/** `?practiceSeed=<n>` for deterministic sessions; honoured in dev and test builds only. */
export function practiceSeedFromUrl(search: string = typeof location === 'undefined' ? '' : location.search): number | undefined {
  if (!(import.meta.env.DEV || import.meta.env.MODE === 'test')) return undefined;
  const raw = new URLSearchParams(search).get('practiceSeed');
  const n = raw === null || raw === '' ? NaN : Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export function resetPracticeForTests(): void {
  service = null; persistenceDenied = false; persistenceAsked = null; memoryId = null;
}

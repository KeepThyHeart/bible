/**
 * Renderer side of Quiz Practice (task 0284): the ports core's `QuizPractice.PracticeService` needs.
 * Records go over the quiz module's `practiceList`/`practicePut` channels (user DB, owner `app:practice`);
 * book text comes from the installed Bible via `bibleAPI.getVerses`; the device id is a local,
 * non-synced setting.
 */
import { QuizPractice, ReadingPlans, getBookName } from '@bible/core/browser';
import { createModuleClient } from '../../services/moduleClient';
import type { ModuleClient } from '../../services/moduleClient';
import { bibleAPI } from '../../services/electronAPI';
import { getBookNameFromCache } from '../../utils/verseReference';
import type { QuizApi } from '../../../../electron/modules/quiz/types';

const client = createModuleClient<QuizApi>('quiz');

export function createRecordPort(bridge: () => ModuleClient<QuizApi> = () => client): QuizPractice.PracticeRecordPort {
  return {
    list: (collection) => bridge().practiceList(collection),
    put: async (rows) => {
      // The main process accepts at most 500 rows per call.
      for (let i = 0; i < rows.length; i += 500) await bridge().practicePut(rows.slice(i, i + 500));
    },
  };
}

interface VerseRow {
  verse_id: number;
  text?: string;
  is_paragraph_start?: boolean;
  metadata?: unknown;
}
type GetVerses = (abbr: string, start: number, end: number) => Promise<unknown>;

function headingOf(row: VerseRow): string | undefined {
  const m = row.metadata;
  if (m && typeof m === 'object') {
    const h = (m as Record<string, unknown>).heading ?? (m as Record<string, unknown>).title;
    if (typeof h === 'string' && h.trim()) return h.trim();
  }
  return undefined;
}

/** Text port with a per-(translation, book) cache; a failed load is not cached. */
export function createTextPort(getVerses: GetVerses = (a, s, e) => bibleAPI.getVerses(a, s, e)): QuizPractice.PracticeTextPort {
  const cache = new Map<string, Promise<QuizPractice.PracticeVerse[]>>();
  return {
    getBook(translation, book) {
      const key = `${translation}|${book}`;
      let hit = cache.get(key);
      if (!hit) {
        hit = Promise.resolve(getVerses(translation, book * 1_000_000 + 1001, book * 1_000_000 + 999_999))
          .then((rows) => (Array.isArray(rows) ? (rows as VerseRow[]) : []).map((r): QuizPractice.PracticeVerse => {
            const heading = headingOf(r);
            return {
              id: r.verse_id,
              book: Math.floor(r.verse_id / 1_000_000),
              chapter: Math.floor((r.verse_id % 1_000_000) / 1000),
              verse: r.verse_id % 1000,
              text: r.text ?? '',
              ...(r.is_paragraph_start ? { paragraphStart: true } : {}),
              ...(heading ? { heading } : {}),
            };
          }));
        hit.catch(() => cache.delete(key));
        cache.set(key, hit);
      }
      return hit;
    },
  };
}

const DEVICE_KEY = 'kth.practice.deviceId';

function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** This install's id, kept in renderer localStorage (not in the user DB, so not synced or backed up). */
export function createDeviceIdPort(): QuizPractice.DeviceIdPort {
  let memo: string | null = null;
  return {
    get() {
      if (memo) return memo;
      try {
        memo = window.localStorage.getItem(DEVICE_KEY);
        if (!memo) {
          memo = newId();
          window.localStorage.setItem(DEVICE_KEY, memo);
        }
      } catch {
        memo = memo ?? newId();
      }
      return memo;
    },
  };
}

let service: QuizPractice.PracticeService | null = null;
let practiceLanguage = 'en';

/** The UI language pack strings are read in (falls back to English in the module). */
export function setPracticeLanguage(lang: string): void {
  practiceLanguage = lang || 'en';
}

let devicePort = createDeviceIdPort();

/** Forget this device's id (a new one is made on next use). */
export function resetPracticeDeviceId(): void {
  try { window.localStorage.removeItem(DEVICE_KEY); } catch { /* ignore */ }
  devicePort = createDeviceIdPort();
  service = null;
}

export function getPracticeService(): QuizPractice.PracticeService {
  if (!service) {
    service = new QuizPractice.PracticeService({
      text: createTextPort(),
      records: createRecordPort(),
      device: { get: () => devicePort.get() },
      bookName: (b) => {
        const cached = getBookNameFromCache(b);
        return cached && cached !== 'Unknown' ? cached : getBookName(b);
      },
      chapterCount: (b) => ReadingPlans.chapterCount(b),
      loadPacks: () => client.practicePacks(practiceLanguage),
    });
  }
  return service;
}

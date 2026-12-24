/**
 * Web Worker for client-side Bible SQLite queries via wa-sqlite + OPFS.
 *
 * Opens lite Bible .db files directly from OPFS (no full-DB load into memory)
 * and runs chapter/verse queries locally. This eliminates server round-trips
 * for downloaded translations.
 *
 * NOTE: Verse formatting is `formatVerseFields` from `@bible/core/browser` —
 * the very code the server renders with, so a verse looks the same online and
 * offline. (Only the browser-safe barrel is importable here; the root
 * `@bible/core` entry is CJS and reaches better-sqlite3.)
 *
 * Message protocol:
 *   -> { type: 'openDb', module }
 *   <- { type: 'dbReady', module }
 *   -> { type: 'closeDb', module }
 *   -> { type: 'getChapter', requestId, module, book, chapter }
 *   -> { type: 'getVerse', requestId, module, verseId }
 *   -> { type: 'searchText', requestId, module, query, maxResults }   (offline keyword search)
 *   <- { type: 'result', requestId, data }
 *   <- { type: 'error', requestId, message }
 */

import SQLiteESMFactory from 'wa-sqlite/dist/wa-sqlite-async.mjs';
import { OriginPrivateFileSystemVFS } from 'wa-sqlite/src/examples/OriginPrivateFileSystemVFS.js';
import * as SQLite from 'wa-sqlite';
import {
  formatVerseFields,
  hasWordsOfChrist,
  getFootnotes,
  parseStoredVerseFormatting,
  type VerseFormattingData,
} from '@bible/core/browser';
import { compileMatcher, fold, highlight, isEmptyQuery, parseLocalQuery, plainText } from './localKeywordSearch';

// ── State ──────────────────────────────────────────────────────────────────

type SQLiteAPI = ReturnType<typeof SQLite.Factory>;

let sqlite3: SQLiteAPI | null = null;

/** LRU cache of opened databases (max 3). Values are wa-sqlite numeric DB handles. */
const dbCache = new Map<string, number>();
const dbAccessOrder: string[] = [];
const MAX_CACHED_DBS = 3;

/** Cached per-module: does interlinear_word table exist? (always false for lite DBs) */
const interlinearCache = new Map<string, boolean>();

// ── SQL Helpers ────────────────────────────────────────────────────────────

async function ensureSqlite(): Promise<void> {
  if (sqlite3) return;
  const module = await SQLiteESMFactory({
    locateFile(file: string) {
      // In Vite dev mode, the default relative URL resolves to the SPA fallback (HTML).
      // Serve the .wasm from the public directory instead.
      return `/${file}`;
    },
  });
  sqlite3 = SQLite.Factory(module);
  const vfs = new OriginPrivateFileSystemVFS();
  sqlite3.vfs_register(vfs, true);
}

function touchLru(module: string): void {
  const idx = dbAccessOrder.indexOf(module);
  if (idx !== -1) dbAccessOrder.splice(idx, 1);
  dbAccessOrder.push(module);
}

async function evictIfNeeded(): Promise<void> {
  while (dbCache.size > MAX_CACHED_DBS && dbAccessOrder.length > 0) {
    const oldest = dbAccessOrder.shift()!;
    const handle = dbCache.get(oldest);
    if (handle !== undefined) {
      await sqlite3!.close(handle);
      dbCache.delete(oldest);
      searchTextCache.delete(oldest);
      interlinearCache.delete(oldest);
      postClosed(oldest);
    }
  }
}

function getDb(module: string): number | undefined {
  const handle = dbCache.get(module);
  if (handle !== undefined) touchLru(module);
  return handle;
}

async function checkInterlinearData(db: number): Promise<boolean> {
  let found = false;
  await sqlite3!.exec(db,
    "SELECT COUNT(*) as c FROM sqlite_master WHERE type='table' AND name='interlinear_word'",
    (row) => { found = (row[0] as number) > 0; }
  );
  return found;
}

async function getCoveredBooks(db: number): Promise<number[]> {
  const books: number[] = [];
  await sqlite3!.exec(db,
    'SELECT DISTINCT verse_id / 1000000 as book_number FROM bible_verse ORDER BY book_number',
    (row) => { books.push(row[0] as number); }
  );
  return books;
}

interface RawVerseRow {
  verse_id: number;
  text: string;
  formatting: string | null;
  word_count: number | null;
}

function rowToRawVerse(r: (number | string | Uint8Array | number[] | bigint | null)[]): RawVerseRow {
  return {
    verse_id: r[0] as number,
    text: r[1] as string,
    formatting: r[2] as string | null,
    word_count: r[3] as number | null,
  };
}

/**
 * Columns as the v2 module schema actually defines them:
 * `bible_verse(verse_id, text, formatting, word_count, metadata)`.
 *
 * This asked for `text_plain` and `formatting_data` — v1 names that no module
 * in the registry has had for some time. Every local read therefore failed with
 * `no such column: text_plain`, and `OfflineBibleProvider.getChapter` caught it
 * and fell back to the server. The fallback is what hid the bug: the app worked
 * perfectly, it just downloaded 6.5 MB per translation and then never read a
 * single byte of it. Nothing offline could work either — the "offline" path was
 * the server path with an extra failed query in front of it.
 */
const VERSE_SQL = 'SELECT verse_id, text, formatting, word_count FROM bible_verse';

async function queryChapter(db: number, book: number, chapter: number): Promise<RawVerseRow[]> {
  const startId = book * 1000000 + chapter * 1000;
  const endId = startId + 999;
  const rows: RawVerseRow[] = [];
  for await (const stmt of sqlite3!.statements(db, `${VERSE_SQL} WHERE verse_id BETWEEN ? AND ? ORDER BY verse_id`)) {
    sqlite3!.bind_collection(stmt, [startId, endId]);
    while (await sqlite3!.step(stmt) === SQLite.SQLITE_ROW) {
      rows.push(rowToRawVerse(sqlite3!.row(stmt)));
    }
  }
  return rows;
}

async function querySingleVerse(db: number, verseId: number): Promise<RawVerseRow | null> {
  let result: RawVerseRow | null = null;
  for await (const stmt of sqlite3!.statements(db, `${VERSE_SQL} WHERE verse_id = ?`)) {
    sqlite3!.bind_collection(stmt, [verseId]);
    if (await sqlite3!.step(stmt) === SQLite.SQLITE_ROW) {
      result = rowToRawVerse(sqlite3!.row(stmt));
    }
  }
  return result;
}

/**
 * Every verse of a module as folded plain text, for offline keyword search. Read once per module
 * (a whole Bible is a few MB) and kept while the module stays open.
 */
const searchTextCache = new Map<string, Array<{ row: RawVerseRow; plain: string; folded: string }>>();

async function searchText(db: number, module: string, query: string, maxResults: number) {
  let verses = searchTextCache.get(module);
  if (!verses) {
    // One pass, whole rows kept: formatting a match needs no second query, which could interleave
    // with a chapter read on the same connection.
    const all: Array<{ row: RawVerseRow; plain: string; folded: string }> = [];
    await sqlite3!.exec(db, `${VERSE_SQL} ORDER BY verse_id`, (r) => {
      const row = rowToRawVerse(r);
      const plain = plainText(String(row.text ?? ''));
      all.push({ row, plain, folded: fold(plain) });
    });
    verses = all;
    searchTextCache.set(module, verses);
  }
  const q = parseLocalQuery(query);
  if (isEmptyQuery(q)) return { results: [], totalAvailable: 0, bookCounts: {} };
  const matches = compileMatcher(q);
  const bookCounts: Record<number, number> = {};
  const hits: number[] = [];
  let total = 0;
  for (let i = 0; i < verses.length; i++) {
    if (!matches(verses[i].folded)) continue;
    total++;
    const book = Math.floor(verses[i].row.verse_id / 1000000);
    bookCounts[book] = (bookCounts[book] ?? 0) + 1;
    if (hits.length < maxResults) hits.push(i);
  }
  const results = [];
  for (const i of hits) {
    const f = formatRow(verses[i].row);
    results.push({ verseId: f.verse_id, text: f.text_html, snippet: highlight(verses[i].plain, q) });
  }
  return { results, totalAvailable: total, bookCounts };
}

function formatRow(row: RawVerseRow) {
  // `formatting` is the v2 structured payload ({v, block, spans}); it must be
  // projected to the legacy keys formatVerseFields reads, as the server's
  // BibleVerse does. Passing the raw JSON dropped every span (no red letters).
  const fd: VerseFormattingData | undefined = parseStoredVerseFormatting(row.formatting);
  const { textHtml, isParagraphStart, sectionHeading } = formatVerseFields(row.text, fd);
  const footnotes = getFootnotes(fd);

  const bookNumber = Math.floor(row.verse_id / 1000000);
  const remainder = row.verse_id % 1000000;
  const chapter = Math.floor(remainder / 1000);
  const verseNum = remainder % 1000;

  return {
    verse_id: row.verse_id,
    book_number: bookNumber,
    chapter,
    verse: verseNum,
    text: row.text,
    text_html: textHtml,
    is_paragraph_start: isParagraphStart,
    words_of_christ: hasWordsOfChrist(fd),
    footnotes: footnotes.length > 0 ? footnotes : undefined,
    section_heading: sectionHeading,
  };
}

// ── Message Handler ────────────────────────────────────────────────────────

/**
 * Messages are handled strictly one at a time.
 *
 * wa-sqlite's async (Asyncify) build is not re-entrant: two calls in flight at
 * once share the wasm stack, and an `await` inside one lets the other run. An
 * `async` onmessage does exactly that — `preload()` posts an openDb for every
 * downloaded translation in the same tick — and the interleaved opens could
 * leave a handle registered under one module pointing at another module's
 * file. The reader then showed e.g. ASV text labelled KJV (no red letters,
 * lowercase verse starts) until a hard reload rebuilt the worker.
 */
let queue: Promise<void> = Promise.resolve();

self.onmessage = (e: MessageEvent) => {
  queue = queue.then(() => handleMessage(e.data));
};

/** The module's own abbreviation, from module_info (null if the table is absent). */
async function readAbbreviation(db: number): Promise<string | null> {
  let abbr: string | null = null;
  try {
    await sqlite3!.exec(db, 'SELECT abbreviation FROM module_info LIMIT 1', (row) => {
      abbr = row[0] == null ? null : String(row[0]);
    });
  } catch {
    return null;
  }
  return abbr;
}

/** Tell the proxy a module is no longer open, so it stops routing reads here. */
function postClosed(module: string): void {
  self.postMessage({ type: 'dbClosed', module });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the protocol above, untyped on the wire
async function handleMessage(msg: any): Promise<void> {

  try {
    switch (msg.type) {
      case 'openDb': {
        await ensureSqlite();
        const moduleName = msg.module as string;
        // Close existing if re-opening same module
        if (dbCache.has(moduleName)) {
          await sqlite3!.close(dbCache.get(moduleName)!);
          dbCache.delete(moduleName);
        }
        // Open OPFS file directly — path matches OfflineStorageManager's storage layout
        const db = await sqlite3!.open_v2(`modules/${moduleName}.db`);
        // Guard: never serve a file under another module's name.
        const actual = await readAbbreviation(db);
        if (actual !== null && actual.toLowerCase() !== moduleName.toLowerCase()) {
          await sqlite3!.close(db);
          throw new Error(`modules/${moduleName}.db holds ${actual}, not ${moduleName}`);
        }
        dbCache.set(moduleName, db);
        touchLru(moduleName);
        await evictIfNeeded();
        interlinearCache.set(moduleName, await checkInterlinearData(db));
        self.postMessage({ type: 'dbReady', module: moduleName });
        break;
      }

      case 'closeDb': {
        const handle = dbCache.get(msg.module);
        if (handle !== undefined) {
          await sqlite3!.close(handle);
          dbCache.delete(msg.module);
          searchTextCache.delete(msg.module);
          interlinearCache.delete(msg.module);
          const idx = dbAccessOrder.indexOf(msg.module);
          if (idx !== -1) dbAccessOrder.splice(idx, 1);
        }
        break;
      }

      case 'getChapter': {
        const db = getDb(msg.module);
        if (db === undefined) {
          postClosed(msg.module);
          self.postMessage({ type: 'error', requestId: msg.requestId, message: `Module ${msg.module} not open` });
          return;
        }

        const rows = await queryChapter(db, msg.book, msg.chapter);
        const verses = rows.map(formatRow);
        const hasInterlinear = interlinearCache.get(msg.module) ?? false;

        const data: Record<string, unknown> = {
          verses,
          hasInterlinearData: hasInterlinear,
        };

        if (verses.length === 0) {
          data.coveredBooks = await getCoveredBooks(db);
        }

        self.postMessage({ type: 'result', requestId: msg.requestId, data });
        break;
      }

      case 'searchText': {
        const db = getDb(msg.module);
        if (db === undefined) {
          postClosed(msg.module);
          self.postMessage({ type: 'error', requestId: msg.requestId, message: `Module ${msg.module} not open` });
          return;
        }
        const data = await searchText(db, msg.module, String(msg.query ?? ''), Number(msg.maxResults) || 500);
        self.postMessage({ type: 'result', requestId: msg.requestId, data });
        break;
      }

      case 'getVerse': {
        const db = getDb(msg.module);
        if (db === undefined) {
          postClosed(msg.module);
          self.postMessage({ type: 'error', requestId: msg.requestId, message: `Module ${msg.module} not open` });
          return;
        }

        const row = await querySingleVerse(db, msg.verseId);
        if (!row) {
          self.postMessage({ type: 'error', requestId: msg.requestId, message: 'Verse not found' });
          return;
        }

        self.postMessage({ type: 'result', requestId: msg.requestId, data: formatRow(row) });
        break;
      }
    }
  } catch (err) {
    const requestId = msg.requestId;
    const message = err instanceof Error ? err.message : String(err);
    if (requestId != null) {
      self.postMessage({ type: 'error', requestId, message });
    } else {
      // Not tied to a request (an openDb): name the module so only its opener rejects.
      self.postMessage({ type: 'error', requestId: -1, module: msg.module, message });
    }
  }
}

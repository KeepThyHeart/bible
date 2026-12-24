/**
 * Offline-aware Bible data provider.
 *
 * When a module's DB is already open in the worker, queries it locally (instant).
 * When not yet open, serves from the server API while opening the DB in the
 * background so the next navigation is local. Transparent to consumers — same
 * IBibleDataProvider interface.
 */

import type { IBibleDataProvider, BatchVerseTexts, VotdData } from '../providers/interfaces';
import { getLocalizedBookName } from '../utils/bookNames';
import type { SearchResultSet } from '../types';
import type { ChapterData, VerseData, BookTopicsData } from '../types';
import type { BibleWorkerProxy } from './BibleWorkerProxy';
import { offlineStore } from '../stores/offlineStore';
import { setModuleDbCloser } from './moduleAssets';
import { OpfsModuleStore } from './OpfsModuleStore';

/**
 * True only when OPFS positively reports modules/<abbr>.db as absent. Any error
 * (OPFS unavailable, transient failure) answers false: "unknown" is not "missing".
 */
async function opfsFileIsMissing(module: string): Promise<boolean> {
  try {
    const exists = await new OpfsModuleStore().exists({
      assetId: '', kind: 'module', version: '', path: `${module}.db`, url: '', size: 0,
    });
    return !exists;
  } catch {
    return false;
  }
}

export class OfflineBibleProvider implements IBibleDataProvider {
  private loadingModules = new Set<string>();

  /**
   * Per module, whether the server ever reported interlinear data.
   *
   * The downloaded lite DB carries only module_info/bible_verse, so a local
   * read always answers `hasInterlinearData: false`. Without this the flag
   * flipped to false on the first chapter served locally, even though
   * /api/interlinear still serves that module's words from the full DB.
   */
  private serverHasInterlinear = new Map<string, boolean>();

  constructor(
    private server: IBibleDataProvider,
    private workerProxy: BibleWorkerProxy,
    private fileIsMissing: (module: string) => Promise<boolean> = opfsFileIsMissing,
  ) {
    // Module updates/removals must release the worker's OPFS handle before replacing the file.
    setModuleDbCloser((abbr) => this.workerProxy.closeDb(abbr));
  }

  /**
   * True once the module's database is open in the worker — the same condition
   * `getChapter` uses to take its local fast path. "Downloaded" is deliberately
   * not enough: a downloaded-but-unopened module still goes to the server.
   */
  isServedLocally(module: string): boolean {
    return this.workerProxy.isModuleOpen(module);
  }

  async getChapter(module: string, book: number, chapter: number): Promise<ChapterData> {
    // Fast path: DB already open in the worker — query locally
    if (this.workerProxy.isModuleOpen(module)) {
      try {
        const t0 = performance.now();
        const data = await this.workerProxy.getChapter(module, book, chapter);
        offlineStore.touchModule(module);
        console.debug(`[OfflineBible] LOCAL ${module} ${book}/${chapter}: ${(performance.now()-t0).toFixed(1)}ms`);
        return this.withKnownInterlinear(module, data);
      } catch (err) {
        console.warn(`[OfflineBible] Local read failed for ${module}, falling back to server:`, err);
      }
    }

    // Module downloaded but not yet open — start opening in the background.
    const isDownloaded = offlineStore.isModuleDownloaded(module);
    if (isDownloaded) {
      this.openDbInBackground(module);
    }

    // Try the server first (faster than waiting for DB open on first load).
    // If the server fails and we have a local copy, wait for the DB to open
    // and query locally — graceful degradation when the server is down.
    try {
      const t0 = performance.now();
      const data = await this.server.getChapter(module, book, chapter);
      this.serverHasInterlinear.set(module, data.hasInterlinearData);
      console.debug(`[OfflineBible] SERVER ${module} ${book}/${chapter}: ${(performance.now()-t0).toFixed(1)}ms`);
      return data;
    } catch (serverErr) {
      if (!isDownloaded) throw serverErr;

      console.warn(`[OfflineBible] Server failed for ${module}, waiting for local DB:`, serverErr);
      try {
        await this.workerProxy.openDb(module);
        const t0 = performance.now();
        const data = await this.workerProxy.getChapter(module, book, chapter);
        offlineStore.touchModule(module);
        console.debug(`[OfflineBible] LOCAL-FALLBACK ${module} ${book}/${chapter}: ${(performance.now()-t0).toFixed(1)}ms`);
        return this.withKnownInterlinear(module, data);
      } catch (localErr) {
        // Local fallback also failed — throw the original server error
        console.error(`[OfflineBible] Local fallback also failed for ${module}:`, localErr);
        throw serverErr;
      }
    }
  }

  async getVerse(module: string, verseId: number): Promise<VerseData> {
    if (this.workerProxy.isModuleOpen(module)) {
      try {
        const data = await this.workerProxy.getVerse(module, verseId);
        offlineStore.touchModule(module);
        return data;
      } catch (err) {
        console.warn(`[OfflineBible] Local verse read failed for ${module}, falling back to server:`, err);
      }
    }

    const isDownloaded = offlineStore.isModuleDownloaded(module);
    if (isDownloaded) {
      this.openDbInBackground(module);
    }

    try {
      return await this.server.getVerse(module, verseId);
    } catch (serverErr) {
      if (!isDownloaded) throw serverErr;

      console.warn(`[OfflineBible] Server failed for verse ${verseId}, waiting for local DB:`, serverErr);
      try {
        await this.workerProxy.openDb(module);
        const data = await this.workerProxy.getVerse(module, verseId);
        offlineStore.touchModule(module);
        return data;
      } catch (localErr) {
        console.error(`[OfflineBible] Local verse fallback also failed for ${module}:`, localErr);
        throw serverErr;
      }
    }
  }

  /** Re-assert interlinear availability the lite DB cannot see for itself. */
  private withKnownInterlinear(module: string, data: ChapterData): ChapterData {
    if (data.hasInterlinearData) return data;
    if (!this.serverHasInterlinear.get(module)) return data;
    return { ...data, hasInterlinearData: true };
  }

  getVerseTexts(module: string, verseIds: number[]): Promise<BatchVerseTexts> {
    // Batch fetch — always delegate to server for now (worker proxy doesn't support batch yet)
    return this.server.getVerseTexts(module, verseIds);
  }

  // These are not stored in module DBs — always delegate to server
  getBookTopics(book: number): Promise<BookTopicsData> {
    return this.server.getBookTopics(book);
  }

  /**
   * Keyword search in a downloaded Bible, for when the server cannot be reached: the first of
   * `modules` that is downloaded, else the most recently used downloaded Bible. Null when no Bible
   * is downloaded. Plain whole-word matching; see `localKeywordSearch.ts`.
   */
  async localKeywordSearch(query: string, modules: string[], pageSize = 50): Promise<SearchResultSet | null> {
    const bibles = offlineStore.downloadedModules.filter(m => m.type === 'bible');
    const module = modules.find(m => bibles.some(b => b.abbreviation === m))
      ?? [...bibles].sort((a, b) => (b.lastUsedAt ?? b.downloadedAt).localeCompare(a.lastUsedAt ?? a.downloadedAt))[0]?.abbreviation;
    if (!module) return null;
    await this.workerProxy.openDb(module);
    const data = await this.workerProxy.searchText(module, query, LOCAL_SEARCH_MAX_RESULTS);
    const all = data.results.map(r => ({
      verseId: r.verseId,
      reference: localReference(r.verseId),
      text: r.text,
      snippet: r.snippet,
      module,
      type: 'exact' as const,
    }));
    const results = all.slice(0, pageSize);
    return { results, total: results.length, totalAvailable: data.totalAvailable, bookCounts: data.bookCounts };
  }

  getVerseOfTheDay(): Promise<VotdData> {
    return this.server.getVerseOfTheDay();
  }

  /**
   * Eagerly open the worker DB for every downloaded module on app boot, so the
   * very first Bible request after launch can hit the fast local path instead
   * of waiting on the server. Fire-and-forget; the lazy path in getChapter/
   * getVerse remains the safety net if this is never called or fails.
   */
  preload(): Promise<void> {
    // Only Bible DBs are opened by the worker; other module types are served by the server API.
    const modules = offlineStore.downloadedModules.filter(m => m.type === 'bible').map(m => m.abbreviation);
    for (const module of modules) {
      this.openDbInBackground(module);
    }
    return Promise.resolve();
  }

  /**
   * Open a module DB in the worker in the background (fire-and-forget).
   * wa-sqlite opens the OPFS file directly — no need to read into memory first.
   * The next getChapter/getVerse call will hit the fast local path.
   */
  private openDbInBackground(module: string): void {
    if (this.workerProxy.isModuleOpen(module)) return;
    if (this.loadingModules.has(module)) return;

    this.loadingModules.add(module);
    const t0 = performance.now();

    (async () => {
      try {
        await this.workerProxy.openDb(module);
        console.debug(`[OfflineBible] Background open ${module}: ${(performance.now()-t0).toFixed(1)}ms — next nav will be local`);
      } catch (err) {
        // W-058: openDb also fails for reasons that say nothing about the file —
        // offline, the worker's wa-sqlite .wasm may not load. Only drop the entry
        // when OPFS positively reports the file gone (browser evicted it).
        if (await this.fileIsMissing(module)) {
          console.debug(`[OfflineBible] OPFS file missing for ${module} — removing stale offline entry`);
          offlineStore.removeDownloadedModule(module);
        } else {
          console.debug(`[OfflineBible] Background open of ${module} failed; keeping offline entry`, err);
        }
      } finally {
        this.loadingModules.delete(module);
      }
    })();
  }
}

/** Matches returned by an offline keyword search, as the server caps its own. */
const LOCAL_SEARCH_MAX_RESULTS = 2000;

/** "John 3:16" in the reader's language, from a verse id. */
function localReference(verseId: number): string {
  const book = Math.floor(verseId / 1000000);
  const chapter = Math.floor((verseId % 1000000) / 1000);
  const verse = verseId % 1000;
  return `${getLocalizedBookName(book)} ${chapter}:${verse}`;
}

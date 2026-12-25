/// <reference lib="webworker" />
/**
 * The phone's local backend worker (task 0279 round 2, design section 4, subtask L1).
 *
 * It answers the same service calls the web server and the desktop main process answer, from module files held on the
 * device. The UI side (`LocalBackendClient`, owned by L2) posts `RpcRequest`s ({ id, svc, op, args }); this worker runs
 * core's `dispatch` on `createServices(ctx)` and posts back the `RpcResponse`. Nothing here is bundled into the web
 * site's other workers: only the phone build (`isPhoneBuild()`) starts it.
 *
 * Design choices (the reviewer's checklist):
 *
 * 1. Pool. ONE sqlite-wasm `opfs-sahpool` VFS named `kth-modules` holds every module file (`/KJV.db`, ...). It is a
 *    different pool directory from the user DB worker's `kth-userdb` pool, so the two workers never fight over OPFS
 *    access handles. sahpool is synchronous, which is what lets core's sync `ISql` repositories run unchanged. The
 *    pool cannot rename files, so a module lives under `KJV.db` or `KJV.next.db`: a replacement is imported under the
 *    name the old copy does not use, validated, and only then is the old copy unlinked (a failed import costs nothing;
 *    it falls back to unlink-first only when free space is below the file size). Reads of a committed file go through
 *    SQLite's `sqlite_dbpage` on the read-only connection, one 1 MiB chunk at a time (`local.readChunk`), never a
 *    whole-file export.
 *    Connections are opened read-only (`query_only`) and kept in an LRU of 6 (`cache_size` 2 MB each). The LRU is
 *    trimmed only at the start of a call, never during one, because a service may hold several repositories at once.
 *
 * 2. Registry. An in-memory `MainDatabase` (core's schema) rebuilt at start and after every import or removal by
 *    reading each file's `module_info` once (`LocalRegistry`). No persistent second registry exists, so nothing can
 *    drift from the files. Books are seeded from core's KJV verse counts. A module whose compression this build
 *    cannot read (zstd with a dictionary) is listed by `local.status()` as `unsupported` with a message and gets no
 *    registry row, so services never touch it and nothing crashes.
 *
 * 3. Services. `createServices(ctx)` with `limits: {}` (no caps on a private device), `site` undefined (everything
 *    visible), and the desktop-style options (no module check for word study; the quiz is uncapped and an empty
 *    catalogue is not an error). `ModuleSource` is `LocalModuleSource`: sync lookups, no `ensure()`.
 *
 * 4. Migration. Round 1 wrote plain OPFS files `modules/<abbr>.db`. After the registry is built (so calls for modules
 *    already in the pool are answered at once) each such file is streamed into the pool in 1 MiB slices in the
 *    background, and the original is deleted only after the pool copy is the same size. The registry is rescanned
 *    after every file. A file is skipped (reported by `local.migration`) when free space is short, and a file that
 *    failed for another reason is not retried until it changes (marks in `modules/.migration.json`).
 *
 * 5. Control calls. Anything that is not a core service goes through the same envelope with `svc: 'local'`:
 *    `status`, `rescan`, `remove`, `has`, `importBegin/importChunk/importEnd/importAbort`, `readChunk/readEnd`.
 *    `importChunk` resolves only when the pool has consumed the chunk, so the sender is paced by the writes.
 *
 * Browser SHA-256 is hash-wasm (`configureSha256Factory`), codecs are the browser set (`none`, fflate deflate, fzstd).
 */
import {
  ServiceError,
  configureDefaultCodecRegistry,
  createBrowserCodecRegistry,
  createServices,
  dispatchAsync,
  SearchApiService,
  type Services,
  type Sync,
} from '@bible/core/browser';
import { createWasmSql } from '../userdb/createWasmSql';
import { SidecarFts5Provider } from '../../../../packages/core/src/Data/Access/Fts5/SidecarFts5Provider';
import { configureModuleKeywordIndex } from '../../../../packages/core/src/Data/Access/Fts5/ModuleKeywordIndex';
import { BibleSearchService } from '../../../../packages/core/src/Services/BibleSearchService';
import { WordFamilyService } from '../../../../packages/core/src/Services/WordFamilyService';
import type { IBibleRepository } from '../../../../packages/core/src/Data/Repositories/IBibleRepository';
import type { IDictionaryRepository } from '../../../../packages/core/src/Data/Repositories/IDictionaryRepository';
import type { SearchHost } from '../../../../packages/core/src/Services/Api/search/SearchApiService';
import { KWI_DIR, PoolIndexFs } from './search/poolIndexFs';
import { createPoolSidecarOpener, type Sqlite3Like } from './search/poolSidecarOpener';
import { QUOTA_TAG, UNSUPPORTED_TAG, isQuotaError } from './errors';
import { LocalModuleSource } from './localModuleSource';
import { LocalRegistry, type LocalModuleInfo } from './localRegistry';
import { POOL_VFS_NAME, ModuleBusyError, ModulePool, isPoolFileName, sideNameOf, type SahPoolLike } from './modulePool';
import {
  VerseOfTheDayService,
  configureSha256Factory,
  type ICodecRegistry,
  type RpcRequest,
  type RpcResponse,
  type Sha256Factory,
} from './coreDeep';

type ISql = Sync.ISql;

// ---------------------------------------------------------------------------------------------------------------------
// Legacy (round 1) OPFS files
// ---------------------------------------------------------------------------------------------------------------------

/** The old plain-OPFS `modules/` directory, as the migration needs it. */
export interface LegacyModulesDir {
  list(): Promise<string[]>;
  size(name: string): Promise<number>;
  /** Bytes [from, to) of the file. */
  read(name: string, from: number, to: number): Promise<Uint8Array>;
  remove(name: string): Promise<void>;
  /** A value that changes when the file changes (size + modified time). */
  signature?(name: string): Promise<string>;
  /** Files that failed before, by name -> signature. */
  loadMarks?(): Promise<Record<string, string>>;
  saveMarks?(marks: Record<string, string>): Promise<void>;
}

export interface MigrationReport {
  moved: string[];
  alreadyThere: string[];
  failed: Array<{ file: string; error: string }>;
  /** Left where they were: not enough space, or failed before and unchanged. */
  skipped: Array<{ file: string; reason: string; neededBytes?: number; freeBytes?: number }>;
  /** Files not handled yet. */
  pending: string[];
  running: boolean;
}

export const emptyMigrationReport = (): MigrationReport => ({ moved: [], alreadyThere: [], failed: [], skipped: [], pending: [], running: false });

const MIGRATE_SLICE = 1024 * 1024;
/** Free space kept beyond a file's size while copying. */
const SPACE_MARGIN = 16 * 1024 * 1024;

export interface MigrateOptions {
  freeBytes?: () => Promise<number | null>;
  /** Called after each file was moved (rescan the registry). */
  afterFile?: (file: string) => void;
  /** Resolves when no module import is running; `begin` marks the file as being copied. */
  begin?: (file: string) => Promise<void>;
  end?: (file: string) => void;
  report?: MigrationReport;
}

export async function migrateLegacyModules(dir: LegacyModulesDir, pool: ModulePool, opts: MigrateOptions = {}): Promise<MigrationReport> {
  const report = opts.report ?? emptyMigrationReport();
  report.running = true;
  try {
    let names: string[];
    try {
      names = (await dir.list()).filter((n) => isPoolFileName(n));
    } catch {
      return report;
    }
    report.pending = [...names];
    let marks: Record<string, string> = {};
    try {
      marks = (await dir.loadMarks?.()) ?? {};
    } catch {
      marks = {};
    }
    for (const file of names) {
      try {
        const size = await dir.size(file);
        const sig = dir.signature ? await dir.signature(file) : String(size);
        if (marks[file] !== undefined && marks[file] === sig) {
          report.skipped.push({ file, reason: 'An earlier attempt to move this file failed; it will be tried again when the file changes.' });
          continue;
        }
        if (pool.has(file) && pool.sizeOf(file) === size) {
          pool.evict(file);
          await dir.remove(file);
          report.alreadyThere.push(file);
          continue;
        }
        const free = await opts.freeBytes?.();
        if (free !== null && free !== undefined && free < size + SPACE_MARGIN) {
          report.skipped.push({ file, reason: 'Not enough free storage to move this module to the new library.', neededBytes: size + SPACE_MARGIN, freeBytes: free });
          continue;
        }
        await opts.begin?.(file);
        try {
          const target = pool.importTarget(file);
          let at = 0;
          let written: number;
          try {
            written = await pool.importInto(target, async () => {
              if (at >= size) return undefined;
              const chunk = await dir.read(file, at, Math.min(size, at + MIGRATE_SLICE));
              at += chunk.length;
              return chunk.length ? chunk : undefined;
            });
            if (written !== size) throw new Error(`copied ${written} of ${size} bytes`);
          } catch (e) {
            pool.discard(target);
            throw e;
          }
          pool.settle(file, target);
          await dir.remove(file);
          report.moved.push(file);
          opts.afterFile?.(file);
        } finally {
          opts.end?.(file);
        }
      } catch (e) {
        if (isQuotaError(e)) {
          report.skipped.push({ file, reason: 'Storage is full: this module could not be moved to the new library.' });
        } else {
          report.failed.push({ file, error: e instanceof Error ? e.message : String(e) });
          try {
            marks[file] = dir.signature ? await dir.signature(file) : String(await dir.size(file));
            await dir.saveMarks?.(marks);
          } catch {
            /* the mark is an optimisation */
          }
        }
      } finally {
        report.pending = report.pending.filter((n) => n !== file);
      }
    }
    return report;
  } finally {
    report.running = false;
    report.pending = [];
  }
}

/** The real directory: OPFS `modules/`, or null when round 1 never wrote one. */
async function openLegacyOpfsDir(): Promise<LegacyModulesDir | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('modules');
    return {
      async list() {
        const out: string[] = [];
        for await (const [name, handle] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
          if (handle.kind === 'file') out.push(name);
        }
        return out;
      },
      async size(name) {
        return (await (await dir.getFileHandle(name)).getFile()).size;
      },
      async read(name, from, to) {
        const file = await (await dir.getFileHandle(name)).getFile();
        return new Uint8Array(await file.slice(from, to).arrayBuffer());
      },
      async remove(name) {
        await dir.removeEntry(name);
      },
      async signature(name) {
        const f = await (await dir.getFileHandle(name)).getFile();
        return `${f.size}:${f.lastModified}`;
      },
      async loadMarks() {
        try {
          const f = await (await dir.getFileHandle('.migration.json')).getFile();
          const json = JSON.parse(await f.text()) as unknown;
          return json && typeof json === 'object' ? (json as Record<string, string>) : {};
        } catch {
          return {};
        }
      },
      async saveMarks(marks) {
        const w = await (await dir.getFileHandle('.migration.json', { create: true })).createWritable();
        await w.write(JSON.stringify(marks));
        await w.close();
      },
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// SHA-256 (hash-wasm)
// ---------------------------------------------------------------------------------------------------------------------

interface HashWasmHasher {
  init(): unknown;
  update(data: Uint8Array): unknown;
  digest(kind: 'binary'): Uint8Array;
}

/**
 * hash-wasm hashers are created asynchronously but used synchronously, and one hasher object is one hash at a time.
 * `contentDigest` asks the factory for a hasher per digest, synchronously, so keep a few ready and hand them out;
 * a hasher returns to the pool when its digest is taken.
 */
export async function createHashWasmSha256Factory(
  createSha256: () => Promise<HashWasmHasher>,
  count = 2,
): Promise<Sha256Factory> {
  const idle: HashWasmHasher[] = [];
  for (let i = 0; i < count; i++) idle.push(await createSha256());
  return {
    create() {
      const h = idle.pop();
      if (!h) throw new Error('All SHA-256 hashers are in use');
      h.init();
      let done = false;
      return {
        update: (bytes: Uint8Array) => {
          if (done) throw new Error('SHA-256 hasher already finished');
          h.update(bytes);
        },
        digest: () => {
          if (done) throw new Error('SHA-256 hasher already finished');
          done = true;
          const out = new Uint8Array(h.digest('binary'));
          idle.push(h);
          return out;
        },
      };
    },
  };
}

async function loadHashWasmFactory(): Promise<Sha256Factory> {
  const { createSHA256 } = await import('hash-wasm');
  return createHashWasmSha256Factory(createSHA256 as unknown as () => Promise<HashWasmHasher>);
}

// ---------------------------------------------------------------------------------------------------------------------
// Import sessions: push-style chunks -> pull-style importDb
// ---------------------------------------------------------------------------------------------------------------------

class ImportSession {
  private queue: Array<{ chunk: Uint8Array; ack: () => void; fail: (e: unknown) => void }> = [];
  private waiter: { resolve: (c: Uint8Array | undefined) => void; reject: (e: unknown) => void } | null = null;
  private ended = false;
  private failure: unknown = null;
  readonly done: Promise<number>;
  bytes = 0;
  /** Time of the last chunk (or the begin): a session idle for too long is stale and gives up its lock. */
  lastActive: number;

  constructor(
    /** The logical module file (`KJV.db`). */
    readonly file: string,
    /** The physical pool name being written (`KJV.db` or `KJV.next.db`). */
    readonly target: string,
    /** True when the old copy was removed first (low space): a failure leaves no module. */
    readonly inPlace: boolean,
    now: number,
    start: (pull: () => Promise<Uint8Array | undefined>) => Promise<number>,
  ) {
    this.lastActive = now;
    this.done = start(() => this.pull());
    this.done.catch((e) => this.abort(e));
  }

  private pull(): Promise<Uint8Array | undefined> {
    if (this.failure) return Promise.reject(this.failure);
    const next = this.queue.shift();
    if (next) {
      next.ack();
      return Promise.resolve(next.chunk);
    }
    if (this.ended) return Promise.resolve(undefined);
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
    });
  }

  push(chunk: Uint8Array, now: number): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    if (this.ended) return Promise.reject(new Error('The import has ended'));
    this.lastActive = now;
    this.bytes += chunk.length;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve(chunk);
      return Promise.resolve();
    }
    return new Promise((ack, fail) => this.queue.push({ chunk, ack, fail }));
  }

  end(): void {
    this.ended = true;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve(undefined);
    }
  }

  abort(error: unknown): void {
    if (!this.failure) this.failure = error ?? new Error('Import cancelled');
    this.ended = true;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(this.failure);
    }
    for (const q of this.queue.splice(0)) q.fail(this.failure);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The backend
// ---------------------------------------------------------------------------------------------------------------------

export interface LocalBackendDeps {
  /** The started `opfs-sahpool` util (a fake in tests). */
  pool: SahPoolLike;
  /** An empty in-memory database for the registry. */
  createMainSql(): ISql;
  /** Default: the browser codec set. */
  codecs?: ICodecRegistry;
  /** Default: hash-wasm, loaded in the background; a failure there is ignored (no service needs a digest today). */
  sha256?: () => Promise<Sha256Factory>;
  /** Default: OPFS `modules/`. `null` = nothing to migrate. */
  legacyDir?: () => Promise<LegacyModulesDir | null>;
  maxOpen?: number;
  /** Test hook for `createSql` (default: sqlite-wasm adapter). */
  createSql?: (db: unknown, path: string) => ISql;
  /** Free storage in bytes, or null when unknown. Default: `navigator.storage.estimate()`. */
  freeBytes?: () => Promise<number | null>;
  /** Milliseconds clock (default `Date.now`). */
  now?: () => number;
  /** An import with no chunk for this long gives up the import lock (default 2 min). */
  importIdleMs?: number;
  /** The sqlite-wasm namespace. Without it keyword search is unsupported (`local.searchIndexStatus` says so). */
  sqlite3?: Sqlite3Like;
  /** Build the preferred Bible's keyword index in the background after start and after each install (default false). */
  autoIndex?: boolean;
  /** Result caps (default 5000 each, as on the web). */
  searchLimits?: { maxKeyword: number; maxStrongs: number };
}

export type SearchIndexState = 'ready' | 'building' | 'unbuilt' | 'failed' | 'unsupported';

export interface LocalBackend {
  handle(req: RpcRequest): Promise<RpcResponse>;
  services: Services;
  registry: LocalRegistry;
  pool: ModulePool;
  /** Live report of the background migration of round-1 files. */
  migration: MigrationReport;
  /** Resolves when the background migration has finished (never rejects). */
  migrationDone: Promise<MigrationReport>;
  /** Resolves when no keyword-index build is queued or running. */
  indexesIdle(): Promise<void>;
}

export const IMPORT_IDLE_MS = 2 * 60 * 1000;

function requireFile(v: unknown): string {
  if (typeof v !== 'string' || !isPoolFileName(v)) throw new ServiceError('invalid_input', 'Not a usable module file name');
  return v;
}

async function defaultFreeBytes(): Promise<number | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    return est && typeof est.quota === 'number' && typeof est.usage === 'number' ? Math.max(0, est.quota - est.usage) : null;
  } catch {
    return null;
  }
}

/** Both copies of a module exist (an import was interrupted between validating the new copy and removing the old): keep one. */
function settleInterruptedSwaps(pool: ModulePool, registry: LocalRegistry, codecs: ICodecRegistry): void {
  for (const file of pool.files()) {
    const side = sideNameOf(file);
    if (!pool.pool.getFileNames().some((n) => n.replace(/^\/+/, '') === side) || !pool.pool.getFileNames().some((n) => n.replace(/^\/+/, '') === file)) continue;
    const plain = registry.probe(pool, codecs, file);
    const next = registry.probe(pool, codecs, side, file);
    let keep: string;
    if (plain.state === 'ok' && next.state !== 'ok') keep = file;
    else if (next.state === 'ok' && plain.state !== 'ok') keep = side;
    else keep = (next.version ?? '').localeCompare(plain.version ?? '', undefined, { numeric: true }) >= 0 ? side : file;
    pool.discard(keep === file ? side : file);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// On-device keyword and Strong's search (task 0279 round 3, P6.1)
// ---------------------------------------------------------------------------------------------------------------------

/** Wait this long after start / an install before building the preferred Bible's index in the background. */
const IDLE_INDEX_DELAY_MS = 1500;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface PhoneSearchParts {
  pool: ModulePool;
  registry: LocalRegistry;
  source: LocalModuleSource;
  codecs: ICodecRegistry;
  deps: LocalBackendDeps;
}

export interface PhoneSearch {
  api: SearchApiService;
  status(abbr: string): Promise<SearchIndexState>;
  /** Builds the Bible's index now, even if an earlier build of it failed recently. */
  ensure(abbr: string): Promise<void>;
  /** Wait until nothing holds a pin on `file` (an index build, a search), at most `maxMs`. True when it is free. */
  quiesce(file: string, maxMs?: number): Promise<boolean>;
  afterRescan(): void;
  afterInstall(): void;
  idle(): Promise<void>;
}

/**
 * The phone's search: core's `SearchApiService` over the module pool, plus the keyword indexes it needs.
 *
 * - Indexes are `.kwi` files in the same pool (`/kwi/<uuid>.<sha12>.kwi`), built on the device, Bibles only, one build
 *   at a time. A build and a search each PIN the Bible files they use (`ModulePool.pin`) so a request interleaved at an
 *   `await` can neither evict the connection nor remove the module underneath them.
 * - `keywordSearch` on a Bible whose index is missing builds it first.
 */
export function createPhoneSearch({ pool, registry, source, deps }: PhoneSearchParts): PhoneSearch {
  const sqlite3 = deps.sqlite3;
  const kwiFs = new PoolIndexFs(deps.pool);
  const sidecar = sqlite3
    ? new SidecarFts5Provider({ indexDir: KWI_DIR, fs: kwiFs, openDatabase: createPoolSidecarOpener(deps.pool, sqlite3, kwiFs) })
    : null;
  configureModuleKeywordIndex(sidecar);

  /** Logical Bible file -> its queued or running build. */
  const building = new Map<string, Promise<void>>();
  let chain: Promise<unknown> = Promise.resolve();
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  /** Files whose index build failed for a real reason: not retried on every search, only after a while or a reinstall. */
  const failures = new Map<string, { until: number; error: ServiceError }>();
  const FAILURE_BACKOFF_MS = 10 * 60_000;
  let prunePending = false;

  const bibleFile = (abbr: string): string | null => registry.fileFor('bible', abbr);
  const bibleAbbrs = (): string[] => source.list('bible').map((m) => m.abbreviation || m.getAbbreviation()).filter((a): a is string => !!a);
  const targetOf = (file: string) => pool.repo(file, 'bible').getIndexSource().target;

  async function status(abbr: string): Promise<SearchIndexState> {
    const file = bibleFile(abbr);
    if (!file) throw new ServiceError('module_not_found', `Not an installed Bible: ${abbr}`);
    return stateOfFile(file);
  }

  async function stateOfFile(file: string): Promise<SearchIndexState> {
    if (!sidecar) return 'unsupported';
    if (building.has(file)) return 'building';
    const release = pool.pin(file);
    try {
      const st = await sidecar.status(targetOf(file));
      switch (st.state) {
        case 'ready': return 'ready';
        case 'failed': return 'failed';
        case 'unavailable': return 'unsupported';
        default: return 'unbuilt';
      }
    } catch {
      return 'unsupported';
    } finally {
      release();
    }
  }

  async function buildNow(file: string): Promise<void> {
    if (!sidecar) throw new ServiceError('unavailable', 'Search is not available on this device');
    const release = pool.pin(file);
    try {
      const src = pool.repo(file, 'bible').getIndexSource();
      const st = await sidecar.status(src.target);
      if (st.state === 'ready') {
        failures.delete(file);
        return;
      }
      if (st.state === 'unavailable') throw new ServiceError('unavailable', 'This Bible cannot be indexed for search');
      // Room for the index file (journals and a re-import also need slots).
      await pool.reserve(pool.files().length + 1);
      await sidecar.build(src);
      await kwiFs.settled();
      if (!kwiFs.inPool(sidecar.kwiPathFor(src.target))) {
        const why = kwiFs.lastImportError instanceof Error ? kwiFs.lastImportError.message : String(kwiFs.lastImportError ?? 'unknown');
        throw new Error(`the index could not be stored: ${why}`);
      }
      failures.delete(file);
    } catch (e) {
      if (e instanceof ModuleBusyError) throw e; // an import is swapping the file: not a build failure
      let err: ServiceError;
      if (e instanceof ServiceError) err = e;
      else if (isQuotaError(e)) err = new ServiceError('unavailable', `${QUOTA_TAG}Storage is full: there is not enough room to build the search index.`);
      else err = new ServiceError('unavailable', `The search index could not be built: ${e instanceof Error ? e.message : String(e)}`);
      failures.set(file, { until: Date.now() + FAILURE_BACKOFF_MS, error: err });
      throw err;
    } finally {
      release();
    }
  }

  function ensureFile(file: string, force = false): Promise<void> {
    const queued = building.get(file);
    if (queued) return queued;
    const failed = failures.get(file);
    if (failed && !force && failed.until > Date.now()) return Promise.reject(failed.error);
    const p = chain.then(() => buildNow(file));
    chain = p.catch(() => undefined);
    const tracked = p.finally(() => {
      if (building.get(file) === tracked) building.delete(file);
      if (building.size === 0 && prunePending) pruneOrphans();
    });
    tracked.catch(() => undefined); // callers handle the rejection; a background build must not be "unhandled"

    building.set(file, tracked);
    return tracked;
  }

  async function ensure(abbr: string): Promise<void> {
    const file = bibleFile(abbr);
    if (!file) throw new ServiceError('module_not_found', `Not an installed Bible: ${abbr}`);
    await ensureFile(file, true);
  }

  /** Polls until nothing pins `file` (the caller has refused new pins), for at most `maxMs`. */
  async function quiesce(file: string, maxMs = 60_000): Promise<boolean> {
    const until = Date.now() + maxMs;
    while (pool.isPinned(file) && Date.now() < until) await sleep(25);
    return !pool.isPinned(file);
  }

  /** The preferred Bible: KJV when installed, else the first one. */
  const preferredFile = (): string | null => {
    const abbrs = bibleAbbrs();
    const abbr = abbrs.find((a) => a.toLowerCase() === 'kjv') ?? abbrs[0];
    return abbr ? bibleFile(abbr) : null;
  };

  function afterInstall(): void {
    failures.clear(); // a new copy deserves a fresh attempt
    if (!sidecar || !deps.autoIndex) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimer = null;
      const file = preferredFile();
      if (!file) return;
      void stateOfFile(file).then((st) => (st === 'unbuilt' ? ensureFile(file) : undefined)).catch(() => undefined);
    }, IDLE_INDEX_DELAY_MS);
  }

  /** Drop the indexes of removed modules and superseded revisions (never while a build runs). */
  function afterRescan(): void {
    if (!sidecar) return;
    if (building.size > 0) {
      prunePending = true; // run when the last build ends
      return;
    }
    pruneOrphans();
  }

  function pruneOrphans(): void {
    if (!sidecar) return;
    prunePending = false;
    try {
      const keep = bibleAbbrs().flatMap((a) => {
        const file = bibleFile(a);
        return file ? [targetOf(file)] : [];
      });
      void sidecar.pruneExcept(keep).catch(() => undefined);
    } catch {
      /* an unreadable module must not make every index look orphaned */
    }
  }

  // --- the search host: repositories are fetched fresh on every call, so a pool eviction between calls is harmless ---

  let familyCache: { key: unknown[]; service: WordFamilyService } | null = null;
  const dictRepo = (name: string): IDictionaryRepository | null => {
    try {
      return source.dictionary(name);
    } catch {
      return null;
    }
  };
  const canonical = (abbr: string): string => bibleAbbrs().find((a) => a.toLowerCase() === abbr.toLowerCase()) ?? abbr;

  /**
   * The pool opens every module read-only AND with `PRAGMA query_only = ON`. The search highlighter keeps a scratch
   * `temp` FTS5 table on the Bible's connection, which `query_only` forbids (SQLITE_READONLY); the file itself stays
   * protected by the read-only open flag, so the pragma is switched off on the Bibles a search uses.
   */
  const relaxed = new WeakSet<object>();
  const searchableBible = (abbr: string): IBibleRepository | null => {
    const file = bibleFile(abbr);
    if (!file) return null;
    const sql = pool.sql(file);
    if (!relaxed.has(sql)) {
      relaxed.add(sql);
      try {
        sql.execute('PRAGMA query_only = OFF');
      } catch {
        /* the highlighter then reports its own error */
      }
    }
    return source.repo('bible', abbr);
  };

  const host: SearchHost = {
    searchService(modules) {
      const bibles = new Map<string, IBibleRepository>();
      for (const name of modules ?? bibleAbbrs()) {
        const abbr = canonical(name);
        const repo = searchableBible(abbr);
        if (repo) bibles.set(abbr, repo);
      }
      return new BibleSearchService(bibles, source.books());
    },
    wordFamily() {
      const greek = dictRepo('strongsgreek');
      const hebrew = dictRepo('strongshebrew');
      if (!greek && !hebrew) return null;
      if (familyCache && familyCache.key[0] === greek && familyCache.key[1] === hebrew) return familyCache.service;
      const service = new WordFamilyService(greek, hebrew);
      familyCache = { key: [greek, hebrew], service };
      return service;
    },
    countingBible() {
      const abbrs = bibleAbbrs();
      const tagged = (a: string): boolean => {
        try {
          return !!source.repo('bible', a)?.hasInterlinearData();
        } catch {
          return false;
        }
      };
      const kjv = abbrs.find((a) => a.toLowerCase() === 'kjv');
      if (kjv && tagged(kjv)) return kjv;
      return abbrs.find(tagged) ?? null;
    },
    bibleRepo: (abbr) => searchableBible(canonical(abbr)),
  };

  const pinAll = (files: Array<string | null>): (() => void) => {
    const releases = files.filter((f): f is string => !!f).map((f) => pool.pin(f));
    return () => releases.forEach((r) => r());
  };

  /** The core search API with the phone's pinning and on-demand index builds around each call. */
  class PhoneSearchApi extends SearchApiService {
    override async keywordSearch(q: string, modules: string[], o?: Parameters<SearchApiService['keywordSearch']>[2]) {
      // Parsing needs no Bible: a service over no repositories avoids opening a connection to every installed one.
      const rejected = SearchApiService.rejectedFor(new BibleSearchService(new Map(), source.books()).parseQuery(q));
      if (rejected) return super.keywordSearch(q, modules, o); // throws the same invalid_input the base class does
      let names = modules;
      if (names.length === 0) {
        // No Bibles named (the Presenter, a bare search): the ones that can answer now, not a build of every installed Bible.
        const abbrs = bibleAbbrs();
        const preferred = abbrs.find((a) => bibleFile(a) === preferredFile());
        const ready: string[] = [];
        for (const a of abbrs) {
          const f = bibleFile(a);
          if (f && (a === preferred || (await stateOfFile(f)) === 'ready')) ready.push(a);
        }
        names = ready;
        for (const a of abbrs) {
          const f = bibleFile(a);
          if (f && !ready.includes(a) && !building.has(f)) void ensureFile(f).catch(() => undefined); // later, in the background
        }
      }
      const files = [...new Set(names.map((n) => bibleFile(canonical(n))).filter((f): f is string => !!f))];
      const release = pinAll(files);
      try {
        // A Bible whose index cannot be built is left out (the index provider reports it as skipped) instead of
        // failing the search; only when none can be used does the search fail with the reason.
        const results = await Promise.allSettled(files.map((f) => ensureFile(f)));
        const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (failed.length > 0 && failed.length === results.length) throw failed[0].reason;
        if (failed.length > 0) {
          const bad = new Set(files.filter((_, i) => results[i].status === 'rejected'));
          console.warn(`[search] skipped ${bad.size} Bible(s) whose index is unavailable:`, [...bad].join(', '));
          names = names.filter((n) => !bad.has(bibleFile(canonical(n))!));
        }
        return await super.keywordSearch(q, names, o);
      } finally {
        release();
      }
    }

    override async strongsSearch(number: string, o?: Parameters<SearchApiService['strongsSearch']>[1]) {
      const names = o?.modules && o.modules.length > 0 ? o.modules : bibleAbbrs();
      const dictFiles = ['strongsgreek', 'strongshebrew'].map((n) => registry.fileForName('dictionary', n) ?? registry.fileForName('lexicon', n));
      const release = pinAll([...names.map((n) => bibleFile(canonical(n))), ...dictFiles]);
      try {
        return await super.strongsSearch(number, o);
      } finally {
        release();
      }
    }
  }

  const api = new PhoneSearchApi(host, deps.searchLimits ?? { maxKeyword: 5000, maxStrongs: 5000 });

  return {
    api,
    status,
    ensure,
    quiesce,
    afterRescan,
    afterInstall,
    idle: async () => {
      for (;;) {
        const pending = [...building.values()];
        if (pending.length === 0) return;
        await Promise.allSettled(pending);
      }
    },
  };
}

export async function startLocalBackend(deps: LocalBackendDeps): Promise<LocalBackend> {
  const codecs = deps.codecs ?? createBrowserCodecRegistry();
  configureDefaultCodecRegistry(codecs);
  // No service digests content today, so hash-wasm is loaded off the start path and a failure (a CSP without
  // wasm-unsafe-eval, say) is not fatal.
  void (async () => {
    try {
      configureSha256Factory(await (deps.sha256 ?? loadHashWasmFactory)());
    } catch {
      /* contentDigest stays unavailable */
    }
  })();

  const now = deps.now ?? (() => Date.now());
  const freeBytes = deps.freeBytes ?? defaultFreeBytes;
  const idleMs = deps.importIdleMs ?? IMPORT_IDLE_MS;

  const pool = new ModulePool(deps.pool, codecs, { maxOpen: deps.maxOpen, createSql: deps.createSql });
  await pool.reserve(pool.files().length);

  const registry = new LocalRegistry(deps.createMainSql());
  settleInterruptedSwaps(pool, registry, codecs);
  registry.rebuild(pool, codecs);

  const source = new LocalModuleSource(registry, pool);
  const search = createPhoneSearch({ pool, registry, source, codecs, deps });
  const services = createServices(
    {
      modules: source,
      limits: {},
      site: undefined,
      votd: VerseOfTheDayService.fromDefault(),
    },
    { wordStudy: { checkModule: false }, quiz: { maxQuestions: Infinity, emptyOk: true }, search: search.api },
  );

  let session: ImportSession | null = null;
  const sessions = new Map<number, ImportSession>();
  let nextSession = 1;
  /** The round-1 file being copied right now (imports wait for it to finish). */
  let migrating: string | null = null;

  const rescan = (): LocalModuleInfo[] => {
    services.timeline.reset?.();
    services.xrefGraph.reset?.();
    const infos = registry.rebuild(pool, codecs);
    search.afterRescan();
    return infos;
  };

  const dropSession = (s: ImportSession, id?: number): void => {
    if (id !== undefined) sessions.delete(id);
    else for (const [k, v] of sessions) if (v === s) sessions.delete(k);
    if (session === s) session = null;
  };

  const importFailure = (e: unknown): ServiceError => {
    const message = e instanceof Error ? e.message : String(e);
    if (isQuotaError(e)) return new ServiceError('unavailable', `${QUOTA_TAG}Storage is full: there is not enough room on this device for the module.`);
    return new ServiceError('invalid_input', message);
  };

  const migration = emptyMigrationReport();
  const idleWaiters: Array<() => void> = [];
  const wakeMigration = (): void => {
    for (const w of idleWaiters.splice(0)) w();
  };

  const control: Record<string, (...args: unknown[]) => unknown> = {
    status: () => registry.status(),
    rescan: () => rescan(),
    migration: () => ({ ...migration, moved: [...migration.moved], skipped: [...migration.skipped], failed: [...migration.failed], pending: [...migration.pending] }),
    has: (file) => {
      const f = requireFile(file);
      return { exists: pool.has(f), sizeBytes: pool.has(f) ? pool.sizeOf(f) : 0 };
    },
    remove: (file) => {
      const f = requireFile(file);
      const removed = pool.remove(f);
      rescan();
      return { removed };
    },
    /** `sizeHint` (optional) is the unpacked size: with too little free space the old copy is removed first. */
    importBegin: async (file, sizeHint) => {
      const f = requireFile(file);
      const hint = Number(sizeHint) > 0 ? Number(sizeHint) : 0;
      const free = hint > 0 && pool.has(f) ? await freeBytes() : null;
      if (migrating) throw new ServiceError('unavailable', 'The library is still being moved to its new storage; try again in a minute.');
      if (session) {
        if (now() - session.lastActive <= idleMs) throw new ServiceError('unavailable', 'Another module import is in progress');
        // The previous import went quiet (its begin reply or the app was lost): free the lock.
        const stale = session;
        stale.abort(new Error('Import timed out'));
        pool.discard(stale.target);
        dropSession(stale);
      }
      // Unlink-first only when the new copy cannot fit next to the old one.
      const inPlace = pool.has(f) && free !== null && free < hint + 16 * 1024 * 1024;
      if (inPlace) {
        pool.remove(f);
        rescan();
      }
      const target = pool.importTarget(f, inPlace);
      const s = new ImportSession(f, target, inPlace, now(), (pull) => pool.importInto(target, pull));
      session = s;
      const id = nextSession++;
      sessions.set(id, s);
      return { handle: id };
    },
    importChunk: async (handle, chunk) => {
      const s = sessions.get(Number(handle));
      if (!s) throw new ServiceError('not_found', 'No such import');
      if (!(chunk instanceof Uint8Array)) throw new ServiceError('invalid_input', 'A chunk must be a Uint8Array');
      try {
        await s.push(chunk, now());
      } catch (e) {
        throw importFailure(e);
      }
      return { bytes: s.bytes };
    },
    importEnd: async (handle) => {
      const id = Number(handle);
      const s = sessions.get(id);
      if (!s) throw new ServiceError('not_found', 'No such import');
      s.end();
      // The session (and with it the import lock) is held until the swap is done: nothing else can start an import
      // for this or any file in between.
      try {
        try {
          await s.done;
        } catch (e) {
          if (s.inPlace) rescan();
          throw importFailure(e);
        }
        // Validate the new copy under its side name BEFORE the old one goes.
        const info = registry.probe(pool, codecs, s.target, s.file);
        const conflict = info.state === 'ok' ? registry.conflictFor(info) : undefined;
        if (info.state !== 'ok' || conflict) {
          pool.discard(s.target);
          if (s.inPlace) rescan();
          if (info.state === 'unsupported') throw new ServiceError('invalid_input', `${UNSUPPORTED_TAG}${info.reason ?? 'This module is not supported on this device yet.'}`);
          throw new ServiceError('invalid_input', conflict ?? info.reason ?? 'This is not a Bible module');
        }
        // A search or index build may still be reading the old copy. New pins are refused while the running ones
        // finish; if they do not, the import fails and the old copy stays (never closed under a running search).
        pool.beginSwap(s.file);
        try {
          if (!(await search.quiesce(s.file))) {
            pool.discard(s.target);
            if (s.inPlace) rescan();
            throw new ServiceError('unavailable', 'This module is in use by a search; try the import again in a moment.');
          }
          pool.settle(s.file, s.target);
        } finally {
          pool.endSwap(s.file);
        }
        const after = rescan().find((i) => i.file === s.file);
        if (!after || after.state !== 'ok') {
          pool.remove(s.file);
          rescan();
          throw new ServiceError('invalid_input', after?.reason ?? 'This is not a Bible module');
        }
        search.afterInstall();
        return after;
      } finally {
        dropSession(s, id);
        wakeMigration();
      }
    },
    importAbort: (handle) => {
      const id = Number(handle);
      const s = sessions.get(id);
      if (s) {
        s.abort(new Error('Import cancelled'));
        pool.discard(s.target);
        dropSession(s, id);
        if (s.inPlace) rescan();
        wakeMigration();
      }
      return { aborted: !!s };
    },
    /** Bytes [index * 1 MiB, ...) of a pool file in whole pages (via `sqlite_dbpage`), or null past the end. Stateless. */
    readChunk: (file, index) => {
      const f = requireFile(file);
      if (!pool.has(f)) throw new ServiceError('not_found', `Module file not found: ${f}`);
      return pool.readPages(f, Number(index));
    },
    readEnd: () => ({ released: true }),
    /** 'ready' | 'building' | 'unbuilt' | 'failed' | 'unsupported' for an installed Bible. */
    searchIndexStatus: (abbr) => search.status(String(abbr)),
    /** Build (when needed) the keyword index of an installed Bible and wait for it. */
    ensureSearchIndex: async (abbr) => {
      await search.ensure(String(abbr));
      return { state: await search.status(String(abbr)) };
    },
  };

  async function handle(req: RpcRequest): Promise<RpcResponse> {
    if (req && req.svc === 'local') {
      const id = req.id;
      try {
        const op = typeof req.op === 'string' && Object.prototype.hasOwnProperty.call(control, req.op) ? control[req.op] : undefined;
        if (!op) return { id, ok: false, error: { code: 'internal', message: `Unknown operation: local.${String(req.op)}` } };
        pool.beginOp();
        const value = await op(...(Array.isArray(req.args) ? req.args : []));
        return { id, ok: true, value };
      } catch (e) {
        if (e instanceof ServiceError) return { id, ok: false, error: { code: e.code, message: e.message } };
        return { id, ok: false, error: { code: 'internal', message: e instanceof Error ? e.message : String(e) } };
      }
    }
    pool.beginOp();
    return dispatchAsync(services, req);
  }

  // Round-1 files move into the pool in the background: the backend already answers for everything in the pool.
  const migrationDone: Promise<MigrationReport> = (async () => {
    try {
      const legacy = await (deps.legacyDir ?? openLegacyOpfsDir)();
      if (!legacy) return migration;
      return await migrateLegacyModules(legacy, pool, {
        report: migration,
        freeBytes,
        afterFile: () => void rescan(),
        begin: async (file) => {
          while (session) await new Promise<void>((resolve) => idleWaiters.push(resolve));
          migrating = file;
        },
        end: () => {
          migrating = null;
        },
      });
    } catch {
      return migration;
    }
  })();

  // Indexing starts only once the round-1 files have moved: a migration step closes and replaces pool files.
  void migrationDone.then(() => {
    search.afterRescan();
    search.afterInstall();
  });

  return { handle, services, registry, pool, migration, migrationDone, indexesIdle: () => search.idle() };
}

// ---------------------------------------------------------------------------------------------------------------------
// Worker entry (runs only inside a dedicated worker)
// ---------------------------------------------------------------------------------------------------------------------

/** Run `fn`, retrying with backoff while it throws (the pool's access handles are held by a previous worker for a moment). */
export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  delaysMs: number[] = [250, 500, 1000, 1500, 2000],
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<T> {
  let last: unknown;
  for (let i = 0; i <= delaysMs.length; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (i < delaysMs.length) await sleep(delaysMs[i]);
    }
  }
  throw last;
}

async function realDeps(): Promise<LocalBackendDeps> {
  const { default: sqlite3InitModule } = await import('@sqlite.org/sqlite-wasm');
  const sqlite3 = await sqlite3InitModule();
  const install = (sqlite3 as unknown as {
    installOpfsSAHPoolVfs(o: { name: string; initialCapacity?: number }): Promise<SahPoolLike>;
  }).installOpfsSAHPoolVfs;
  const pool = await retryWithBackoff(() => install.call(sqlite3, { name: POOL_VFS_NAME, initialCapacity: 12 }));
  return {
    pool,
    createMainSql: () => createWasmSql(new sqlite3.oo1.DB(':memory:'), ':memory:') as ISql,
    sqlite3: sqlite3 as unknown as Sqlite3Like,
    autoIndex: true,
  };
}

function transferList(res: RpcResponse): Transferable[] {
  return res.ok && res.value instanceof Uint8Array && res.value.buffer instanceof ArrayBuffer ? [res.value.buffer] : [];
}

/** Post a response; if it cannot be cloned (or posting throws) the caller still gets an error, not silence. */
export function postResponse(post: (message: unknown, transfer?: Transferable[]) => void, res: RpcResponse): void {
  try {
    post(res, transferList(res));
  } catch (e) {
    const message = `The on-device backend could not send its answer: ${e instanceof Error ? e.message : String(e)}`;
    try {
      post({ id: res?.id, ok: false, error: { code: 'internal', message } } satisfies RpcResponse);
    } catch {
      /* nothing more can be done */
    }
  }
}

const isDedicatedWorker =
  typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope;

if (isDedicatedWorker) {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  const post = (m: unknown, t?: Transferable[]) => scope.postMessage(m, t ?? []);
  const started: Promise<LocalBackend> = realDeps().then(startLocalBackend);
  started.catch(() => undefined);
  scope.onmessage = (e: MessageEvent<RpcRequest>) => {
    const req = e.data;
    const fail = (message: string) => postResponse(post, { id: req?.id, ok: false, error: { code: 'internal', message } } satisfies RpcResponse);
    started.then(
      (backend) =>
        backend.handle(req).then(
          (res) => postResponse(post, res),
          (err: unknown) => fail(err instanceof Error ? err.message : String(err)),
        ),
      (err: unknown) => fail(`The on-device library failed to start: ${err instanceof Error ? err.message : String(err)}`),
    );
  };
}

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
  dispatch,
  type Services,
  type Sync,
} from '@bible/core/browser';
import { createWasmSql } from '../userdb/createWasmSql';
import { QUOTA_TAG, UNSUPPORTED_TAG, isQuotaError } from './errors';
import { LocalModuleSource } from './localModuleSource';
import { LocalRegistry, type LocalModuleInfo } from './localRegistry';
import { POOL_VFS_NAME, ModulePool, isPoolFileName, sideNameOf, type SahPoolLike } from './modulePool';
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
}

export interface LocalBackend {
  handle(req: RpcRequest): Promise<RpcResponse>;
  services: Services;
  registry: LocalRegistry;
  pool: ModulePool;
  /** Live report of the background migration of round-1 files. */
  migration: MigrationReport;
  /** Resolves when the background migration has finished (never rejects). */
  migrationDone: Promise<MigrationReport>;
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
  const services = createServices(
    {
      modules: source,
      limits: {},
      site: undefined,
      votd: VerseOfTheDayService.fromDefault(),
    },
    { wordStudy: { checkModule: false }, quiz: { maxQuestions: Infinity, emptyOk: true } },
  );

  let session: ImportSession | null = null;
  const sessions = new Map<number, ImportSession>();
  let nextSession = 1;
  /** The round-1 file being copied right now (imports wait for it to finish). */
  let migrating: string | null = null;

  const rescan = (): LocalModuleInfo[] => {
    services.timeline.reset?.();
    services.xrefGraph.reset?.();
    return registry.rebuild(pool, codecs);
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
      try {
        await s.done;
      } catch (e) {
        if (s.inPlace) rescan();
        throw importFailure(e);
      } finally {
        dropSession(s, id);
        wakeMigration();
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
      pool.settle(s.file, s.target);
      const after = rescan().find((i) => i.file === s.file);
      if (!after || after.state !== 'ok') {
        pool.remove(s.file);
        rescan();
        throw new ServiceError('invalid_input', after?.reason ?? 'This is not a Bible module');
      }
      return after;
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
    return dispatch(services, req);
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

  return { handle, services, registry, pool, migration, migrationDone };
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

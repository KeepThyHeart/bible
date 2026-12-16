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
 *    pool cannot rename files and `exportFile` reads a whole file, so imports stream straight into the final name
 *    (`importDb` with a pull callback; a failed import leaves nothing behind) and reads of a committed file go
 *    through a one-file export cursor (`local.readChunk`).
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
 * 4. Migration. Round 1 wrote plain OPFS files `modules/<abbr>.db`. On every start, before the registry is built, each
 *    such file is streamed into the pool in 1 MiB slices and the original is deleted only after the pool copy is the
 *    same size. A file that is already in the pool at the same size is just deleted from the old place. A failed
 *    file stays where it was, and the next start retries it.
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
import { LocalModuleSource } from './localModuleSource';
import { LocalRegistry, type LocalModuleInfo } from './localRegistry';
import { POOL_VFS_NAME, ModulePool, isPoolFileName, type SahPoolLike } from './modulePool';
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
}

export interface MigrationReport {
  moved: string[];
  alreadyThere: string[];
  failed: Array<{ file: string; error: string }>;
}

const MIGRATE_SLICE = 1024 * 1024;

export async function migrateLegacyModules(dir: LegacyModulesDir, pool: ModulePool): Promise<MigrationReport> {
  const report: MigrationReport = { moved: [], alreadyThere: [], failed: [] };
  let names: string[];
  try {
    names = (await dir.list()).filter((n) => isPoolFileName(n));
  } catch {
    return report;
  }
  for (const file of names) {
    try {
      const size = await dir.size(file);
      if (pool.has(file) && pool.sizeOf(file) === size) {
        pool.evict(file);
        await dir.remove(file);
        report.alreadyThere.push(file);
        continue;
      }
      pool.evict(file);
      let at = 0;
      const written = await pool.importFile(file, async () => {
        if (at >= size) return undefined;
        const chunk = await dir.read(file, at, Math.min(size, at + MIGRATE_SLICE));
        at += chunk.length;
        return chunk.length ? chunk : undefined;
      });
      if (written !== size) {
        pool.remove(file);
        throw new Error(`copied ${written} of ${size} bytes`);
      }
      await dir.remove(file);
      report.moved.push(file);
    } catch (e) {
      report.failed.push({ file, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return report;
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

  constructor(
    readonly file: string,
    start: (pull: () => Promise<Uint8Array | undefined>) => Promise<number>,
  ) {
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

  push(chunk: Uint8Array): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    if (this.ended) return Promise.reject(new Error('The import has ended'));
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
  /** Default: hash-wasm. */
  sha256?: () => Promise<Sha256Factory>;
  /** Default: OPFS `modules/`. `null` = nothing to migrate. */
  legacyDir?: () => Promise<LegacyModulesDir | null>;
  maxOpen?: number;
  /** Test hook for `createSql` (default: sqlite-wasm adapter). */
  createSql?: (db: unknown, path: string) => ISql;
}

export interface LocalBackend {
  handle(req: RpcRequest): Promise<RpcResponse>;
  services: Services;
  registry: LocalRegistry;
  pool: ModulePool;
  migration: MigrationReport;
}

const READ_SLICE = 1024 * 1024;

function requireFile(v: unknown): string {
  if (typeof v !== 'string' || !isPoolFileName(v)) throw new ServiceError('invalid_input', 'Not a usable module file name');
  return v;
}

export async function startLocalBackend(deps: LocalBackendDeps): Promise<LocalBackend> {
  const codecs = deps.codecs ?? createBrowserCodecRegistry();
  configureDefaultCodecRegistry(codecs);
  configureSha256Factory(await (deps.sha256 ?? loadHashWasmFactory)());

  const pool = new ModulePool(deps.pool, codecs, { maxOpen: deps.maxOpen, createSql: deps.createSql });
  await pool.reserve(pool.files().length);

  const legacy = await (deps.legacyDir ?? openLegacyOpfsDir)();
  const migration = legacy ? await migrateLegacyModules(legacy, pool) : { moved: [], alreadyThere: [], failed: [] };

  const registry = new LocalRegistry(deps.createMainSql());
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
  let cursor: { file: string; bytes: Uint8Array } | null = null;

  const rescan = (): LocalModuleInfo[] => {
    cursor = null;
    services.timeline.reset?.();
    services.xrefGraph.reset?.();
    return registry.rebuild(pool, codecs);
  };

  const control: Record<string, (...args: unknown[]) => unknown> = {
    status: () => registry.status(),
    rescan: () => rescan(),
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
    importBegin: (file) => {
      const f = requireFile(file);
      if (session) throw new ServiceError('unavailable', 'Another module import is in progress');
      cursor = null;
      const s = new ImportSession(f, (pull) => pool.importFile(f, pull));
      session = s;
      const id = nextSession++;
      sessions.set(id, s);
      return { handle: id };
    },
    importChunk: async (handle, chunk) => {
      const s = sessions.get(Number(handle));
      if (!s) throw new ServiceError('not_found', 'No such import');
      if (!(chunk instanceof Uint8Array)) throw new ServiceError('invalid_input', 'A chunk must be a Uint8Array');
      await s.push(chunk);
      return { bytes: s.bytes };
    },
    importEnd: async (handle) => {
      const s = sessions.get(Number(handle));
      if (!s) throw new ServiceError('not_found', 'No such import');
      s.end();
      try {
        await s.done;
      } catch (e) {
        throw new ServiceError('invalid_input', e instanceof Error ? e.message : String(e));
      } finally {
        sessions.delete(Number(handle));
        if (session === s) session = null;
      }
      const info = rescan().find((i) => i.file === s.file);
      if (!info || info.state === 'invalid') {
        pool.remove(s.file);
        rescan();
        throw new ServiceError('invalid_input', info?.reason ?? 'This is not a Bible module');
      }
      return info;
    },
    importAbort: (handle) => {
      const s = sessions.get(Number(handle));
      if (s) {
        s.abort(new Error('Import cancelled'));
        sessions.delete(Number(handle));
        if (session === s) session = null;
      }
      return { aborted: !!s };
    },
    /** Bytes [index * 1 MiB, ...) of a pool file, or null past the end. One whole-file export is cached. */
    readChunk: (file, index) => {
      const f = requireFile(file);
      if (!pool.has(f)) throw new ServiceError('not_found', `Module file not found: ${f}`);
      if (!cursor || cursor.file !== f) {
        if (!pool.pool.exportFile) throw new ServiceError('unavailable', 'This pool cannot export files');
        pool.evict(f);
        const exported = pool.pool.exportFile(`/${f}`);
        if (exported instanceof Promise) {
          return exported.then((bytes) => {
            cursor = { file: f, bytes };
            return sliceOf(cursor.bytes, Number(index));
          });
        }
        cursor = { file: f, bytes: exported };
      }
      return sliceOf(cursor.bytes, Number(index));
    },
    readEnd: () => {
      cursor = null;
      return { released: true };
    },
  };

  function sliceOf(bytes: Uint8Array, index: number): Uint8Array | null {
    const from = index * READ_SLICE;
    if (!Number.isInteger(index) || index < 0 || from >= bytes.length) return null;
    return bytes.slice(from, Math.min(bytes.length, from + READ_SLICE));
  }

  async function handle(req: RpcRequest): Promise<RpcResponse> {
    if (req && req.svc === 'local') {
      const id = req.id;
      try {
        const op = typeof req.op === 'string' && Object.prototype.hasOwnProperty.call(control, req.op) ? control[req.op] : undefined;
        if (!op) return { id, ok: false, error: { code: 'internal', message: `Unknown operation: local.${String(req.op)}` } };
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

  return { handle, services, registry, pool, migration };
}

// ---------------------------------------------------------------------------------------------------------------------
// Worker entry (runs only inside a dedicated worker)
// ---------------------------------------------------------------------------------------------------------------------

async function realDeps(): Promise<LocalBackendDeps> {
  const { default: sqlite3InitModule } = await import('@sqlite.org/sqlite-wasm');
  const sqlite3 = await sqlite3InitModule();
  const install = (sqlite3 as unknown as {
    installOpfsSAHPoolVfs(o: { name: string; initialCapacity?: number }): Promise<SahPoolLike>;
  }).installOpfsSAHPoolVfs;
  const pool = await install.call(sqlite3, { name: POOL_VFS_NAME, initialCapacity: 12 });
  return {
    pool,
    createMainSql: () => createWasmSql(new sqlite3.oo1.DB(':memory:'), ':memory:') as ISql,
  };
}

function transferList(res: RpcResponse): Transferable[] {
  return res.ok && res.value instanceof Uint8Array && res.value.buffer instanceof ArrayBuffer ? [res.value.buffer] : [];
}

const isDedicatedWorker =
  typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope;

if (isDedicatedWorker) {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  const started: Promise<LocalBackend> = realDeps().then(startLocalBackend);
  started.catch(() => undefined);
  scope.onmessage = (e: MessageEvent<RpcRequest>) => {
    const req = e.data;
    started.then(
      (backend) => backend.handle(req).then((res) => scope.postMessage(res, transferList(res))),
      (err: unknown) => {
        const message = `The on-device library failed to start: ${err instanceof Error ? err.message : String(err)}`;
        scope.postMessage({ id: req?.id, ok: false, error: { code: 'internal', message } } satisfies RpcResponse);
      },
    );
  };
}

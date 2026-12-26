/**
 * The module pool: one sqlite-wasm `opfs-sahpool` VFS that holds every module file on the phone, plus a small LRU of
 * open read-only connections and the repositories built over them.
 *
 * Files are addressed by pool file name (`KJV.db`; the VFS path is `/KJV.db`). One connection per file serves every
 * repository type built over it. Connections are trimmed to `maxOpen` only at the START of an operation (`beginOp`),
 * never during one: a service may hold several repositories while it answers (quiz, xref graph, "all commentaries"),
 * and closing one under it would break the call.
 */
import { ServiceError } from '@bible/core/browser';
import { createWasmSql } from '../userdb/createWasmSql';
import {
  BibleRepository,
  BookRepository,
  CommentaryRepository,
  CrossReferenceRepository,
  DictionaryRepository,
  ExploreRepository,
  QuizRepository,
  TagGraphRepository,
  TimelineRepository,
  TopicalIndexRepository,
  type ICodecRegistry,
  type ISql,
  type ModuleRepositoryByType,
} from './coreDeep';

/** The slice of the sqlite-wasm `SAHPoolUtil` this module uses (a fake implements it in tests). */
export interface SahPoolLike {
  OpfsSAHPoolDb: new (opts: string | { filename: string; flags?: string }) => unknown;
  getFileNames(): string[];
  importDb(name: string, data: Uint8Array | ArrayBuffer | (() => Promise<Uint8Array | ArrayBuffer | undefined>)): Promise<number>;
  unlink(name: string): boolean;
  reserveMinimumCapacity(minCapacity: number): Promise<number>;
  exportFile?(name: string): Uint8Array | Promise<Uint8Array>;
}

export const POOL_VFS_NAME = 'kth-modules';
export const DEFAULT_MAX_OPEN = 6;
/** Spare pool slots beyond one per module (journals, a re-import next to the old file). */
export const POOL_HEADROOM = 4;

export type RepoType = keyof ModuleRepositoryByType;

type Builder = (sql: ISql, codecs: ICodecRegistry) => unknown;
const BUILDERS: Record<RepoType, Builder> = {
  bible: (sql) => new BibleRepository(sql),
  commentary: (sql, codecs) => new CommentaryRepository(sql, codecs),
  dictionary: (sql) => new DictionaryRepository(sql),
  book: (sql) => new BookRepository(sql),
  topicalIndex: (sql) => new TopicalIndexRepository(sql),
  crossRef: (sql) => new CrossReferenceRepository(sql),
  tagGraph: (sql) => new TagGraphRepository(sql),
  timeline: (sql) => new TimelineRepository(sql),
  quiz: (sql) => new QuizRepository(sql),
  explore: (sql) => new ExploreRepository(sql),
};

interface OpenEntry {
  sql: ISql;
  repos: Map<RepoType, unknown>;
  touched: number;
}

const SIDE_SUFFIX = '.next.db';

/** The logical name of a module file in the pool: `Name.db`, no path parts, not a side copy. */
export function isPoolFileName(name: string): boolean {
  // Keyword-index files live under `/kwi/` in the same pool; they are never modules.
  if (/^\/*kwi\//.test(name)) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.db$/.test(name) && !name.includes('..') && !name.endsWith(SIDE_SUFFIX);
}

/** The side name a replacement is imported under (`KJV.db` -> `KJV.next.db`). */
export const sideNameOf = (file: string): string => file.replace(/\.db$/, SIDE_SUFFIX);
const isSideName = (name: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.next\.db$/.test(name) && !name.includes('..');
const logicalOf = (name: string): string => (isSideName(name) ? name.slice(0, -SIDE_SUFFIX.length) + '.db' : name);

/** Bytes per `readPages` chunk (a whole number of pages). */
export const READ_CHUNK_BYTES = 1024 * 1024;

/** A module file is held by a running search, index build or import: a caller may retry shortly. */
export class ModuleBusyError extends ServiceError {
  constructor(message: string) {
    super('unavailable', message);
    this.name = 'ModuleBusyError';
  }
}

export class ModulePool {
  private open = new Map<string, OpenEntry>();
  /** Logical files whose copy is being swapped (an import's final step): new pins are refused for the moment. */
  private swapping = new Set<string>();
  /** Refcounts of pinned logical files: never evicted by `beginOp`, never removed. */
  private pins = new Map<string, number>();
  private tick = 0;
  private readonly maxOpen: number;
  private readonly createSql: (db: unknown, path: string) => ISql;

  constructor(
    readonly pool: SahPoolLike,
    private readonly codecs: ICodecRegistry,
    options: { maxOpen?: number; createSql?: (db: unknown, path: string) => ISql } = {},
  ) {
    this.maxOpen = options.maxOpen ?? DEFAULT_MAX_OPEN;
    this.createSql = options.createSql ?? ((db, path) => createWasmSql(db, path) as ISql);
  }

  private names(): Set<string> {
    return new Set(this.pool.getFileNames().map((n) => n.replace(/^\/+/, '')));
  }

  /**
   * Module files in the pool by LOGICAL name (`KJV.db`), sorted. A module lives under `KJV.db` or, after an update,
   * under `KJV.next.db` (the pool cannot rename; the two names alternate). Journals and other entries are ignored.
   */
  files(): string[] {
    const out = new Set<string>();
    for (const n of this.names()) if (isPoolFileName(n) || isSideName(n)) out.add(logicalOf(n));
    return [...out].sort();
  }

  has(file: string): boolean {
    return this.resolve(file) !== null;
  }

  /** The physical pool name holding a module: the plain name when it exists, else its side copy; a side name is itself. */
  resolve(file: string): string | null {
    const names = this.names();
    if (isSideName(file)) return names.has(file) ? file : null;
    if (names.has(file)) return file;
    const side = sideNameOf(file);
    return names.has(side) ? side : null;
  }

  /** Make room for `fileCount` module files (call before an import). Keyword-index files in the pool count too. */
  async reserve(fileCount: number): Promise<void> {
    let kwi = 0;
    for (const n of this.names()) if (/^kwi\/.+\.kwi$/.test(n)) kwi++;
    await this.pool.reserveMinimumCapacity(fileCount + kwi + POOL_HEADROOM);
  }

  /**
   * Pin a module file (logical or side name) while an async operation (search, index build) uses it. A pinned file's
   * connection is never evicted by `beginOp`, and `remove` refuses it. Returns the release function (idempotent).
   */
  pin(file: string): () => void {
    const key = logicalOf(file);
    if (this.swapping.has(key)) throw new ModuleBusyError(`Module file is being updated: ${file}`);
    this.pins.set(key, (this.pins.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const n = (this.pins.get(key) ?? 1) - 1;
      if (n <= 0) this.pins.delete(key);
      else this.pins.set(key, n);
    };
  }

  /** Refuse new pins on `file` until `endSwap`: the import that is replacing it is waiting for the old holders to leave. */
  beginSwap(file: string): void {
    this.swapping.add(logicalOf(file));
  }

  endSwap(file: string): void {
    this.swapping.delete(logicalOf(file));
  }

  isPinned(file: string): boolean {
    return this.pins.has(logicalOf(file));
  }

  /** Start of a service call: trim the LRU back to `maxOpen`. Never evicts during a call. */
  beginOp(): void {
    while (this.open.size > this.maxOpen) {
      let oldest: string | undefined;
      let oldestTick = Infinity;
      for (const [file, e] of this.open) {
        if (this.isPinned(file)) continue;
        if (e.touched < oldestTick) {
          oldestTick = e.touched;
          oldest = file;
        }
      }
      if (oldest === undefined) break;
      this.evict(oldest);
    }
  }

  /** The (read-only) connection for a file. Throws when the file is not in the pool. */
  sql(file: string): ISql {
    return this.entry(file).sql;
  }

  /** The repository of `type` over `file`, built once per open connection. */
  repo<K extends RepoType>(file: string, type: K): ModuleRepositoryByType[K] {
    const e = this.entry(file);
    let repo = e.repos.get(type);
    if (!repo) {
      repo = BUILDERS[type](e.sql, this.codecs);
      e.repos.set(type, repo);
    }
    return repo as ModuleRepositoryByType[K];
  }

  /** Size of a pool file in bytes, from the SQLite header counts. */
  sizeOf(file: string): number {
    const sql = this.entry(file).sql;
    return this.pragma(sql, 'page_count') * this.pragma(sql, 'page_size');
  }

  /** Close the connection (and forget its repositories). Repositories handed out earlier stop working. */
  evict(file: string, force = false): void {
    // A pinned file's connection belongs to a running search or index build: leave it open.
    if (!force && this.isPinned(file)) return;
    for (const name of isSideName(file) ? [file] : [file, sideNameOf(file)]) {
      const e = this.open.get(name);
      if (!e) continue;
      this.open.delete(name);
      try {
        e.sql.close();
      } catch {
        /* closing a half-open handle must not fail the caller */
      }
    }
  }

  evictAll(): void {
    for (const file of [...this.open.keys()]) this.evict(file);
  }

  openCount(): number {
    return this.open.size;
  }

  /** Delete a module (both of its physical names) from the pool. */
  remove(file: string): boolean {
    if (this.isPinned(file)) throw new ModuleBusyError(`Module file is in use: ${file}`);
    this.evict(file);
    let removed = false;
    for (const name of isSideName(file) ? [file] : [file, sideNameOf(file)]) {
      if (this.names().has(name)) removed = this.pool.unlink(`/${name}`) || removed;
    }
    return removed;
  }

  /**
   * The physical name a new copy of `file` is imported under: the plain name when the module is not there yet or when
   * `inPlace` (the old copy is removed first), else the name the old copy does not use. The old copy stays valid until
   * `settle` removes it, so a failed import costs nothing.
   */
  importTarget(file: string, inPlace = false): string {
    if (!isPoolFileName(file)) throw new Error(`Not a usable module file name: ${file}`);
    if (inPlace) return file;
    const current = this.resolve(file);
    return current === file ? sideNameOf(file) : file;
  }

  /**
   * Stream bytes into the pool under the physical name `target` (from `importTarget`). `pull` returns the next chunk,
   * or undefined at the end. `importDb` checks the SQLite header and rewrites it (WAL off: header bytes 18-19 become
   * 1,1, so the pool copy is not byte-identical to a WAL-flagged published module). On failure nothing is left behind
   * under `target`; the module's other copy is never touched here.
   */
  async importInto(target: string, pull: () => Promise<Uint8Array | undefined>, expectedFileCount?: number): Promise<number> {
    if (!isPoolFileName(logicalOf(target)) && !isSideName(target)) throw new Error(`Not a usable module file name: ${target}`);
    this.evict(target, true); // the new copy's name: nobody reads it yet
    if (this.names().has(target)) this.pool.unlink(`/${target}`);
    await this.reserve(Math.max(this.pool.getFileNames().length + 1, expectedFileCount ?? 0));
    try {
      return await this.pool.importDb(`/${target}`, pull);
    } catch (e) {
      this.discard(target);
      throw e;
    }
  }

  /** The new copy under `target` is valid: remove the module's other copy. */
  settle(file: string, target: string): void {
    if (this.isPinned(file)) throw new ModuleBusyError(`Module file is in use: ${file}`);
    for (const name of [file, sideNameOf(file)]) {
      if (name === target) continue;
      this.evict(name);
      if (this.names().has(name)) this.pool.unlink(`/${name}`);
    }
  }

  /** Remove one physical file (a failed or rejected import). */
  discard(target: string): void {
    this.evict(target, true);
    try {
      if (this.names().has(target)) this.pool.unlink(`/${target}`);
    } catch {
      /* nothing more to clean */
    }
  }

  /**
   * Bytes of a pool file in whole pages, `READ_CHUNK_BYTES` at a time, read through SQLite's `sqlite_dbpage` on the
   * read-only connection: no whole-file load, no cursor, any number of readers. Chunk `index` holds pages
   * `index*n+1 .. (index+1)*n`; null past the last page. Concatenated, the chunks are exactly `sizeOf(file)` bytes.
   */
  readPages(file: string, index: number): Uint8Array | null {
    const sql = this.sql(file);
    const pageSize = this.pragma(sql, 'page_size');
    const pageCount = this.pragma(sql, 'page_count');
    if (!pageSize || !Number.isInteger(index) || index < 0) return null;
    const perChunk = Math.max(1, Math.floor(READ_CHUNK_BYTES / pageSize));
    const first = index * perChunk + 1;
    if (first > pageCount) return null;
    const last = Math.min(pageCount, first + perChunk - 1);
    const rows = sql.queryAll<{ data: Uint8Array }>('SELECT data FROM sqlite_dbpage WHERE pgno BETWEEN ? AND ? ORDER BY pgno', [first, last]);
    const out = new Uint8Array((last - first + 1) * pageSize);
    rows.forEach((r, i) => out.set(r.data, i * pageSize));
    return out;
  }

  private pragma(sql: ISql, name: string): number {
    return Number(Object.values(sql.queryOne<Record<string, number>>(`PRAGMA ${name}`) ?? {})[0] ?? 0);
  }

  private entry(file: string): OpenEntry {
    const name = this.resolve(file);
    if (!name) throw new Error(`Module file not found: ${file}`);
    let e = this.open.get(name);
    if (!e) {
      const path = `/${name}`;
      // Read-only: it cannot create an empty file if `has()` is ever stale, and `query_only` stays a second guard.
      const sql = this.createSql(new this.pool.OpfsSAHPoolDb({ filename: path, flags: 'r' }), path);
      try {
        sql.execute('PRAGMA query_only = ON');
        sql.execute('PRAGMA cache_size = -2048');
      } catch {
        /* pragmas are advisory */
      }
      e = { sql, repos: new Map(), touched: 0 };
      this.open.set(name, e);
    }
    e.touched = ++this.tick;
    return e;
  }
}

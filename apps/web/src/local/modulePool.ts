/**
 * The module pool: one sqlite-wasm `opfs-sahpool` VFS that holds every module file on the phone, plus a small LRU of
 * open read-only connections and the repositories built over them.
 *
 * Files are addressed by pool file name (`KJV.db`; the VFS path is `/KJV.db`). One connection per file serves every
 * repository type built over it. Connections are trimmed to `maxOpen` only at the START of an operation (`beginOp`),
 * never during one: a service may hold several repositories while it answers (quiz, xref graph, "all commentaries"),
 * and closing one under it would break the call.
 */
import { createWasmSql } from '../userdb/createWasmSql';
import {
  BibleRepository,
  BookRepository,
  CommentaryRepository,
  CrossReferenceRepository,
  DictionaryRepository,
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
  OpfsSAHPoolDb: new (filename: string) => unknown;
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
};

interface OpenEntry {
  sql: ISql;
  repos: Map<RepoType, unknown>;
  touched: number;
}

/** A file name that can live in the pool: `Name.db`, no path parts. */
export function isPoolFileName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.db$/.test(name) && !name.includes('..');
}

export class ModulePool {
  private open = new Map<string, OpenEntry>();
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

  /** Module files in the pool (`KJV.db`), sorted. Journals and non-`.db` entries are ignored. */
  files(): string[] {
    return this.pool
      .getFileNames()
      .map((n) => n.replace(/^\/+/, ''))
      .filter((n) => isPoolFileName(n))
      .sort();
  }

  has(file: string): boolean {
    return this.files().includes(file);
  }

  /** Make room for `fileCount` module files (call before an import). */
  async reserve(fileCount: number): Promise<void> {
    await this.pool.reserveMinimumCapacity(fileCount + POOL_HEADROOM);
  }

  /** Start of a service call: trim the LRU back to `maxOpen`. Never evicts during a call. */
  beginOp(): void {
    while (this.open.size > this.maxOpen) {
      let oldest: string | undefined;
      let oldestTick = Infinity;
      for (const [file, e] of this.open) {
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
    const first = (pragma: string): number => Number(Object.values(sql.queryOne<Record<string, number>>(`PRAGMA ${pragma}`) ?? {})[0] ?? 0);
    const pages = first('page_count');
    const size = first('page_size');
    return pages * size;
  }

  /** Close the connection (and forget its repositories). Repositories handed out earlier stop working. */
  evict(file: string): void {
    const e = this.open.get(file);
    if (!e) return;
    this.open.delete(file);
    try {
      e.sql.close();
    } catch {
      /* closing a half-open handle must not fail the caller */
    }
  }

  evictAll(): void {
    for (const file of [...this.open.keys()]) this.evict(file);
  }

  openCount(): number {
    return this.open.size;
  }

  /** Delete a module file from the pool. */
  remove(file: string): boolean {
    this.evict(file);
    return this.pool.unlink(`/${file}`);
  }

  /**
   * Stream a module file into the pool. `pull` returns the next chunk, or undefined at the end. An existing file of
   * the same name is replaced (it is closed and removed first: the pool cannot rename, so a failed re-import leaves
   * no old copy; the caller restores it from the catalogue). `importDb` checks the SQLite header and rewrites it so
   * WAL is off. On failure nothing is left behind.
   */
  async importFile(file: string, pull: () => Promise<Uint8Array | undefined>, expectedFileCount?: number): Promise<number> {
    if (!isPoolFileName(file)) throw new Error(`Not a usable module file name: ${file}`);
    this.evict(file);
    if (this.has(file)) this.pool.unlink(`/${file}`);
    await this.reserve(Math.max(this.files().length + 1, expectedFileCount ?? 0));
    try {
      return await this.pool.importDb(`/${file}`, pull);
    } catch (e) {
      try {
        if (this.has(file)) this.pool.unlink(`/${file}`);
      } catch {
        /* nothing more to clean */
      }
      throw e;
    }
  }

  private entry(file: string): OpenEntry {
    let e = this.open.get(file);
    if (!e) {
      if (!this.has(file)) throw new Error(`Module file not found: ${file}`);
      const path = `/${file}`;
      const sql = this.createSql(new this.pool.OpfsSAHPoolDb(path), path);
      try {
        sql.execute('PRAGMA query_only = ON');
        sql.execute('PRAGMA cache_size = -2048');
      } catch {
        /* pragmas are advisory */
      }
      e = { sql, repos: new Map(), touched: 0 };
      this.open.set(file, e);
    }
    e.touched = ++this.tick;
    return e;
  }
}

/**
 * `IIndexFileSystem` over the module pool (`opfs-sahpool`), for the on-device keyword indexes (`/kwi/<name>.kwi`).
 *
 * The pool has no rename and no mtime, and the provider builds into `<name>.kwi.part` and then renames. So a part never
 * touches the pool: it is built in an in-memory database (see `poolSidecarOpener`), whose bytes are captured when it is
 * closed. `rename(part, final)` imports those bytes into the pool under the final name and drops the part.
 */
import type { IIndexFileSystem, IndexFileStat } from '../../../../../packages/core/src/Data/Access/Fts5/IIndexFileSystem';
import type { SahPoolLike } from '../modulePool';

export const KWI_DIR = '/kwi';

const norm = (p: string): string => '/' + p.replace(/^\/+/, '').replace(/\/+$/, '');
const isPart = (p: string): boolean => p.endsWith('.part');

export class PoolIndexFs implements IIndexFileSystem {
  /** Closed parts: path -> database bytes, kept until rename or remove. */
  private readonly pending = new Map<string, Uint8Array>();
  /** Parts whose in-memory database is open right now. */
  private readonly openParts = new Set<string>();
  /** The last failed background import, if any (rename cannot await). */
  lastImportError: unknown = null;
  /** Resolves when every import started by `rename` has settled (tests, shutdown). */
  private inflight: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly pool: SahPoolLike,
    private readonly dir: string = KWI_DIR,
  ) {}

  // --- hooks for the opener -------------------------------------------------------------------------------------------

  beginPart(path: string): void {
    this.pending.delete(norm(path));
    this.openParts.add(norm(path));
  }

  /** The part was closed: keep its bytes so `exists(part)` stays true until rename. */
  capturePart(path: string, bytes: Uint8Array): void {
    const p = norm(path);
    this.openParts.delete(p);
    this.pending.set(p, bytes);
  }

  endPart(path: string): void {
    this.openParts.delete(norm(path));
  }

  /** Whether a final (pool) file exists. */
  inPool(path: string): boolean {
    return this.poolNames().has(norm(path));
  }

  settled(): Promise<unknown> {
    return this.inflight;
  }

  // --- IIndexFileSystem -----------------------------------------------------------------------------------------------

  private poolNames(): Set<string> {
    return new Set(this.pool.getFileNames().map(norm));
  }

  list(dir: string): string[] {
    const d = norm(dir);
    const out = new Set<string>();
    for (const n of [...this.poolNames(), ...this.pending.keys(), ...this.openParts]) {
      if (n.startsWith(d + '/')) {
        const rest = n.slice(d.length + 1);
        if (rest && !rest.includes('/')) out.add(rest);
      }
    }
    return [...out].sort();
  }

  stat(path: string): IndexFileStat | null {
    const p = norm(path);
    if (p === norm(this.dir)) return { isFile: false, isDirectory: true, mtimeMs: 0 };
    if (this.pending.has(p) || this.openParts.has(p)) return { isFile: true, isDirectory: false, mtimeMs: Date.now() };
    if (this.poolNames().has(p)) return { isFile: true, isDirectory: false, mtimeMs: 0 };
    return null;
  }

  exists(path: string): boolean {
    return this.stat(path) !== null;
  }

  remove(path: string): void {
    const p = norm(path);
    this.pending.delete(p);
    this.openParts.delete(p);
    if (this.poolNames().has(p)) this.pool.unlink(p);
  }

  rename(from: string, to: string): void {
    const src = norm(from);
    const dst = norm(to);
    const bytes = this.pending.get(src);
    if (!bytes) throw new Error(`No such index part: ${from}`);
    if (isPart(dst)) throw new Error('Cannot rename a part onto a part');
    if (this.poolNames().has(dst)) this.pool.unlink(dst);
    // The real sahpool `importDb(name, Uint8Array)` is synchronous and returns a number (only the chunk-callback form
    // returns a promise), and may throw (no free slot): the executor turns both into a promise.
    const done = new Promise<unknown>((resolve) => resolve(this.pool.importDb(dst, bytes))).then(
      () => undefined,
      (e) => {
        this.lastImportError = e;
      },
    );
    this.inflight = Promise.all([this.inflight, done]);
    this.pending.delete(src);
  }

  canWrite(_dir: string): boolean {
    return true;
  }

  join(...parts: string[]): string {
    const joined = parts.filter((x) => x !== '').join('/').replace(/\/{2,}/g, '/');
    return joined.startsWith('/') ? joined : '/' + joined;
  }
}

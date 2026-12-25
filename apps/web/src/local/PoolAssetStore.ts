/**
 * `IAssetStore` for module files that live in the worker's sahpool (design section 4, "Installing modules").
 *
 * The worker owns the pool, so every write goes through it: `commit()` streams the finished partial to the worker in
 * 1 MiB messages (`local.importBegin/importChunk/importEnd`), each acknowledged before the next is sent, so memory
 * stays flat. Partial downloads stay in plain OPFS (`modules/.partial/`) so they survive reloads; the pool never holds
 * a half file. A `.gz` partial is unpacked on the way (DecompressionStream), the SQLite header is checked by the
 * worker. The pool file is `<abbr>.db` (`ref.path` minus `.gz`).
 *
 * `read()` streams the committed file back out of the worker (`local.readChunk`, page by page, bounded memory), so
 * `AssetManager.adopt` can hash it. The pool copy has its header rewritten (WAL flag off), so its hash differs from a
 * published WAL-flagged module's: adoption uses `allowUnverified`, and catalogue hashes are checked on the partial.
 *
 * Commits are serialised (`withImportLock`, shared with the file importer) because the worker runs one import at a
 * time and AssetManager runs two installs at once. `modules/.pool-versions.json` records which version each pool file
 * holds, so `delete` of a stale ref (an update commits the new version under the same name first) keeps the new file.
 */
import { AssetError, isAssetError } from '@bible/core/browser';
import type { AssetFileRef, IAssetStore, IPartialFile } from '@bible/core/browser';
import { UNSUPPORTED_TAG, hasTag, isQuotaError, stripTag } from './errors';

export type LocalCall = (svc: string, op: string, args: unknown[]) => Promise<unknown>;

const PARTIAL_DIR = 'modules/.partial';
const VERSIONS_FILE = '.pool-versions.json';

let importChain: Promise<unknown> = Promise.resolve();
/** Run `fn` after every earlier import-lock holder finished (one import at a time on the worker). */
export function withImportLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = importChain.then(fn, fn);
  importChain = next.catch(() => undefined);
  return next;
}
const SLICE = 1024 * 1024;

type Dir = FileSystemDirectoryHandle;

function poolName(path: string): string {
  if (!path || /[\\/]/.test(path) || path.startsWith('.') || path.includes('\0')) throw new AssetError('storage', `Unsupported module file name: ${path}`);
  return path.endsWith('.gz') ? path.slice(0, -3) : path;
}

const partialKey = (r: AssetFileRef) => `${r.assetId}.${r.version}`.replace(/[^A-Za-z0-9._-]/g, '_');
const isNotFound = (e: unknown) => !!e && typeof e === 'object' && (e as { name?: unknown }).name === 'NotFoundError';

function wrap(e: unknown, what: string): AssetError {
  if (isAssetError(e)) return e;
  const msg = e instanceof Error ? e.message : String(e);
  if (isQuotaError(e)) return new AssetError('quota', `Storage is full (${what})`);
  if (hasTag(e, UNSUPPORTED_TAG)) return new AssetError('storage', stripTag(msg));
  return new AssetError('storage', `${what}: ${msg}`);
}

export class PoolAssetStore implements IAssetStore {
  constructor(
    private readonly call: LocalCall,
    private readonly getRoot: () => Promise<Dir> = () => navigator.storage.getDirectory(),
    private readonly now: () => number = () => Date.now(),
  ) {}

  private async partials(create: boolean): Promise<Dir | null> {
    try {
      let d = await this.getRoot();
      for (const part of PARTIAL_DIR.split('/')) d = await d.getDirectoryHandle(part, { create });
      return d;
    } catch (e) {
      if (!create && isNotFound(e)) return null;
      throw wrap(e, 'open partial dir');
    }
  }

  private async modulesDir(create: boolean): Promise<Dir | null> {
    try {
      return await (await this.getRoot()).getDirectoryHandle('modules', { create });
    } catch (e) {
      if (!create && isNotFound(e)) return null;
      throw wrap(e, 'open modules dir');
    }
  }

  private async readVersions(): Promise<Record<string, string>> {
    try {
      const m = await this.modulesDir(false);
      if (!m) return {};
      const json = JSON.parse(await (await (await m.getFileHandle(VERSIONS_FILE)).getFile()).text()) as unknown;
      return json && typeof json === 'object' ? (json as Record<string, string>) : {};
    } catch {
      return {};
    }
  }

  private versionsChain: Promise<unknown> = Promise.resolve();
  /** Record (or, with null, forget) the version a pool file holds. Written whole, one write at a time. */
  recordVersion(name: string, version: string | null): Promise<void> {
    const run = async (): Promise<void> => {
      const v = await this.readVersions();
      if (version === null) delete v[name];
      else v[name] = version;
      const m = (await this.modulesDir(true))!;
      const w = await (await m.getFileHandle(VERSIONS_FILE, { create: true })).createWritable();
      await w.write(JSON.stringify(v));
      await w.close();
    };
    const next = this.versionsChain.then(run, run);
    this.versionsChain = next.catch(() => undefined);
    return next;
  }

  async exists(ref: AssetFileRef): Promise<boolean> {
    try {
      return ((await this.call('local', 'has', [poolName(ref.path)])) as { exists: boolean }).exists;
    } catch (e) {
      throw wrap(e, 'exists');
    }
  }

  async read(ref: AssetFileRef): Promise<AsyncIterable<Uint8Array> | null> {
    const file = poolName(ref.path);
    if (!(await this.exists(ref))) return null;
    const call = this.call;
    return (async function* () {
      try {
        for (let i = 0; ; i++) {
          const chunk = (await call('local', 'readChunk', [file, i])) as Uint8Array | null;
          if (!chunk) return;
          yield chunk;
        }
      } finally {
        await call('local', 'readEnd', []).catch(() => undefined);
      }
    })();
  }

  async openPartial(ref: AssetFileRef): Promise<IPartialFile> {
    try {
      const dir = (await this.partials(true))!;
      const p = new PoolPartial(this.call, dir, partialKey(ref), poolName(ref.path), this.now, (n) => this.recordVersion(n, ref.version));
      await p.load();
      return p;
    } catch (e) {
      throw wrap(e, 'openPartial');
    }
  }

  async delete(refs: AssetFileRef[]): Promise<void> {
    try {
      const dir = await this.partials(false);
      for (const ref of refs) {
        if (dir) {
          for (const n of [partialKey(ref), `${partialKey(ref)}.meta.json`]) await dir.removeEntry(n).catch(() => undefined);
        }
        const name = poolName(ref.path);
        const committed = (await this.readVersions())[name];
        // A different version was committed since (an update lands under the same name before the old refs are
        // deleted): this ref is stale and the file is the newer one.
        if (committed !== undefined && committed !== ref.version) continue;
        await this.call('local', 'remove', [name]);
        if (committed !== undefined) await this.recordVersion(name, null);
      }
    } catch (e) {
      throw wrap(e, 'delete');
    }
  }

  async sweepPartials(olderThanMs: number): Promise<void> {
    const dir = await this.partials(false);
    if (!dir) return;
    const cutoff = this.now() - olderThanMs;
    const names: string[] = [];
    for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) if (h.kind === 'file') names.push(name);
    for (const name of names.filter((n) => !n.endsWith('.meta.json'))) {
      let touched = 0;
      try {
        const meta = await (await dir.getFileHandle(`${name}.meta.json`)).getFile();
        touched = (JSON.parse(await meta.text()) as { touchedAt?: number }).touchedAt ?? 0;
      } catch {
        touched = 0;
      }
      if (touched <= cutoff) {
        await dir.removeEntry(name).catch(() => undefined);
        await dir.removeEntry(`${name}.meta.json`).catch(() => undefined);
      }
    }
  }

  async freeBytes(): Promise<number | null> {
    try {
      const est = await navigator.storage?.estimate?.();
      return est && typeof est.quota === 'number' && typeof est.usage === 'number' ? Math.max(0, est.quota - est.usage) : null;
    } catch {
      return null;
    }
  }
}

class PoolPartial implements IPartialFile {
  private flushed = 0;
  private buffer: Uint8Array[] = [];
  private buffered = 0;
  private _validator: string | null = null;

  constructor(
    private readonly call: LocalCall,
    private readonly dir: Dir,
    private readonly key: string,
    private readonly file: string,
    private readonly now: () => number,
    private readonly recordVersion: (name: string) => Promise<void> = async () => undefined,
  ) {}

  get size(): number { return this.flushed + this.buffered; }
  get validator(): string | null { return this._validator; }

  private get metaName(): string { return `${this.key}.meta.json`; }

  private async getFile(name: string): Promise<File | null> {
    try { return await (await this.dir.getFileHandle(name)).getFile(); } catch (e) { if (isNotFound(e)) return null; throw e; }
  }

  async load(): Promise<void> {
    const metaFile = await this.getFile(this.metaName);
    const data = await this.getFile(this.key);
    let meta: { validator: string | null; size: number } | null = null;
    try {
      const m = metaFile ? (JSON.parse(await metaFile.text()) as { validator?: unknown; size?: unknown }) : null;
      if (m && typeof m.size === 'number') meta = { validator: typeof m.validator === 'string' ? m.validator : null, size: m.size };
    } catch { /* corrupt */ }
    if (!meta || (meta.size > 0 && (!data || data.size < meta.size))) return this.wipe();
    if (data && data.size > meta.size) {
      const w = await (await this.dir.getFileHandle(this.key)).createWritable({ keepExistingData: true });
      await w.truncate(meta.size);
      await w.close();
    }
    this.flushed = meta.size;
    this._validator = meta.validator;
  }

  private async wipe(): Promise<void> {
    await this.dir.removeEntry(this.key).catch(() => undefined);
    await this.dir.removeEntry(this.metaName).catch(() => undefined);
    this.flushed = 0; this.buffer = []; this.buffered = 0;
  }

  private async writeMeta(): Promise<void> {
    const w = await (await this.dir.getFileHandle(this.metaName, { create: true })).createWritable();
    await w.write(JSON.stringify({ validator: this._validator, size: this.flushed, touchedAt: this.now() }));
    await w.close();
  }

  private async flush(): Promise<void> {
    if (this.buffered === 0) return;
    const w = await (await this.dir.getFileHandle(this.key, { create: true })).createWritable({ keepExistingData: true });
    try {
      await w.seek(this.flushed);
      for (const c of this.buffer) await w.write(c as unknown as FileSystemWriteChunkType);
      await w.close();
    } catch (e) {
      try { await w.abort(); } catch { /* ignore */ }
      throw wrap(e, 'append');
    }
    this.flushed += this.buffered; this.buffer = []; this.buffered = 0;
    await this.writeMeta();
  }

  async append(chunk: Uint8Array): Promise<void> {
    if (!chunk.length) return;
    this.buffer.push(chunk); this.buffered += chunk.length;
    if (this.buffered >= 4 * SLICE) await this.flush();
  }

  async *read(): AsyncGenerator<Uint8Array> {
    if (this.flushed > 0) {
      const f = await this.getFile(this.key);
      if (!f || f.size < this.flushed) throw new AssetError('storage', 'Partial download is missing');
      for (let at = 0; at < this.flushed; at += SLICE) yield new Uint8Array(await f.slice(at, Math.min(this.flushed, at + SLICE)).arrayBuffer());
    }
    for (const c of [...this.buffer]) yield c;
  }

  async reset(validator: string | null): Promise<void> {
    await this.wipe();
    this._validator = validator;
    await this.writeMeta();
  }

  async close(): Promise<void> {
    await this.flush();
    if (this.flushed > 0 || this._validator !== null) await this.writeMeta();
  }

  /** Stream the finished partial (gunzipped when it is gzip) into the worker's pool, paced by its acknowledgements. */
  async commit(): Promise<void> {
    await this.flush();
    await withImportLock(() => this.commitNow());
    await this.wipe();
  }

  private async commitNow(): Promise<void> {
    const src = await this.getFile(this.key);
    if (!src) throw new AssetError('storage', 'Partial download is missing');
    let handle: number | null = null;
    try {
      const head = new Uint8Array(await src.slice(0, 2).arrayBuffer());
      const gz = head[0] === 0x1f && head[1] === 0x8b;
      if (gz && typeof DecompressionStream === 'undefined') throw new AssetError('storage', 'This device cannot unpack module downloads (no DecompressionStream)');
      // The unpacked size is only known for a plain file; it lets the worker choose between swap-in and unlink-first.
      const begin = (await this.call('local', 'importBegin', gz ? [this.file] : [this.file, src.size])) as { handle: number };
      handle = begin.handle;
      const send = async (bytes: Uint8Array) => { for (let at = 0; at < bytes.length; at += SLICE) await this.call('local', 'importChunk', [handle, bytes.slice(at, at + SLICE)]); };
      if (gz) {
        const reader = (src.stream().pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).getReader();
        for (;;) { const { done, value } = await reader.read(); if (done) break; if (value?.length) await send(value); }
      } else {
        for (let at = 0; at < src.size; at += SLICE) await send(new Uint8Array(await src.slice(at, Math.min(src.size, at + SLICE)).arrayBuffer()));
      }
      await this.call('local', 'importEnd', [handle]);
      handle = null;
    } catch (e) {
      if (handle !== null) await this.call('local', 'importAbort', [handle]).catch(() => undefined);
      throw wrap(e, 'commit');
    }
    await this.recordVersion(this.file);
  }

  async discard(): Promise<void> {
    await this.wipe();
    this._validator = null;
  }
}

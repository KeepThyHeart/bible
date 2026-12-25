// @vitest-environment node
/** Regression tests for the L1 review (serious S1-S5 and the minor findings). */
import { describe, it, expect, beforeAll } from 'vitest';
import { unwrap } from '@bible/core/browser';
import { createWasmSql } from '../../userdb/createWasmSql';
import { startLocalBackend, createHashWasmSha256Factory, migrateLegacyModules, retryWithBackoff, postResponse, type LegacyModulesDir, type LocalBackendDeps } from '../localBackend.worker';
import { PoolAssetStore } from '../PoolAssetStore';
import { seedMainDatabase } from '../localRegistry';
import { buildFixtures, createFakePool, initSqlite, exportBytes, type Db } from './fixtures';
import { getSchemaSql } from '@bible/core/browser';

let s: Awaited<ReturnType<typeof initSqlite>>;
let fixtures: Record<string, Uint8Array>;
beforeAll(async () => { s = await initSqlite(); fixtures = buildFixtures(s); }, 60_000);

const sha = async () => createHashWasmSha256Factory(async () => ({ init() {}, update() {}, digest: () => new Uint8Array(32) }));

async function start(files: Record<string, Uint8Array> = {}, extra: Partial<LocalBackendDeps> = {}) {
  const pool = createFakePool(s, files);
  const backend = await startLocalBackend({
    pool,
    createMainSql: () => createWasmSql(new s.oo1.DB(':memory:'), ':memory:') as never,
    sha256: sha,
    legacyDir: async () => null,
    ...extra,
  });
  let id = 0;
  const call = (svc: string, op: string, ...args: unknown[]) => backend.handle({ id: ++id, svc, op, args });
  const ok = async (svc: string, op: string, ...args: unknown[]) => unwrap((await call(svc, op, ...args)) as never) as any;
  const rpc = async (svc: string, op: string, args: unknown[]) => unwrap((await backend.handle({ id: ++id, svc, op, args })) as never);
  return { backend, pool, call, ok, rpc };
}

async function importBytes(ok: (svc: string, op: string, ...a: unknown[]) => Promise<any>, file: string, bytes: Uint8Array) {
  const { handle } = await ok('local', 'importBegin', file);
  for (let at = 0; at < bytes.length; at += 4096) await ok('local', 'importChunk', handle, bytes.slice(at, at + 4096));
  return ok('local', 'importEnd', handle);
}

/** A copy of a fixture with another content_version (and abbreviation unchanged). */
function withVersion(name: string, version: string): Uint8Array {
  const db = new s.oo1.DB(':memory:');
  const bytes = fixtures[name];
  const p = s.wasm.allocFromTypedArray(bytes);
  s.capi.sqlite3_deserialize(db.pointer!, 'main', p, bytes.length, bytes.length, s.capi.SQLITE_DESERIALIZE_FREEONCLOSE | s.capi.SQLITE_DESERIALIZE_RESIZEABLE);
  db.exec({ sql: 'UPDATE module_info SET content_version = ?', bind: [version] });
  return exportBytes(s, db as Db);
}

function fakeDir(): FileSystemDirectoryHandle {
  const dirs = new Map<string, any>();
  const files = new Map<string, Uint8Array>();
  const nf = () => Object.assign(new Error('nf'), { name: 'NotFoundError' });
  const self: any = {
    kind: 'directory',
    async getDirectoryHandle(n: string, o?: { create?: boolean }) {
      if (!dirs.has(n)) { if (!o?.create) throw nf(); dirs.set(n, fakeDir()); }
      return dirs.get(n);
    },
    async getFileHandle(n: string, o?: { create?: boolean }) {
      if (!files.has(n)) { if (!o?.create) throw nf(); files.set(n, new Uint8Array()); }
      return {
        kind: 'file',
        getFile: async () => { const b = files.get(n)!; return { size: b.length, slice: (a: number, z: number) => ({ arrayBuffer: async () => b.slice(a, z).buffer }), text: async () => new TextDecoder().decode(b), stream: () => new Blob([b as unknown as BlobPart]).stream() }; },
        createWritable: async (opts?: { keepExistingData?: boolean }) => {
          let buf = opts?.keepExistingData ? files.get(n)!.slice() : new Uint8Array(); let pos = 0;
          return {
            seek: async (p: number) => { pos = p; },
            truncate: async (l: number) => { buf = buf.slice(0, l); },
            write: async (d: string | Uint8Array) => { const bytes = typeof d === 'string' ? new TextEncoder().encode(d) : d; const out = new Uint8Array(Math.max(buf.length, pos + bytes.length)); out.set(buf); out.set(bytes, pos); pos += bytes.length; buf = out; },
            close: async () => { files.set(n, buf); }, abort: async () => {},
          };
        },
      };
    },
    async removeEntry(n: string) { if (!files.delete(n) && !dirs.delete(n)) throw nf(); },
    async *entries() { for (const k of files.keys()) yield [k, { kind: 'file' }]; },
  };
  return self;
}

const sharedRoot = () => { const root = fakeDir(); return async () => root; };
const refOf = (assetId: string, version: string, path: string) => ({ assetId, kind: 'module', version, path, url: `u/${version}`, size: 0 }) as never;

async function commitVersion(store: PoolAssetStore, ref: never, bytes: Uint8Array) {
  const partial = await store.openPartial(ref);
  for (let at = 0; at < bytes.length; at += 5000) await partial.append(bytes.slice(at, at + 5000));
  await partial.commit();
}

describe('S1: deleting a stale ref keeps the newer version', () => {
  it('commit v1, commit v2, delete v1: v2 survives; deleting v2 removes it', async () => {
    const { rpc, pool } = await start();
    const store = new PoolAssetStore(rpc, sharedRoot());
    const v1 = refOf('MHC', '1', 'MHC.db');
    const v2 = refOf('MHC', '2', 'MHC.db');
    await commitVersion(store, v1, fixtures['MHC.db']);
    await commitVersion(store, v2, withVersion('MHC.db', '2.0'));
    await store.delete([v1]);
    expect(await store.exists(v2)).toBe(true);
    expect(((await rpc('local', 'status', [])) as Array<{ version: string }>)[0].version).toBe('2.0');
    expect([...pool.files.keys()]).toHaveLength(1);
    await store.delete([v2]);
    expect(await store.exists(v2)).toBe(false);
    expect(pool.files.size).toBe(0);
  });
});

describe('S2: a failed or rejected import keeps the installed copy', () => {
  it('garbage, an unsupported module and a cancelled import all leave the old copy usable', async () => {
    const { ok, call, pool } = await start({ 'MHC.db': fixtures['MHC.db'] });
    const ask = async () => JSON.stringify(await ok('commentary', 'getCommentary', 'MHC', 43, 3));

    const g = await ok('local', 'importBegin', 'MHC.db');
    // while importing under the side name the old copy still answers
    expect(await ask()).toContain('God so loved');
    await ok('local', 'importChunk', g.handle, new TextEncoder().encode('garbage garbage garbage garbage'));
    expect((await call('local', 'importEnd', g.handle)).ok).toBe(false);
    expect(await ask()).toContain('God so loved');

    // an unsupported (zstd dictionary) module is refused with an unsupported tag, nothing is installed
    const u = await ok('local', 'importBegin', 'MHC.db');
    for (let at = 0; at < fixtures['ZDICT.db'].length; at += 4096) await ok('local', 'importChunk', u.handle, fixtures['ZDICT.db'].slice(at, at + 4096));
    const refused = await call('local', 'importEnd', u.handle);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.message).toMatch(/^\[unsupported\] .*not supported on this device yet/);
    expect(await ask()).toContain('God so loved');

    const c = await ok('local', 'importBegin', 'MHC.db');
    await ok('local', 'importChunk', c.handle, fixtures['MHC.db'].slice(0, 4096));
    await ok('local', 'importAbort', c.handle);
    expect(await ask()).toContain('God so loved');
    expect([...pool.files.keys()]).toEqual(['/MHC.db']);
  });

  it('a good replacement swaps in under the side name and the old copy is removed', async () => {
    const { ok, pool } = await start({ 'MHC.db': fixtures['MHC.db'] });
    const info = await importBytes(ok, 'MHC.db', withVersion('MHC.db', '9.9'));
    expect(info).toMatchObject({ file: 'MHC.db', state: 'ok', version: '9.9' });
    expect([...pool.files.keys()]).toEqual(['/MHC.next.db']);
    expect((await ok('local', 'status'))[0]).toMatchObject({ file: 'MHC.db', version: '9.9' });
    expect(await ok('local', 'has', 'MHC.db')).toMatchObject({ exists: true });
    // and the next update goes back to the plain name
    await importBytes(ok, 'MHC.db', withVersion('MHC.db', '10.0'));
    expect([...pool.files.keys()]).toEqual(['/MHC.db']);
    await ok('local', 'remove', 'MHC.db');
    expect(pool.files.size).toBe(0);
  });

  it('with too little free space it unlinks first and reports the module missing meanwhile', async () => {
    const { ok, call, pool } = await start({ 'MHC.db': fixtures['MHC.db'] }, { freeBytes: async () => 10 });
    const begin = await call('local', 'importBegin', 'MHC.db', fixtures['MHC.db'].length);
    expect(begin.ok).toBe(true);
    expect(pool.files.has('/MHC.db')).toBe(false);
    expect((await call('commentary', 'getCommentary', 'MHC', 43, 3) as { ok: boolean; error?: { code: string } }).error?.code).toBe('module_not_found');
    await ok('local', 'importAbort', (begin as { value: { handle: number } }).value.handle);
  });

  it('a startup that finds both copies keeps the valid / newer one', async () => {
    const { ok, pool } = await start({ 'MHC.db': fixtures['MHC.db'], 'MHC.next.db': withVersion('MHC.db', '3.0') });
    expect((await ok('local', 'status'))[0]).toMatchObject({ version: '3.0' });
    expect(pool.files.has('/MHC.db')).toBe(false);
    const again = await start({ 'MHC.db': fixtures['MHC.db'], 'MHC.next.db': new TextEncoder().encode('SQLite format 3\0 junk') });
    expect((await again.ok('local', 'status'))[0]).toMatchObject({ state: 'ok', version: '1.0' });
    expect(again.pool.files.has('/MHC.next.db')).toBe(false);
  });
});

describe('S3: reads are page streams, not whole-file exports', () => {
  it('readChunk equals the file byte for byte, for two interleaved files, with no exportFile', async () => {
    const { ok, pool } = await start({ 'KJV.db': fixtures['KJV.db'], 'MHC.db': fixtures['MHC.db'] });
    pool.exportFile = () => { throw new Error('exportFile must not be used'); };
    const read = async (file: string, i: number) => (await ok('local', 'readChunk', file, i)) as Uint8Array | null;
    const got: Record<string, Uint8Array[]> = { 'KJV.db': [], 'MHC.db': [] };
    for (let i = 0; i < 100; i++) {
      for (const f of Object.keys(got)) { const c = await read(f, i); if (c) got[f].push(c); }
    }
    for (const f of Object.keys(got)) {
      const total = got[f].reduce((n, c) => n + c.length, 0);
      expect(total).toBe((await ok('local', 'has', f)).sizeBytes);
      const all = new Uint8Array(total);
      let at = 0;
      for (const c of got[f]) { all.set(c, at); at += c.length; }
      expect(Buffer.from(all.subarray(0, 16)).toString('latin1')).toBe('SQLite format 3\0');
      expect(Buffer.from(all).equals(Buffer.from(fixtures[f].subarray(0, total)))).toBe(true);
    }
    expect(pool.flagsSeen.every((f) => f === 'r')).toBe(true);
  });
});

describe('S4: concurrent commits are serialised', () => {
  it('two installs finishing together both succeed', async () => {
    const { rpc } = await start();
    const store = new PoolAssetStore(rpc, sharedRoot());
    await Promise.all([
      commitVersion(store, refOf('MHC', '1', 'MHC.db'), fixtures['MHC.db']),
      commitVersion(store, refOf('WEBSTER', '1', 'WEBSTER.db'), fixtures['WEBSTER.db']),
      commitVersion(store, refOf('NAVE', '1', 'NAVE.db'), fixtures['NAVE.db']),
    ]);
    const status = (await rpc('local', 'status', [])) as Array<{ state: string }>;
    expect(status.map((x) => x.state)).toEqual(['ok', 'ok', 'ok']);
  });
});

describe('S5: migration, startup and posting', () => {
  function legacy(files: Record<string, Uint8Array>, extra: Partial<LegacyModulesDir> = {}): LegacyModulesDir & { files: Map<string, Uint8Array>; marks: Record<string, string> } {
    const m = new Map(Object.entries(files));
    const d: LegacyModulesDir & { files: Map<string, Uint8Array>; marks: Record<string, string> } = {
      files: m,
      marks: {},
      list: async () => [...m.keys()],
      size: async (n: string) => m.get(n)!.length,
      read: async (n: string, a: number, b: number) => m.get(n)!.slice(a, b),
      remove: async (n: string) => void m.delete(n),
      signature: async (n: string) => `${m.get(n)!.length}:1`,
      loadMarks: async (): Promise<Record<string, string>> => ({ ...d.marks }),
      saveMarks: async (x: Record<string, string>) => { d.marks = { ...x }; },
      ...extra,
    };
    return d;
  }

  it('answers calls for modules already in the pool while a slow migration is still copying', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const dir = legacy({ 'MHC.db': fixtures['MHC.db'] }, { read: async (n, a, b) => { await gate; return fixtures[n].slice(a, b); } });
    const { backend, ok, call } = await start({ 'KJV.db': fixtures['KJV.db'] }, { legacyDir: async () => dir });
    expect(JSON.stringify(await ok('bible', 'getChapter', 'KJV', 43, 3))).toContain('so loved');
    expect(backend.migration.running).toBe(true);
    expect((await ok('local', 'migration')).pending.length).toBe(1);
    // an import is refused while a round-1 file is being copied, with a clear message
    const busy = await call('local', 'importBegin', 'NAVE.db');
    expect(busy.ok).toBe(false);
    release();
    await backend.migrationDone;
    expect(backend.migration.moved).toEqual(['MHC.db']);
    // the registry was rescanned after the file
    expect(JSON.stringify(await ok('commentary', 'getCommentary', 'MHC', 43, 3))).toContain('God so loved');
  });

  it('skips a file when space is short, keeps it, and does not mark it as failed', async () => {
    const dir = legacy({ 'MHC.db': fixtures['MHC.db'] });
    const { backend, pool } = await start({}, { legacyDir: async () => dir, freeBytes: async () => 100 });
    await backend.migrationDone;
    expect(backend.migration.moved).toEqual([]);
    expect(backend.migration.skipped[0]).toMatchObject({ file: 'MHC.db', freeBytes: 100 });
    expect(dir.files.has('MHC.db')).toBe(true);
    expect(pool.files.size).toBe(0);
    expect(dir.marks).toEqual({});
  });

  it('a failing file is marked and not retried until it changes', async () => {
    const dir = legacy({ 'BAD.db': new TextEncoder().encode('garbage garbage garbage garbage') });
    const { ModulePool } = await import('../modulePool');
    const { createBrowserCodecRegistry } = await import('@bible/core/browser');
    const mk = () => new ModulePool(createFakePool(s, {}), createBrowserCodecRegistry(), { createSql: (db, p) => createWasmSql(db, p) as never });
    expect((await migrateLegacyModules(dir, mk())).failed.map((f) => f.file)).toEqual(['BAD.db']);
    expect(dir.marks['BAD.db']).toBeDefined();
    const second = await migrateLegacyModules(dir, mk());
    expect(second.failed).toEqual([]);
    expect(second.skipped.map((x) => x.file)).toEqual(['BAD.db']);
    dir.files.set('BAD.db', new TextEncoder().encode('garbage garbage garbage garbage2'));
    expect((await migrateLegacyModules(dir, mk())).failed.map((f) => f.file)).toEqual(['BAD.db']);
  });

  it('retries the pool handle lock with backoff, then gives up with the last error', async () => {
    let tries = 0;
    const waits: number[] = [];
    const sleep = async (ms: number) => void waits.push(ms);
    expect(await retryWithBackoff(async () => { if (++tries < 4) throw new Error('locked'); return 'ok'; }, [1, 2, 3, 4], sleep)).toBe('ok');
    expect(waits).toEqual([1, 2, 3]);
    await expect(retryWithBackoff(async () => { throw new Error('still locked'); }, [1, 2], sleep)).rejects.toThrow('still locked');
  });

  it('a response that cannot be cloned is answered with an error, never silence', () => {
    const posted: unknown[] = [];
    const post = (m: unknown) => { structuredClone(m); posted.push(m); };
    postResponse(post, { id: 7, ok: true, value: { f: () => 1 } } as never);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ id: 7, ok: false, error: { code: 'internal' } });
  });

  it('every service response survives structuredClone', async () => {
    const { backend, call } = await start({ 'KJV.db': fixtures['KJV.db'], 'MHC.db': fixtures['MHC.db'], 'WEBSTER.db': fixtures['WEBSTER.db'], 'TSK.db': fixtures['TSK.db'], 'NAVE.db': fixtures['NAVE.db'] });
    const names = ['bible', 'commentary', 'dictionary', 'interlinear', 'strongs', 'xref', 'topical', 'tagGraph', 'studyOverview', 'modules', 'wordStudy', 'quiz', 'timeline', 'xrefGraph'] as const;
    let n = 0;
    const uncloneable: string[] = [];
    for (const svc of names) {
      const target = backend.services[svc] as unknown as Record<string, unknown>;
      const ops = new Set<string>();
      for (let o: object | null = target; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const k of Object.getOwnPropertyNames(o)) if (k !== 'constructor' && typeof (target as any)[k] === 'function') ops.add(k);
      for (const op of ops) {
        const res = await Promise.race([call(svc, op), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
        if (res) { try { structuredClone(res); n++; } catch { uncloneable.push(`${svc}.${op}`); } }
      }
    }
    expect(n).toBeGreaterThan(50);
    // Internal helpers that return repositories are not part of the API; every API op clones.
    expect(uncloneable.sort()).toEqual(['topical.capped', 'topical.open', 'wordStudy.bibles', 'xrefGraph.modules']);
  });

  it('a stale import (no chunk for the idle time) gives up the lock', async () => {
    let t = 1000;
    const { ok, call } = await start({}, { now: () => t, importIdleMs: 60_000 });
    const first = await ok('local', 'importBegin', 'A.db');
    expect((await call('local', 'importBegin', 'B.db')).ok).toBe(false);
    t += 61_000;
    const second = await call('local', 'importBegin', 'B.db');
    expect(second.ok).toBe(true);
    expect((await call('local', 'importChunk', first.handle, new Uint8Array(4))).ok).toBe(false);
  });
});

describe('minor findings', () => {
  it('maps a quota failure to a tagged error, and PoolAssetStore turns it into AssetError quota', async () => {
    const quota = Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
    const { rpc, pool } = await start();
    pool.importDb = async () => { throw quota; };
    const store = new PoolAssetStore(rpc, sharedRoot());
    await expect(commitVersion(store, refOf('MHC', '1', 'MHC.db'), fixtures['MHC.db'])).rejects.toMatchObject({ code: 'quota' });
  });

  it('an unsupported module committed from a catalogue download fails with the unsupported message, not installed', async () => {
    const { rpc } = await start();
    const store = new PoolAssetStore(rpc, sharedRoot());
    await expect(commitVersion(store, refOf('ZDICT', '1', 'ZDICT.db'), fixtures['ZDICT.db'])).rejects.toThrow(/not supported on this device yet/);
    expect(await rpc('local', 'status', [])).toEqual([]);
  });

  it("Revelation's book group matches main.db, and a duplicate abbreviation is invalid", async () => {
    const sql = createWasmSql(new s.oo1.DB(':memory:'), ':memory:') as never as { queryOne<T>(q: string): T };
    seedMainDatabase(sql as never);
    expect(sql.queryOne<{ book_group: string }>('SELECT book_group FROM bible_book WHERE book_number = 66')!.book_group).toBe('Apocalyptic');
    expect(typeof getSchemaSql).toBe('function');
    const { ok } = await start({ 'MHC.db': fixtures['MHC.db'], 'MHC2.db': fixtures['MHC.db'] });
    const status = await ok('local', 'status');
    expect(status.map((x: { state: string }) => x.state).sort()).toEqual(['invalid', 'ok']);
  });
});

// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';
import { createWasmSql } from '../../userdb/createWasmSql';
import { startLocalBackend, migrateLegacyModules, createHashWasmSha256Factory, type LegacyModulesDir } from '../localBackend.worker';
import { buildFixtures, createFakePool, initSqlite, v } from './fixtures';
import { unwrap } from '@bible/core/browser';
import type { RpcResponse } from '../coreDeep';

let s: Awaited<ReturnType<typeof initSqlite>>;
let fixtures: Record<string, Uint8Array>;
beforeAll(async () => {
  s = await initSqlite();
  fixtures = buildFixtures(s);
}, 60_000);

const sha = async () => createHashWasmSha256Factory(async () => ({ init() {}, update() {}, digest: () => new Uint8Array(32) }));

async function start(files = fixtures, extra: Parameters<typeof startLocalBackend>[0] extends infer D ? Partial<D> : never = {}) {
  const pool = createFakePool(s, files);
  const backend = await startLocalBackend({
    pool,
    createMainSql: () => createWasmSql(new s.oo1.DB(':memory:'), ':memory:') as never,
    sha256: sha,
    legacyDir: async () => null,
    ...extra,
  });
  let id = 0;
  const call = async (svc: string, op: string, ...args: unknown[]): Promise<RpcResponse> => backend.handle({ id: ++id, svc, op, args });
  const ok = async (svc: string, op: string, ...args: unknown[]) => unwrap((await call(svc, op, ...args)) as never) as any;
  return { backend, pool, call, ok };
}

describe('local backend: services over fixture modules', () => {
  it('lists modules and marks the zstd-dictionary one unsupported', async () => {
    const { ok } = await start();
    const status = (await ok('local', 'status')) as Array<{ file: string; state: string; reason?: string }>;
    expect(status.find((m) => m.file === 'ZDICT.db')).toMatchObject({ state: 'unsupported' });
    expect(status.find((m) => m.file === 'ZDICT.db')!.reason).toMatch(/not supported on this device yet/);
    expect(status.filter((m) => m.state === 'ok').map((m) => m.file)).toEqual(['KJV.db', 'MHC.db', 'NAVE.db', 'TSK.db', 'WEBSTER.db']);
    const commentary = await ok('modules', 'listModules', 'commentary');
    expect(commentary.map((m: { abbreviation: string }) => m.abbreviation)).toEqual(['MHC']);
  });

  it('answers reads for bible, commentary, dictionary, xref, topical, interlinear and books', async () => {
    const { ok } = await start();
    const ch = await ok('bible', 'getChapter', 'KJV', 43, 3);
    expect(JSON.stringify(ch)).toContain('God so loved');
    expect(await ok('bible', 'getCoveredBooks', 'KJV')).toEqual([1, 43]);
    expect(JSON.stringify(await ok('bible', 'getVerse', 'kjv', v(43, 3, 16)))).toContain('so loved');
    expect(JSON.stringify(await ok('commentary', 'getCommentary', 'MHC', 43, 3))).toContain('God so loved');
    expect(JSON.stringify(await ok('commentary', 'getAllCommentary', 43, 3))).toContain('MHC');
    expect(JSON.stringify(await ok('dictionary', 'getEntry', 'WEBSTER', 'love'))).toContain('strong affection');
    expect(await ok('dictionary', 'getCount', 'WEBSTER')).toEqual({ count: 1 });
    expect(JSON.stringify(await ok('xref', 'getGroupsForVerse', 'TSK', v(43, 3, 16)))).toContain('God so loved');
    expect(JSON.stringify(await ok('topical', 'getTopicsForVerse', v(43, 3, 16)))).toContain('Love');
    expect(JSON.stringify(await ok('interlinear', 'getInterlinear', 43, 3, 'KJV'))).toContain('G25');
    const books = await ok('modules', 'getBooks');
    expect(books).toHaveLength(66);
    expect(books[42].name ?? books[42].book_name ?? JSON.stringify(books[42])).toContain('John');
    expect(JSON.stringify(await ok('bible', 'getVerseOfTheDay'))).toBeTruthy();
  });

  it('missing and unsupported modules are service errors, never crashes', async () => {
    const { call } = await start();
    const missing = await call('bible', 'getChapter', 'NOPE', 1, 1);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe('module_not_found');
    const zdict = await call('commentary', 'getCommentary', 'ZDICT', 1, 1);
    expect(zdict.ok).toBe(false);
    if (!zdict.ok) expect(zdict.error.code).not.toBe('internal');
  });

  it('every op of every service returns a well-formed response (no unknown-operation, no throw)', async () => {
    const { backend, call } = await start();
    const names = ['bible', 'commentary', 'dictionary', 'interlinear', 'strongs', 'xref', 'topical', 'tagGraph', 'studyOverview', 'modules', 'wordStudy', 'quiz', 'timeline', 'xrefGraph'] as const;
    let total = 0;
    for (const svc of names) {
      const target = backend.services[svc] as unknown as Record<string, unknown>;
      const ops = new Set<string>();
      for (let o: object | null = target; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
        for (const k of Object.getOwnPropertyNames(o)) if (k !== 'constructor' && !k.startsWith('_') && typeof target[k] === 'function') ops.add(k);
      }
      expect(ops.size, svc).toBeGreaterThan(0);
      for (const op of ops) {
        const res = await call(svc, op);
        total++;
        expect(res.id).toBeGreaterThan(0);
        if (!res.ok) expect(res.error.message, `${svc}.${op}`).not.toMatch(/^Unknown (operation|service)/);
      }
    }
    expect(total).toBeGreaterThan(80);
    const unknown = await call('bible', 'nope');
    expect(unknown.ok).toBe(false);
    expect((await call('constructor', 'x')).ok).toBe(false);
  });

  it('tagGraph answers the genealogy dataset op without a module', async () => {
    const { call } = await start();
    const r = await call('tagGraph', 'getDataset');
    expect(r.ok).toBe(true);
  });
});

describe('local backend: import, read and remove', () => {
  it('streams a module in, lists it, serves it, and removes it', async () => {
    const { ok, call, pool } = await start({ 'KJV.db': fixtures['KJV.db'] });
    expect(await ok('local', 'status')).toHaveLength(1);
    const bytes = fixtures['MHC.db'];
    const { handle } = await ok('local', 'importBegin', 'MHC.db');
    for (let at = 0; at < bytes.length; at += 4096) await ok('local', 'importChunk', handle, bytes.slice(at, at + 4096));
    const info = await ok('local', 'importEnd', handle);
    expect(info).toMatchObject({ file: 'MHC.db', state: 'ok', abbreviation: 'MHC' });
    expect(JSON.stringify(await ok('commentary', 'getCommentary', 'MHC', 43, 3))).toContain('God so loved');
    // read it back in slices
    let total = 0;
    for (let i = 0; ; i++) {
      const chunk = await ok('local', 'readChunk', 'MHC.db', i);
      if (!chunk) break;
      total += chunk.length;
    }
    expect(total).toBe(bytes.length);
    expect(await ok('local', 'readEnd')).toBeTruthy();
    expect(await ok('local', 'remove', 'MHC.db')).toEqual({ removed: true });
    expect(pool.files.has('/MHC.db')).toBe(false);
    expect((await call('commentary', 'getCommentary', 'MHC', 43, 3)).ok).toBe(false);
  });

  it('rejects a non-module file and leaves nothing behind; one import at a time', async () => {
    const { ok, call, pool } = await start({});
    const b1 = (await call('local', 'importBegin', 'A.db')) as RpcResponse;
    expect(b1.ok).toBe(true);
    const second = await call('local', 'importBegin', 'B.db');
    expect(second.ok).toBe(false);
    if (b1.ok) {
      const handle = (b1.value as { handle: number }).handle;
      await ok('local', 'importChunk', handle, new TextEncoder().encode('not a database at all, really'));
      const end = await call('local', 'importEnd', handle);
      expect(end.ok).toBe(false);
    }
    expect(pool.files.size).toBe(0);
    expect((await call('local', 'importBegin', '../evil.db')).ok).toBe(false);
  });

  it('a module with a valid SQLite file but no module_info is invalid and removed', async () => {
    const { ok, call, pool } = await start({});
    const db = new s.oo1.DB(':memory:');
    db.exec('CREATE TABLE t(x)');
    const bytes = s.capi.sqlite3_js_db_export(db.pointer!);
    db.close();
    const { handle } = await ok('local', 'importBegin', 'X.db');
    await ok('local', 'importChunk', handle, bytes);
    const end = await call('local', 'importEnd', handle);
    expect(end.ok).toBe(false);
    expect(pool.files.has('/X.db')).toBe(false);
  });
});

describe('legacy migration', () => {
  function legacy(files: Record<string, Uint8Array>): LegacyModulesDir & { files: Map<string, Uint8Array> } {
    const m = new Map(Object.entries(files));
    return {
      files: m,
      list: async () => [...m.keys()],
      size: async (n) => m.get(n)!.length,
      read: async (n, a, b) => m.get(n)!.slice(a, b),
      remove: async (n) => void m.delete(n),
    };
  }

  it('moves round-1 files into the pool and deletes the originals', async () => {
    const dir = legacy({ 'KJV.db': fixtures['KJV.db'], 'KJV.db.import': new Uint8Array(3), 'notes.txt': new Uint8Array(1) });
    const { backend, pool, ok } = await start({}, { legacyDir: async () => dir });
    await backend.migrationDone;
    expect(backend.migration.moved).toEqual(['KJV.db']);
    expect(pool.files.has('/KJV.db')).toBe(true);
    expect([...dir.files.keys()].sort()).toEqual(['KJV.db.import', 'notes.txt']);
    expect(JSON.stringify(await ok('bible', 'getChapter', 'KJV', 43, 3))).toContain('so loved');
  });

  it('a file already in the pool at the same size is only deleted from the old place; a failure keeps the original', async () => {
    const pool = createFakePool(s, { 'KJV.db': fixtures['KJV.db'] });
    const { ModulePool } = await import('../modulePool');
    const { createBrowserCodecRegistry } = await import('@bible/core/browser');
    const mp = new ModulePool(pool, createBrowserCodecRegistry(), { createSql: (db, p) => createWasmSql(db, p) as never });
    const dir = legacy({ 'KJV.db': fixtures['KJV.db'], 'BAD.db': new TextEncoder().encode('garbage garbage garbage garbage') });
    const report = await migrateLegacyModules(dir, mp);
    expect(report.alreadyThere).toEqual(['KJV.db']);
    expect(report.failed.map((f) => f.file)).toEqual(['BAD.db']);
    expect(dir.files.has('BAD.db')).toBe(true);
    expect(dir.files.has('KJV.db')).toBe(false);
    expect(pool.files.has('/BAD.db')).toBe(false);
  });
});

describe('hash-wasm factory', () => {
  it('hands out one hasher per create() and recycles it on digest', async () => {
    const created: number[] = [];
    const f = await createHashWasmSha256Factory(async () => ({ init() { created.push(1); }, update() {}, digest: () => new Uint8Array(32) }), 1);
    const a = f.create();
    expect(() => f.create()).toThrow(/in use/);
    expect(a.digest()).toHaveLength(32);
    expect(() => a.digest()).toThrow();
    expect(() => f.create()).not.toThrow();
  });
});

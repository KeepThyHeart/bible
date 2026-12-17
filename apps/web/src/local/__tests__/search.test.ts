// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';
import { getSchemaSql, unwrap } from '@bible/core/browser';
import { createWasmSql } from '../../userdb/createWasmSql';
import { startLocalBackend } from '../localBackend.worker';
import { LocalBackendClient } from '../LocalBackendClient';
import { LocalSearchProvider, OfflineSearchError } from '../LocalSearchProvider';
import { createLocalProviders } from '../createLocalProviders';
import { fakeWorker } from './fakeWorker';
import { createFakePool, exportBytes, initSqlite, v, type Db } from './fixtures';
import type { Sqlite3Like } from '../search/poolSidecarOpener';
import type { RpcResponse } from '../coreDeep';

type S = Awaited<ReturnType<typeof initSqlite>>;
let s: S;
beforeAll(async () => {
  s = await initSqlite();
}, 60_000);

const sha = (c: string) => c.repeat(64);

/** A Bible module with a real content digest (the sidecar index is keyed by it). */
function bible(abbr: string, uuid: string, digest: string, version: string, verses: Array<[number, string]>, tagged: Array<[number, string]> = []): Uint8Array {
  const db: Db = new s.oo1.DB(':memory:');
  db.exec(getSchemaSql('BibleTranslation'));
  db.exec({
    sql: `INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, language_code, author, year_published, description,
      copyright, license_spdx, license_url, source_url, created_date, content_version, compression, content_sha256)
      VALUES (1, ?, 'bible', ?, ?, 'bible-module', 'en', 'A', 1900, 'fixture', 'PD', 'CC0-1.0', 'https://x.org/l', 'https://x.org/s', '2026-01-01T00:00:00Z', ?, 'none', ?)`,
    bind: [uuid, abbr, abbr, version, digest],
  });
  for (const [id, text] of verses) {
    db.exec({ sql: 'INSERT INTO bible_verse (verse_id, text, formatting, word_count, metadata) VALUES (?, ?, NULL, 5, NULL)', bind: [id, text] });
  }
  for (const [id, num] of tagged) {
    db.exec({
      sql: `INSERT INTO interlinear_word (verse_id, word_position_start, word_position_end, original_word, transliteration, strongs_number, morphology, lemma, gloss)
        VALUES (?, 0, 0, 'w', 'w', ?, 'V', 'l', 'g')`,
      bind: [id, num],
    });
  }
  return exportBytes(s, db);
}

const VERSES: Array<[number, string]> = [
  [v(1, 1, 1), 'In the beginning God created the heaven and the earth'],
  [v(43, 3, 16), 'For God so loved the world, that he gave his only begotten Son'],
  [v(43, 3, 17), 'For God sent not his Son into the world to condemn the world'],
  [v(62, 4, 8), 'He that loveth not knoweth not God; for God is love'],
];

const kjv = (digest = sha('a'), version = '1.0', verses = VERSES) =>
  bible('KJV', '00000000-0000-4000-8000-0000000000b1', digest, version, verses, [[v(43, 3, 16), 'G25'], [v(1, 1, 1), 'H7225']]);

async function start(files: Record<string, Uint8Array>, extra: Record<string, unknown> = {}) {
  const pool = createFakePool(s, files);
  const backend = await startLocalBackend({
    pool,
    createMainSql: () => createWasmSql(new s.oo1.DB(':memory:'), ':memory:') as never,
    sha256: async () => ({ create: () => ({ update() {}, digest: () => new Uint8Array(32) }) }),
    legacyDir: async () => null,
    sqlite3: s as unknown as Sqlite3Like,
    ...extra,
  });
  let id = 0;
  const call = (svc: string, op: string, ...args: unknown[]): Promise<RpcResponse> => backend.handle({ id: ++id, svc, op, args });
  const ok = async (svc: string, op: string, ...args: unknown[]) => unwrap((await call(svc, op, ...args)) as never) as any;
  return { backend, pool, call, ok };
}

const kwiFiles = (pool: { files: Map<string, Uint8Array> }) => [...pool.files.keys()].filter((n) => n.startsWith('/kwi/') && n.endsWith('.kwi'));

describe('on-device keyword search', () => {
  it('has no index at first, builds it on the first search, and finds verses by word and phrase', async () => {
    const { ok, backend, pool } = await start({ 'KJV.db': kjv() });
    expect(await ok('local', 'searchIndexStatus', 'KJV')).toBe('unbuilt');
    const res = await ok('search', 'keywordSearch', 'loved', ['KJV']);
    expect(res.results.map((r: { verseId: number }) => r.verseId)).toContain(v(43, 3, 16));
    expect(res.results.every((r: { module: string }) => r.module === 'KJV')).toBe(true);
    expect(await ok('local', 'searchIndexStatus', 'KJV')).toBe('ready');
    expect(kwiFiles(pool)).toHaveLength(1);
    // The index is not a module: the registry and the module listing never see it.
    expect(backend.pool.files()).toEqual(['KJV.db']);
    expect((await ok('local', 'status')).map((m: { file: string }) => m.file)).toEqual(['KJV.db']);

    const phrase = await ok('search', 'keywordSearch', '"so loved"', ['KJV']);
    expect(phrase.results.map((r: { verseId: number }) => r.verseId)).toEqual([v(43, 3, 16)]);
    expect((await ok('search', 'keywordSearch', 'zzzznotaword', ['KJV'])).results).toEqual([]);
  });

  it('builds once for concurrent searches and reports building while it runs', async () => {
    const { ok, call, pool, backend } = await start({ 'KJV.db': kjv() });
    const [a, b] = await Promise.all([ok('search', 'keywordSearch', 'God', ['KJV']), ok('search', 'keywordSearch', 'world', ['KJV'])]);
    expect(a.totalAvailable).toBeGreaterThan(0);
    expect(b.totalAvailable).toBeGreaterThan(0);
    await backend.indexesIdle();
    expect(kwiFiles(pool)).toHaveLength(1);
    expect((await call('local', 'searchIndexStatus', 'KJV')).ok).toBe(true);
  });

  it('Strong\'s search finds a tagged verse, with no Strong\'s dictionary installed', async () => {
    const { ok } = await start({ 'KJV.db': kjv() });
    const res = await ok('search', 'strongsSearch', 'G25');
    expect(res.results.map((r: { verseId: number }) => r.verseId)).toEqual([v(43, 3, 16)]);
    expect(res.entry).toBeNull();
    const h = await ok('search', 'strongsSearch', 'H7225', { modules: ['KJV'] });
    expect(h.results.map((r: { verseId: number }) => r.verseId)).toEqual([v(1, 1, 1)]);
    const none = await call_invalid(ok);
    expect(none).toMatch(/Strong/);
  });

  it('rejects a pattern query and a bad Strong\'s number as invalid input, without building anything', async () => {
    const { call, pool } = await start({ 'KJV.db': kjv() });
    const rx = await call('search', 'keywordSearch', '/lov.d/', ['KJV']);
    expect(rx.ok).toBe(false);
    if (!rx.ok) expect(rx.error.code).toBe('invalid_input');
    expect(kwiFiles(pool)).toHaveLength(0);
    const bad = await call('search', 'strongsSearch', 'xyz');
    expect(bad.ok).toBe(false);
  });

  it('rebuilds the index after a module update and removes the old one', async () => {
    const { ok, pool, call } = await start({ 'KJV.db': kjv() });
    await ok('search', 'keywordSearch', 'loved', ['KJV']);
    const before = kwiFiles(pool);
    expect(before).toHaveLength(1);

    // An update: same module, new digest and new text.
    const updated = kjv(sha('b'), '1.1', [...VERSES, [v(19, 23, 1), 'The LORD is my shepherd; I shall not want']]);
    const { handle } = await ok('local', 'importBegin', 'KJV.db');
    await ok('local', 'importChunk', handle, updated.slice());
    const info = await ok('local', 'importEnd', handle);
    expect(info.state).toBe('ok');

    expect(await ok('local', 'searchIndexStatus', 'KJV')).toBe('unbuilt');
    const res = await ok('search', 'keywordSearch', 'shepherd', ['KJV']);
    expect(res.results.map((r: { verseId: number }) => r.verseId)).toEqual([v(19, 23, 1)]);
    expect(await ok('local', 'searchIndexStatus', 'KJV')).toBe('ready');
    // Prune the superseded revision (it runs after the rescan; give its promise a turn).
    await new Promise((r) => setTimeout(r, 20));
    await ok('local', 'rescan');
    await new Promise((r) => setTimeout(r, 20));
    const after = kwiFiles(pool);
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(before[0]);
    expect((await call('local', 'status')).ok).toBe(true);
  });

  it('an index build in flight finishes before a module swap closes its connection', async () => {
    const { ok, backend } = await start({ 'KJV.db': kjv() });
    const searching = ok('search', 'keywordSearch', 'God', ['KJV']);
    const { handle } = await ok('local', 'importBegin', 'KJV.db');
    await ok('local', 'importChunk', handle, kjv(sha('c'), '1.2').slice());
    const [res] = await Promise.all([searching, ok('local', 'importEnd', handle)]);
    expect(res.totalAvailable).toBeGreaterThan(0);
    await backend.indexesIdle();
  });

  it('refuses to remove a module while a search holds it', async () => {
    const { ok, call, backend } = await start({ 'KJV.db': kjv() });
    const release = backend.pool.pin('KJV.db');
    const r = await call('local', 'remove', 'KJV.db');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('unavailable');
    release();
    expect((await ok('local', 'remove', 'KJV.db')).removed).toBe(true);
  });

  it('a failing build is reported as unavailable, is not retried on every search, and an explicit build retries', async () => {
    const { ok, call, pool } = await start({ 'KJV.db': kjv() });
    const real = pool.importDb;
    let attempts = 0;
    pool.importDb = async () => {
      attempts++;
      throw new Error('disk exploded');
    };
    const r = await call('search', 'keywordSearch', 'loved', ['KJV']);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('unavailable');
      expect(r.error.message).toMatch(/search index could not be built/);
    }
    const after = attempts;
    pool.importDb = real;
    // Backoff: the next search answers from the remembered failure without rebuilding.
    const again = await call('search', 'keywordSearch', 'loved', ['KJV']);
    expect(again.ok).toBe(false);
    expect(attempts).toBe(after);
    // An explicit "build the index" (settings) always tries again.
    await ok('local', 'ensureSearchIndex', 'KJV');
    expect((await ok('search', 'keywordSearch', 'loved', ['KJV'])).totalAvailable).toBeGreaterThan(0);
  });

  it('a Bible whose index cannot be built is skipped, the others still answer', async () => {
    const web = bible('WEB', '00000000-0000-4000-8000-0000000000b2', sha('b'), '1.0', VERSES);
    const { ok, pool } = await start({ 'KJV.db': kjv(), 'WEB.db': web });
    const real = pool.importDb;
    pool.importDb = (async (name: string, ...rest: unknown[]) => {
      if (name.includes('0000000000b2')) throw new Error('disk exploded');
      return (real as (...a: unknown[]) => unknown).call(pool, name, ...rest);
    }) as typeof pool.importDb;
    const res = await ok('search', 'keywordSearch', 'loved', ['KJV', 'WEB']);
    expect(res.results.length).toBeGreaterThan(0);
    expect(res.results.every((r: { module: string }) => r.module === 'KJV')).toBe(true);
  });

  it('a search that names no Bible answers from the preferred one and does not build every index first', async () => {
    const web = bible('WEB', '00000000-0000-4000-8000-0000000000b2', sha('b'), '1.0', VERSES);
    const { ok, backend } = await start({ 'KJV.db': kjv(), 'WEB.db': web });
    const res = await ok('search', 'keywordSearch', 'loved', []);
    expect(res.results.every((r: { module: string }) => r.module === 'KJV')).toBe(true);
    expect(res.results.length).toBeGreaterThan(0);
    await backend.indexesIdle(); // the other Bible builds in the background
    expect(await ok('local', 'searchIndexStatus', 'WEB')).toBe('ready');
  });

  it('works with a pool whose importDb(bytes) is synchronous, as the real sahpool\'s is', async () => {
    const { ok, pool } = await start({ 'KJV.db': kjv() });
    const real = pool.importDb.bind(pool);
    pool.importDb = ((name: string, data: unknown) => {
      if (data instanceof Uint8Array) {
        void real(name, data);
        return data.byteLength as never;
      }
      return real(name, data as never);
    }) as typeof pool.importDb;
    expect((await ok('search', 'keywordSearch', 'loved', ['KJV'])).totalAvailable).toBeGreaterThan(0);
    expect(kwiFiles(pool)).toHaveLength(1);
  });

  it('builds the preferred Bible in the background when autoIndex is on', async () => {
    const { ok, backend, pool } = await start({ 'KJV.db': kjv() }, { autoIndex: true });
    await new Promise((r) => setTimeout(r, 1800));
    await backend.indexesIdle();
    expect(kwiFiles(pool)).toHaveLength(1);
    expect(await ok('local', 'searchIndexStatus', 'KJV')).toBe('ready');
  });

  it('reports unsupported when the host gave no sqlite-wasm namespace', async () => {
    const { ok, call } = await start({ 'KJV.db': kjv() }, { sqlite3: undefined });
    expect(await ok('local', 'searchIndexStatus', 'KJV')).toBe('unsupported');
    const r = await call('search', 'keywordSearch', 'loved', ['KJV']);
    expect(r.ok).toBe(false);
  });
});

async function call_invalid(ok: (svc: string, op: string, ...a: unknown[]) => Promise<unknown>): Promise<string> {
  try {
    await ok('search', 'strongsSearch', 'notanumber');
    return 'no error';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

describe('LocalSearchProvider', () => {
  it('forwards keyword and Strong\'s search to the worker and keeps meaning search offline', async () => {
    const seen: string[] = [];
    const search = new Proxy({}, { has: () => true, get: (_t, op: string) => (...a: unknown[]) => { seen.push(`${op}(${JSON.stringify(a)})`); return { results: [] }; } });
    const services = { search };
    const client = new LocalBackendClient(fakeWorker(services));
    const p = new LocalSearchProvider(client.call);
    await p.keywordSearch('love', ['KJV'], { pageSize: 20, page: 3 });
    await p.keywordSearch('love', ['KJV']);
    await p.strongsSearch('H7225', { includeRelated: true });
    expect(seen).toEqual([
      'keywordSearch(["love",["KJV"],{"pageSize":20}])',
      'keywordSearch(["love",["KJV"]])',
      'strongsSearch(["H7225",{"includeRelated":true}])',
    ]);
    await expect(p.semanticSearch('x')).rejects.toBeInstanceOf(OfflineSearchError);
    await expect(p.warmupSemanticSearch()).resolves.toBeUndefined();
  });

  it('sends meaning search to the online provider when there is one; createLocalProviders installs it', async () => {
    const online = { keywordSearch: async () => { throw new Error('no'); }, strongsSearch: async () => { throw new Error('no'); }, semanticSearch: async () => ({ results: [], total: 0, totalAvailable: 0 }) as never, warmupSemanticSearch: async () => {} };
    const providers = createLocalProviders(async () => ({ results: [] }), { search: online });
    expect(providers.search).toBeInstanceOf(LocalSearchProvider);
    await expect(providers.search.semanticSearch('x')).resolves.toMatchObject({ total: 0 });
    await expect(providers.search.keywordSearch('x', [])).resolves.toMatchObject({ results: [] });
  });
});

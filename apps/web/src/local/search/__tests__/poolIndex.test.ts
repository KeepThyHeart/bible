// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';
import { SidecarFts5Provider } from '../../../../../../packages/core/src/Data/Access/Fts5/SidecarFts5Provider';
import type { IIndexSource, IndexTarget } from '../../../../../../packages/core/src/Data/Access/KeywordTypes';
import { createWasmSql } from '../../../userdb/createWasmSql';
import { buildFixtures, createFakePool, initSqlite } from '../../__tests__/fixtures';
import { PoolIndexFs } from '../poolIndexFs';
import { createPoolSidecarOpener, type Sqlite3Like } from '../poolSidecarOpener';

type S = Awaited<ReturnType<typeof initSqlite>>;
let s: S;
beforeAll(async () => {
  s = await initSqlite();
});

const target: IndexTarget = { moduleUuid: '00000000-0000-4000-8000-0000000000aa', moduleType: 'bible', contentSha256: 'a'.repeat(64), languageCode: 'en' };
const docs = [
  { rowId: 1, text: 'In the beginning God created the heaven and the earth', startVerseId: 1001001, endVerseId: 1001001 },
  { rowId: 2, text: 'For God so loved the world that he gave his only begotten Son', startVerseId: 43003016, endVerseId: 43003016 },
  { rowId: 3, text: 'God sent not his Son into the world to condemn the world', startVerseId: 43003017, endVerseId: 43003017 },
];
const source: IIndexSource = { target, count: () => docs.length, documents: () => docs };

function setup() {
  const pool = createFakePool(s, buildFixtures(s));
  const fs = new PoolIndexFs(pool);
  const provider = new SidecarFts5Provider({ indexDir: '/kwi', fs, openDatabase: createPoolSidecarOpener(pool, s as unknown as Sqlite3Like, fs) });
  return { pool, fs, provider };
}

describe('pool keyword index', () => {
  it('builds, reports ready, and searches the index from the pool', async () => {
    const { pool, fs, provider } = setup();
    expect((await provider.status(target)).state).toBe('unbuilt');
    await provider.build(source);
    await fs.settled();
    expect(fs.lastImportError).toBeNull();
    const kwi = [...pool.files.keys()].filter((n) => n.startsWith('/kwi/'));
    expect(kwi).toHaveLength(1);
    expect(kwi[0]).toMatch(/\.kwi$/);
    expect(fs.list('/kwi').some((n) => n.endsWith('.part'))).toBe(false);
    expect((await provider.status(target)).state).toBe('ready');

    const index = await provider.open([target]);
    const res = await index.search({ kind: 'terms', terms: ['loved'], all: true }, { targets: [target] });
    index.close();
    expect(res.hits.map((h) => h.rowId)).toEqual([2]);
  });

  it('keeps a part visible between close and rename, then drops it', async () => {
    const { fs, provider } = setup();
    const part = provider.partPathFor(target);
    const open = createPoolSidecarOpener(createFakePool(s, {}), s as unknown as Sqlite3Like, fs);
    const db = open(part, { readonly: false, create: true });
    expect(fs.exists(part)).toBe(true);
    db.exec('CREATE TABLE t(x)');
    db.close();
    expect(fs.exists(part)).toBe(true);
    expect(fs.stat(part)!.mtimeMs).toBeGreaterThan(0);
    fs.remove(part);
    expect(fs.exists(part)).toBe(false);
  });

  it('a missing final index fails to open instead of being created', () => {
    const { pool, fs } = setup();
    const open = createPoolSidecarOpener(pool, s as unknown as Sqlite3Like, fs);
    expect(() => open('/kwi/none.kwi', { readonly: true, create: false })).toThrow();
    expect([...pool.files.keys()].some((n) => n.includes('none'))).toBe(false);
  });

  it('searches through ATTACH as a module repository does', async () => {
    const { pool, fs, provider } = setup();
    await provider.build(source);
    await fs.settled();
    const name = [...pool.files.keys()].find((n) => n.startsWith('/kwi/'))!;
    const bytes = pool.files.get(name)!;
    const main = new s.oo1.DB(':memory:');
    const sql = createWasmSql(main, ':memory:');
    sql.execute(`ATTACH DATABASE ':memory:' AS kwi`);
    const p = s.wasm.allocFromTypedArray(bytes);
    const rc = s.capi.sqlite3_deserialize(main.pointer!, 'kwi', p, bytes.length, bytes.length, s.capi.SQLITE_DESERIALIZE_FREEONCLOSE);
    expect(rc).toBe(0);
    const rows = sql.queryAll<{ rowid: number }>(`SELECT d.source_rowid AS rowid FROM kwi.kw JOIN kwi.kw_doc d ON d.doc_id = kwi.kw.rowid WHERE kwi.kw.kw MATCH ? ORDER BY d.source_rowid`, ['world']);
    expect(rows.map((r) => r.rowid)).toEqual([2, 3]);
    sql.close();
  });
});

// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';
import { createBrowserCodecRegistry } from '@bible/core/browser';
import { createWasmSql } from '../../userdb/createWasmSql';
import { ModulePool, isPoolFileName } from '../modulePool';
import { buildFixtures, createFakePool, initSqlite } from './fixtures';

let s: Awaited<ReturnType<typeof initSqlite>>;
let fx: Record<string, Uint8Array>;
beforeAll(async () => {
  s = await initSqlite();
  fx = buildFixtures(s);
});

const mk = (extra: Record<string, Uint8Array> = {}, maxOpen = 1) => {
  const pool = createFakePool(s, { ...fx, ...extra });
  return { pool, mp: new ModulePool(pool, createBrowserCodecRegistry(), { maxOpen, createSql: (db, p) => createWasmSql(db, p) as never }) };
};

describe('ModulePool pinning and kwi names', () => {
  it('never evicts a pinned file, evicts unpinned ones', () => {
    const { mp, pool } = mk({}, 2);
    const release = mp.pin('KJV.db');
    mp.sql('KJV.db');
    mp.sql('MHC.db');
    mp.sql('NAVE.db');
    mp.beginOp();
    expect(mp.openCount()).toBe(2); // KJV (oldest, but pinned) + the newest; MHC evicted
    const opened = pool.opened.length;
    mp.sql('KJV.db');
    expect(pool.opened.length).toBe(opened); // still the same connection
    release();
    mp.sql('NAVE.db');
    mp.sql('MHC.db');
    mp.beginOp();
    expect(mp.openCount()).toBe(2);
    expect(mp.sql('KJV.db')).toBeTruthy();
    expect(pool.opened.length).toBeGreaterThan(opened); // unpinned KJV was evicted and reopened
  });

  it('refcounts pins and refuses to remove a pinned file', () => {
    const { mp } = mk();
    const r1 = mp.pin('KJV.db');
    const r2 = mp.pin('KJV.db');
    expect(() => mp.remove('KJV.db')).toThrow(/in use/);
    r1();
    r1(); // idempotent
    expect(mp.isPinned('KJV.db')).toBe(true);
    r2();
    expect(mp.isPinned('KJV.db')).toBe(false);
    expect(mp.remove('KJV.db')).toBe(true);
  });

  it('does not list keyword-index files as modules and counts them in reserve', async () => {
    const kwi = new Uint8Array([1]);
    const { pool, mp } = mk({ 'kwi/abc.def.kwi': kwi, 'kwi/abc.def.kwi.part': kwi });
    expect(isPoolFileName('kwi/x.kwi')).toBe(false);
    expect(isPoolFileName('/kwi/x.kwi')).toBe(false);
    expect(mp.files()).not.toContainEqual(expect.stringContaining('kwi'));
    expect(mp.files()).toContain('KJV.db');
    let reserved = 0;
    pool.reserveMinimumCapacity = async (n) => (reserved = n);
    await mp.reserve(3);
    expect(reserved).toBe(3 + 1 + 4);
  });
});

describe('ModulePool pins vs evict, settle and swap', () => {
  it('evict, discard-free eviction and settle leave a pinned file alone', () => {
    const { mp, pool } = mk({}, 4);
    const release = mp.pin('KJV.db');
    mp.sql('KJV.db');
    const opened = pool.opened.length;
    mp.evict('KJV.db'); // e.g. the legacy migration's "already there"
    mp.sql('KJV.db');
    expect(pool.opened.length).toBe(opened); // not closed under the holder
    expect(() => mp.settle('KJV.db', 'KJV.db.b')).toThrow(/in use/);
    release();
    mp.evict('KJV.db');
    mp.sql('KJV.db');
    expect(pool.opened.length).toBeGreaterThan(opened);
  });

  it('refuses new pins on a file while its copy is being swapped', () => {
    const { mp } = mk();
    mp.beginSwap('KJV.db');
    expect(() => mp.pin('KJV.db')).toThrow(/being updated/);
    expect(() => mp.pin('MHC.db')()).not.toThrow();
    mp.endSwap('KJV.db');
    expect(() => mp.pin('KJV.db')()).not.toThrow();
  });
});

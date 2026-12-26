/** Schema version 5 (task 0287): memory_passage.starred_at and memory_collection.paused_at. */
import { describe, it, expect } from 'vitest';
import { TestSqliteProvider } from '../helpers/TestSqliteProvider';
import { createUserSchema, ensureMemoryStarAndPause, installMemorySchema } from '../../Data/UserSchema';
import { USER_SCHEMA_VERSION, readUserSchemaVersion, tableSpec, upgradeRow } from '../../Backup/Registry';
import { inspectBackup, applyRestore, defaultSections } from '../../Backup/Restore';
import { newUserDb, archiveOf } from '../Backup/restoreHelpers';
import { createCoreCodecs, createCodecRegistry } from '../../Sync/codecs/RecordCodec';
import { makeSide, moduleResolver, mulberry32 } from '../Sync/codecs/harness';

const cols = (db: TestSqliteProvider, t: string) => db.queryAll<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name);

/** A version 4 database: today's DDL minus the two new columns, stamped 4. */
function v4Db(): TestSqliteProvider {
  const db = new TestSqliteProvider(':memory:');
  createUserSchema(db);
  db.exec('ALTER TABLE memory_passage DROP COLUMN starred_at; ALTER TABLE memory_collection DROP COLUMN paused_at; PRAGMA user_version = 4;');
  return db;
}
function seed(db: TestSqliteProvider, extra = ''): void {
  db.execute("INSERT INTO memory_collection (id, name, created_at) VALUES (1, 'A', 1)");
  db.execute(`INSERT INTO memory_passage (id, collection_id, module_id, start_verse_id, end_verse_id, reference, verse_count, added_at, position) VALUES (1, 1, 'KJV', 43003016, 43003016, 'John 3:16', 1, 5, 0)${extra}`);
}

describe('version 5 columns', () => {
  it('the version is 5', () => expect(USER_SCHEMA_VERSION).toBe(5));

  it('a v4 database gains both columns, keeps every row, and is stamped 5', () => {
    const db = v4Db();
    seed(db);
    expect(cols(db, 'memory_passage')).not.toContain('starred_at');
    createUserSchema(db);
    expect(cols(db, 'memory_passage')).toContain('starred_at');
    expect(cols(db, 'memory_collection')).toContain('paused_at');
    expect(db.queryAll('SELECT id, name, paused_at FROM memory_collection')).toEqual([{ id: 1, name: 'A', paused_at: null }]);
    expect(db.queryAll('SELECT id, reference, position, starred_at FROM memory_passage')).toEqual([{ id: 1, reference: 'John 3:16', position: 0, starred_at: null }]);
    expect(readUserSchemaVersion(db)).toBe(5);
    db.close();
  });

  it('is idempotent and safe without the tables', () => {
    const db = new TestSqliteProvider(':memory:');
    expect(() => ensureMemoryStarAndPause(db)).not.toThrow();
    createUserSchema(db);
    createUserSchema(db);
    installMemorySchema(db);
    ensureMemoryStarAndPause(db);
    expect(cols(db, 'memory_passage').filter((c) => c === 'starred_at')).toHaveLength(1);
    db.close();
  });

  it('installMemorySchema alone repairs a v4 database (the web path)', () => {
    const db = v4Db();
    installMemorySchema(db);
    expect(cols(db, 'memory_passage')).toContain('starred_at');
    expect(cols(db, 'memory_collection')).toContain('paused_at');
    db.close();
  });

  it('the fresh-install SQL has both columns', () => {
    const db = newUserDb();
    expect(cols(db, 'memory_passage')).toContain('starred_at');
    expect(cols(db, 'memory_collection')).toContain('paused_at');
    db.close();
  });

  it('registry upgraders supply NULL for a version 4 row', () => {
    expect(upgradeRow(tableSpec('memory_passage')!, { id: 1 }, 4)).toMatchObject({ id: 1, starred_at: null });
    expect(upgradeRow(tableSpec('memory_collection')!, { id: 1 }, 4)).toMatchObject({ id: 1, paused_at: null });
    expect(upgradeRow(tableSpec('memory_passage')!, { id: 1, starred_at: 9 }, 5)).toEqual({ id: 1, starred_at: 9 });
  });
});

describe('backup and restore', () => {
  async function v4Archive() {
    const src = v4Db();
    seed(src);
    const archive = await archiveOf({ sql: src });
    archive.manifest.userSchemaVersion = 4;
    return archive;
  }

  it('restoring a v4 archive replaces cleanly with NULL star and pause', async () => {
    const archive = await v4Archive();
    const target = newUserDb();
    const plan = inspectBackup(archive, { sql: target }, { preview: false });
    const report = await applyRestore(plan, { sql: target }, { mode: 'replace', sections: defaultSections(plan, 'replace') });
    expect(report.ok).toBe(true);
    expect(target.queryAll('SELECT name, paused_at FROM memory_collection')).toEqual([{ name: 'A', paused_at: null }]);
    expect(target.queryAll('SELECT reference, starred_at FROM memory_passage')).toEqual([{ reference: 'John 3:16', starred_at: null }]);
  });

  it('merging a v4 archive keeps the local star and pause', async () => {
    const archive = await v4Archive();
    const target = newUserDb();
    target.execute("INSERT INTO memory_collection (id, name, created_at, paused_at) VALUES (1, 'A', 1, 700)");
    target.execute("INSERT INTO memory_passage (id, collection_id, module_id, start_verse_id, end_verse_id, reference, verse_count, added_at, position, starred_at) VALUES (1, 1, 'KJV', 43003016, 43003016, 'John 3:16', 1, 5, 0, 800)");
    const plan = inspectBackup(archive, { sql: target }, { preview: false });
    await applyRestore(plan, { sql: target }, { mode: 'merge', sections: defaultSections(plan, 'merge') });
    expect(target.queryAll('SELECT paused_at FROM memory_collection')).toEqual([{ paused_at: 700 }]);
    expect(target.queryAll('SELECT starred_at FROM memory_passage')).toEqual([{ starred_at: 800 }]);
  });

  it('a v5 archive round-trips star and pause', async () => {
    const src = newUserDb();
    src.execute("INSERT INTO memory_collection (id, name, created_at, paused_at) VALUES (1, 'A', 1, 700)");
    src.execute("INSERT INTO memory_passage (id, collection_id, module_id, start_verse_id, end_verse_id, reference, verse_count, added_at, position, starred_at) VALUES (1, 1, 'KJV', 43003016, 43003016, 'John 3:16', 1, 5, 0, 800)");
    const archive = await archiveOf({ sql: src });
    const target = newUserDb();
    const plan = inspectBackup(archive, { sql: target }, { preview: false });
    await applyRestore(plan, { sql: target }, { mode: 'replace', sections: defaultSections(plan, 'replace') });
    expect(target.queryAll('SELECT paused_at FROM memory_collection')).toEqual([{ paused_at: 700 }]);
    expect(target.queryAll('SELECT starred_at FROM memory_passage')).toEqual([{ starred_at: 800 }]);
  });
});

describe('sync', () => {
  const registry = createCodecRegistry(createCoreCodecs({ extKvSyncs: () => true }));

  it('sends star and pause, and a record from a version 4 device (no keys) does not clear them', () => {
    const rng = mulberry32(3);
    const side = makeSide(rng, moduleResolver({}), (db) => {
      db.execute("INSERT INTO memory_collection (id, name, created_at, paused_at) VALUES (1, 'A', 1, 700)");
      db.execute("INSERT INTO memory_passage (id, collection_id, module_id, start_verse_id, end_verse_id, reference, verse_count, added_at, position, starred_at) VALUES (1, 1, 'KJV', 43003016, 43003016, 'John 3:16', 1, 5, 0, 800)");
    });
    const pcodec = registry.byKind('memory_passage')!;
    const ccodec = registry.byKind('memory_collection')!;
    const pd = pcodec.encode('1', side.ctx)!;
    const cd = ccodec.encode('1', side.ctx)!;
    expect(pd.starred_at).toBe(800);
    expect(cd.paused_at).toBe(700);
    // The same records as a version 4 device writes them: the keys are absent.
    const { starred_at: _s, ...pOld } = pd;
    const { paused_at: _p, ...cOld } = cd;
    const dc = ccodec.decode({ ...cOld, name: 'A renamed' }, side.ctx);
    const dp = pcodec.decode({ ...pOld, reference: 'John 3:16 (edited)' }, side.ctx);
    expect(dc.ok && dp.ok).toBe(true);
    if (dc.ok) ccodec.upsert(dc.row, '1', side.ctx);
    if (dp.ok) pcodec.upsert(dp.row, '1', side.ctx);
    expect(side.db.queryAll('SELECT name, paused_at FROM memory_collection')).toEqual([{ name: 'A renamed', paused_at: 700 }]);
    expect(side.db.queryAll('SELECT reference, starred_at FROM memory_passage')).toEqual([{ reference: 'John 3:16 (edited)', starred_at: 800 }]);
  });
});

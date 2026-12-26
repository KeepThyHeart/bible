/**
 * The user database schema, created and migrated the same way on every platform.
 *
 * Desktop (better-sqlite3 + SQLCipher) and the web (sqlite-wasm on OPFS) both call `createUserSchema`
 * when they open a user database, so the two hold exactly the same tables. Pure `ISql`, string-constant
 * DDL: no `node:fs`, no globals at module load, safe in the browser bundle.
 */
import type { ISql } from '../Core/ISql';
import { repairUserSchema } from '../Migration/repairUserSchema';
import { USER_SCHEMA_VERSION, readUserSchemaVersion, stampUserSchemaVersion } from '../../Backup/Registry';
import { USER_SCHEMA_DDL } from './ddl';
import { MEMORY_DDL, ensureMemoryPassagePosition, ensureMemoryStarAndPause } from './memory';

export { USER_SCHEMA_DDL, DESKTOP_USER_DDL, CORE_USER_DDL } from './ddl';
export { MEMORY_DDL, MEMORY_TABLES, MEMORY_IMPORT_TABLE, installMemorySchema, ensureMemoryPassagePosition, ensureMemoryStarAndPause } from './memory';
export type { MemoryTable } from './memory';

function runDdl(db: ISql): void {
  for (const statement of USER_SCHEMA_DDL) db.execute(statement);
  for (const statement of MEMORY_DDL) db.execute(statement);
}

/**
 * Create every user table, index, trigger and FTS table that is missing, repair shapes older builds
 * left behind, then bring the schema version stamp up to date. Safe to call on every open: a current
 * database is untouched.
 */
export function createUserSchema(db: ISql): void {
  runDdl(db);
  // CREATE ... IF NOT EXISTS is a no-op on a table an older build created, so an upgraded profile keeps
  // that build's constraints; the repair fixes the shapes that matter. It runs once the tables exist.
  repairUserSchema(db);
  migrateUserSchema(db);
  // Also on a current database: NULL positions can arrive through a merge, an import or sync.
  ensureMemoryPassagePosition(db);
  ensureMemoryStarAndPause(db);
}

/**
 * Bring a database whose stamp is below `USER_SCHEMA_VERSION` up to it. Versions 0, 1 and 2 need no row
 * upgraders: the only difference between them and 3 is tables that did not exist yet, and re-running the
 * `IF NOT EXISTS` DDL adds exactly those (never an ALTER). One transaction, so a failure leaves the
 * stamp, and therefore the next open's retry, intact. Idempotent, and a database stamped higher by a
 * newer build is left alone (the stamp is never lowered).
 */
export function migrateUserSchema(db: ISql): { from: number; to: number } {
  const from = readUserSchemaVersion(db);
  if (from >= USER_SCHEMA_VERSION) return { from, to: from };
  db.transaction(() => {
    // Older builds updated/deleted the external-content FTS table with a plain UPDATE/DELETE, which corrupts
    // the index (stale terms, then "database disk image is malformed" on the next note edit). Replace those two
    // triggers with the 'delete'-command form and rebuild the index once.
    const hadNotes = (db.queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'user_note_fts'")?.n ?? 0) > 0;
    if (hadNotes) {
      db.execute('DROP TRIGGER IF EXISTS user_note_fts_update');
      db.execute('DROP TRIGGER IF EXISTS user_note_fts_delete');
    }
    runDdl(db);
    // Version 4: memory_passage.position (the one ALTER; CREATE IF NOT EXISTS cannot add a column).
    ensureMemoryPassagePosition(db);
    // Version 5: memory_passage.starred_at and memory_collection.paused_at.
    ensureMemoryStarAndPause(db);
    if (hadNotes) db.execute("INSERT INTO user_note_fts(user_note_fts) VALUES ('rebuild')");
    stampUserSchemaVersion(db);
  });
  return { from, to: readUserSchemaVersion(db) };
}

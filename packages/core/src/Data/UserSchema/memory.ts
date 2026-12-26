/**
 * Scripture memory's tables in the user database (task 0114; moved into core by task 0150).
 *
 * Core creates them (`createUserSchema`) because the web and desktop user databases both hold them and
 * `@bible/memory` depends on core, not the other way round. `@bible/memory`'s `core/schema.ts` re-exports
 * everything here, so its callers are unchanged.
 *
 * The shape is the extension's v7 schema with every table prefixed `memory_` (the user database already
 * has `collection` and `setting`). The host's `USER_SCHEMA_VERSION` versions these shapes; a later change
 * follows the host's rules (`IF NOT EXISTS` DDL here, a repair or an upgrader in the backup registry, a
 * version bump). `card.state` is still created and written (a display-only label).
 *
 * Browser-safe: string constants only. Everything is `IF NOT EXISTS`, so it is safe on every open.
 */

import type { ISql } from '../Core/ISql';

/** Every memory table, parents before children. */
export const MEMORY_TABLES = [
  'memory_collection',
  'memory_passage',
  'memory_card',
  'memory_attempt',
  'memory_setting',
  'memory_resume_state',
  'memory_recite_detail',
  'memory_push_card',
] as const;

export type MemoryTable = (typeof MEMORY_TABLES)[number];

/** Machine-local bookkeeping of the one-time import (excluded from backups). */
export const MEMORY_IMPORT_TABLE = 'memory_import';

export const MEMORY_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS memory_collection (
     id         INTEGER PRIMARY KEY,
     name       TEXT    NOT NULL,
     created_at INTEGER NOT NULL,
     paused_at  INTEGER
   )`,

  `CREATE TABLE IF NOT EXISTS memory_passage (
     id             INTEGER PRIMARY KEY,
     collection_id  INTEGER NOT NULL REFERENCES memory_collection(id) ON DELETE CASCADE,
     module_id      TEXT    NOT NULL,
     start_verse_id INTEGER NOT NULL,
     end_verse_id   INTEGER NOT NULL,
     reference      TEXT    NOT NULL,
     verse_count    INTEGER NOT NULL,
     added_at       INTEGER NOT NULL,
     answer_mode    TEXT,
     deleted_at     INTEGER,
     recite_on      INTEGER NOT NULL DEFAULT 0,
     position       INTEGER,
     starred_at     INTEGER
   )`,
  // The same range in two translations is two different tasks, so the module is part of the key.
  `CREATE UNIQUE INDEX IF NOT EXISTS memory_passage_range_unique
     ON memory_passage (collection_id, module_id, start_verse_id, end_verse_id)`,
  `CREATE INDEX IF NOT EXISTS memory_passage_deleted_at ON memory_passage (deleted_at)`,

  `CREATE TABLE IF NOT EXISTS memory_card (
     id                INTEGER PRIMARY KEY,
     passage_id        INTEGER NOT NULL REFERENCES memory_passage(id) ON DELETE CASCADE,
     rung              TEXT    NOT NULL,
     state             TEXT    NOT NULL,
     interval_step     INTEGER NOT NULL DEFAULT -1,
     due_at            INTEGER,
     streak            INTEGER NOT NULL DEFAULT 0,
     last_score        REAL,
     progress_reset_at INTEGER
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS memory_card_passage_rung_unique ON memory_card (passage_id, rung)`,
  `CREATE INDEX IF NOT EXISTS memory_card_due_at ON memory_card (due_at)`,

  // Never pruned (the extension's rule): history is kept so later statistics have real data.
  `CREATE TABLE IF NOT EXISTS memory_attempt (
     id            INTEGER PRIMARY KEY,
     card_id       INTEGER NOT NULL REFERENCES memory_card(id) ON DELETE CASCADE,
     at            INTEGER NOT NULL,
     score         REAL    NOT NULL,
     correct_first INTEGER NOT NULL,
     total_steps   INTEGER NOT NULL,
     replay        INTEGER NOT NULL DEFAULT 0,
     duration_ms   INTEGER,
     tier          INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS memory_attempt_card_at ON memory_attempt (card_id, at)`,
  `CREATE INDEX IF NOT EXISTS memory_attempt_at ON memory_attempt (at)`,
  `CREATE INDEX IF NOT EXISTS memory_attempt_card_tier ON memory_attempt (card_id, tier)`,

  `CREATE TABLE IF NOT EXISTS memory_setting (
     key   TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS memory_resume_state (
     card_id       INTEGER PRIMARY KEY REFERENCES memory_card(id) ON DELETE CASCADE,
     cursor        INTEGER NOT NULL,
     correct_first INTEGER NOT NULL,
     graded_units  INTEGER NOT NULL,
     updated_at    INTEGER NOT NULL,
     tier          INTEGER NOT NULL DEFAULT 0
   )`,

  // Verdict letters, credits and counts only - never heard text. Kept to the last 20 per card.
  `CREATE TABLE IF NOT EXISTS memory_recite_detail (
     attempt_id   INTEGER PRIMARY KEY REFERENCES memory_attempt(id) ON DELETE CASCADE,
     card_id      INTEGER NOT NULL REFERENCES memory_card(id) ON DELETE CASCADE,
     at           INTEGER NOT NULL,
     verdicts     TEXT    NOT NULL,
     credits      TEXT    NOT NULL,
     verse_scores TEXT    NOT NULL,
     extras       INTEGER NOT NULL,
     strictness   TEXT    NOT NULL,
     engine_id    TEXT,
     model_id     TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS memory_recite_detail_card_at ON memory_recite_detail (card_id, at)`,

  `CREATE TABLE IF NOT EXISTS memory_push_card (
     key        TEXT PRIMARY KEY,
     passage_id INTEGER NOT NULL REFERENCES memory_passage(id) ON DELETE CASCADE,
     fire_at    INTEGER NOT NULL,
     origin     TEXT    NOT NULL,
     state      TEXT    NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS memory_push_card_state_fire ON memory_push_card (state, fire_at)`,

  // One row per import source. Written in the same transaction as the imported
  // rows, so an import is either recorded and complete, or neither.
  `CREATE TABLE IF NOT EXISTS memory_import (
     source         TEXT    PRIMARY KEY,
     status         TEXT    NOT NULL,
     source_version INTEGER,
     recorded_at    INTEGER NOT NULL,
     counts         TEXT,
     detail         TEXT
   )`,
];

/** Create the memory tables if missing. Idempotent; safe on every open. */
export function installMemorySchema(db: ISql): void {
  for (const statement of MEMORY_DDL) db.execute(statement);
  ensureMemoryPassagePosition(db);
  ensureMemoryStarAndPause(db);
}

/**
 * Add `memory_passage.starred_at` and `memory_collection.paused_at` (schema version 5, task 0287) to a database
 * that predates them. Both are nullable: NULL means not starred / not paused, so nothing needs backfilling.
 * Idempotent and safe on every open; does nothing for a table that does not exist.
 */
export function ensureMemoryStarAndPause(db: ISql): void {
  const add = (table: string, column: string): void => {
    if (!db.queryOne("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [table])) return;
    const cols = db.queryAll<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name);
    if (!cols.includes(column)) db.execute(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER`);
  };
  add('memory_passage', 'starred_at');
  add('memory_collection', 'paused_at');
}

/**
 * Add `memory_passage.position` (schema version 4) to a database that predates it, index it, and number
 * every row whose position is NULL. Idempotent and safe on every open.
 *
 * The index is not part of `MEMORY_DDL` because `runDdl` runs before the column exists on an old database.
 * Backfill: per list, the NULL rows are numbered after the list's current `MAX(position)` (from 0 when the
 * list has none), in `(added_at, id)` order. That covers v3 databases, v3 backups, merges and sync that bring
 * NULLs in. Rows that already have a position are never touched, so a second run changes nothing.
 *
 * Sync note: the UPDATEs fire the change-tracking triggers, so each backfilled passage is sent once.
 * Does nothing when `memory_passage` does not exist. Call it inside a transaction when atomicity matters.
 */
export function ensureMemoryPassagePosition(db: ISql): void {
  const table = db.queryOne("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_passage'");
  if (!table) return;
  const cols = db.queryAll<{ name: string }>('PRAGMA table_info(memory_passage)').map((c) => c.name);
  if (!cols.includes('position')) db.execute('ALTER TABLE memory_passage ADD COLUMN position INTEGER');
  db.execute('CREATE INDEX IF NOT EXISTS memory_passage_collection_position ON memory_passage (collection_id, position)');

  const nulls = db.queryAll<{ id: number; collection_id: number }>(
    'SELECT id, collection_id FROM memory_passage WHERE position IS NULL ORDER BY collection_id, added_at, id');
  if (nulls.length === 0) return;
  let current = -1;
  let next = 0;
  for (const row of nulls) {
    if (row.collection_id !== current) {
      current = row.collection_id;
      const max = db.queryOne<{ m: number | null }>(
        'SELECT MAX(position) AS m FROM memory_passage WHERE collection_id = ?', [current])?.m;
      next = max === null || max === undefined ? 0 : max + 1;
    }
    db.execute('UPDATE memory_passage SET position = ? WHERE id = ?', [next++, row.id]);
  }
}

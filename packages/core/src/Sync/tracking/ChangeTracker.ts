/**
 * Change tracking over the user DB (contracts 0063 §4). Browser-safe: pure `ISql`, no globals at module load.
 *
 * Tables the tracker creates (names are fixed; W1-A adds them to `EXCLUDED_TABLES`, removes the unused `sync_metadata`):
 *
 * ```sql
 * CREATE TABLE IF NOT EXISTS sync_record (
 *   table_name   TEXT NOT NULL,        -- registry table, or 'ext.kv', 'ext.db:<extId>/<db>/<table>', 'bn.file'
 *   local_key    TEXT NOT NULL,        -- pk as text; composite pks joined with char(31)
 *   record_id    TEXT UNIQUE,          -- NULL until assigned (derived ids are assigned at push time)
 *   changed_ms   INTEGER NOT NULL,     -- wall ms of the last local change (set by triggers)
 *   rev          INTEGER NOT NULL DEFAULT 1, -- bumped by every local change; markSynced(expectRev) clears dirty only if unchanged
 *   hlc          TEXT,                 -- HLC of the version last pushed or applied
 *   server_seq   INTEGER,              -- seq of the server version this row is based on; NULL = never on server
 *   dirty        INTEGER NOT NULL DEFAULT 1,
 *   deleted      INTEGER NOT NULL DEFAULT 0,
 *   base_json    TEXT,                 -- RecordPlaintext.d as last synced (3-way merge base)
 *   batch        TEXT,                 -- 0235 D11: change batch (16 hex) assigned before push; NULL after every change
 *   reseal       INTEGER NOT NULL DEFAULT 0, -- 0235 D11b: dirty only to re-seal the same content (reencryptAll)
 *   cat          TEXT,                 -- 0235 section 13/14 A1: 'w' (writing) | 'g' (general); NULL = not yet categorised
 *   PRIMARY KEY (table_name, local_key)
 * );
 * CREATE INDEX IF NOT EXISTS sync_record_dirty ON sync_record(dirty) WHERE dirty = 1;
 * CREATE TABLE IF NOT EXISTS sync_state   (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- keys below
 * CREATE TABLE IF NOT EXISTS sync_opaque  (record_id TEXT PRIMARY KEY, server_seq INTEGER NOT NULL, blob BLOB);
 * CREATE TABLE IF NOT EXISTS sync_pending (record_id TEXT PRIMARY KEY, server_seq INTEGER NOT NULL,
 *                                          plaintext TEXT NOT NULL, missing TEXT NOT NULL); -- child waiting for parent
 * -- sync_state keys: 'device_id', 'account_id', 'idk_fp' (record-id key fingerprint), 'epoch_max' (highest key epoch
 * --   seen for account_id), 'cursor' (last pulled seq), 'hlc_last', 'applying' ('1' while applying remote changes).
 * --   'account_id' / 'idk_fp' / 'epoch_max' are written by the engine (0150 R1 H2/M4).
 * -- 0235: 'first_backup_done' ('1' after the first successful automatic backup), 'writing_off' ('1' while "Sync my
 * --   writing" is off: dirty() / pendingCount() leave cat = 'w' rows out), 'purge_gen' (highest purge generation seen),
 * --   'settings_json' / 'settings_seq' / 'settings_hlc' / 'settings_dirty' (the engine-owned acct.settings record).
 * ```
 *
 * 0235 rules (design D11, section 13, section 14 A7/B3):
 * - The triggers and `touch` set `batch = NULL, reseal = 0` on every change; insert/update also reset `cat` (a type
 *   column may have changed), deletes keep it. `install` enrolment and `resetForNewAccount` set `batch = SYSTEM_BATCH`.
 * - `markSynced` clears `batch` and `reseal` on its clean path only; the `expectRev` mismatch path (also the engine's
 *   rebase) clears `reseal` and keeps `batch`.
 * - A delete forgets a row only when the server never had it AND it never carried an HLC (`server_seq IS NULL AND hlc
 *   IS NULL`); a detached row (section 14 A2) keeps its HLC, so its delete stays as a local tombstone.
 */
import type { ISql } from '../../Data/Core/ISql';
import type { HlcString, RecordId, RecordPlaintext } from '../types';
import { USER_TABLES, isSyncedContentTable } from '../../Backup/Registry';
import { SYSTEM_BATCH } from '../api';

export interface TrackedTable {
  table: string;                  // e.g. 'user_note'
  pk: string[];                   // from the registry
  kind: string;                   // sync_record.table_name value (normally === table)
}

export interface DirtyRow {
  kind: string; localKey: string; recordId: RecordId | null;
  changedMs: number;
  /** Bumped by every local change to the row; pass it back to `markSynced` as `expectRev`. */
  rev: number;
  serverSeq: number | null; deleted: boolean; baseJson: string | null;
  /** 0235 D11: the persisted change batch (null until `assignBatches`). */
  batch?: string | null;
  /** 0235 D11b: dirty only to re-seal the same content. */
  reseal?: boolean;
}

/** 0235 section 13: a row's category; 'w' rows do not sync while "Sync my writing" is off. */
export type RowCategory = 'w' | 'g';

export interface ChangeTracker {
  /** Idempotent: create sync_* tables and AFTER INSERT/UPDATE/DELETE triggers for `tables`.
   *  Triggers do nothing while sync_state.applying = '1'. Existing rows are enrolled as dirty (first upload). */
  install(tables: TrackedTable[]): void;
  /** Drop triggers and sync_* tables (sign-out). Local user data is untouched. */
  uninstall(): void;
  /** Dirty rows in `changed_ms` order; leaves `cat = 'w'` rows out while sync_state.writing_off = '1'. */
  dirty(limit: number): DirtyRow[];
  /** Dirty rows that will be pushed (same filter as `dirty`). */
  pendingCount(): number;
  /** 0235: live dirty writing rows kept on this device only (0 unless writing_off = '1'). */
  localOnlyCount(): number;
  /** 0235 D11: set `batch` on these rows (restore / undo deletes, turn-on). */
  stampBatch(rows: ReadonlyArray<{ kind: string; localKey: string }>, batch: string): void;
  /**
   * 0235 D11: give every dirty row with no batch (and not a reseal, and not a held-back writing row) a persisted batch
   * id, in `changed_ms` order: a row within `gapMs` of the previous row of this pass adopts its id, and one batch spans
   * at most `spanMs`. Returns the number of rows assigned.
   */
  assignBatches(gapMs: number, spanMs: number, newId: () => string): number;
  /** 0235 section 14 A1: fill `cat` for every row where it is NULL (any dirty state). Returns the number of rows set. */
  categorise(fn: (row: { kind: string; localKey: string; deleted: boolean; baseJson: string | null }) => RowCategory): number;
  /** 0235 section 13: record ids of writing rows (live or tombstone) the server has (`server_seq IS NOT NULL`). */
  writingRecordIds(): RecordId[];
  /**
   * 0235 section 14 A2: detach writing rows from the server (all attached ones, or only `ids`): `server_seq = NULL,
   * dirty = 1, rev + 1, batch = SYSTEM, reseal = 0`; `base_json`, `hlc` and `deleted` are kept. Returns the count.
   */
  detachWriting(ids?: readonly RecordId[]): number;
  /** 0235 section 14 A6: stamp `batch` on every dirty writing row (turn-on uploads go out as SYSTEM). */
  stampWriting(batch: string): void;
  /**
   * After a successful push or an applied pull. With `expectRev` (the `rev` of the DirtyRow that was pushed) the dirty flag
   * is cleared ONLY if the row has not changed locally since it was read; otherwise the server version is recorded as the
   * new base (record id, seq, hlc, base_json) and the row stays dirty (an edit made while the push was in flight is
   * not lost). A row that was deleted locally in between (and never on the server before) comes back as a dirty tombstone.
   */
  markSynced(kind: string, localKey: string, v: { recordId: RecordId; serverSeq: number; hlc: HlcString; baseJson: string | null; deleted: boolean; expectRev?: number }): void;
  assignRecordId(kind: string, localKey: string, recordId: RecordId): void;
  /**
   * Mark a key changed by hand, for sources without triggers (adapters: `.bn` files, extension DBs). Same effect as
   * the triggers: `deleted` forgets a key the server never had and otherwise leaves a dirty tombstone; else the key
   * becomes a live dirty record. Bumps `rev` and `changed_ms` either way.
   */
  touch(kind: string, localKey: string, opts?: { deleted?: boolean }): void;
  lookupByRecordId(recordId: RecordId): { kind: string; localKey: string; deleted: boolean; dirty: boolean; serverSeq: number | null; baseJson: string | null; hlc: HlcString | null } | undefined;
  lookupByLocal(kind: string, localKey: string): { recordId: RecordId | null } | undefined;
  /**
   * The account behind this DB changed (another account, or "start over": a wiped server, a new account id and
   * record-id key). In ONE transaction: forget every tombstone; make every remaining row a dirty, never-synced record
   * (server_seq, base_json and hlc NULL, rev bumped); clear record_id for `naturalKinds` (derived ids are re-derived
   * under the new record-id key; random ids are kept); clear sync_opaque and sync_pending; cursor = 0. Local user
   * data is untouched. (0150 R1 H2) 0235: every row gets `batch = SYSTEM`; `first_backup_done` and `purge_gen` are
   * cleared; the acct.settings record (if any) is kept, its seq cleared and marked dirty.
   */
  resetForNewAccount(naturalKinds: readonly string[]): void;
  /** Runs `fn` in one transaction with sync_state.applying = '1'; restores '0' even if fn throws (rollback). */
  applyRemote<T>(fn: () => T): T;
  state: { get(key: string): string | undefined; set(key: string, value: string): void };
  /** Store / list / delete undecodable records and children awaiting parents. */
  opaque: { put(id: RecordId, seq: number, blob: Uint8Array | null): void; all(): Array<{ id: RecordId; seq: number; blob: Uint8Array | null }>; remove(id: RecordId): void };
  pending: { put(id: RecordId, seq: number, pt: RecordPlaintext, missing: RecordId[]): void; all(): Array<{ id: RecordId; seq: number; pt: RecordPlaintext; missing: RecordId[] }>; remove(id: RecordId): void };
}

// --- implementation -----------------------------------------------------------------------------------------
//
// Triggers (one set per tracked table, named sync_trg_<table>_{ai,au,ad}) keep `sync_record` up to date for
// local edits. All three are guarded by the `applying` flag, so rows the engine writes inside `applyRemote`
// are not echoed back as local changes. `local_key` is the primary key as text; composite keys are joined
// with char(31). SQLite fires these triggers for foreign-key cascade deletes too, so a cascaded child delete
// is tracked like a direct one.

const SYNC_TABLES = ['sync_record', 'sync_state', 'sync_opaque', 'sync_pending'] as const;

const SYNC_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS sync_record (
  table_name   TEXT NOT NULL,
  local_key    TEXT NOT NULL,
  record_id    TEXT UNIQUE,
  changed_ms   INTEGER NOT NULL,
  rev          INTEGER NOT NULL DEFAULT 1,
  hlc          TEXT,
  server_seq   INTEGER,
  dirty        INTEGER NOT NULL DEFAULT 1,
  deleted      INTEGER NOT NULL DEFAULT 0,
  base_json    TEXT,
  batch        TEXT,
  reseal       INTEGER NOT NULL DEFAULT 0,
  cat          TEXT,
  PRIMARY KEY (table_name, local_key)
)`,
  'CREATE INDEX IF NOT EXISTS sync_record_dirty ON sync_record(dirty) WHERE dirty = 1',
  'CREATE TABLE IF NOT EXISTS sync_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sync_opaque (record_id TEXT PRIMARY KEY, server_seq INTEGER NOT NULL, blob BLOB)',
  `CREATE TABLE IF NOT EXISTS sync_pending (record_id TEXT PRIMARY KEY, server_seq INTEGER NOT NULL,
  plaintext TEXT NOT NULL, missing TEXT NOT NULL)`,
];

/** Wall-clock milliseconds, evaluated by SQLite (3.42+ for 'subsec'). */
const NOW_MS = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";
const NOT_APPLYING = "COALESCE((SELECT value FROM sync_state WHERE key = 'applying'), '0') <> '1'";
/** Columns `install` adds to a sync_record created before 0235. */
const ADDED_COLUMNS: ReadonlyArray<[string, string]> = [
  ['batch', 'TEXT'], ['reseal', 'INTEGER NOT NULL DEFAULT 0'], ['cat', 'TEXT'],
];
/** Rows that are pushed: everything except writing rows while "Sync my writing" is off. */
const PUSHABLE = "NOT (cat IS 'w' AND COALESCE((SELECT value FROM sync_state WHERE key = 'writing_off'), '0') = '1')";
const SYSTEM = `'${SYSTEM_BATCH}'`;
const TRIGGER_PREFIX = 'sync_trg_';

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function quoteText(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** SQL expression for the row's local key, read from `new` or `old` (or a bare table row when `alias` is ''). */
function keyExpr(pk: readonly string[], alias: 'new' | 'old' | ''): string {
  const col = (c: string): string => `CAST(${alias ? `${alias}.` : ''}${quoteIdent(c)} AS TEXT)`;
  return pk.map(col).join(' || char(31) || ');
}

function triggerNames(table: string): { ai: string; au: string; ad: string } {
  return { ai: `${TRIGGER_PREFIX}${table}_ai`, au: `${TRIGGER_PREFIX}${table}_au`, ad: `${TRIGGER_PREFIX}${table}_ad` };
}

/** Upsert the key as a live, dirty record. */
function touchSql(kind: string, key: string): string {
  return `INSERT INTO sync_record (table_name, local_key, changed_ms, dirty, deleted)
    VALUES (${kind}, ${key}, ${NOW_MS}, 1, 0)
    ON CONFLICT (table_name, local_key) DO UPDATE SET changed_ms = excluded.changed_ms, rev = rev + 1, dirty = 1, deleted = 0,
      batch = NULL, reseal = 0, cat = NULL;`;
}

/**
 * A deleted key: forget it if the server never had it and it never carried an HLC (0235 section 14 A7), otherwise
 * leave a dirty tombstone. `cond` narrows both.
 */
function removeSql(kind: string, key: string, cond = ''): string {
  return `DELETE FROM sync_record WHERE table_name = ${kind} AND local_key = ${key} AND server_seq IS NULL AND hlc IS NULL${cond};
    UPDATE sync_record SET deleted = 1, dirty = 1, rev = rev + 1, changed_ms = ${NOW_MS}, batch = NULL, reseal = 0
      WHERE table_name = ${kind} AND local_key = ${key}${cond};`;
}

function triggerDdl(t: TrackedTable): string[] {
  if (t.pk.length === 0) throw new Error(`ChangeTracker: table ${t.table} has no primary key`);
  const names = triggerNames(t.table);
  const tbl = quoteIdent(t.table);
  const kind = quoteText(t.kind);
  const newKey = keyExpr(t.pk, 'new');
  const oldKey = keyExpr(t.pk, 'old');
  return [
    `CREATE TRIGGER ${quoteIdent(names.ai)} AFTER INSERT ON ${tbl} WHEN ${NOT_APPLYING} BEGIN
    ${touchSql(kind, newKey)}
  END`,
    // A primary-key change is a delete of the old key plus an insert of the new one.
    `CREATE TRIGGER ${quoteIdent(names.au)} AFTER UPDATE ON ${tbl} WHEN ${NOT_APPLYING} BEGIN
    ${removeSql(kind, oldKey, ` AND (${oldKey}) IS NOT (${newKey})`)}
    ${touchSql(kind, newKey)}
  END`,
    `CREATE TRIGGER ${quoteIdent(names.ad)} AFTER DELETE ON ${tbl} WHEN ${NOT_APPLYING} BEGIN
    ${removeSql(kind, oldKey)}
  END`,
  ];
}

interface RecordRow {
  table_name: string; local_key: string; record_id: string | null; changed_ms: number; rev: number; hlc: string | null;
  server_seq: number | null; dirty: number; deleted: number; base_json: string | null;
  batch: string | null; reseal: number; cat: string | null;
}

function toBytes(blob: unknown): Uint8Array | null {
  if (blob === null || blob === undefined) return null;
  if (blob instanceof Uint8Array) return new Uint8Array(blob.buffer, blob.byteOffset, blob.byteLength);
  if (blob instanceof ArrayBuffer) return new Uint8Array(blob);
  throw new Error('ChangeTracker: unexpected blob value');
}

export function createChangeTracker(sql: ISql): ChangeTracker {
  const tableExists = (name: string): boolean =>
    sql.queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?", [name])!.n > 0;

  const getState = (key: string): string | undefined =>
    sql.queryOne<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [key])?.value;
  const setState = (key: string, value: string): void => {
    sql.execute(
      'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      [key, value],
    );
  };

  return {
    install(tables: TrackedTable[]): void {
      sql.transaction(() => {
        for (const statement of SYNC_DDL) sql.execute(statement);
        const have = new Set(sql.queryAll<{ name: string }>('PRAGMA table_info(sync_record)').map((r) => r.name));
        for (const [col, type] of ADDED_COLUMNS) {
          if (!have.has(col)) sql.execute(`ALTER TABLE sync_record ADD COLUMN ${col} ${type}`);
        }
        sql.execute("INSERT OR IGNORE INTO sync_state (key, value) VALUES ('applying', '0')");
        for (const t of tables) {
          if (!tableExists(t.table)) continue;
          const names = triggerNames(t.table);
          // Recreate rather than CREATE IF NOT EXISTS, so a changed pk or kind takes effect; same result otherwise.
          for (const n of [names.ai, names.au, names.ad]) sql.execute(`DROP TRIGGER IF EXISTS ${quoteIdent(n)}`);
          for (const statement of triggerDdl(t)) sql.execute(statement);
          // Enrol existing rows for the first upload; rows already tracked keep their record.
          sql.execute(
            `INSERT OR IGNORE INTO sync_record (table_name, local_key, changed_ms, dirty, deleted, batch)
             SELECT ?, ${keyExpr(t.pk, '')}, ${NOW_MS}, 1, 0, ${SYSTEM} FROM ${quoteIdent(t.table)}`,
            [t.kind],
          );
        }
      });
    },

    uninstall(): void {
      sql.transaction(() => {
        const triggers = sql.queryAll<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'trigger' AND substr(name, 1, ?) = ?",
          [TRIGGER_PREFIX.length, TRIGGER_PREFIX],
        );
        for (const { name } of triggers) sql.execute(`DROP TRIGGER IF EXISTS ${quoteIdent(name)}`);
        for (const table of SYNC_TABLES) sql.execute(`DROP TABLE IF EXISTS ${table}`);
      });
    },

    dirty(limit: number): DirtyRow[] {
      return sql.queryAll<RecordRow>(
        `SELECT * FROM sync_record WHERE dirty = 1 AND ${PUSHABLE} ORDER BY changed_ms, table_name, local_key LIMIT ?`,
        [limit],
      ).map((r) => ({
        kind: r.table_name,
        localKey: r.local_key,
        recordId: r.record_id,
        changedMs: r.changed_ms,
        rev: r.rev,
        serverSeq: r.server_seq,
        deleted: r.deleted === 1,
        baseJson: r.base_json,
        batch: r.batch,
        reseal: r.reseal === 1,
      }));
    },

    pendingCount(): number {
      return sql.queryOne<{ n: number }>(`SELECT COUNT(*) AS n FROM sync_record WHERE dirty = 1 AND ${PUSHABLE}`)!.n;
    },

    localOnlyCount(): number {
      if (getState('writing_off') !== '1') return 0;
      return sql.queryOne<{ n: number }>(
        "SELECT COUNT(*) AS n FROM sync_record WHERE dirty = 1 AND deleted = 0 AND cat = 'w'")!.n;
    },

    stampBatch(rows, batch): void {
      if (rows.length === 0) return;
      sql.transaction(() => {
        for (const r of rows) {
          sql.execute('UPDATE sync_record SET batch = ? WHERE table_name = ? AND local_key = ?', [batch, r.kind, r.localKey]);
        }
      });
    },

    assignBatches(gapMs, spanMs, newId): number {
      return sql.transaction(() => {
        const rows = sql.queryAll<{ table_name: string; local_key: string; changed_ms: number }>(
          `SELECT table_name, local_key, changed_ms FROM sync_record
           WHERE dirty = 1 AND batch IS NULL AND reseal = 0 AND ${PUSHABLE}
           ORDER BY changed_ms, table_name, local_key`);
        let cur: { id: string; start: number; last: number } | null = null;
        for (const r of rows) {
          const t = r.changed_ms;
          if (!cur || t - cur.last > gapMs || t - cur.start > spanMs) cur = { id: newId(), start: t, last: t };
          else cur.last = t;
          sql.execute('UPDATE sync_record SET batch = ? WHERE table_name = ? AND local_key = ?', [cur.id, r.table_name, r.local_key]);
        }
        return rows.length;
      });
    },

    categorise(fn): number {
      const rows = sql.queryAll<{ table_name: string; local_key: string; deleted: number; base_json: string | null }>(
        'SELECT table_name, local_key, deleted, base_json FROM sync_record WHERE cat IS NULL');
      if (rows.length === 0) return 0;
      sql.transaction(() => {
        for (const r of rows) {
          const cat = fn({ kind: r.table_name, localKey: r.local_key, deleted: r.deleted === 1, baseJson: r.base_json });
          sql.execute('UPDATE sync_record SET cat = ? WHERE table_name = ? AND local_key = ?', [cat, r.table_name, r.local_key]);
        }
      });
      return rows.length;
    },

    writingRecordIds(): RecordId[] {
      return sql.queryAll<{ record_id: string }>(
        "SELECT record_id FROM sync_record WHERE cat = 'w' AND server_seq IS NOT NULL AND record_id IS NOT NULL ORDER BY record_id",
      ).map((r) => r.record_id);
    },

    detachWriting(ids): number {
      const set = `server_seq = NULL, dirty = 1, rev = rev + 1, batch = ${SYSTEM}, reseal = 0`;
      if (ids === undefined) {
        return sql.execute(`UPDATE sync_record SET ${set} WHERE cat = 'w' AND server_seq IS NOT NULL`).changes;
      }
      return sql.transaction(() => {
        let n = 0;
        for (const id of ids) {
          n += sql.execute(`UPDATE sync_record SET ${set} WHERE record_id = ? AND cat = 'w' AND server_seq IS NOT NULL`, [id]).changes;
        }
        return n;
      });
    },

    stampWriting(batch): void {
      sql.execute("UPDATE sync_record SET batch = ? WHERE dirty = 1 AND cat = 'w' AND reseal = 0", [batch]);
    },

    markSynced(kind, localKey, v): void {
      sql.transaction(() => {
        if (v.expectRev !== undefined) {
          const cur = sql.queryOne<{ rev: number }>(
            'SELECT rev FROM sync_record WHERE table_name = ? AND local_key = ?', [kind, localKey]);
          if (!cur) {
            if (!v.deleted) {
              // Deleted locally while the push was in flight and forgotten (it had no server version then): the server
              // now has it, so keep a dirty tombstone based on the server version.
              sql.execute(
                `INSERT INTO sync_record (table_name, local_key, record_id, changed_ms, rev, hlc, server_seq, dirty, deleted, base_json)
                 VALUES (?, ?, ?, ${NOW_MS}, 1, ?, ?, 1, 1, ?)`,
                [kind, localKey, v.recordId, v.hlc, v.serverSeq, v.baseJson],
              );
              return;
            }
          } else if (cur.rev !== v.expectRev) {
            // The row keeps its new state (and batch); a merge or rebase is no longer a pure reseal (14 B3).
            sql.execute(
              `UPDATE sync_record SET record_id = ?, hlc = ?, server_seq = ?, base_json = ?, reseal = 0
               WHERE table_name = ? AND local_key = ?`,
              [v.recordId, v.hlc, v.serverSeq, v.baseJson, kind, localKey],
            );
            return;
          }
        }
        // Clean path: batch and reseal are done with; a live row is re-categorised (its type column may have changed).
        sql.execute(
          `INSERT INTO sync_record (table_name, local_key, record_id, changed_ms, hlc, server_seq, dirty, deleted, base_json)
           VALUES (?, ?, ?, ${NOW_MS}, ?, ?, 0, ?, ?)
           ON CONFLICT (table_name, local_key) DO UPDATE SET record_id = excluded.record_id, hlc = excluded.hlc,
             server_seq = excluded.server_seq, dirty = 0, deleted = excluded.deleted, base_json = excluded.base_json,
             batch = NULL, reseal = 0, cat = CASE WHEN excluded.deleted = 1 THEN cat ELSE NULL END`,
          [kind, localKey, v.recordId, v.hlc, v.serverSeq, v.deleted ? 1 : 0, v.baseJson],
        );
      });
    },

    assignRecordId(kind, localKey, recordId): void {
      const r = sql.execute('UPDATE sync_record SET record_id = ? WHERE table_name = ? AND local_key = ?', [recordId, kind, localKey]);
      if (r.changes === 0) throw new Error(`ChangeTracker: no sync record for ${kind} ${JSON.stringify(localKey)}`);
    },

    touch(kind, localKey, opts): void {
      if (opts?.deleted) {
        sql.transaction(() => {
          sql.execute('DELETE FROM sync_record WHERE table_name = ? AND local_key = ? AND server_seq IS NULL AND hlc IS NULL',
            [kind, localKey]);
          sql.execute(
            `UPDATE sync_record SET deleted = 1, dirty = 1, rev = rev + 1, changed_ms = ${NOW_MS}, batch = NULL, reseal = 0
             WHERE table_name = ? AND local_key = ?`, [kind, localKey]);
        });
        return;
      }
      sql.execute(
        `INSERT INTO sync_record (table_name, local_key, changed_ms, dirty, deleted) VALUES (?, ?, ${NOW_MS}, 1, 0)
         ON CONFLICT (table_name, local_key) DO UPDATE SET changed_ms = excluded.changed_ms, rev = rev + 1, dirty = 1, deleted = 0,
           batch = NULL, reseal = 0, cat = NULL`,
        [kind, localKey]);
    },

    lookupByRecordId(recordId) {
      const r = sql.queryOne<RecordRow>('SELECT * FROM sync_record WHERE record_id = ?', [recordId]);
      if (!r) return undefined;
      return {
        kind: r.table_name, localKey: r.local_key, deleted: r.deleted === 1, dirty: r.dirty === 1,
        serverSeq: r.server_seq, baseJson: r.base_json, hlc: r.hlc,
      };
    },

    lookupByLocal(kind, localKey) {
      const r = sql.queryOne<{ record_id: string | null }>(
        'SELECT record_id FROM sync_record WHERE table_name = ? AND local_key = ?', [kind, localKey]);
      return r ? { recordId: r.record_id } : undefined;
    },

    resetForNewAccount(naturalKinds): void {
      sql.transaction(() => {
        sql.execute('DELETE FROM sync_record WHERE deleted = 1');
        sql.execute(`UPDATE sync_record SET server_seq = NULL, base_json = NULL, hlc = NULL, dirty = 1, rev = rev + 1,
          batch = ${SYSTEM}, reseal = 0`);
        if (naturalKinds.length > 0) {
          sql.execute(`UPDATE sync_record SET record_id = NULL WHERE table_name IN (${naturalKinds.map(() => '?').join(', ')})`,
            [...naturalKinds]);
        }
        sql.execute('DELETE FROM sync_opaque');
        sql.execute('DELETE FROM sync_pending');
        setState('cursor', '0');
        sql.execute("DELETE FROM sync_state WHERE key IN ('first_backup_done', 'purge_gen', 'settings_seq')");
        if (getState('settings_json') !== undefined) setState('settings_dirty', '1');
      });
    },

    applyRemote<T>(fn: () => T): T {
      try {
        return sql.transaction(() => {
          setState('applying', '1');
          const result = fn();
          setState('applying', '0');
          return result;
        });
      } finally {
        // The rollback of a throwing fn already reverts the flag; re-assert it for drivers that leave it set.
        if (getState('applying') === '1') setState('applying', '0');
      }
    },

    state: { get: getState, set: setState },

    opaque: {
      put(id, seq, blob): void {
        sql.execute('INSERT OR REPLACE INTO sync_opaque (record_id, server_seq, blob) VALUES (?, ?, ?)', [id, seq, blob]);
      },
      all() {
        return sql.queryAll<{ record_id: string; server_seq: number; blob: unknown }>(
          'SELECT record_id, server_seq, blob FROM sync_opaque ORDER BY server_seq, record_id',
        ).map((r) => ({ id: r.record_id, seq: r.server_seq, blob: toBytes(r.blob) }));
      },
      remove(id): void {
        sql.execute('DELETE FROM sync_opaque WHERE record_id = ?', [id]);
      },
    },

    pending: {
      put(id, seq, pt, missing): void {
        sql.execute(
          'INSERT OR REPLACE INTO sync_pending (record_id, server_seq, plaintext, missing) VALUES (?, ?, ?, ?)',
          [id, seq, JSON.stringify(pt), JSON.stringify(missing)],
        );
      },
      all() {
        return sql.queryAll<{ record_id: string; server_seq: number; plaintext: string; missing: string }>(
          'SELECT record_id, server_seq, plaintext, missing FROM sync_pending ORDER BY server_seq, record_id',
        ).map((r) => ({
          id: r.record_id,
          seq: r.server_seq,
          pt: JSON.parse(r.plaintext) as RecordPlaintext,
          missing: JSON.parse(r.missing) as RecordId[],
        }));
      },
      remove(id): void {
        sql.execute('DELETE FROM sync_pending WHERE record_id = ?', [id]);
      },
    },
  };
}

/** Workspace-class tables that sync anyway (plan refresh §1.8). */
const SYNCED_WORKSPACE_TABLES: readonly string[] = ['memory_setting', 'memory_resume_state'];
/** Extension-class tables that sync, with their record kind. */
const SYNCED_EXTENSION_TABLES: Readonly<Record<string, string>> = { extension_storage: 'ext.kv' };

/**
 * The tracked set for the user DB: every synced content table (`isSyncedContentTable`: cls 'content'
 * without a skipInMerge rule, so not 'setting'), plus 'memory_setting' and
 * 'memory_resume_state', plus 'extension_storage' (kind 'ext.kv'). Registry order.
 */
export function coreTrackedTables(): TrackedTable[] {
  const out: TrackedTable[] = [];
  for (const spec of USER_TABLES) {
    const extKind = SYNCED_EXTENSION_TABLES[spec.name];
    if (isSyncedContentTable(spec) || SYNCED_WORKSPACE_TABLES.includes(spec.name)) {
      out.push({ table: spec.name, pk: [...spec.pk], kind: spec.name });
    } else if (extKind !== undefined) {
      out.push({ table: spec.name, pk: [...spec.pk], kind: extKind });
    }
  }
  return out;
}

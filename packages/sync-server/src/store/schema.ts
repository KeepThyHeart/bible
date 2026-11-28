/**
 * Sync server database schema, v2 (task 0235 design sections 2 and 14). The server owns its own SQLite file, so
 * `PRAGMA user_version` is free for its migrations. Each statement list runs one statement at a time
 * (ISql.execute runs one statement at a time). Times are epoch ms; hashes are raw BLOBs.
 *
 * Identifiers are never stored: `email_hash` / `username_hash` are keyed HMACs (serverKeys.ts). The wraps in
 * `account`, `keyset` and the escrow wrap are stored SEALED under the server's master key (D20). There is no
 * migration of a v1 database that holds accounts (D17): `migrate` refuses it; an empty v1 database is rebuilt.
 */

export const SCHEMA_VERSION = 2;

/** Tables of the v1 schema (an empty v1 database is dropped and rebuilt as v2). */
export const V1_TABLES: readonly string[] = ['email_token', 'record', 'session', 'device', 'keyset', 'account'];

export const CREATE_V2: readonly string[] = [
  `CREATE TABLE account (
    id TEXT PRIMARY KEY NOT NULL,
    email_hash BLOB UNIQUE,
    username_hash BLOB UNIQUE,
    email_verified INTEGER NOT NULL DEFAULT 0,
    email_rev INTEGER NOT NULL DEFAULT 0,
    auth_v INTEGER NOT NULL DEFAULT 1,
    key_id TEXT NOT NULL,
    kdf_json TEXT NOT NULL,
    auth_hash BLOB NOT NULL,
    recovery_auth_hash BLOB NOT NULL,
    wrapped_ak_password TEXT NOT NULL,
    wrapped_ak_recovery TEXT NOT NULL,
    wrapped_idk TEXT NOT NULL,
    escrow_wrap TEXT,
    escrow_key_id TEXT,
    profile_sealed TEXT,
    last_recovery_at INTEGER,
    rotate_recommended INTEGER NOT NULL DEFAULT 0,
    purge_gen INTEGER NOT NULL DEFAULT 0,
    history_floor_seq INTEGER NOT NULL DEFAULT 0,
    current_epoch INTEGER NOT NULL,
    next_seq INTEGER NOT NULL DEFAULT 1,
    bytes_used INTEGER NOT NULL DEFAULT 0,
    history_bytes INTEGER NOT NULL DEFAULT 0,
    quota_bytes INTEGER,
    created_at INTEGER NOT NULL,
    delete_after INTEGER,
    CHECK (email_hash IS NOT NULL OR username_hash IS NOT NULL)
  )`,
  'CREATE INDEX account_delete_after ON account (delete_after) WHERE delete_after IS NOT NULL',
  `CREATE TABLE keyset (
    account_id TEXT NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    epoch INTEGER NOT NULL,
    wrapped_data_key TEXT NOT NULL,
    PRIMARY KEY (account_id, epoch)
  )`,
  `CREATE TABLE device (
    account_id TEXT NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name_sealed TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, id)
  )`,
  `CREATE TABLE session (
    token_hash BLOB PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    device_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('normal', 'recovery')),
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    user_agent TEXT
  )`,
  'CREATE INDEX session_account ON session (account_id, device_id)',
  'CREATE INDEX session_expires ON session (expires_at)',
  `CREATE TABLE record (
    account_id TEXT NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    blob BLOB,
    size INTEGER NOT NULL DEFAULT 0,
    batch TEXT,
    written_at INTEGER,
    first INTEGER NOT NULL DEFAULT 0,
    born_seq INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (account_id, id)
  )`,
  'CREATE UNIQUE INDEX record_seq ON record (account_id, seq)',
  'CREATE INDEX record_batch ON record (account_id, batch) WHERE batch IS NOT NULL',
  // History: the version a change replaced. change_seq is immutable (set at insert, moved on coalesce, untouched
  // by reseal): it is the paging cursor, the ordering and the eviction order. born_seq (on both tables) is the
  // stable cursor of a record's creation event.
  `CREATE TABLE record_version (
    account_id TEXT NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    record_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    blob BLOB NOT NULL,
    size INTEGER NOT NULL,
    deleted INTEGER NOT NULL,
    batch TEXT,
    written_at INTEGER,
    first INTEGER NOT NULL DEFAULT 0,
    born_seq INTEGER NOT NULL DEFAULT 0,
    replaced_at INTEGER NOT NULL,
    replaced_by_seq INTEGER NOT NULL,
    replaced_by_batch TEXT,
    replaced_by_deleted INTEGER NOT NULL,
    change_seq INTEGER NOT NULL,
    PRIMARY KEY (account_id, record_id, seq)
  )`,
  'CREATE INDEX rv_by_seq ON record_version (account_id, replaced_by_seq)',
  'CREATE INDEX rv_change ON record_version (account_id, change_seq)',
  'CREATE INDEX rv_batch ON record_version (account_id, replaced_by_batch) WHERE replaced_by_batch IS NOT NULL',
  `CREATE TABLE email_token (
    token_hash BLOB PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
    email_hash BLOB,
    expires_at INTEGER NOT NULL
  )`,
  'CREATE INDEX email_token_account ON email_token (account_id)',
  'CREATE INDEX email_token_expires ON email_token (expires_at)',
];

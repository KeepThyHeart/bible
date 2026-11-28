/**
 * SyncStore over ISql (contracts §11, 0235 sections 2, 4, 14). Every query on account data is scoped by
 * `account_id`; the only unscoped lookups are the entry points that find an account in the first place (lookup
 * hash, session token hash, email token hash, account id) and the expiry sweep.
 *
 * The store takes the key ring and seals / unseals every stored wrap itself; callers only see wire values.
 * Nothing here logs an identifier, a hash or a key.
 */
import type { ISql, SqlParameter, Sync } from '@bible/core';
import type {
  AccountRow, DeviceDetail, DeviceRow, EmailTokenRow, HistoryExportRow, HistoryOptions, HistoryPageQuery, NewAccount,
  SessionRow, SyncStore,
} from './SyncStore';
import { DEFAULT_HISTORY, DEFAULT_MAX_RECORDS, ROW_OVERHEAD_BYTES } from './SyncStore';
import { CREATE_V2, SCHEMA_VERSION, V1_TABLES } from './schema';
import type { KeyRing } from '../auth/serverKeys';

/** A v1 database that already holds accounts: there is no migration (D17). The host answers 503. */
export class SyncDbOutdatedError extends Error {
  readonly code = 'sync_db_outdated';
  constructor() {
    super('The sync database is from an older, pre-release schema and holds accounts. Move sync.db aside (with its -wal and -shm files) so the server can create a new one.');
    this.name = 'SyncDbOutdatedError';
  }
}

interface AccountDb {
  id: string; email_hash: Uint8Array | null; username_hash: Uint8Array | null; email_verified: number; email_rev: number;
  auth_v: number; key_id: string; kdf_json: string; auth_hash: Uint8Array; recovery_auth_hash: Uint8Array;
  wrapped_ak_password: string; wrapped_ak_recovery: string; wrapped_idk: string; escrow_wrap: string | null;
  escrow_key_id: string | null; profile_sealed: string | null; last_recovery_at: number | null;
  rotate_recommended: number; purge_gen: number; current_epoch: number; next_seq: number; bytes_used: number;
  history_bytes: number; quota_bytes: number | null; created_at: number; delete_after: number | null;
}
interface SessionDb {
  token_hash: Uint8Array; account_id: string; device_id: string; kind: string; created_at: number;
  last_seen_at: number; expires_at: number; user_agent: string | null;
}
interface RecordDb {
  id: string; seq: number; deleted: number; blob: Uint8Array | null; size: number; batch: string | null;
  written_at: number | null; first: number; born_seq: number;
}
interface VersionDb {
  record_id: string; seq: number; blob: Uint8Array; size: number; deleted: number; batch: string | null;
  written_at: number | null; first: number; born_seq: number; replaced_at: number; replaced_by_seq: number;
  replaced_by_batch: string | null; replaced_by_deleted: number; change_seq: number;
}

const REC_COLS = 'id, seq, deleted, blob, size, batch, written_at, first, born_seq';

function bytes(v: Uint8Array): Uint8Array {
  // better-sqlite3 returns Buffers; hand callers a plain view so equality checks behave the same everywhere.
  return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
}
const b64 = (v: Uint8Array): string => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64url');

function recordToWire(r: Pick<RecordDb, 'id' | 'seq' | 'deleted' | 'blob'>): Sync.EncryptedRecordWire {
  return { id: r.id, seq: r.seq, deleted: r.deleted === 1, blob: r.blob === null ? null : b64(r.blob) };
}

function sessionFromDb(r: SessionDb): SessionRow {
  return {
    tokenHash: bytes(r.token_hash), accountId: r.account_id, deviceId: r.device_id,
    kind: r.kind === 'recovery' ? 'recovery' : 'normal', createdAt: r.created_at, lastSeenAt: r.last_seen_at,
    expiresAt: r.expires_at, userAgent: r.user_agent,
  };
}

/** Upper bound of pages freed by one compaction. */
const MAX_VACUUM_PAGES = 250_000;

export interface PurgeResult { accounts: number; tokens: number; sessions: number; history: number }

export interface KeyStats {
  accounts: number;
  /** key_id -> number of accounts sealed under it. */
  byKeyId: Record<string, number>;
  rotateRecommended: number;
  withEscrow: number;
  /** Escrow wraps whose keyId equals `escrowKeyId` (the current one), when given. */
  escrowCurrent?: number;
  escrowStale?: number;
}

/** The store plus host-only maintenance (not part of the §11 interface). */
export interface SqliteSyncStore extends SyncStore {
  /** Deletes expired sessions, email tokens and history, and accounts whose `delete_after` has passed (with all their data); then compacts. */
  purgeExpired(now: number): PurgeResult;
  /** Runs `fn` in one transaction (nested calls use the driver's savepoints). */
  transaction<T>(fn: () => T): T;
  /** Deletes one session of an account (logout, single-use recovery session). */
  deleteSession(accountId: string, tokenHash: Uint8Array): void;
  /** D25: incremental_vacuum + wal_checkpoint(TRUNCATE); outside transactions. Never throws. */
  compact(): void;
  /** Counts for the operator (no identifiers). */
  keyStats(currentEscrowKeyId?: string | null): KeyStats;
  /** Plain escrow wraps, for a master-key rotation. */
  escrowWraps(): Array<{ id: string; wrap: string; keyId: string | null }>;
  /**
   * Master-key rotation (D23): re-seals every sealed value under `next`, replaces escrow wraps by `newEscrow` (or
   * re-seals them unchanged), optionally flags every account `rotate_recommended`. One transaction. The store
   * uses `next` from here on.
   */
  reseal(next: KeyRing, newEscrow: Map<string, { wrap: string; keyId: string }>, opts: { compromise: boolean }): number;
  readonly ring: KeyRing;
}

export interface StoreOptions {
  history?: Partial<HistoryOptions>;
  now?: () => number;
  log?: (level: 'info' | 'warn' | 'error', msg: string, meta?: object) => void;
}

export function createSqliteSyncStore(sql: ISql, initialRing: KeyRing, so: StoreOptions = {}): SqliteSyncStore {
  let ring = initialRing;
  const history: HistoryOptions = { ...DEFAULT_HISTORY, ...so.history };
  const clock = so.now ?? Date.now;
  const log = so.log ?? (() => {});
  const one = <T>(q: string, p: SqlParameter[] = []): T | undefined => sql.queryOne<T>(q, p);
  const all = <T>(q: string, p: SqlParameter[] = []): T[] => sql.queryAll<T>(q, p);
  const run = (q: string, p: SqlParameter[] = []): number => sql.execute(q, p).changes;

  // D25 (outside any transaction): freed pages are zeroed, and the file can shrink by incremental vacuum.
  run('PRAGMA secure_delete = ON');
  run('PRAGMA auto_vacuum = INCREMENTAL');

  function accountFromDb(r: AccountDb): AccountRow {
    return {
      id: r.id, emailHash: r.email_hash && bytes(r.email_hash), usernameHash: r.username_hash && bytes(r.username_hash),
      emailVerified: r.email_verified === 1, emailRev: r.email_rev, authV: r.auth_v, keyId: r.key_id,
      kdf: JSON.parse(r.kdf_json) as Sync.KdfParamsJson,
      authHash: bytes(r.auth_hash), recoveryAuthHash: bytes(r.recovery_auth_hash),
      wrappedAkPassword: ring.unseal(r.wrapped_ak_password, 'wrapped_ak_password', r.id),
      wrappedAkRecovery: ring.unseal(r.wrapped_ak_recovery, 'wrapped_ak_recovery', r.id),
      wrappedIdk: ring.unseal(r.wrapped_idk, 'wrapped_idk', r.id),
      escrowWrap: r.escrow_wrap === null ? null : ring.unseal(r.escrow_wrap, 'escrow_wrap', r.id),
      escrowKeyId: r.escrow_key_id, profileSealed: r.profile_sealed, lastRecoveryAt: r.last_recovery_at,
      rotateRecommended: r.rotate_recommended === 1, purgeGen: r.purge_gen, currentEpoch: r.current_epoch,
      nextSeq: r.next_seq, bytesUsed: r.bytes_used, historyBytes: r.history_bytes, quotaBytes: r.quota_bytes,
      createdAt: r.created_at, deleteAfter: r.delete_after,
    };
  }

  /** Children first, so it works whether or not the host enabled foreign keys. */
  function deleteAccountData(accountId: string): void {
    for (const t of ['record_version', 'record', 'session', 'email_token', 'device', 'keyset']) {
      run(`DELETE FROM ${t} WHERE account_id = ?`, [accountId]);
    }
  }

  function recomputeHistoryBytes(accountId: string): void {
    run(`UPDATE account SET history_bytes = COALESCE((SELECT SUM(size + ${ROW_OVERHEAD_BYTES}) FROM record_version
         WHERE account_id = account.id), 0) WHERE id = ?`, [accountId]);
  }

  function compact(): void {
    try {
      // `incremental_vacuum` frees one page per step and some drivers step a statement only once, so ask page by
      // page, as many times as there are free pages (bounded; the rest follows on the next compaction).
      const free = one<{ freelist_count: number }>('PRAGMA freelist_count')?.freelist_count ?? 0;
      for (let i = 0; i < free && i < MAX_VACUUM_PAGES; i++) run('PRAGMA incremental_vacuum(1)');
    } catch (e) {
      log('warn', 'sync-server: incremental vacuum failed', { name: (e as Error)?.name });
    }
    try {
      const r = one<{ busy: number }>('PRAGMA wal_checkpoint(TRUNCATE)');
      if (r && r.busy) log('warn', 'sync-server: wal checkpoint was busy; deleted data may linger in the log until the next one');
    } catch (e) {
      log('warn', 'sync-server: wal checkpoint failed', { name: (e as Error)?.name });
    }
  }

  // ---- history (section 4) --------------------------------------------------------------------------------------

  /** Records `cur` as a version replaced by the write `seq`; returns the change of history_bytes. */
  function recordHistory(accountId: string, cur: RecordDb, rec: Sync.PushRecord, seq: number, now: number): number {
    const newest = one<{ seq: number; deleted: number; replaced_by_seq: number; replaced_at: number }>(
      `SELECT seq, deleted, replaced_by_seq, replaced_at FROM record_version WHERE account_id = ? AND record_id = ?
       ORDER BY change_seq DESC LIMIT 1`, [accountId, rec.id]);
    // Coalesce (rule 1, B2, B5): live -> live inside the window onto a version row that is not a tombstone.
    if (cur.deleted === 0 && !rec.deleted && newest && newest.replaced_by_seq === cur.seq && newest.deleted === 0
      && newest.replaced_at > now - history.coalesceMs) {
      run(`UPDATE record_version SET replaced_by_seq = ?, replaced_by_batch = ?, replaced_by_deleted = 0, change_seq = ?
           WHERE account_id = ? AND record_id = ? AND seq = ?`,
      [seq, rec.batch ?? null, seq, accountId, rec.id, newest.seq]);
      return 0;
    }
    const blob = cur.blob ?? new Uint8Array(0);
    run(`INSERT INTO record_version (account_id, record_id, seq, blob, size, deleted, batch, written_at, first, born_seq,
         replaced_at, replaced_by_seq, replaced_by_batch, replaced_by_deleted, change_seq)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [accountId, rec.id, cur.seq, blob, cur.size, cur.deleted, cur.batch, cur.written_at, cur.first, cur.born_seq,
      now, seq, rec.batch ?? null, rec.deleted ? 1 : 0, seq]);
    let delta = cur.size + ROW_OVERHEAD_BYTES;
    // Cap (rule 3): at most maxVersions rows per record, oldest first.
    const n = one<{ n: number }>('SELECT COUNT(*) AS n FROM record_version WHERE account_id = ? AND record_id = ?',
      [accountId, rec.id])?.n ?? 0;
    if (n > history.maxVersions) {
      const old = all<{ seq: number; size: number }>(
        `SELECT seq, size FROM record_version WHERE account_id = ? AND record_id = ? ORDER BY change_seq LIMIT ?`,
        [accountId, rec.id, n - history.maxVersions]);
      for (const o of old) {
        run('DELETE FROM record_version WHERE account_id = ? AND record_id = ? AND seq = ?', [accountId, rec.id, o.seq]);
        delta -= o.size + ROW_OVERHEAD_BYTES;
      }
    }
    return delta;
  }

  /** Allowance (rule 4): never fails a push, drops the oldest versions of the account. Returns the new total. */
  function enforceAllowance(accountId: string, historyBytes: number, allowance: number): number {
    while (historyBytes > allowance) {
      const old = all<{ record_id: string; seq: number; size: number }>(
        'SELECT record_id, seq, size FROM record_version WHERE account_id = ? ORDER BY change_seq LIMIT 50', [accountId]);
      if (old.length === 0) return 0;
      for (const o of old) {
        run('DELETE FROM record_version WHERE account_id = ? AND record_id = ? AND seq = ?', [accountId, o.record_id, o.seq]);
        historyBytes -= o.size + ROW_OVERHEAD_BYTES;
        if (historyBytes <= allowance) break;
      }
    }
    return historyBytes;
  }

  // ---- history queries (section 3) ------------------------------------------------------------------------------

  interface Cand { cursor: number; id: string; at: number; batch: string | null; vseq: number; type: 'edit' | 'createV' | 'createL' }

  function historyPage(accountId: string, q: HistoryPageQuery, maxBytes: number): Sync.HistoryResponse {
    const limit = Math.max(1, Math.min(q.limit, 1000));
    const now = clock();
    const cutoff = history.days > 0 ? now - history.days * 86_400_000 : Number.POSITIVE_INFINITY;
    const cands: Cand[] = [];
    const beforeSql = (col: string): string => (q.before !== undefined ? ` AND ${col} < ${Math.floor(q.before)}` : '');
    const kind = q.kind;

    // Edits (history rows).
    const editWhere: string[] = [];
    const editParams: SqlParameter[] = [accountId];
    if (kind === 'deleted') {
      editWhere.push(`rv.replaced_by_deleted = 1 AND rv.deleted = 0 AND EXISTS (SELECT 1 FROM record r
        WHERE r.account_id = rv.account_id AND r.id = rv.record_id AND r.seq = rv.replaced_by_seq)`);
    }
    if (kind === 'record') { editWhere.push('rv.record_id = ?'); editParams.push(q.record ?? ''); }
    if (kind === 'batch') { editWhere.push('rv.replaced_by_batch = ?'); editParams.push(q.batch ?? ''); }
    for (const r of all<{ id: string; cursor: number; at: number; batch: string | null; vseq: number }>(
      `SELECT rv.record_id AS id, rv.change_seq AS cursor, rv.replaced_at AS at, rv.replaced_by_batch AS batch, rv.seq AS vseq
       FROM record_version rv WHERE rv.account_id = ?${beforeSql('rv.change_seq')}
       ${editWhere.map((w) => `AND ${w}`).join(' ')} ORDER BY rv.change_seq DESC LIMIT ${limit + 1}`, editParams)) {
      cands.push({ ...r, type: 'edit' });
    }
    // Creations (not for the deleted view).
    if (kind !== 'deleted') {
      const cw: string[] = [];
      const cp: SqlParameter[] = [accountId];
      if (kind === 'record') { cw.push('AND record_col = ?'); cp.push(q.record ?? ''); }
      if (kind === 'batch') { cw.push('AND batch = ?'); cp.push(q.batch ?? ''); }
      const mk = (table: 'record_version' | 'record', idCol: string, extra: string): void => {
        const where = cw.map((w) => w.replace('record_col', idCol)).join(' ');
        for (const r of all<{ id: string; cursor: number; at: number | null; batch: string | null; vseq: number }>(
          `SELECT ${idCol} AS id, born_seq AS cursor, written_at AS at, batch, seq AS vseq FROM ${table}
           WHERE account_id = ? AND first = 1${extra}${beforeSql('born_seq')} ${where} ORDER BY born_seq DESC LIMIT ${limit + 1}`, cp)) {
          cands.push({ ...r, at: r.at ?? 0, type: table === 'record' ? 'createL' : 'createV' });
        }
      };
      mk('record_version', 'record_id', '');
      mk('record', 'id', ' AND deleted = 0');
    }
    cands.sort((a, b) => b.cursor - a.cursor);

    const items: Sync.HistoryItem[] = [];
    let used = 0;
    let i = 0;
    for (; i < cands.length && items.length < limit; i++) {
      const c = cands[i];
      if (c.type === 'createL' && c.at !== 0 && c.at < cutoff) continue;
      const built = buildItem(accountId, c);
      if (!built) continue;
      if (items.length > 0 && used + built.size > maxBytes) break;
      used += built.size;
      items.push(built.item);
    }
    const more = i < cands.length;
    return more && items.length > 0 ? { items, more, before: items[items.length - 1].cursor } : { items, more: false };
  }

  function wireOf(blob: Uint8Array | null, seq: number, deleted: number): Sync.HistoryWire {
    return { seq, deleted: deleted === 1, blob: blob ? b64(blob) : '' };
  }

  function buildItem(accountId: string, c: Cand): { item: Sync.HistoryItem; size: number } | undefined {
    const live = one<RecordDb>(`SELECT ${REC_COLS} FROM record WHERE account_id = ? AND id = ?`, [accountId, c.id]);
    if (!live) return undefined;
    let size = 0;
    const take = (b: Uint8Array | null): void => { size += b ? b.byteLength : 0; };
    if (c.type === 'createL') {
      take(live.blob);
      return { size, item: {
        id: c.id, cursor: c.cursor, at: c.at, batch: c.batch, afterSeq: live.seq, afterDeleted: live.deleted === 1,
        currentSeq: live.seq, before: null, after: wireOf(live.blob, live.seq, live.deleted), current: null } };
    }
    const v = one<VersionDb>('SELECT * FROM record_version WHERE account_id = ? AND record_id = ? AND seq = ?',
      [accountId, c.id, c.vseq]);
    if (!v) return undefined;
    if (c.type === 'createV') {
      take(v.blob);
      const same = live.seq === v.seq;
      if (!same) take(live.blob);
      return { size, item: {
        id: c.id, cursor: c.cursor, at: c.at, batch: c.batch, afterSeq: v.seq, afterDeleted: v.deleted === 1,
        currentSeq: live.seq, before: null, after: wireOf(v.blob, v.seq, v.deleted),
        current: same ? null : wireOf(live.blob, live.seq, live.deleted) } };
    }
    take(v.blob);
    let after: Sync.HistoryWire | null = null;
    let current: Sync.HistoryWire | null = null;
    if (live.seq === v.replaced_by_seq) {
      take(live.blob);
      after = wireOf(live.blob, live.seq, live.deleted);
    } else {
      const a = one<VersionDb>('SELECT * FROM record_version WHERE account_id = ? AND record_id = ? AND seq = ?',
        [accountId, c.id, v.replaced_by_seq]);
      if (a) { take(a.blob); after = wireOf(a.blob, a.seq, a.deleted); }
      take(live.blob);
      current = wireOf(live.blob, live.seq, live.deleted);
    }
    return { size, item: {
      id: c.id, cursor: c.cursor, at: c.at, batch: c.batch, afterSeq: v.replaced_by_seq,
      afterDeleted: v.replaced_by_deleted === 1, currentSeq: live.seq, before: wireOf(v.blob, v.seq, v.deleted),
      after, current } };
  }

  const store: SqliteSyncStore = {
    get ring(): KeyRing { return ring; },

    migrate(): void {
      const current = one<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0;
      if (current > SCHEMA_VERSION) {
        throw new Error(`Sync database schema v${current} is newer than this server (v${SCHEMA_VERSION})`);
      }
      if (current === SCHEMA_VERSION) {
        const cols = all<{ name: string }>('PRAGMA table_info(account)');
        if (!cols.some((c) => c.name === 'history_floor_seq')) {
          run('ALTER TABLE account ADD COLUMN history_floor_seq INTEGER NOT NULL DEFAULT 0');
        }
        ensureIncrementalVacuum();
        return;
      }
      if (current === 1) {
        // D17: a v1 database with accounts is refused; an empty one is rebuilt.
        const n = one<{ n: number }>('SELECT COUNT(*) AS n FROM account')?.n ?? 0;
        if (n > 0) throw new SyncDbOutdatedError();
        sql.transaction(() => {
          for (const t of V1_TABLES) run(`DROP TABLE IF EXISTS ${t}`);
          run('PRAGMA user_version = 0');
        });
      }
      ensureIncrementalVacuum();
      sql.transaction(() => {
        for (const stmt of CREATE_V2) run(stmt);
        run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      });
    },

    accounts: {
      clearEscrowWraps(): number {
        return run('UPDATE account SET escrow_wrap = NULL, escrow_key_id = NULL WHERE escrow_wrap IS NOT NULL');
      },
      create(a: NewAccount): void {
        run(`INSERT INTO account (id, email_hash, username_hash, email_verified, email_rev, auth_v, key_id, kdf_json,
            auth_hash, recovery_auth_hash, wrapped_ak_password, wrapped_ak_recovery, wrapped_idk, escrow_wrap,
            escrow_key_id, profile_sealed, last_recovery_at, rotate_recommended, purge_gen, current_epoch, next_seq,
            bytes_used, history_bytes, quota_bytes, created_at, delete_after)
            VALUES (?, ?, ?, ?, 0, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 1, 0, 0, ?, ?, ?)`,
        [a.id, a.emailHash, a.usernameHash, a.emailVerified ? 1 : 0, ring.keyId, JSON.stringify(a.kdf), a.authHash,
          a.recoveryAuthHash, ring.seal(a.wrappedAkPassword, 'wrapped_ak_password', a.id),
          ring.seal(a.wrappedAkRecovery, 'wrapped_ak_recovery', a.id), ring.seal(a.wrappedIdk, 'wrapped_idk', a.id),
          a.escrowWrap === null ? null : ring.seal(a.escrowWrap, 'escrow_wrap', a.id), a.escrowKeyId, a.profileSealed,
          a.lastRecoveryAt, a.currentEpoch, a.quotaBytes, a.createdAt, a.deleteAfter]);
      },
      byEmailHash(h: Uint8Array): AccountRow | undefined {
        const r = one<AccountDb>('SELECT * FROM account WHERE email_hash = ?', [h]);
        return r && accountFromDb(r);
      },
      byUsernameHash(h: Uint8Array): AccountRow | undefined {
        const r = one<AccountDb>('SELECT * FROM account WHERE username_hash = ?', [h]);
        return r && accountFromDb(r);
      },
      byId(id: string): AccountRow | undefined {
        const r = one<AccountDb>('SELECT * FROM account WHERE id = ?', [id]);
        return r && accountFromDb(r);
      },
      update(id: string, patch: Partial<Omit<AccountRow, 'id' | 'keyId'>>): void {
        const sets: string[] = [];
        const params: SqlParameter[] = [];
        const set = (col: string, v: SqlParameter): void => { sets.push(`${col} = ?`); params.push(v); };
        for (const key of Object.keys(patch) as Array<keyof typeof patch>) {
          const val = patch[key];
          if (val === undefined) continue;
          switch (key) {
            case 'emailHash': set('email_hash', val as Uint8Array | null); break;
            case 'usernameHash': set('username_hash', val as Uint8Array | null); break;
            case 'emailVerified': set('email_verified', val ? 1 : 0); break;
            case 'emailRev': set('email_rev', val as number); break;
            case 'authV': set('auth_v', val as number); break;
            case 'kdf': set('kdf_json', JSON.stringify(val)); break;
            case 'authHash': set('auth_hash', val as Uint8Array); break;
            case 'recoveryAuthHash': set('recovery_auth_hash', val as Uint8Array); break;
            case 'wrappedAkPassword': set('wrapped_ak_password', ring.seal(val as string, 'wrapped_ak_password', id)); break;
            case 'wrappedAkRecovery': set('wrapped_ak_recovery', ring.seal(val as string, 'wrapped_ak_recovery', id)); break;
            case 'wrappedIdk': set('wrapped_idk', ring.seal(val as string, 'wrapped_idk', id)); break;
            case 'escrowWrap': set('escrow_wrap', val === null ? null : ring.seal(val as string, 'escrow_wrap', id)); break;
            case 'escrowKeyId': set('escrow_key_id', val as string | null); break;
            case 'profileSealed': set('profile_sealed', val as string | null); break;
            case 'lastRecoveryAt': set('last_recovery_at', val as number | null); break;
            case 'rotateRecommended': set('rotate_recommended', val ? 1 : 0); break;
            case 'purgeGen': set('purge_gen', val as number); break;
            case 'currentEpoch': set('current_epoch', val as number); break;
            case 'nextSeq': set('next_seq', val as number); break;
            case 'bytesUsed': set('bytes_used', val as number); break;
            case 'historyBytes': set('history_bytes', val as number); break;
            case 'quotaBytes': set('quota_bytes', val as number | null); break;
            case 'createdAt': set('created_at', val as number); break;
            case 'deleteAfter': set('delete_after', val as number | null); break;
            default: break;
          }
        }
        if (sets.length === 0) return;
        // Whatever a patch touches, the row now belongs to the current master key.
        if (sets.some((s) => s.startsWith('wrapped_') || s.startsWith('escrow_wrap'))) set('key_id', ring.keyId);
        run(`UPDATE account SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
      },
      rekey(oldId: string, newId: string): void {
        if (oldId !== newId) run('UPDATE account SET id = ? WHERE id = ?', [newId, oldId]);
      },
      delete(id: string): void {
        sql.transaction(() => {
          deleteAccountData(id);
          run('DELETE FROM account WHERE id = ?', [id]);
        });
      },
    },

    sessions: {
      create(s: SessionRow): void {
        run(`INSERT INTO session (token_hash, account_id, device_id, kind, created_at, last_seen_at, expires_at,
            user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [s.tokenHash, s.accountId, s.deviceId, s.kind, s.createdAt, s.lastSeenAt, s.expiresAt, s.userAgent]);
      },
      byTokenHash(h: Uint8Array): SessionRow | undefined {
        const r = one<SessionDb>('SELECT * FROM session WHERE token_hash = ?', [h]);
        return r && sessionFromDb(r);
      },
      touch(h: Uint8Array, at: number): void {
        run('UPDATE session SET last_seen_at = ? WHERE token_hash = ?', [at, h]);
      },
      deleteForDevice(accountId: string, deviceId: string): void {
        run('DELETE FROM session WHERE account_id = ? AND device_id = ?', [accountId, deviceId]);
      },
      deleteAllExcept(accountId: string, keepHash?: Uint8Array): void {
        if (keepHash) run('DELETE FROM session WHERE account_id = ? AND token_hash <> ?', [accountId, keepHash]);
        else run('DELETE FROM session WHERE account_id = ?', [accountId]);
      },
      deleteRecovery(accountId: string): void {
        run("DELETE FROM session WHERE account_id = ? AND kind = 'recovery'", [accountId]);
      },
      deleteNormal(accountId: string): void {
        run("DELETE FROM session WHERE account_id = ? AND kind = 'normal'", [accountId]);
      },
    },

    devices: {
      upsert(d: DeviceRow): void {
        run(`INSERT INTO device (account_id, id, name_sealed, created_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (account_id, id) DO UPDATE SET name_sealed = excluded.name_sealed`,
        [d.accountId, d.id, d.nameSealed, d.createdAt]);
      },
      list(accountId: string): DeviceRow[] {
        return all<{ account_id: string; id: string; name_sealed: string; created_at: number }>(
          'SELECT account_id, id, name_sealed, created_at FROM device WHERE account_id = ? ORDER BY created_at, id',
          [accountId],
        ).map((r) => ({ id: r.id, accountId: r.account_id, nameSealed: r.name_sealed, createdAt: r.created_at }));
      },
      listDetailed(accountId: string): DeviceDetail[] {
        return all<{ id: string; name_sealed: string; created_at: number; last_seen_at: number | null;
          user_agent: string | null }>(
          `SELECT d.id AS id, d.name_sealed AS name_sealed, d.created_at AS created_at,
             (SELECT MAX(s.last_seen_at) FROM session s WHERE s.account_id = d.account_id AND s.device_id = d.id)
               AS last_seen_at,
             (SELECT s.user_agent FROM session s WHERE s.account_id = d.account_id AND s.device_id = d.id
                ORDER BY s.last_seen_at DESC LIMIT 1) AS user_agent
           FROM device d WHERE d.account_id = ? ORDER BY d.created_at, d.id`,
          [accountId],
        ).map((r) => ({
          id: r.id, accountId, nameSealed: r.name_sealed, createdAt: r.created_at,
          lastSeenAt: r.last_seen_at ?? r.created_at, userAgent: r.user_agent,
        }));
      },
      delete(accountId: string, id: string): void {
        sql.transaction(() => {
          run('DELETE FROM session WHERE account_id = ? AND device_id = ?', [accountId, id]);
          run('DELETE FROM device WHERE account_id = ? AND id = ?', [accountId, id]);
        });
      },
    },

    keysets: {
      replaceAll(accountId: string, ks: Sync.KeysetWire[]): void {
        sql.transaction(() => {
          run('DELETE FROM keyset WHERE account_id = ?', [accountId]);
          for (const k of ks) {
            run('INSERT INTO keyset (account_id, epoch, wrapped_data_key) VALUES (?, ?, ?)',
              [accountId, k.epoch, ring.seal(k.wrappedDataKey, 'keyset', accountId, k.epoch)]);
          }
        });
      },
      list(accountId: string): Sync.KeysetWire[] {
        return all<{ epoch: number; wrapped_data_key: string }>(
          'SELECT epoch, wrapped_data_key FROM keyset WHERE account_id = ? ORDER BY epoch', [accountId],
        ).map((r) => ({ epoch: r.epoch, wrappedDataKey: ring.unseal(r.wrapped_data_key, 'keyset', accountId, r.epoch) }));
      },
    },

    records: {
      changes(accountId: string, since: number, limit: number): Sync.EncryptedRecordWire[] {
        return all<RecordDb>(
          `SELECT ${REC_COLS} FROM record WHERE account_id = ? AND seq > ? ORDER BY seq LIMIT ?`,
          [accountId, since, limit],
        ).map(recordToWire);
      },
      changesPage(accountId: string, since: number, limit: number, maxBytes: number) {
        const meta = all<{ seq: number; size: number }>(
          'SELECT seq, size FROM record WHERE account_id = ? AND seq > ? ORDER BY seq LIMIT ?',
          [accountId, since, limit + 1]);
        let take = 0;
        let used = 0;
        while (take < meta.length && take < limit && (take === 0 || used + meta[take].size <= maxBytes)) {
          used += meta[take].size;
          take++;
        }
        if (take === 0) return { records: [], more: false };
        const lastSeq = meta[take - 1].seq;
        const records = all<RecordDb>(
          `SELECT ${REC_COLS} FROM record WHERE account_id = ? AND seq > ? AND seq <= ? ORDER BY seq`,
          [accountId, since, lastSeq]).map(recordToWire);
        return { records, more: meta.length > take };
      },
      push(accountId: string, recs: Sync.PushRecord[], quotaBytes: number, maxRecords = DEFAULT_MAX_RECORDS) {
        // Writes go straight in, so a repeated id in one batch sees its own earlier write; an over-quota result
        // throws to roll the whole transaction back.
        const overQuota = new Error('quota_exceeded');
        const now = clock();
        try {
          return sql.transaction((): Sync.PushResponse => {
            const acct = one<{ next_seq: number; bytes_used: number; history_bytes: number; history_floor_seq: number }>(
              'SELECT next_seq, bytes_used, history_bytes, history_floor_seq FROM account WHERE id = ?', [accountId]);
            if (!acct) throw new Error('push: unknown account');
            let rows: number | undefined;
            let nextSeq = acct.next_seq;
            let bytesUsed = acct.bytes_used;
            let historyBytes = acct.history_bytes;
            const accepted: Sync.PushResponse['accepted'] = [];
            const conflicts: Sync.PushResponse['conflicts'] = [];
            for (const rec of recs) {
              const cur = one<RecordDb>(`SELECT ${REC_COLS} FROM record WHERE account_id = ? AND id = ?`, [accountId, rec.id]);
              const ok = cur ? cur.seq === rec.baseSeq : rec.baseSeq === null;
              if (!ok) {
                // No row and a non-null baseSeq: report seq 0 / tombstone-like so the client re-sends as new.
                conflicts.push({ id: rec.id, current: cur ? recordToWire(cur) : { id: rec.id, seq: 0, deleted: true, blob: null } });
                continue;
              }
              // Tombstones are sealed records too: they carry (and are charged for) their blob.
              const blob = rec.blob === null ? null : Buffer.from(rec.blob, 'base64url');
              const size = blob ? blob.byteLength : 0;
              if (!cur) {
                rows ??= one<{ n: number }>('SELECT COUNT(*) AS n FROM record WHERE account_id = ?', [accountId])?.n ?? 0;
                if (++rows > maxRecords) throw overQuota;
              }
              bytesUsed += size + ROW_OVERHEAD_BYTES - (cur ? cur.size + ROW_OVERHEAD_BYTES : 0);
              const seq = nextSeq++;
              let batch = rec.batch ?? null;
              let writtenAt: number | null = now;
              let first = cur ? 0 : 1;
              let born = cur ? 0 : seq;
              if (cur) {
                if (rec.reseal === true && !rec.deleted && cur.deleted === 0) {
                  // Rule 0: a re-encryption of the same content: no version row, the row keeps its identity.
                  run(`UPDATE record_version SET replaced_by_seq = ? WHERE account_id = ? AND record_id = ?
                       AND replaced_by_seq = ?`, [seq, accountId, rec.id, cur.seq]);
                  batch = cur.batch; writtenAt = cur.written_at; first = cur.first; born = cur.born_seq;
                } else if (history.days > 0 && cur.seq >= acct.history_floor_seq) {
                  // A row written before a "clear history" rotate still holds an old-epoch blob: no version of it.
                  historyBytes += recordHistory(accountId, cur, rec, seq, now);
                }
              }
              if (cur) {
                run(`UPDATE record SET seq = ?, deleted = ?, blob = ?, size = ?, batch = ?, written_at = ?, first = ?,
                     born_seq = ? WHERE account_id = ? AND id = ?`,
                [seq, rec.deleted ? 1 : 0, blob, size, batch, writtenAt, first, born, accountId, rec.id]);
              } else {
                run(`INSERT INTO record (account_id, id, seq, deleted, blob, size, batch, written_at, first, born_seq)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [accountId, rec.id, seq, rec.deleted ? 1 : 0, blob, size, batch, writtenAt, first, born]);
              }
              accepted.push({ id: rec.id, seq });
            }
            // Over quota only blocks pushes that grow usage (shrinking updates still go through).
            if (bytesUsed > quotaBytes && bytesUsed > acct.bytes_used) throw overQuota;
            if (historyBytes > acct.history_bytes) {
              historyBytes = enforceAllowance(accountId, historyBytes, history.bytes ?? quotaBytes);
            }
            run('UPDATE account SET next_seq = ?, bytes_used = ?, history_bytes = ? WHERE id = ?',
              [nextSeq, bytesUsed, Math.max(0, historyBytes), accountId]);
            return { accepted, conflicts };
          });
        } catch (e) {
          if (e === overQuota) return { error: 'quota_exceeded' as const };
          throw e;
        }
      },
      purge(accountId: string, ids: string[]): { purged: number; purgeGen: number } {
        return sql.transaction(() => {
          // An empty purge is a password check (web host): it must not bump purge_gen,
          // which would make other devices detach their writing rows.
          if (ids.length === 0) {
            const g = one<{ purge_gen: number }>('SELECT purge_gen FROM account WHERE id = ?', [accountId])?.purge_gen ?? 0;
            return { purged: 0, purgeGen: g };
          }
          let purged = 0;
          let freed = 0;
          for (const id of ids) {
            const r = one<{ size: number }>('SELECT size FROM record WHERE account_id = ? AND id = ?', [accountId, id]);
            if (r) {
              run('DELETE FROM record WHERE account_id = ? AND id = ?', [accountId, id]);
              freed += r.size + ROW_OVERHEAD_BYTES;
              purged++;
            }
            run('DELETE FROM record_version WHERE account_id = ? AND record_id = ?', [accountId, id]);
          }
          run('UPDATE account SET purge_gen = purge_gen + 1, bytes_used = MAX(0, bytes_used - ?) WHERE id = ?', [freed, accountId]);
          recomputeHistoryBytes(accountId);
          const gen = one<{ purge_gen: number }>('SELECT purge_gen FROM account WHERE id = ?', [accountId])?.purge_gen ?? 0;
          return { purged, purgeGen: gen };
        });
      },
      count(accountId: string): number {
        return one<{ n: number }>('SELECT COUNT(*) AS n FROM record WHERE account_id = ?', [accountId])?.n ?? 0;
      },
      wipe(accountId: string): void {
        sql.transaction(() => {
          run('DELETE FROM record_version WHERE account_id = ?', [accountId]);
          run('DELETE FROM record WHERE account_id = ?', [accountId]);
          // next_seq is NOT reset: seqs stay strictly increasing for the account's lifetime.
          run('UPDATE account SET bytes_used = 0, history_bytes = 0 WHERE id = ?', [accountId]);
        });
      },
    },

    history: {
      page: historyPage,
      setFloor(accountId: string): void {
        run('UPDATE account SET history_floor_seq = next_seq WHERE id = ?', [accountId]);
      },
      clear(accountId: string): void {
        sql.transaction(() => {
          run('DELETE FROM record_version WHERE account_id = ?', [accountId]);
          run('UPDATE account SET history_bytes = 0 WHERE id = ?', [accountId]);
        });
      },
      exportPage(accountId: string, afterChangeSeq: number, limit: number, maxBytes: number) {
        const rows = all<VersionDb>(
          'SELECT * FROM record_version WHERE account_id = ? AND change_seq > ? ORDER BY change_seq LIMIT ?',
          [accountId, afterChangeSeq, limit + 1]);
        const out: HistoryExportRow[] = [];
        let used = 0;
        let i = 0;
        for (; i < rows.length && out.length < limit; i++) {
          const r = rows[i];
          if (out.length > 0 && used + r.size > maxBytes) break;
          used += r.size;
          out.push({ id: r.record_id, seq: r.seq, deleted: r.deleted === 1, blob: b64(r.blob), replacedAt: r.replaced_at,
            replacedBySeq: r.replaced_by_seq, changeSeq: r.change_seq });
        }
        return { rows: out, more: i < rows.length };
      },
    },

    emailTokens: {
      create(t: EmailTokenRow): void {
        run('INSERT INTO email_token (token_hash, account_id, purpose, email_hash, expires_at) VALUES (?, ?, ?, ?, ?)',
          [t.tokenHash, t.accountId, t.purpose, t.emailHash ?? null, t.expiresAt]);
      },
      deleteForAccount(accountId: string, purpose: 'verify' | 'reset'): void {
        run('DELETE FROM email_token WHERE account_id = ? AND purpose = ?', [accountId, purpose]);
      },
      consume(hash: Uint8Array, purpose: 'verify' | 'reset', now: number): EmailTokenRow | undefined {
        return sql.transaction(() => {
          const r = one<{ token_hash: Uint8Array; account_id: string; purpose: string; email_hash: Uint8Array | null;
            expires_at: number }>('SELECT * FROM email_token WHERE token_hash = ? AND purpose = ?', [hash, purpose]);
          if (!r) return undefined;
          run('DELETE FROM email_token WHERE token_hash = ? AND account_id = ?', [hash, r.account_id]);
          if (r.expires_at <= now) return undefined;
          return { tokenHash: bytes(r.token_hash), accountId: r.account_id, purpose, expiresAt: r.expires_at,
            emailHash: r.email_hash && bytes(r.email_hash) };
        });
      },
      pendingEmailHash(accountId: string): Uint8Array | undefined {
        const r = one<{ email_hash: Uint8Array | null }>(
          "SELECT email_hash FROM email_token WHERE account_id = ? AND purpose = 'verify' AND email_hash IS NOT NULL ORDER BY expires_at DESC LIMIT 1",
          [accountId]);
        return r?.email_hash ? bytes(r.email_hash) : undefined;
      },
      peek(hash: Uint8Array, purpose: 'verify' | 'reset', now: number): EmailTokenRow | undefined {
        const r = one<{ token_hash: Uint8Array; account_id: string; email_hash: Uint8Array | null; expires_at: number }>(
          'SELECT * FROM email_token WHERE token_hash = ? AND purpose = ?', [hash, purpose]);
        if (!r || r.expires_at <= now) return undefined;
        return { tokenHash: bytes(r.token_hash), accountId: r.account_id, purpose, expiresAt: r.expires_at,
          emailHash: r.email_hash && bytes(r.email_hash) };
      },
    },

    transaction<T>(fn: () => T): T {
      return sql.transaction(fn);
    },

    deleteSession(accountId: string, tokenHash: Uint8Array): void {
      run('DELETE FROM session WHERE account_id = ? AND token_hash = ?', [accountId, tokenHash]);
    },

    compact,

    keyStats(currentEscrowKeyId?: string | null): KeyStats {
      const byKeyId: Record<string, number> = {};
      for (const r of all<{ key_id: string; n: number }>('SELECT key_id, COUNT(*) AS n FROM account GROUP BY key_id')) {
        byKeyId[r.key_id] = r.n;
      }
      const t = one<{ n: number; rot: number | null; esc: number | null }>(
        'SELECT COUNT(*) AS n, SUM(rotate_recommended) AS rot, SUM(escrow_wrap IS NOT NULL) AS esc FROM account');
      const out: KeyStats = { accounts: t?.n ?? 0, byKeyId, rotateRecommended: t?.rot ?? 0, withEscrow: t?.esc ?? 0 };
      if (currentEscrowKeyId) {
        out.escrowCurrent = one<{ n: number }>('SELECT COUNT(*) AS n FROM account WHERE escrow_wrap IS NOT NULL AND escrow_key_id = ?',
          [currentEscrowKeyId])?.n ?? 0;
        out.escrowStale = out.withEscrow - out.escrowCurrent;
      }
      return out;
    },

    escrowWraps() {
      return all<{ id: string; escrow_wrap: string; escrow_key_id: string | null }>(
        'SELECT id, escrow_wrap, escrow_key_id FROM account WHERE escrow_wrap IS NOT NULL')
        .map((r) => ({ id: r.id, wrap: ring.unseal(r.escrow_wrap, 'escrow_wrap', r.id), keyId: r.escrow_key_id }));
    },

    reseal(next: KeyRing, newEscrow: Map<string, { wrap: string; keyId: string }>, opts: { compromise: boolean }): number {
      const n = sql.transaction(() => {
        const rows = all<AccountDb>('SELECT * FROM account');
        for (const r of rows) {
          const w = (v: string, f: 'wrapped_ak_password' | 'wrapped_ak_recovery' | 'wrapped_idk'): string =>
            next.seal(ring.unseal(v, f, r.id), f, r.id);
          let escrow: string | null = null;
          let escrowKeyId = r.escrow_key_id;
          if (r.escrow_wrap !== null) {
            const repl = newEscrow.get(r.id);
            if (repl) { escrow = next.seal(repl.wrap, 'escrow_wrap', r.id); escrowKeyId = repl.keyId; }
            else escrow = next.seal(ring.unseal(r.escrow_wrap, 'escrow_wrap', r.id), 'escrow_wrap', r.id);
          }
          run(`UPDATE account SET wrapped_ak_password = ?, wrapped_ak_recovery = ?, wrapped_idk = ?, escrow_wrap = ?,
               escrow_key_id = ?, key_id = ?, rotate_recommended = ? WHERE id = ?`,
          [w(r.wrapped_ak_password, 'wrapped_ak_password'), w(r.wrapped_ak_recovery, 'wrapped_ak_recovery'),
            w(r.wrapped_idk, 'wrapped_idk'), escrow, escrowKeyId, next.keyId,
            opts.compromise ? 1 : r.rotate_recommended, r.id]);
          for (const k of all<{ epoch: number; wrapped_data_key: string }>(
            'SELECT epoch, wrapped_data_key FROM keyset WHERE account_id = ?', [r.id])) {
            run('UPDATE keyset SET wrapped_data_key = ? WHERE account_id = ? AND epoch = ?',
              [next.seal(ring.unseal(k.wrapped_data_key, 'keyset', r.id, k.epoch), 'keyset', r.id, k.epoch), r.id, k.epoch]);
          }
        }
        return rows.length;
      });
      ring = next;
      compact();
      return n;
    },

    purgeExpired(now: number): PurgeResult {
      const res = sql.transaction((): PurgeResult => {
        const doomed = all<{ id: string }>(
          'SELECT id FROM account WHERE delete_after IS NOT NULL AND delete_after <= ?', [now]);
        for (const a of doomed) {
          deleteAccountData(a.id);
          run('DELETE FROM account WHERE id = ?', [a.id]);
        }
        const tokens = run('DELETE FROM email_token WHERE expires_at <= ?', [now]);
        const sessions = run('DELETE FROM session WHERE expires_at <= ?', [now]);
        // History retention: versions older than `days` go (days 0 = history off: all of them).
        const cutoff = now - history.days * 86_400_000;
        const affected = all<{ account_id: string }>(
          'SELECT DISTINCT account_id FROM record_version WHERE replaced_at <= ?', [history.days > 0 ? cutoff : now + 1]);
        let hist = 0;
        if (affected.length > 0) {
          hist = run('DELETE FROM record_version WHERE replaced_at <= ?', [history.days > 0 ? cutoff : now + 1]);
          for (const a of affected) recomputeHistoryBytes(a.account_id);
        }
        return { accounts: doomed.length, tokens, sessions, history: hist };
      });
      compact();
      return res;
    },
  };

  /** One-time VACUUM for a database that was created before auto_vacuum=INCREMENTAL (outside a transaction). */
  function ensureIncrementalVacuum(): void {
    const mode = one<{ auto_vacuum: number }>('PRAGMA auto_vacuum')?.auto_vacuum ?? 0;
    if (mode === 2) return;
    run('PRAGMA auto_vacuum = INCREMENTAL');
    run('VACUUM');
  }

  return store;
}

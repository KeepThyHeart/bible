/**
 * Server storage contract (contracts 0063 §11, 0235 design sections 2 and 14). All queries are scoped by
 * account_id. Fields are camelCase here; the store maps them to snake_case columns. Times are epoch ms.
 *
 * Wraps (`wrappedAk*`, `wrappedIdk`, keyset wraps, `escrowWrap`) are PLAIN wire strings at this interface: the
 * store seals them under the master key when it writes and unseals them when it reads (design section 14 C5).
 * `emailHash` / `usernameHash` are keyed lookup hashes and `authHash` / `recoveryAuthHash` are keyed verifiers,
 * all computed by the caller with the key ring; the store never sees an address or a username.
 */
import type { Sync } from '@bible/core';

type KdfParamsJson = Sync.KdfParamsJson;
export type KeysetWire = Sync.KeysetWire;
type WrappedKey = Sync.WrappedKey;

export interface AccountRow {
  id: Sync.AccountId;
  emailHash: Uint8Array | null;
  usernameHash: Uint8Array | null;
  emailVerified: boolean;
  /** Bumped whenever a verified address is set or changed (the client promotes `emailPending` on a higher value). */
  emailRev: number;
  /** 1 = Argon2id authKey + HMAC verifier (D21). */
  authV: number;
  /** Seal key id of the master key that sealed this row's wraps. */
  keyId: string;
  kdf: KdfParamsJson;
  authHash: Uint8Array;
  recoveryAuthHash: Uint8Array;
  wrappedAkPassword: WrappedKey;
  wrappedAkRecovery: WrappedKey;
  wrappedIdk: WrappedKey;
  /** Recoverable mode: the account key wrapped to the escrow key (plain wire form here). */
  escrowWrap: string | null;
  escrowKeyId: string | null;
  profileSealed: string | null;
  lastRecoveryAt: number | null;
  /** Set by a compromise-flagged master-key rotation (D23). */
  rotateRecommended: boolean;
  /** Bumped by every records/purge (section 14 A3). */
  purgeGen: number;
  currentEpoch: number;
  /** Next record seq to hand out (strictly increasing per account). */
  nextSeq: number;
  bytesUsed: number;
  /** Bytes of retained history (not part of bytesUsed). */
  historyBytes: number;
  /** Per-account override; null = the server default. */
  quotaBytes: number | null;
  createdAt: number;
  /** Unverified accounts / deletion grace: purged after this time; null = never. */
  deleteAfter: number | null;
}

/** What `accounts.create` takes; the counters and flags start at their defaults. */
export type NewAccount = Omit<AccountRow,
  'nextSeq' | 'bytesUsed' | 'historyBytes' | 'purgeGen' | 'keyId' | 'authV' | 'emailRev' | 'rotateRecommended'>;

export interface SessionRow {
  tokenHash: Uint8Array;
  accountId: Sync.AccountId;
  deviceId: Sync.DeviceId;
  /** 'recovery' sessions (from /recover or reset/restore) may only call `PUT keys {kind:'password'}`. */
  kind: 'normal' | 'recovery';
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  userAgent: string | null;
}

export interface DeviceRow {
  id: Sync.DeviceId;
  accountId: Sync.AccountId;
  nameSealed: string;
  createdAt: number;
}

export interface EmailTokenRow {
  tokenHash: Uint8Array;
  accountId: Sync.AccountId;
  purpose: 'verify' | 'reset';
  /** verify tokens: lookup hash of the address being verified. */
  emailHash?: Uint8Array | null;
  expiresAt: number;
}

/** A device with the activity of its sessions (`lastSeenAt` falls back to `createdAt` when it has none). */
export interface DeviceDetail extends DeviceRow {
  lastSeenAt: number;
  userAgent: string | null;
}

/** Bookkeeping charged per record row on top of its blob, so tiny records cannot be stored for free. */
export const ROW_OVERHEAD_BYTES = 128;
/** Default cap on rows per account (live and tombstones). */
export const DEFAULT_MAX_RECORDS = 1_000_000;

/** History settings (section 4); `bytes` defaults to the account's quota. */
export interface HistoryOptions { days: number; coalesceMs: number; maxVersions: number; bytes?: number }
export const DEFAULT_HISTORY: HistoryOptions = { days: 30, coalesceMs: 10 * 60 * 1000, maxVersions: 50 };

export interface HistoryPageQuery { kind: Sync.HistoryKind; record?: string; batch?: string; before?: number; limit: number }
export interface HistoryExportRow { id: string; seq: number; deleted: boolean; blob: string; replacedAt: number;
  replacedBySeq: number; changeSeq: number }

export interface SyncStore {
  migrate(): void;
  accounts: { create(a: NewAccount): void;
    byEmailHash(h: Uint8Array): AccountRow | undefined; byUsernameHash(h: Uint8Array): AccountRow | undefined;
    byId(id: string): AccountRow | undefined;
    update(id: string, patch: Partial<Omit<AccountRow, 'id' | 'keyId'>>): void; delete(id: string): void;
    /** Sets every stored escrow wrap to NULL (the operator turned Recoverable mode off); returns how many. */
    clearEscrowWraps(): number;
    /** Changes the account's id; the caller must have deleted every child row first and must rewrite the sealed wraps right after (they bind the id). */
    rekey(oldId: string, newId: string): void };
  sessions: { create(s: SessionRow): void; byTokenHash(h: Uint8Array): SessionRow | undefined; touch(h: Uint8Array, at: number): void;
    deleteForDevice(accountId: string, deviceId: string): void; deleteAllExcept(accountId: string, keepHash?: Uint8Array): void;
    /** Drop every recovery-kind session of the account. */
    deleteRecovery(accountId: string): void;
    /** Drop every normal-kind session of the account (a restore by email). */
    deleteNormal(accountId: string): void };
  devices: { upsert(d: DeviceRow): void; list(accountId: string): DeviceRow[];
    /** Like `list`, plus the latest session activity per device. */
    listDetailed(accountId: string): DeviceDetail[];
    /** Deletes the device and that device's sessions. */
    delete(accountId: string, id: string): void };
  keysets: { replaceAll(accountId: string, ks: KeysetWire[]): void; list(accountId: string): KeysetWire[] };
  records: { changes(accountId: string, since: number, limit: number): Sync.EncryptedRecordWire[];
    /**
     * Rows after `since` in seq order, at most `limit`, stopping once the blob bytes taken reach `maxBytes` (always
     * at least one row). `more` says rows remain. Blobs of rows not returned are never loaded.
     */
    changesPage(accountId: string, since: number, limit: number, maxBytes: number): { records: Sync.EncryptedRecordWire[]; more: boolean };
    /**
     * One transaction: seq check, quota check (each row costs its blob size + ROW_OVERHEAD_BYTES, tombstones
     * included), record-count cap (`maxRecords`), history (section 4), next_seq bump, bytes_used update.
     */
    push(accountId: string, recs: Sync.PushRecord[], quotaBytes: number, maxRecords?: number): Sync.PushResponse | { error: 'quota_exceeded' };
    /**
     * records/purge (section 13): deletes the rows and every history version of `ids`, recomputes the byte counters
     * and bumps purge_gen. Issues no seq and writes no tombstone.
     */
    purge(accountId: string, ids: string[]): { purged: number; purgeGen: number };
    count(accountId: string): number;
    /** Start over: deletes every record and every history version; next_seq is kept. */
    wipe(accountId: string): void };
  history: {
    /** One page of GET history (`maxBytes` is the page budget; always at least one item). */
    page(accountId: string, q: HistoryPageQuery, maxBytes: number): Sync.HistoryResponse;
    /** Deletes every history version of the account. */
    clear(accountId: string): void;
    /** Rotate with "also clear history": versions of rows written before now (seq below next_seq) are never kept again. */
    setFloor(accountId: string): void;
    /** Every retained version by ascending change_seq, for GET export. */
    exportPage(accountId: string, afterChangeSeq: number, limit: number, maxBytes: number): { rows: HistoryExportRow[]; more: boolean } };
  emailTokens: { create(t: EmailTokenRow): void;
    /** Drops the account's outstanding tokens of one purpose (a newly issued token replaces older ones). */
    deleteForAccount(accountId: string, purpose: 'verify' | 'reset'): void; consume(hash: Uint8Array, purpose: 'verify' | 'reset', now: number): EmailTokenRow | undefined;
    /** The address hash of the account's outstanding (even expired) verify token, if it carries one. */
    pendingEmailHash(accountId: string): Uint8Array | undefined;
    /** Like `consume` without deleting the token. */
    peek(hash: Uint8Array, purpose: 'verify' | 'reset', now: number): EmailTokenRow | undefined };
}

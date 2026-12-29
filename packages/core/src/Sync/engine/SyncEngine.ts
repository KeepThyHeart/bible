/**
 * Sync engine (contracts 0063 §8; task 0150 W3-A). Browser-safe: no Node imports, nothing runs at module load,
 * timers and the clock are injectable.
 *
 * One run (`syncNow`) = pull -> merge -> push:
 *
 * 0. Once per engine instance: the account check (0150 R1 H2/M4). sync_state keeps `account_id`, `idk_fp` (first 8
 *    bytes of HMAC-SHA256(recordIdKey, "fp"), hex) and `epoch_max`. A different account id or record-id key (another
 *    account, or "start over" on any device), or none stored while rows carry server state, runs
 *    `tracker.resetForNewAccount` in one transaction: every local record is re-uploaded under the new keys, derived ids
 *    are re-derived, cursor 0. The same account offering fewer key epochs than `epoch_max` is refused (status error
 *    'crypto'; the run stops before any request).
 * 1. Pull pages from `cursor` (sync_state). A page must have strictly increasing seqs above the cursor and `next` equal
 *    to its last seq (or the cursor when empty); anything else is a SyncResponseError (R1 L15). Each record is
 *    decrypted outside SQL; then the page is applied in ONE
 *    transaction under `tracker.applyRemote` (triggers off), each record in its own savepoint, together with the
 *    pending-children retry and the cursor update. Adapter hooks (`conflictCopy`, `afterApply`) and `onApplied` run
 *    after the commit.
 *    - Opaque (kept in sync_opaque, never deleted, never pushed, local rows untouched): unknown blob version or epoch,
 *      undecryptable (AuthError) or bad JSON, unknown record type, a codec version (`cv`) above ours, a payload the
 *      codec rejects (RecordDecodeError), or any unexpected error while applying that one record. Opaque records are
 *      retried once per engine instance (first run), so an app upgrade, an installed extension or a new key epoch
 *      picks them up. A tombstone for an opaque record removes it.
 *    - Tombstones (0150 R1 H1) are SEALED: the blob opens to `{ t, cv, h, dev, d: {}, del: true }`. Only such a blob
 *      deletes anything; a tombstone with no blob (or one that does not open, or whose sealed content is a live
 *      version) is kept opaque like any unreadable record, so a server cannot delete user data. A delete that cannot
 *      be applied now (the codec's remove throws) waits in sync_pending and is retried (R1 L4).
 *    - Already seen (seq <= the row's server_seq, e.g. our own push coming back): skipped.
 *    - Replay (a known record, live or deleted, whose incoming HLC (live or tombstone) is older than or equal to the
 *      version we hold): content ignored, only the seq is recorded as the new base (so our next push is not a conflict
 *      loop). A deleted record is therefore resurrected only by a version newer than its tombstone (R1 M3).
 *    - Clean local row (or no local row): apply remote (codec decode + upsert, or remove for a tombstone).
 *    - Dirty local row: `mergeOutcomeFor(type, local, remote, base, { recordId })`, where `local.h` is the HLC of the
 *      local change (see `localHlc`) and a remote tombstone is `{ d: {}, h: <its sealed HLC>, deleted: true }`. takeRemote applies
 *      remote; keepLocal records the remote seq/HLC as base and leaves the row dirty; merged writes `d` locally and
 *      leaves the row dirty on top of the remote base (pushed with an HLC above both); conflictCopy inserts `copy` as
 *      a new record of the same type (fresh random id, via `codec.upsert` + `tracker.touch`, or via the adapter's
 *      `conflictCopy` hook after commit) and resolves the winner as above.
 *    - Children whose parents have not arrived (or whose Bible module is not installed) wait in sync_pending and are
 *      retried after every page.
 * 2. Push: `adapter.collect()`, then derived record ids are assigned to natural-key rows (deriveRecordId with
 *    `unlocked.recordIdKey`, before pulling too, so two devices creating the same natural key meet on one id), then
 *    dirty rows are encoded, sealed and pushed in batches bounded by LIMITS (500 records, 8 MiB body). Accepted ->
 *    `markSynced(..., { expectRev })`: a row edited while its push was in flight stays dirty and is pushed by the next
 *    run with the new base. Conflicts are handled exactly like pulled records and retried, at most 3 more times per
 *    record and run. A 413 (too_large / quota_exceeded) splits the batch until the failing record is alone; that record
 *    is marked failed for this engine instance (until it changes again) and the others continue.
 * 3. Status: 'syncing' while running; then 'idle' (+ lastSyncedAt), 'error' (+ error), 'offline' (network failure;
 *    pending counts kept), or 'locked' (401; the engine then refuses to run until a new one is built). 403
 *    email_unverified stops pushing for the run with that error code.
 *
 * Nonce budget: once `cipher.sealsThisEpoch` reaches 2^30 the engine stops sealing live records (tombstones, which are
 * tiny and rare, are still sealed and go out), sets status error `crypto` and calls `onNeedNewEpoch` once; the host
 * rotates the data key (new epoch) and calls `reencryptAll()` (or builds a new engine with the new cipher). The
 * counter is per cipher instance (per session), not persisted: the real bound is the global one for random 96-bit
 * GCM nonces (stay far below ~2^32 seals per key), which this per-session limit keeps in practice (R1 L6).
 *
 * Where the tracker API has no operation for it, the engine writes the tracker's own `sync_record` table directly:
 * forgetting a record the server no longer has, taking over a derived id held by an old tombstone, and marking every
 * synced record dirty for `reencryptAll`. Nothing here logs; errors put in the status never contain record content.
 *
 * Foreign keys resolve through `CodecContext.localKeyFor(id, expectedKind)`: a reference to a record of another kind
 * is a RecordDecodeError (the record is kept opaque), never a link to the wrong table (R1 L5).
 *
 * 0235 additions (design 0235 sections 5, 13 and 14; section 14 overrides):
 *
 * - Run order: account check -> first-sync backup -> derived ids -> opaque retry -> pull -> push of the settings
 *   record -> purge-generation check -> purge pass (when due) -> push.
 * - Change batches (D11): before every push round `tracker.assignBatches(2 s gap, 10 s span)` persists a 16-hex batch on
 *   every dirty row without one (rows edited while writing is held back are skipped). The batch is sealed as `b` (dropped
 *   if that makes the record too large) and sent as `PushRecord.batch`. SYSTEM_BATCH marks enrolment, a new account,
 *   detach and turn-on uploads.
 * - Reseal (D11b, 14 B3): `reencryptAll` sets `reseal = 1` (dirty, rev + 1); such a push carries `reseal: true`, no
 *   batch and no `b`. Any change, merge or rebase clears the flag.
 * - Restore / undo (`restoreVersions`, D12, 14 B6/B7): serialised with runs (`exclusively`). Live versions are written
 *   through the apply path in one applyRemote transaction, parents first; the tracker row gets `server_seq = max(row,
 *   current.seq)`, `hlc = max(row, current.h)`, dirty, the batch, `base_json` kept, so the push is based on the
 *   server's current version and never taken for a replay. A stale tombstone of another record on the new local key
 *   moves to its own synthetic key. Deletes are ordinary triggered local deletes (FK cascades tracked); every row that
 *   became a dirty tombstone is stamped with the batch; no local row = a synthetic tombstone row. Then afterApply /
 *   onApplied and a debounced push.
 * - Mass-delete brake (section 5, 14 B1): a delete counts only as a root (none of its parents, from `parentIds` on its
 *   `base_json`, is tombstoned); the brake trips above 25 roots, or at >= 5 roots and > 10 % of a kind. The held set is
 *   the roots plus their descendants. Send: everything else is pushed; `confirmDeletes('send')` lets the next run
 *   through, `keepDeleted()` rebuilds the held rows from `base_json` (clean). Receive: counted after decrypting a page,
 *   cumulative per run; tripped = `onBackup('large-change')`, status paused, the run stops before the page's
 *   transaction (cursor unchanged); `confirmDeletes('receive')` applies them next run, `keepMine()` applies the page
 *   but keeps the held rows live and dirty on top of the tombstone (pushed back). `allowBatch(batch)` exempts a batch
 *   from the send brake (a confirmed undo / restore). Purge passes never count (they delete nothing locally).
 * - Backups: `onBackup('first-sync')` before the first pull until it succeeds (sync_state.first_backup_done); a failure
 *   is `SyncStatus.warning` and never blocks.
 * - "Sync my writing" (section 13, 14 A1-A9): rows are categorised (`sync_record.cat`, from `codec.category` /
 *   `categoryOf`; the adapter kind 'bn.file' is writing). The engine-owned `acct.settings` record (natural id
 *   deriveRecordId(idk, 'acct.settings', 'v1'), d = { syncWriting, purgeGen }, LWW by HLC, kept in sync_state, handled
 *   in `applyOne` before any codec lookup) decides; without one `syncWritingDefault` (false) applies. While off,
 *   sync_state.writing_off = '1' makes the tracker leave writing rows out of dirty()/pendingCount() (they are
 *   `SyncStatus.localOnly`); pulls still apply everything. Off resolved (our own off accepted, or a remote off applied)
 *   and writing rows with a server seq (or writing records in sync_pending): purge pass, `transport.purge` in batches
 *   of 500 (the user's `currentAuthKey` with the first pass after `setSyncWriting(false)`), then detach: `server_seq =
 *   NULL`, dirty, rev + 1, batch SYSTEM, `base_json` and `hlc` kept, so a later re-upload merges without conflict
 *   copies. Writing tombstones made while off stay local (a delete forgets a row only with no seq and no HLC) and go
 *   out on turn-on as new tombstones. A purge generation (pull or settings) above the stored one: while on, every
 *   writing row is detached and re-uploads; while off, the purge pass handles them. `resetForNewAccount` keeps the
 *   settings (purgeGen 0, dirty); `reencryptAll` re-seals it.
 */
import type { ISql } from '../../Data/Core/ISql';
import type { Row } from '../../Backup/Registry';
import { b64urlEncode, defaultRandom, hexEncode, utf8Encode, type RandomSource } from '../../Crypto';
import { LIMITS, SYSTEM_BATCH, type ApiErrorCode, type PushRecord } from '../api';
import type { ChangeTracker } from '../tracking/ChangeTracker';
import { compareHlc, parseHlc, type HlcClock } from '../tracking/Hlc';
import type { CodecContext, CodecRegistry, ModuleRefResolver, RecordCategory, RecordCodec } from '../codecs/RecordCodec';
import { RecordDecodeError } from '../codecs/errors';
import { RecordTooLargeError, type RecordCipher } from '../crypto/RecordCipher';
import { hmacSha256 } from '../crypto/hmac';
import { deriveRecordId, maxEpoch, type UnlockedAccount } from '../crypto/keys';
import { mergeOutcomeFor, type ExtDbMerge, type Version } from '../merge/MergePolicy';
import type { DeviceId, EncryptedRecord, HlcString, RecordId, RecordPlaintext } from '../types';
import { SyncHttpError, SyncNetworkError, SyncResponseError, type ISyncTransport } from './ISyncTransport';
import type { SyncStatus, SyncStatusStore } from './SyncStatus';

/** Local key prefix of a tombstone with no local row (backup restore, Backup/syncIds.ts). U+001F never occurs in a real key. */
const SYNTHETIC_KEY_PREFIX = '\u001fr:';
const syntheticKey = (id: RecordId): string => SYNTHETIC_KEY_PREFIX + id;

/** 0235 section 13: the engine-owned account settings record (natural id deriveRecordId(idk, 'acct.settings', 'v1')). */
export const SETTINGS_TYPE = 'acct.settings';
/** The desktop `.bn` file adapter kind: notes as files, always "writing" (section 13). */
export const BN_FILE_KIND = 'bn.file';
/** 0235 D11: batch assignment (a row within 2 s of the previous one joins its batch; a batch spans at most 10 s). */
export const BATCH_GAP_MS = 2000;
export const BATCH_SPAN_MS = 10_000;
/** 0235 section 5: the mass-delete brake trips above 25 counted deletes, or at >= 5 and > 10 % of a kind's rows. */
export const BRAKE_LIMITS = { maxDeletes: 25, minDeletes: 5, fraction: 0.1 } as const;
/** Ids per POST records/purge. */
export const PURGE_BATCH = LIMITS.maxPushRecords;

/** The `d` of the acct.settings record. */
export interface AccountSettings { syncWriting: boolean; purgeGen: number }

/** One version to write back (HistoryClient restore / undo). `pt` null = delete. `current` = the server's live version. */
export interface RestoreItem { id: RecordId; type: string; pt: RecordPlaintext | null; current: { seq: number; h: HlcString } }
export type RestoreSkipReason = 'missing-parent' | 'unknown-type' | 'failed' | 'sync-writing-off';
export interface RestoreReport {
  restored: RecordId[];
  deleted: RecordId[];
  skipped: Array<{ id: RecordId; reason: RestoreSkipReason }>;
}
/** `keepDeleted()`: rows rebuilt from their last synced version, and rows that could not be (no base, or a missing parent). */
export interface KeepDeletedReport { restored: number; notRestored: Array<{ kind: string; localKey: string }> }
export type BackupReason = 'first-sync' | 'large-change';

export interface SyncTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ChangedRow { kind: string; localKey: string; deleted: boolean }

export interface SyncEngineOptions {
  sql: ISql; tracker: ChangeTracker; codecs: CodecRegistry; cipher: RecordCipher; transport: ISyncTransport;
  unlocked: UnlockedAccount; hlc: HlcClock; status: SyncStatusStore; modules: ModuleRefResolver;
  /** Extra sources that are not rows of `sql` (desktop .bn files, extension DBs). */
  adapters?: SyncAdapter[];
  now?: () => number; pageSize?: number;           // default 500
  /** Record ids for new records (default: crypto random). Tests pass a seeded source. */
  random?: RandomSource;
  /** Debounce timers for `notifyLocalChange` (default: the global setTimeout / clearTimeout, looked up lazily). */
  timers?: SyncTimers;
  /** Default 5000. */
  debounceMs?: number;
  /** Called once when the seal counter reaches 2^30 under the current epoch: rotate the data key, then `reencryptAll()`. */
  onNeedNewEpoch?: () => void;
  /** Called after each committed batch of remote changes (UI refresh). Never throws into the engine. */
  onApplied?: (changed: ChangedRow[]) => void;
  /** Lower the push limits (tests); values above LIMITS are clamped to LIMITS. */
  pushLimits?: { maxRecords?: number; maxBodyBytes?: number };
  /**
   * 0235 section 5: automatic backup, awaited before the first pull (until one succeeds) and when the receive brake
   * trips. A failure sets `SyncStatus.warning` and never blocks sync.
   */
  onBackup?: (reason: BackupReason) => Promise<void>;
  /** 0235 section 13: "Sync my writing" while the account has no acct.settings record. Default false. */
  syncWritingDefault?: boolean;
  /** Brake thresholds (tests); `false` turns the brake off. Default BRAKE_LIMITS. */
  brake?: Partial<typeof BRAKE_LIMITS> | false;
}
export interface SyncAdapter {
  kind: string;                                    // e.g. 'bn.file', 'ext.db:<ext>/<db>/<table>'
  codec: RecordCodec;
  /** Called before each push to let the adapter mark its own dirty rows (e.g. scan .bn mtimes). */
  collect?(): Promise<void>;
  /** Called after applyRemote committed, outside the SQL transaction (file writes, extension events). */
  afterApply?(changed: Array<{ kind: string; localKey: string; deleted: boolean }>): Promise<void>;
  /** Save a conflict's losing side as a new item (after commit); returns its local key. Without it the engine uses codec.upsert. */
  conflictCopy?(localKey: string, copy: Record<string, unknown>): string;
  /** `ext.db` tables: the declared merge mode (default 'lww'). */
  merge?: ExtDbMerge;
}
/** `conflicts` counts merges (a dirty local row met a changed server version); `opaque` counts records kept opaque this run. */
export interface SyncResult { pulled: number; pushed: number; conflicts: number; conflictCopies: number; opaque: number }
export interface SyncScheduler { every(ms: number, fn: () => void): () => void; onOnline(fn: () => void): () => void }

export const SYNC_INTERVAL_MS = 5 * 60 * 1000;
export const DEBOUNCE_MS = 5000;
export const MAX_CONFLICT_RETRIES = 3;
/** Seals per data-key epoch before the engine asks for a new epoch (random 96-bit nonces). */
export const SEAL_LIMIT = 2 ** 30;

// --- internals -------------------------------------------------------------------------------------------------

interface SyncRow {
  table_name: string; local_key: string; record_id: string | null; changed_ms: number; rev: number; hlc: string | null;
  server_seq: number | null; dirty: number; deleted: number; base_json: string | null;
  batch: string | null; reseal: number; cat: string | null;
}

/** A decrypted incoming version: live content, or a sealed tombstone (`pt.del === true`, `pt.d` = {}). */
type Incoming = { kind: 'live' | 'tombstone'; pt: RecordPlaintext };
const incomingOf = (pt: RecordPlaintext): Incoming => ({ kind: pt.del === true ? 'tombstone' : 'live', pt });

/** The same account offered fewer key epochs than this DB has already seen (rollback to an old key). */
class EpochRollbackError extends Error {
  constructor() { super('Key epoch rollback'); this.name = 'EpochRollbackError'; }
}

/** A natural-key parent has no record id yet (it is derived asynchronously before pull and push). */
class NeedParentIdError extends Error {
  constructor() { super('Parent record id not derived yet'); this.name = 'NeedParentIdError'; }
}

/** Effects of applying one record, merged into the run only when its savepoint commits. */
interface Effects {
  changed: ChangedRow[];
  copies: Array<{ adapter: SyncAdapter; localKey: string; copy: Record<string, unknown> }>;
  conflicts: number; conflictCopies: number; applied: number; opaque: number;
  /** Rows to leave out of this run's push (waiting for a parent, or unmergeable). */
  defer: string[];
}
const noEffects = (): Effects => ({ changed: [], copies: [], conflicts: 0, conflictCopies: 0, applied: 0, opaque: 0, defer: [] });

interface Run {
  signal: AbortSignal;
  result: SyncResult;
  changed: ChangedRow[];
  copies: Effects['copies'];
  defer: Set<string>;
  error?: SyncStatus['error'];
  warning?: SyncStatus['warning'];
  paused?: SyncStatus['paused'];
  /** Brake overrides for this run (confirmDeletes / keepMine). */
  sendOk?: boolean;
  recvMode?: 'confirm' | 'keepMine';
  /** Receive brake, cumulative per run: counted root deletes, and every tombstoned id seen. */
  recv: { count: number; byKind: Record<string, number>; ids: Set<RecordId> };
}

/** The receive brake tripped: the run stops before the page's transaction (the cursor does not move). */
class BrakeStop extends Error {
  constructor() { super('Sync paused by the delete brake'); this.name = 'BrakeStop'; }
}

const US = '\u001f';
const keyOf = (kind: string, localKey: string): string => kind + US + localKey;
const MAX_HLC_MS = 0xffffffffffff;

function formatHlc(ms: number, counter: number, dev: DeviceId): HlcString {
  if (counter > 0xffff) { ms += 1; counter = 0; }
  ms = Math.min(Math.max(0, Math.floor(ms)), MAX_HLC_MS);
  return `${ms.toString(16).padStart(12, '0')}:${counter.toString(16).padStart(4, '0')}:${dev}`;
}
function tryParseHlc(h: string | null): { ms: number; counter: number } | null {
  if (!h) return null;
  try { return parseHlc(h); } catch { return null; }
}
const maxHlc = (a: HlcString, b: HlcString): HlcString => (compareHlc(a, b) >= 0 ? a : b);

class AbortRun extends Error {
  constructor() { super('Sync aborted'); this.name = 'AbortError'; }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export class SyncEngine {
  private readonly sql: ISql;
  private readonly tracker: ChangeTracker;
  private readonly kinds = new Map<string, { codec: RecordCodec; adapter?: SyncAdapter }>();
  private readonly types = new Map<string, Array<{ codec: RecordCodec; kind: string }>>();
  private readonly random: RandomSource;
  private readonly now: () => number;
  private readonly dev: DeviceId;
  private readonly pageSize: number;
  private readonly maxPushRecords: number;
  private readonly maxPushBytes: number;
  private readonly ctx: CodecContext;

  private running: Promise<SyncResult> | null = null;
  private again = false;
  private debounceHandle: unknown = undefined;
  private unsubs: Array<() => void> = [];
  private stopController: AbortController | null = null;
  private locked = false;
  /** True after `stop()` until the next `start()`: a late `syncNow()` / `reencryptAll()` must not begin a new run. */
  private stopped = false;
  private opaqueRetried = false;
  private identityChecked = false;
  private epochWarned = false;
  /** Rows that failed for good this session (too large, over quota, unmergeable): key -> rev when it failed. */
  private readonly failed = new Map<string, number>();
  /** The subset of `failed` that failed for size (D9: shown to the user): key -> rev and the limit it exceeded. */
  private readonly tooLarge = new Map<string, { rev: number; limit: number }>();
  /** Rows that do not encode (not syncable) and were never on the server: key -> rev. */
  private readonly unsyncable = new Map<string, number>();
  /** Record id of the acct.settings record (derived once per engine). */
  private settingsId: RecordId | null = null;
  /** `currentAuthKey` for the purge pass of a user-initiated turn-off (dropped after the pass). */
  private purgeAuthKey: string | undefined;
  /** Batches let past the send brake (`allowBatch`, HistoryClient undo / restore after the user confirmed). */
  private readonly allowedBatches = new Set<string>();
  /** Brake overrides taken by the next run. */
  private next: { sendOk?: boolean; recvMode?: 'confirm' | 'keepMine' } = {};
  /** The send brake's held set of the last run (keys, parents first), for `keepDeleted`. */
  private sendBraked: string[] = [];
  /** 0235 review 1 #5: the receive brake is tripped and unanswered; the large-change backup was already taken for it. */
  private recvPaused = false;
  private recvBackedUp = false;
  /** Highest purge generation seen in this run's pull (and settings records), handled after the pull. */
  private genSeen: number | undefined;
  /** Held by restoreVersions / keepDeleted / setSyncWriting: runs wait for it. */
  private exclusive: Promise<void> | null = null;

  constructor(private readonly o: SyncEngineOptions) {
    this.sql = o.sql;
    this.tracker = o.tracker;
    this.random = o.random ?? defaultRandom;
    this.now = o.now ?? (() => Date.now());
    this.dev = parseHlc(o.hlc.last).deviceId;
    this.pageSize = Math.max(1, Math.min(o.pageSize ?? 500, LIMITS.maxPullLimit));
    this.maxPushRecords = Math.max(1, Math.min(o.pushLimits?.maxRecords ?? LIMITS.maxPushRecords, LIMITS.maxPushRecords));
    this.maxPushBytes = Math.max(1024, Math.min(o.pushLimits?.maxBodyBytes ?? LIMITS.maxPushBodyBytes, LIMITS.maxPushBodyBytes));
    for (const codec of o.codecs.all()) this.register(codec.kind, codec);
    for (const a of o.adapters ?? []) this.register(a.kind, a.codec, a);
    this.ctx = this.makeContext();
  }

  private register(kind: string, codec: RecordCodec, adapter?: SyncAdapter): void {
    this.kinds.set(kind, { codec, adapter });
    const list = this.types.get(codec.type) ?? [];
    list.push({ codec, kind });
    this.types.set(codec.type, list);
  }

  // --- public API ----------------------------------------------------------------------------------------------

  /** pull -> merge -> push; retries conflicts up to 3 times; single-flight (concurrent calls share one run). */
  syncNow(signal?: AbortSignal): Promise<SyncResult> {
    if (this.stopped) return Promise.resolve(emptyResult());
    if (this.running) return this.running;
    if (this.exclusive) return this.exclusive.then(() => this.syncNow(signal));
    const p = this.run(signal).finally(() => {
      this.running = null;
      if (this.again) {
        this.again = false;
        void this.autoSync();
      }
    });
    this.running = p;
    return p;
  }

  /** An automatic run (timer, online, debounce, rerun): idle while a tripped receive brake waits for the user. */
  private autoSync(): Promise<SyncResult> {
    if (this.recvPaused) return Promise.resolve(emptyResult());
    return this.syncNow();
  }

  /** Called after a local edit; debounced 5 s. */
  notifyLocalChange(): void {
    this.refreshCounts();
    const t = this.timers();
    if (this.debounceHandle !== undefined) t.clearTimeout(this.debounceHandle);
    this.debounceHandle = t.setTimeout(() => {
      this.debounceHandle = undefined;
      if (this.running) this.again = true;
      else void this.autoSync();
    }, this.o.debounceMs ?? DEBOUNCE_MS);
  }

  /** Start/stop the 5 min timer + online/visibility hooks supplied by the host. Starting also syncs once. */
  start(scheduler: SyncScheduler): void {
    this.stop();
    this.stopped = false;
    const kick = (): void => { void this.autoSync(); };
    this.unsubs = [scheduler.every(SYNC_INTERVAL_MS, kick), scheduler.onOnline(kick)];
    kick();
  }

  stop(): void {
    this.stopped = true;
    for (const u of this.unsubs) {
      try { u(); } catch { /* host callback */ }
    }
    this.unsubs = [];
    if (this.debounceHandle !== undefined) this.timers().clearTimeout(this.debounceHandle);
    this.debounceHandle = undefined;
    this.again = false;
    this.stopController?.abort();
  }

  /**
   * After a key rotation (new data-key epoch in `unlocked` / the cipher): mark every synced live record dirty, so the
   * next push re-seals it under the current epoch, and sync. Content and HLC order are unchanged (a re-sealed record
   * carries an HLC just above its previous one). Opaque records are left untouched.
   */
  async reencryptAll(signal?: AbortSignal): Promise<SyncResult> {
    if (this.stopped) return emptyResult();
    if (this.running) await this.running;
    if (this.stopped) return emptyResult(); // signed out while the previous run finished: the keys are gone
    this.epochWarned = false;
    // D11b / 14 B3: a reseal push (no history version, no new batch); any later change clears the flag.
    this.sql.execute(
      'UPDATE sync_record SET dirty = 1, rev = rev + 1, reseal = 1 WHERE dirty = 0 AND deleted = 0 AND server_seq IS NOT NULL');
    const st = this.tracker.state;
    if (st.get('settings_json') !== undefined && st.get('settings_seq') !== undefined && st.get('settings_dirty') !== '1') {
      st.set('settings_dirty', '2'); // re-seal the settings record too (A8)
    }
    this.failed.clear();
    this.tooLarge.clear();
    return this.syncNow(signal);
  }

  // --- 0235: "Sync my writing" (section 13 + 14 A1-A9) ---------------------------------------------------------

  /** The account's "Sync my writing" setting (the acct.settings record), or `syncWritingDefault` without one. */
  getSyncWriting(): boolean {
    try {
      const s = this.readSettings();
      if (s) return s.syncWriting;
    } catch { /* tracker gone */ }
    return this.o.syncWritingDefault ?? false;
  }

  /**
   * Write the acct.settings record (LWW by HLC) and sync. Turning on stamps every held-back writing row SYSTEM (A6), so
   * they upload as the "Initial upload" batch. Turning off: once the server accepted the record, the run's purge pass
   * removes every writing record this device knows from the server (`records/purge`, no tombstones) and detaches the
   * local rows (they stay, local-only). `currentAuthKey` (the user typed the password) goes with that first pass.
   */
  async setSyncWriting(on: boolean, opts: { currentAuthKey?: string } = {}): Promise<SyncResult> {
    await this.exclusively(async () => {
      const st = this.tracker.state;
      const was = this.getSyncWriting();
      const purgeGen = Number(st.get('purge_gen') ?? '0') || 0;
      this.sql.transaction(() => {
        st.set('settings_json', JSON.stringify({ syncWriting: on, purgeGen } satisfies AccountSettings));
        st.set('settings_hlc', this.o.hlc.tick(this.now()));
        st.set('settings_dirty', '1');
      });
      this.syncWritingFlag();
      if (on && !was) this.turnedOn();
      this.purgeAuthKey = on ? undefined : opts.currentAuthKey;
    });
    this.refreshCounts();
    return this.syncNow();
  }

  /** The category of a record payload (HistoryClient: skip writing types while the setting is off). */
  recordCategory(t: string, d: Record<string, unknown>): RecordCategory {
    const found = this.codecForPlaintext({ t, cv: 1, h: '', dev: this.dev, d });
    return found ? this.categoryOfPayload(found.kind, found.codec, d) : 'general';
  }

  private readSettings(): AccountSettings | null {
    const raw = this.tracker.state.get('settings_json');
    if (raw === undefined) return null;
    try { return parseSettings(JSON.parse(raw)); } catch { return null; }
  }

  /** Mirror the effective setting into sync_state.writing_off, which the tracker's dirty()/pendingCount() read. */
  private syncWritingFlag(): void {
    const want = this.getSyncWriting() ? '0' : '1';
    if (this.tracker.state.get('writing_off') !== want) this.tracker.state.set('writing_off', want);
  }

  /** Off -> on: the held-back writing rows go out as SYSTEM (A6). */
  private turnedOn(): void {
    this.categorise();
    this.tracker.stampWriting(SYSTEM_BATCH);
  }

  /** Fill sync_record.cat where NULL (A1): live rows by `codec.category`, tombstones by `categoryOf(base_json)`. */
  private categorise(): void {
    this.tracker.categorise(({ kind, localKey, deleted, baseJson }) => {
      const e = this.kinds.get(kind);
      if (!e) return 'g';
      if (!deleted && e.codec.category) {
        try { return e.codec.category(localKey, this.ctx) === 'writing' ? 'w' : 'g'; } catch { return 'g'; }
      }
      let d: Record<string, unknown> = {};
      if (baseJson) {
        try { const b: unknown = JSON.parse(baseJson); if (isPlainObject(b)) d = b; } catch { /* {} */ }
      }
      return this.categoryOfPayload(kind, e.codec, d) === 'writing' ? 'w' : 'g';
    });
  }

  private categoryOfPayload(kind: string, codec: RecordCodec, d: Record<string, unknown>): RecordCategory {
    if (codec.categoryOf) {
      try { return codec.categoryOf(d); } catch { return 'general'; }
    }
    return kind === BN_FILE_KIND ? 'writing' : 'general';
  }

  private seeGen(gen: unknown): void {
    if (typeof gen !== 'number' || !Number.isSafeInteger(gen) || gen < 0) return;
    if (this.genSeen === undefined || gen > this.genSeen) this.genSeen = gen;
  }

  /**
   * A purge generation (pull or settings) above the stored one (A3), checked after the pull resolved the setting: while
   * the setting is on, detach every writing row (it re-uploads as new; this self-heals a missed off -> on cycle or a
   * purge by a stolen session); while off, the purge pass of this run purges and detaches them (so a row only this
   * device pushed is never detached without being purged). Stored either way.
   */
  private notePurgeGen(): void {
    const gen = this.genSeen;
    this.genSeen = undefined;
    if (gen === undefined) return;
    const st = this.tracker.state;
    const stored = Number(st.get('purge_gen') ?? '0') || 0;
    if (gen <= stored) return;
    this.sql.transaction(() => {
      if (this.getSyncWriting()) {
        this.categorise();
        this.tracker.detachWriting();
      }
      st.set('purge_gen', String(gen));
    });
  }

  /** The acct.settings record from the server (inside the page's transaction): LWW by HLC; a tombstone changes nothing. */
  private applySettings(id: RecordId, seq: number, inc: Incoming, fx: Effects, opaqueSource: EncryptedRecord | null): void {
    const pt = inc.pt;
    const settings = inc.kind === 'live' ? parseSettings(pt.d) : null;
    if (id !== this.settingsId || typeof pt.h !== 'string' || tryParseHlc(pt.h) === null
      || (inc.kind === 'live' && (settings === null || !Number.isInteger(pt.cv) || pt.cv > 1))) {
      this.keepOpaque(opaqueSource ?? { id, seq, blob: null }, fx);
      return;
    }
    const st = this.tracker.state;
    const curSeq = st.get('settings_seq');
    if (curSeq !== undefined && seq <= Number(curSeq)) return;
    this.tracker.opaque.remove(id);
    this.tracker.pending.remove(id);
    if (inc.kind === 'tombstone' || settings === null) { st.set('settings_seq', String(seq)); return; }
    this.receiveHlc(pt.h);
    const localH = st.get('settings_hlc');
    const local = this.readSettings();
    const cmp = local && localH && tryParseHlc(localH) ? compareHlc(pt.h, localH) : 1;
    if (cmp > 0) {
      st.set('settings_json', JSON.stringify(settings));
      st.set('settings_hlc', pt.h);
      st.set('settings_dirty', '0');
      fx.applied++;
    } else if (cmp < 0) {
      st.set('settings_dirty', '1');   // ours is newer: push it over this version
    }
    st.set('settings_seq', String(seq));
    this.syncWritingFlag();
    this.seeGen(settings.purgeGen);
  }

  /** Push a dirty acct.settings record first (rule 2.1), retrying conflicts like any record. */
  private async pushSettings(run: Run): Promise<void> {
    const st = this.tracker.state;
    for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
      this.check(run);
      const flag = st.get('settings_dirty');
      if (flag !== '1' && flag !== '2') return;
      const settings = this.readSettings();
      const id = this.settingsId;
      if (!settings || !id) return;
      let h = st.get('settings_hlc');
      if (!h || tryParseHlc(h) === null) { h = this.o.hlc.tick(this.now()); st.set('settings_hlc', h); }
      const reseal = flag === '2';
      let blob: Uint8Array;
      try {
        blob = await this.o.cipher.seal(id, {
          t: SETTINGS_TYPE, cv: 1, h, dev: this.dev, d: { ...settings }, ...(reseal ? {} : { b: SYSTEM_BATCH }),
        });
      } catch {
        run.error = { code: 'crypto', message: 'A change could not be encrypted' };
        return;
      }
      const seqText = st.get('settings_seq');
      const rec: PushRecord = { id, baseSeq: seqText === undefined ? null : Number(seqText), deleted: false, blob: b64urlEncode(blob) };
      if (reseal) rec.reseal = true; else rec.batch = SYSTEM_BATCH;
      let res: Awaited<ReturnType<ISyncTransport['push']>>;
      try {
        res = await this.o.transport.push([rec], run.signal);
      } catch (e) {
        if (e instanceof SyncHttpError && e.status === 403 && e.body?.error === 'email_unverified') {
          run.error = { code: 'email_unverified', message: 'Verify your email address to upload changes' };
          return;
        }
        throw e;
      }
      const ok = res.accepted.find((a) => a.id === id);
      if (ok) {
        this.sql.transaction(() => {
          st.set('settings_seq', String(ok.seq));
          if (st.get('settings_dirty') === flag && st.get('settings_hlc') === h) st.set('settings_dirty', '0');
        });
        this.receiveHlc(h);
        return;
      }
      const c = res.conflicts.find((x) => x.id === id);
      if (!c) return;
      if (c.current.seq === 0 && c.current.deleted && c.current.blob === null) {
        this.delState('settings_seq');     // the server has no such row: send it as new
        continue;
      }
      await this.applyRecords(run, [c.current], undefined);
    }
  }

  /** A5: only once the setting is resolved as off (our own off accepted, or a remote off applied) and there is work. */
  private purgeDue(): boolean {
    if (this.getSyncWriting()) return false;
    const st = this.tracker.state;
    if (!this.readSettings() || st.get('settings_dirty') === '1' || st.get('settings_seq') === undefined) return false;
    this.categorise();
    return this.tracker.writingRecordIds().length > 0 || this.pendingWritingIds().length > 0;
  }

  /** Rule 2.2-2.4: purge the writing records this device knows from the server, then detach them locally (A2). */
  private async purgePass(run: Run): Promise<void> {
    const transport = this.o.transport;
    if (!transport.purge) {
      run.error = { code: 'internal', message: 'The sync server cannot remove records' };
      return;
    }
    const pending = new Set(this.pendingWritingIds());
    const ids = [...new Set([...this.tracker.writingRecordIds(), ...pending])];
    const st = this.tracker.state;
    for (let i = 0; i < ids.length; i += PURGE_BATCH) {
      this.check(run);
      const chunk = ids.slice(i, i + PURGE_BATCH);
      let res: Awaited<ReturnType<NonNullable<typeof transport.purge>>>;
      try {
        res = await transport.purge(chunk, { currentAuthKey: this.purgeAuthKey, signal: run.signal });
      } catch (e) {
        // 0235 review 1 #2: a rejected password is dropped at once, never retried by later runs, and surfaced with a fixed message.
        if (this.purgeAuthKey !== undefined && e instanceof SyncHttpError
          && e.status === 403) {
          this.purgeAuthKey = undefined;
          run.error = { code: 'forbidden', message: 'The password was not accepted. Your writing is still on the server and will be removed on the next sync' };
          return;
        }
        throw e;
      }
      this.sql.transaction(() => {
        this.tracker.detachWriting(chunk);
        for (const id of chunk) if (pending.has(id)) this.tracker.pending.remove(id);
        const stored = Number(st.get('purge_gen') ?? '0') || 0;
        if (Number.isSafeInteger(res.purgeGen) && res.purgeGen > stored) st.set('purge_gen', String(res.purgeGen));
      });
    }
    this.purgeAuthKey = undefined;
  }

  /** Writing records waiting in sync_pending (a remote record whose parent has not arrived). */
  private pendingWritingIds(): RecordId[] {
    const out: RecordId[] = [];
    for (const p of this.tracker.pending.all()) {
      const found = this.codecForPlaintext(p.pt);
      if (found && isPlainObject(p.pt.d) && this.categoryOfPayload(found.kind, found.codec, p.pt.d) === 'writing') out.push(p.id);
    }
    return out;
  }

  private delState(key: string): void {
    this.sql.execute('DELETE FROM sync_state WHERE key = ?', [key]);
  }

  // --- 0235: batches (D11) -------------------------------------------------------------------------------------

  private assignBatches(): void {
    this.tracker.assignBatches(BATCH_GAP_MS, BATCH_SPAN_MS, () => this.newBatchId());
  }

  private newBatchId(): string {
    for (;;) {
      const id = hexEncode(this.random.bytes(8));
      if (id !== SYSTEM_BATCH) return id;
    }
  }

  // --- 0235: backups (section 5, 14 B7) ------------------------------------------------------------------------

  private async firstBackup(run: Run): Promise<void> {
    if (!this.o.onBackup || this.tracker.state.get('first_backup_done') === '1') return;
    if (await this.backup(run, 'first-sync')) this.tracker.state.set('first_backup_done', '1');
  }

  /** Never throws and never blocks sync: a failure is a status warning. */
  private async backup(run: Run, reason: BackupReason): Promise<boolean> {
    if (!this.o.onBackup) return false;
    try {
      await this.o.onBackup(reason);
      return true;
    } catch {
      run.warning = { code: 'backup_failed', message: 'An automatic backup could not be made' };
      return false;
    }
  }

  // --- 0235: mass-delete brake (section 5, 14 B1) --------------------------------------------------------------

  /** Let a batch's deletes past the send brake (HistoryClient, after the user confirmed an undo / restore). */
  allowBatch(batch: string): void {
    this.allowedBatches.add(batch);
  }

  /** The user confirmed the held deletes: the next run (started now) skips that direction's brake. */
  async confirmDeletes(direction: 'send' | 'receive'): Promise<SyncResult> {
    // Set the override first: a run queued behind the one in flight (`again`) starts the moment that one ends, and
    // must take the confirmation, or it trips the brake again and the alert comes back.
    if (direction === 'send') this.next.sendOk = true; else { this.next.recvMode = 'confirm'; this.clearRecvPause(); }
    this.o.status.set({ paused: undefined });
    if (this.running) await this.running;
    return this.syncNow();
  }

  private clearRecvPause(): void {
    this.recvPaused = false;
    this.recvBackedUp = false;
  }

  /** Receive brake: apply the held page but keep my copies of the braked rows (pushed again next, resurrecting them). */
  async keepMine(): Promise<SyncResult> {
    this.next.recvMode = 'keepMine';
    this.clearRecvPause();
    this.o.status.set({ paused: undefined });
    if (this.running) await this.running;
    return this.syncNow();
  }

  /**
   * Send brake: rebuild the held deleted rows from their last synced version (`base_json`), parents first, and mark
   * them clean (nothing is pushed). Rows with no base (never synced) or whose parent cannot be restored are reported.
   */
  async keepDeleted(): Promise<KeepDeletedReport> {
    return this.exclusively(async () => {
      const report: KeepDeletedReport = { restored: 0, notRestored: [] };
      const changed: ChangedRow[] = [];
      let remaining = this.sendBraked.slice();
      this.sendBraked = [];
      this.clearRecvPause();
      this.tracker.applyRemote(() => {
        for (let progress = true; progress && remaining.length > 0;) {
          progress = false;
          const later: string[] = [];
          for (const k of remaining) {
            const i = k.indexOf(US);
            const row = this.rowByKey(k.slice(0, i), k.slice(i + 1));
            if (!row || !row.deleted || !row.dirty) continue;
            const entry = this.kinds.get(row.table_name);
            let d: unknown = null;
            try { d = row.base_json ? JSON.parse(row.base_json) : null; } catch { d = null; }
            if (!entry || !isPlainObject(d)) { report.notRestored.push({ kind: row.table_name, localKey: row.local_key }); continue; }
            let out: 'ok' | 'wait' | 'fail';
            try {
              out = this.sql.transaction((): 'ok' | 'wait' => {
                const r = entry.codec.decode(d as Record<string, unknown>, this.ctx);
                if (!r.ok) return 'wait';
                const key = this.upsertRow(entry.codec, r.row, row);
                this.writeTrackerRow(row.table_name, key, {
                  recordId: row.record_id, seq: row.server_seq, hlc: row.hlc, baseJson: row.base_json,
                  dirty: row.server_seq === null, batch: null,
                });
                changed.push({ kind: row.table_name, localKey: key, deleted: false });
                return 'ok';
              });
            } catch { out = 'fail'; }
            if (out === 'ok') { report.restored++; progress = true; } else if (out === 'wait') later.push(k);
            else report.notRestored.push({ kind: row.table_name, localKey: row.local_key });
          }
          remaining = later;
        }
        for (const k of remaining) {
          const i = k.indexOf(US);
          report.notRestored.push({ kind: k.slice(0, i), localKey: k.slice(i + 1) });
        }
      });
      this.o.status.set({ paused: undefined });
      await this.afterCommit(this.sideRun(changed));
      this.refreshCounts();
      return report;
    });
  }

  private brakeLimits(): typeof BRAKE_LIMITS | null {
    if (this.o.brake === false) return null;
    return { ...BRAKE_LIMITS, ...(this.o.brake ?? {}) };
  }

  /** Parent record ids of a row, from its last synced version (14 B1). */
  private parentsOf(row: SyncRow): RecordId[] {
    const codec = this.kinds.get(row.table_name)?.codec;
    if (!codec?.parentIds || !row.base_json) return [];
    try {
      const d: unknown = JSON.parse(row.base_json);
      return isPlainObject(d) ? codec.parentIds(d) : [];
    } catch { return []; }
  }

  /** Roots plus every candidate whose parent is held (fixpoint), roots first: parents before children. */
  private heldSet<T extends { id: RecordId | null; parents: RecordId[] }>(cands: T[], roots: T[]): T[] {
    const held = new Set<T>(roots);
    const ids = new Set<RecordId>(roots.map((r) => r.id).filter((x): x is RecordId => x !== null));
    const out = [...roots];
    for (let progress = true; progress;) {
      progress = false;
      for (const c of cands) {
        if (held.has(c) || !c.parents.some((p) => ids.has(p))) continue;
        held.add(c);
        out.push(c);
        if (c.id) ids.add(c.id);
        progress = true;
      }
    }
    return out;
  }

  private trips(counts: Record<string, number>, total: number, denom: (kind: string) => number): boolean {
    const lim = this.brakeLimits();
    if (!lim) return false;
    if (total > lim.maxDeletes) return true;
    return Object.entries(counts).some(([kind, n]) => n >= lim.minDeletes && n > lim.fraction * denom(kind));
  }

  /** Send brake: hold the root deletes (and their descendants) when there are too many; everything else is pushed. */
  private sendBrake(run: Run): void {
    this.sendBraked = [];
    if (run.sendOk || !this.brakeLimits()) return;
    const off = !this.getSyncWriting();
    const tombs = this.sql.queryAll<SyncRow>(
      `SELECT * FROM sync_record WHERE dirty = 1 AND deleted = 1 AND record_id IS NOT NULL
       AND server_seq IS NOT NULL${off ? " AND cat IS NOT 'w'" : ''}
       ORDER BY changed_ms, table_name, local_key`);
    const cands = tombs
      .filter((r) => !(r.batch && this.allowedBatches.has(r.batch)))
      .map((row) => ({ row, id: row.record_id, parents: this.parentsOf(row) }));
    if (cands.length === 0) return;
    const roots = cands.filter((c) => c.parents.every((p) => { const pr = this.rowById(p); return !pr || pr.deleted === 0; }));
    const byKind: Record<string, number> = {};
    for (const r of roots) byKind[r.row.table_name] = (byKind[r.row.table_name] ?? 0) + 1;
    const denom = (kind: string): number => this.sql.queryOne<{ n: number }>(
      'SELECT COUNT(*) AS n FROM sync_record WHERE table_name = ? AND (deleted = 0 OR dirty = 1)', [kind])?.n ?? 0;
    if (!this.trips(byKind, roots.length, denom)) return;
    const held = this.heldSet(cands, roots);
    this.sendBraked = held.map((c) => keyOf(c.row.table_name, c.row.local_key));
    for (const k of this.sendBraked) run.defer.add(k);
    run.paused = { direction: 'send', deletes: roots.length, byKind };
  }

  /**
   * Receive brake: tombstones that open with `del: true` and hit live local rows, counted as roots only (a parent also
   * tombstoned in this run makes a descendant), cumulative per run. Tripped: backup, status paused, the run stops
   * before the page's transaction. In a keepMine run, returns the held ids (kept, not applied).
   */
  private async receiveBrake(run: Run, items: Array<{ rec: EncryptedRecord; inc: Incoming | null }>): Promise<Set<RecordId>> {
    const none = new Set<RecordId>();
    if (run.recvMode === 'confirm' || !this.brakeLimits()) return none;
    const cands: Array<{ id: RecordId; row: SyncRow; parents: RecordId[] }> = [];
    for (const { rec, inc } of items) {
      if (!inc || inc.kind !== 'tombstone' || inc.pt.t === SETTINGS_TYPE) continue;
      const row = this.rowById(rec.id);
      if (!row || row.deleted) continue;
      if (row.server_seq !== null && rec.seq <= row.server_seq) continue;
      const entry = this.kinds.get(row.table_name);
      if (!entry || entry.codec.type !== inc.pt.t || this.isReplay(row, inc.pt.h)) continue;
      cands.push({ id: rec.id, row, parents: this.parentsOf(row) });
    }
    if (cands.length === 0) return none;
    for (const c of cands) run.recv.ids.add(c.id);
    const roots = cands.filter((c) => c.parents.every((p) => {
      if (run.recv.ids.has(p)) return false;
      const pr = this.rowById(p);
      return !pr || pr.deleted === 0;
    }));
    if (run.recvMode === 'keepMine') return new Set(this.heldSet(cands, roots).map((c) => c.id));
    const before = { ...run.recv.byKind };
    run.recv.count += roots.length;
    for (const r of roots) run.recv.byKind[r.row.table_name] = (run.recv.byKind[r.row.table_name] ?? 0) + 1;
    const denom = (kind: string): number => (before[kind] ?? 0) + (this.sql.queryOne<{ n: number }>(
      'SELECT COUNT(*) AS n FROM sync_record WHERE table_name = ? AND deleted = 0', [kind])?.n ?? 0);
    if (!this.trips(run.recv.byKind, run.recv.count, denom)) return none;
    run.paused = { direction: 'receive', deletes: run.recv.count, byKind: { ...run.recv.byKind } };
    this.recvPaused = true;
    if (!this.recvBackedUp) {
      // once per pause: re-trips must not rotate the good backups out
      this.recvBackedUp = await this.backup(run, 'large-change');
    }
    throw new BrakeStop();
  }

  /** keepMine: the row stays live on top of the tombstone, dirty, so the next push resurrects it (rev bumped). */
  private keepMineOne(rec: EncryptedRecord, pt: RecordPlaintext): void {
    const row = this.rowById(rec.id);
    if (!row) return;
    this.receiveHlc(pt.h);
    const h = row.hlc && tryParseHlc(row.hlc) ? maxHlc(row.hlc, pt.h) : pt.h;
    this.sql.execute(
      `UPDATE sync_record SET server_seq = ?, hlc = ?, dirty = 1, rev = rev + 1, changed_ms = ?, batch = NULL, reseal = 0
       WHERE table_name = ? AND local_key = ?`, [rec.seq, h, this.now(), row.table_name, row.local_key]);
    this.tracker.opaque.remove(rec.id);
    this.tracker.pending.remove(rec.id);
  }

  // --- 0235: restore and undo (D12, section 5, 14 B6/B7) -------------------------------------------------------

  /**
   * Write `items` back as new local edits under the same record ids, stamped `batch`, then push them (debounced).
   * Live versions go through the apply path (one applyRemote transaction, parents first, retried until no progress);
   * the tracker row is set so the push is based on the server's current version: `server_seq = max(row, current.seq)`,
   * `hlc = max(row, current.h)` (never the restored `pt.h`), dirty, `base_json` kept. Deletes (`pt` null) are ordinary
   * local deletes with the triggers on (FK cascades are tracked), every new dirty tombstone stamped `batch`. Serialised
   * with runs. Writing types are skipped while "Sync my writing" is off.
   */
  async restoreVersions(items: RestoreItem[], batch: string): Promise<RestoreReport> {
    return this.exclusively(async () => {
      const report: RestoreReport = { restored: [], deleted: [], skipped: [] };
      const changed: ChangedRow[] = [];
      const off = !this.getSyncWriting();
      this.categorise();
      const ups: Array<{ it: RestoreItem; kind: string; codec: RecordCodec }> = [];
      const dels: Array<{ it: RestoreItem; kind: string; codec: RecordCodec }> = [];
      for (const it of items) {
        const row = this.rowById(it.id);
        let found: { codec: RecordCodec; kind: string } | undefined;
        if (it.pt) {
          if (it.pt.t === it.type && isPlainObject(it.pt.d)) found = this.codecForPlaintext(it.pt);
        } else if (row && this.kinds.get(row.table_name)?.codec.type === it.type) {
          found = { codec: this.kinds.get(row.table_name)!.codec, kind: row.table_name };
        } else {
          const list = this.types.get(it.type);
          if (list && list.length === 1) found = list[0];
        }
        if (!found || it.type === SETTINGS_TYPE || (row && row.table_name !== found.kind)) {
          report.skipped.push({ id: it.id, reason: 'unknown-type' });
          continue;
        }
        const writing = it.pt
          ? this.categoryOfPayload(found.kind, found.codec, it.pt.d) === 'writing'
          : row ? row.cat === 'w' : this.categoryOfPayload(found.kind, found.codec, {}) === 'writing';
        if (off && writing) { report.skipped.push({ id: it.id, reason: 'sync-writing-off' }); continue; }
        (it.pt ? ups : dels).push({ it, ...found });
      }

      // Upserts: one applyRemote transaction, parents first.
      if (ups.length > 0) {
        this.tracker.applyRemote(() => {
          let remaining = ups;
          for (let progress = true; progress && remaining.length > 0;) {
            progress = false;
            const later: typeof ups = [];
            for (const u of remaining) {
              let out: { ok: true; key: string } | { ok: false; wait: boolean };
              try {
                out = this.sql.transaction(() => this.restoreOne(u.it, u.kind, u.codec, batch));
              } catch { out = { ok: false, wait: false }; }
              if (out.ok) {
                report.restored.push(u.it.id);
                changed.push({ kind: u.kind, localKey: out.key, deleted: false });
                progress = true;
              } else if (out.wait) later.push(u);
              else report.skipped.push({ id: u.it.id, reason: 'failed' });
            }
            remaining = later;
          }
          for (const u of remaining) report.skipped.push({ id: u.it.id, reason: 'missing-parent' });
        });
      }

      // Deletes: ordinary local deletes (triggers on), then stamp every row that became a dirty tombstone.
      for (const d of dels) {
        try {
          const stamped = this.sql.transaction(() => this.restoreDelete(d.it, d.kind, d.codec, batch));
          for (const c of stamped) changed.push(c);
          report.deleted.push(d.it.id);
        } catch {
          report.skipped.push({ id: d.it.id, reason: 'failed' });
        }
      }

      await this.afterCommit(this.sideRun(changed));
      if (report.restored.length > 0 || report.deleted.length > 0) this.notifyLocalChange();
      return report;
    });
  }

  /** One restored live version (inside the caller's savepoint). */
  private restoreOne(it: RestoreItem, kind: string, codec: RecordCodec, batch: string): { ok: true; key: string } | { ok: false; wait: boolean } {
    const r = codec.decode(it.pt!.d, this.ctx);
    if (!r.ok) return { ok: false, wait: true };
    const row = this.rowById(it.id);
    const key = this.upsertRow(codec, r.row, row);
    // A stale tombstone of another record on the new local key moves aside to its own synthetic key (14 B7).
    const holder = this.rowByKey(kind, key);
    if (holder && holder.record_id !== it.id) {
      if (!holder.deleted) throw new Error('restore target is held by another live record');
      if (holder.record_id) {
        this.sql.execute('UPDATE sync_record SET local_key = ? WHERE table_name = ? AND local_key = ?',
          [syntheticKey(holder.record_id), kind, key]);
      } else {
        this.sql.execute('DELETE FROM sync_record WHERE table_name = ? AND local_key = ?', [kind, key]);
      }
    }
    const { seq, hlc } = this.restoreBase(row, it.current);
    this.writeTrackerRow(kind, key, { recordId: it.id, seq, hlc, baseJson: row?.base_json ?? null, dirty: true, batch });
    this.tracker.opaque.remove(it.id);
    this.tracker.pending.remove(it.id);
    return { ok: true, key };
  }

  /** One restored delete (inside the caller's transaction); returns the rows it tombstoned. */
  private restoreDelete(it: RestoreItem, kind: string, codec: RecordCodec, batch: string): ChangedRow[] {
    const row = this.rowById(it.id);
    const { seq, hlc } = this.restoreBase(row, it.current);
    if (!row || row.deleted) {
      // No local row (or already a tombstone): the tombstone row is written directly (14 B6).
      if (!row) {
        this.sql.execute(
          `INSERT INTO sync_record (table_name, local_key, record_id, changed_ms, rev, hlc, server_seq, dirty, deleted, base_json, batch, reseal)
           VALUES (?, ?, ?, ?, 1, ?, ?, 1, 1, NULL, ?, 0)`, [kind, syntheticKey(it.id), it.id, this.now(), hlc, seq, batch]);
      } else {
        this.sql.execute(
          `UPDATE sync_record SET server_seq = ?, hlc = ?, dirty = 1, rev = rev + 1, changed_ms = ?, batch = ?, reseal = 0
           WHERE table_name = ? AND local_key = ?`, [seq, hlc, this.now(), batch, row.table_name, row.local_key]);
      }
      this.tracker.pending.remove(it.id);
      return [];
    }
    const before = this.dirtyTombstoneKeys();
    // Based on the server's current version, so the trigger leaves a tombstone and the push is not a replay.
    this.sql.execute('UPDATE sync_record SET server_seq = ?, hlc = ? WHERE table_name = ? AND local_key = ?',
      [seq, hlc, row.table_name, row.local_key]);
    codec.remove(row.local_key, this.ctx);
    if (this.kinds.get(kind)?.adapter) this.tracker.touch(kind, row.local_key, { deleted: true });
    const out: ChangedRow[] = [];
    for (const k of this.dirtyTombstoneKeys()) {
      if (before.has(k)) continue;
      const i = k.indexOf(US);
      out.push({ kind: k.slice(0, i), localKey: k.slice(i + 1), deleted: true });
    }
    this.tracker.stampBatch(out, batch);
    this.tracker.pending.remove(it.id);
    return out;
  }

  private restoreBase(row: SyncRow | undefined, current: RestoreItem['current']): { seq: number | null; hlc: HlcString | null } {
    const curSeq = Number.isSafeInteger(current.seq) && current.seq > 0 ? current.seq : null;
    const seq = row?.server_seq != null && (curSeq === null || row.server_seq > curSeq) ? row.server_seq : curSeq;
    const rowH = row?.hlc && tryParseHlc(row.hlc) ? row.hlc : null;
    const curH = typeof current.h === 'string' && tryParseHlc(current.h) ? current.h : null;
    const hlc = rowH && curH ? maxHlc(rowH, curH) : rowH ?? curH;
    return { seq, hlc };
  }

  private dirtyTombstoneKeys(): Set<string> {
    return new Set(this.sql.queryAll<{ table_name: string; local_key: string }>(
      'SELECT table_name, local_key FROM sync_record WHERE dirty = 1 AND deleted = 1').map((r) => keyOf(r.table_name, r.local_key)));
  }

  /** Write a live tracker row exactly (restore / keepDeleted). */
  private writeTrackerRow(kind: string, key: string, v: {
    recordId: RecordId | null; seq: number | null; hlc: HlcString | null; baseJson: string | null; dirty: boolean; batch: string | null;
  }): void {
    this.sql.execute(
      `INSERT INTO sync_record (table_name, local_key, record_id, changed_ms, rev, hlc, server_seq, dirty, deleted, base_json, batch, reseal, cat)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, 0, ?, ?, 0, NULL)
       ON CONFLICT (table_name, local_key) DO UPDATE SET record_id = excluded.record_id, changed_ms = excluded.changed_ms,
         rev = sync_record.rev + 1, hlc = excluded.hlc, server_seq = excluded.server_seq, dirty = excluded.dirty, deleted = 0,
         base_json = excluded.base_json, batch = excluded.batch, reseal = 0, cat = NULL`,
      [kind, key, v.recordId, this.now(), v.hlc, v.seq, v.dirty ? 1 : 0, v.baseJson, v.batch]);
  }

  /** A Run for the afterCommit path outside a sync run (restore, keepDeleted). */
  private sideRun(changed: ChangedRow[]): Run {
    return {
      signal: new AbortController().signal, result: emptyResult(), changed, copies: [], defer: new Set(),
      recv: { count: 0, byKind: {}, ids: new Set() },
    };
  }

  /** Wait for any run (or other exclusive section), then run `fn` while sync runs wait for it. */
  private async exclusively<T>(fn: () => Promise<T>): Promise<T> {
    for (;;) {
      if (this.running) { await this.running; continue; }
      if (this.exclusive) { await this.exclusive; continue; }
      break;
    }
    let release!: () => void;
    this.exclusive = new Promise<void>((r) => { release = r; });
    try {
      return await fn();
    } finally {
      this.exclusive = null;
      release();
    }
  }

  // --- run -----------------------------------------------------------------------------------------------------

  private timers(): SyncTimers {
    return this.o.timers ?? {
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
    };
  }

  private async run(external?: AbortSignal): Promise<SyncResult> {
    const result: SyncResult = emptyResult();
    if (this.locked || this.stopped) return result;
    const controller = new AbortController();
    this.stopController = controller;
    const onAbort = (): void => controller.abort();
    if (external?.aborted) controller.abort();
    external?.addEventListener('abort', onAbort);
    const run: Run = {
      signal: controller.signal, result, changed: [], copies: [], defer: new Set(),
      sendOk: this.next.sendOk, recvMode: this.next.recvMode, recv: { count: 0, byKind: {}, ids: new Set() },
    };
    this.next = {};
    const status = this.o.status;
    status.set({ state: 'syncing' });
    try {
      if (!this.identityChecked) await this.checkAccount();
      if (this.settingsId === null) {
        this.settingsId = await deriveRecordId(this.o.unlocked.recordIdKey, SETTINGS_TYPE, 'v1');
      }
      this.syncWritingFlag();
      const wasOn = this.getSyncWriting();
      await this.firstBackup(run);                // before anything remote touches local data
      await this.ensureDerivedIds(run);
      this.genSeen = undefined;
      if (!this.opaqueRetried) {
        this.opaqueRetried = true;
        await this.retryOpaque(run);
      }
      await this.pull(run);                       // every run pulls before it pushes: the setting is current (A5)
      if (this.recvPaused) this.clearRecvPause(); // the pull passed without tripping: the pause is over
      await this.pushSettings(run);
      this.notePurgeGen();                        // once the setting is resolved (A3 + A5)
      if (!wasOn && this.getSyncWriting()) this.turnedOn();
      if (this.purgeDue()) await this.purgePass(run);
      await this.push(run);
      this.finish(run, run.error ? { state: 'error', error: run.error } : { state: 'idle', error: undefined });
      status.set({ lastSyncedAt: new Date(this.now()).toISOString() });
    } catch (e) {
      if (e instanceof BrakeStop) this.finish(run, { state: 'idle', error: undefined });
      else this.finish(run, this.statusForError(e));
    } finally {
      external?.removeEventListener('abort', onAbort);
      if (this.stopController === controller) this.stopController = null;
    }
    return result;
  }

  private finish(run: Run, patch: Partial<SyncStatus>): void {
    try { this.tracker.state.set('hlc_last', this.o.hlc.last); } catch { /* tracker gone (signed out mid-run) */ }
    this.o.status.set({ ...patch, paused: run.paused, warning: run.warning, ...this.counts() });
  }

  private statusForError(e: unknown): Partial<SyncStatus> {
    if (e instanceof AbortRun || (e instanceof Error && e.name === 'AbortError')) {
      return { state: 'idle' };
    }
    if (e instanceof SyncNetworkError) return { state: 'offline', error: undefined };
    if (e instanceof SyncHttpError) {
      if (e.status === 401) {
        this.locked = true;
        return { state: 'locked', error: { code: 'unauthorized', message: 'Signed out by the server; sign in again' } };
      }
      return { state: 'error', error: { code: e.body?.error ?? (e.status >= 500 ? 'server_error' : 'bad_request'), message: httpMessage(e) } };
    }
    if (e instanceof SyncResponseError) return { state: 'error', error: { code: 'server_error', message: e.message } };
    if (e instanceof EpochRollbackError) {
      return { state: 'error', error: { code: 'crypto', message: 'The server offered older keys than this device has seen; sign in again' } };
    }
    return { state: 'error', error: { code: 'internal', message: 'Sync failed unexpectedly' } };
  }

  private tooLargeCounts(): { tooLarge: number | undefined; tooLargeLimit: number | undefined } {
    if (this.tooLarge.size === 0) return { tooLarge: undefined, tooLargeLimit: undefined };
    return { tooLarge: this.tooLarge.size, tooLargeLimit: this.o.cipher.maxJson };
  }

  private counts(): { pending: number; opaque: number; localOnly?: number; tooLarge?: number; tooLargeLimit?: number } {
    try {
      this.syncWritingFlag();
      this.categorise();
      const pending = this.tracker.pendingCount();
      const localOnly = this.tracker.localOnlyCount();
      const opaque = this.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM sync_opaque')?.n ?? 0;
      return { pending, opaque, localOnly, ...this.tooLargeCounts() };
    } catch {
      const s = this.o.status.getSnapshot();
      return { pending: s.pending, opaque: s.opaque, localOnly: s.localOnly, ...this.tooLargeCounts() };
    }
  }

  private refreshCounts(): void {
    this.o.status.set(this.counts());
  }

  private check(run: Run): void {
    if (run.signal.aborted) throw new AbortRun();
  }

  // --- account check -------------------------------------------------------------------------------------------

  /**
   * Compare the account id, record-id key fingerprint and highest key epoch with what this DB last synced under
   * (sync_state). A different account or record-id key resets the tracker (everything is re-uploaded, derived ids
   * re-derived); fewer epochs than seen before is refused. See the header, step 0.
   */
  private async checkAccount(): Promise<void> {
    const u = this.o.unlocked;
    const fp = hexEncode((await hmacSha256(u.recordIdKey, utf8Encode('fp'))).subarray(0, 8));
    const top = maxEpoch(u.dataKeys);
    const st = this.tracker.state;
    const storedAccount = st.get('account_id');
    const storedFp = st.get('idk_fp');
    const same = storedAccount === u.accountId && storedFp === fp;
    let floor = -1;
    if (same) {
      const n = Number(st.get('epoch_max') ?? '-1');
      floor = Number.isSafeInteger(n) ? n : -1;
      if (top < floor) throw new EpochRollbackError();
    }
    const naturalKinds = [...this.kinds.entries()].filter(([, e]) => e.codec.naturalKey).map(([k]) => k);
    this.sql.transaction(() => {
      if (!same && (storedAccount !== undefined || storedFp !== undefined || this.hasServerState())) {
        this.tracker.resetForNewAccount(naturalKinds);
        // The settings record is kept (and re-uploaded); purge generations start again on the new account.
        const settings = this.readSettings();
        if (settings) st.set('settings_json', JSON.stringify({ ...settings, purgeGen: 0 }));
      }
      st.set('account_id', u.accountId);
      st.set('idk_fp', fp);
      st.set('epoch_max', String(Math.max(top, floor)));
    });
    if (!same) {
      this.failed.clear();
      this.tooLarge.clear();
      this.unsyncable.clear();
    }
    this.identityChecked = true;
  }

  /** Anything learned from a server: a synced row, a cursor, opaque or pending records. */
  private hasServerState(): boolean {
    if (this.sql.queryOne('SELECT 1 AS x FROM sync_record WHERE server_seq IS NOT NULL LIMIT 1')) return true;
    if (this.sql.queryOne('SELECT 1 AS x FROM sync_opaque LIMIT 1')) return true;
    if (this.sql.queryOne('SELECT 1 AS x FROM sync_pending LIMIT 1')) return true;
    return (Number(this.tracker.state.get('cursor') ?? '0') || 0) > 0;
  }

  // --- pull ----------------------------------------------------------------------------------------------------

  private async pull(run: Run): Promise<void> {
    let cursor = Number(this.tracker.state.get('cursor') ?? '0') || 0;
    for (;;) {
      this.check(run);
      const page = await this.o.transport.pull(cursor, this.pageSize, run.signal);
      this.check(run);
      // R1 L15: seqs strictly increasing above the cursor, `next` = the last seq (or the cursor for an empty page).
      let last = cursor;
      for (const r of page.records) {
        if (!Number.isSafeInteger(r.seq) || r.seq <= last) throw new SyncResponseError('Malformed server response (changes order)');
        last = r.seq;
      }
      if (page.next !== last) throw new SyncResponseError('Malformed server response (changes.next)');
      const next = last;
      if (page.purgeGen !== undefined) this.seeGen(page.purgeGen);
      await this.applyRecords(run, page.records, next, false, true);
      if (!page.more || page.records.length === 0) break;
      cursor = next;
    }
  }

  private async retryOpaque(run: Run): Promise<void> {
    const all = this.tracker.opaque.all();
    if (all.length === 0) {
      await this.applyRecords(run, [], undefined); // still retry pending children (a module may have been installed)
      return;
    }
    for (let i = 0; i < all.length; i += this.pageSize) {
      this.check(run);
      const slice = all.slice(i, i + this.pageSize).map((r) => ({ id: r.id, seq: r.seq, deleted: false, blob: r.blob }));
      await this.applyRecords(run, slice, undefined, true);
    }
  }

  /** Decrypt `records`, then apply them in one applyRemote transaction (plus pending retry and the cursor). */
  private async applyRecords(run: Run, records: EncryptedRecord[], cursor: number | undefined, retrying = false,
    pulled = false): Promise<void> {
    const items: Array<{ rec: EncryptedRecord; inc: Incoming | null }> = [];
    for (const rec of records) {
      // No blob: a bare tombstone (not authenticated, R1 H1) or a broken live record. Kept opaque, deletes nothing.
      if (!rec.blob) { items.push({ rec, inc: null }); continue; }
      let pt: RecordPlaintext;
      try {
        pt = await this.o.cipher.open(rec.id, rec.blob);
      } catch {
        // UnknownEpochError, AuthError, SyntaxError (bad JSON): keep opaque. Never surface the error text.
        items.push({ rec, inc: null });
        continue;
      }
      // A server flagging a record deleted while its sealed content is a live version: the delete is not authentic.
      if (rec.deleted && pt.del !== true) { items.push({ rec, inc: null }); continue; }
      items.push({ rec, inc: incomingOf(pt) });
    }
    this.check(run);
    // Receive brake (section 5, 14 B1): after decrypting, before the page's transaction. Throws BrakeStop when tripped.
    const keep = pulled ? await this.receiveBrake(run, items) : new Set<RecordId>();
    const fx = noEffects();
    this.tracker.applyRemote(() => {
      for (const { rec, inc } of items) {
        if (retrying) this.tracker.opaque.remove(rec.id);
        if (inc && keep.has(rec.id)) { this.keepMineOne(rec, inc.pt); continue; }
        this.applyGuarded(rec, inc, fx);
      }
      this.retryPending(fx);
      if (cursor !== undefined) this.tracker.state.set('cursor', String(cursor));
      this.tracker.state.set('hlc_last', this.o.hlc.last);
    });
    if (retrying) fx.opaque = 0; // already counted when they were first kept
    this.absorb(run, fx, !retrying);
    await this.afterCommit(run);
  }

  private absorb(run: Run, fx: Effects, countPulled: boolean): void {
    if (countPulled) run.result.pulled += fx.applied;
    run.result.conflicts += fx.conflicts;
    run.result.conflictCopies += fx.conflictCopies;
    run.result.opaque += fx.opaque;
    run.changed.push(...fx.changed);
    run.copies.push(...fx.copies);
    for (const k of fx.defer) run.defer.add(k);
  }

  /** Adapter conflict copies, then afterApply / onApplied, outside the SQL transaction. */
  private async afterCommit(run: Run): Promise<void> {
    const copies = run.copies.splice(0);
    for (const c of copies) {
      try {
        const key = c.adapter.conflictCopy!(c.localKey, c.copy);
        this.tracker.touch(c.adapter.kind, key);
        run.changed.push({ kind: c.adapter.kind, localKey: key, deleted: false });
      } catch {
        // The adapter could not save the copy; the winner is already applied. Nothing to log (content stays private).
      }
    }
    const changed = run.changed.splice(0);
    if (changed.length === 0) return;
    for (const a of this.o.adapters ?? []) {
      const mine = changed.filter((c) => c.kind === a.kind);
      if (mine.length === 0 || !a.afterApply) continue;
      try { await a.afterApply(mine); } catch { /* adapter errors must not break sync */ }
    }
    try { this.o.onApplied?.(changed); } catch { /* host callback */ }
  }

  /** Apply one record in its own savepoint; any failure keeps it opaque (live) or leaves it alone (tombstone). */
  private applyGuarded(rec: EncryptedRecord, inc: Incoming | null, fx: Effects): void {
    const local = noEffects();
    try {
      this.sql.transaction(() => {
        if (inc === null) this.keepOpaque(rec, local);
        else this.applyOne(rec.id, rec.seq, inc, local, rec);
      });
    } catch (e) {
      if (inc && (inc.kind === 'tombstone' || e instanceof NeedParentIdError)) {
        // A delete that could not be applied (the codec's remove failed; R1 L4), or a local parent created during this
        // run without a derived id yet: wait in sync_pending and retry with the pending children (after every page and
        // on the next run), so the cursor moving on never drops it.
        try { this.sql.transaction(() => this.tracker.pending.put(rec.id, rec.seq, inc.pt, [])); } catch { /* next pull */ }
        return;
      }
      try {
        const o = noEffects();
        this.sql.transaction(() => this.keepOpaque(rec, o));
        merge(fx, o);
      } catch { /* leave it; the cursor still moves, the server keeps the record */ }
      return;
    }
    merge(fx, local);
  }

  private keepOpaque(rec: { id: RecordId; seq: number; blob: Uint8Array | null }, fx: Effects): void {
    this.tracker.opaque.put(rec.id, rec.seq, rec.blob);
    this.tracker.pending.remove(rec.id);
    fx.opaque++;
    const row = this.rowById(rec.id);
    if (row) fx.defer.push(keyOf(row.table_name, row.local_key)); // never push over a version we cannot read
  }

  private retryPending(fx: Effects): void {
    for (let progress = true; progress;) {
      progress = false;
      for (const p of this.tracker.pending.all()) {
        // Still waiting for a parent: skip cheaply (entries with no missing ids wait for a module; always retried).
        if (p.missing.some((id) => this.ctx.localKeyFor(id) === undefined)) continue;
        const local = noEffects();
        let stillPending = false;
        try {
          this.sql.transaction(() => {
            this.tracker.pending.remove(p.id);
            this.applyOne(p.id, p.seq, incomingOf(p.pt), local, null);
            stillPending = this.tracker.pending.all().some((q) => q.id === p.id);
          });
        } catch {
          continue; // stays pending (the savepoint rolled the remove back)
        }
        merge(fx, local);
        if (!stillPending) progress = true;
      }
    }
  }

  private codecForPlaintext(pt: RecordPlaintext): { codec: RecordCodec; kind: string } | undefined {
    const list = this.types.get(pt.t);
    if (!list || list.length === 0) return undefined;
    if (list.length === 1) return list[0];
    if (pt.t === 'ext.db' && isPlainObject(pt.d)) {
      const kind = `ext.db:${String(pt.d.ext)}/${String(pt.d.db)}/${String(pt.d.table)}`;
      return list.find((c) => c.kind === kind);
    }
    return undefined;
  }

  /**
   * Apply one incoming version (pulled, from a push conflict, or a pending retry) inside the caller's transaction.
   * `opaqueSource` is the encrypted record to keep when the plaintext is unusable (null for pending retries).
   */
  private applyOne(id: RecordId, seq: number, inc: Incoming, fx: Effects, opaqueSource: EncryptedRecord | null): void {
    if (inc.pt.t === SETTINGS_TYPE) { this.applySettings(id, seq, inc, fx, opaqueSource); return; } // A8: before the codec lookup
    const row = this.rowById(id);
    if (row && row.server_seq !== null && seq <= row.server_seq) return; // already have this version (or newer)
    const pt = inc.pt;
    const opaque = (): void => this.keepOpaque(opaqueSource ?? { id, seq, blob: null }, fx);
    if (typeof pt.h !== 'string' || tryParseHlc(pt.h) === null) { opaque(); return; }

    if (inc.kind === 'tombstone') {
      const entry = row ? this.kinds.get(row.table_name) : undefined;
      if (row && entry && entry.codec.type !== pt.t) { opaque(); return; }   // a tombstone for another type of record
      if (row && this.isReplay(row, pt.h)) { this.replayed(row, id, seq); return; }
      this.receiveHlc(pt.h);
      this.tracker.opaque.remove(id);
      this.tracker.pending.remove(id);
      if (!row) return;
      if (!row.dirty) {
        if (!row.deleted && entry) {
          entry.codec.remove(row.local_key, this.ctx);
          fx.changed.push({ kind: row.table_name, localKey: row.local_key, deleted: true });
        }
        this.markClean(row, id, seq, pt.h, null, true);
        fx.applied++;
        return;
      }
      if (!entry) { this.rebase(row, id, seq, pt.h, row.base_json); return; }
      this.mergeDirty(row, id, seq, entry.codec, { d: {}, h: pt.h, deleted: true }, pt, fx);
      fx.applied++;
      return;
    }

    const found = this.codecForPlaintext(pt);
    if (!found || !Number.isInteger(pt.cv) || pt.cv > found.codec.version || (row && row.table_name !== found.kind)) {
      opaque();
      return;
    }
    const { codec, kind } = found;

    if (row && this.isReplay(row, pt.h)) { this.replayed(row, id, seq); return; }
    this.receiveHlc(pt.h);
    this.tracker.opaque.remove(id);

    if (!row || !row.dirty) {
      if (this.writeRemote(row, kind, codec, id, seq, pt, fx)) fx.applied++;
      return;
    }
    this.mergeDirty(row, id, seq, codec, { d: pt.d, h: pt.h, deleted: false }, pt, fx);
    fx.applied++;
  }

  /** An incoming version (live or tombstone) no newer than the one we hold, deleted or not (R1 M3). */
  private isReplay(row: SyncRow, h: HlcString): boolean {
    return row.hlc !== null && tryParseHlc(row.hlc) !== null && compareHlc(h, row.hlc) <= 0;
  }

  /** Replayed or re-sent older/equal version: keep our state (live or deleted), only move the base to the server's seq. */
  private replayed(row: SyncRow, id: RecordId, seq: number): void {
    this.tracker.opaque.remove(id);
    this.tracker.pending.remove(id);
    if (row.dirty) this.rebase(row, id, seq, row.hlc!, row.base_json);
    else this.markClean(row, id, seq, row.hlc!, row.base_json, row.deleted === 1);
  }

  /** Decode + upsert a remote live version over a clean (or absent) local row. False when it had to wait in pending. */
  private writeRemote(row: SyncRow | undefined, kind: string, codec: RecordCodec, id: RecordId, seq: number,
    pt: RecordPlaintext, fx: Effects): boolean {
    const r = codec.decode(pt.d, this.ctx);
    if (!r.ok) {
      this.tracker.pending.put(id, seq, pt, r.missing);
      if (row) fx.defer.push(keyOf(row.table_name, row.local_key));
      return false;
    }
    const key = this.upsertRow(codec, r.row, row);
    this.tracker.pending.remove(id);
    this.tracker.markSynced(kind, key, { recordId: id, serverSeq: seq, hlc: pt.h, baseJson: JSON.stringify(pt.d), deleted: false });
    fx.changed.push({ kind, localKey: key, deleted: false });
    return true;
  }

  /** codec.upsert onto the row's local key; when the codec answers with another key (adopted row), move the bookkeeping. */
  private upsertRow(codec: RecordCodec, data: Row, row: SyncRow | undefined): string {
    // A tombstone parked on a synthetic key (backup restore, '\u001fr:<recordId>') has no real row to update: insert.
    const target = row && !(row.deleted === 1 && row.local_key.startsWith(SYNTHETIC_KEY_PREFIX)) ? row.local_key : undefined;
    const key = codec.upsert(data, target, this.ctx);
    if (row && key !== row.local_key) {
      this.sql.execute('DELETE FROM sync_record WHERE table_name = ? AND local_key = ?', [row.table_name, row.local_key]);
    }
    return key;
  }

  private mergeDirty(row: SyncRow, id: RecordId, seq: number, codec: RecordCodec, remote: Version,
    pt: RecordPlaintext | null, fx: Effects): void {
    const kind = row.table_name;
    const rowKey = keyOf(kind, row.local_key);
    const localH = this.localHlc(row);
    let localD: Record<string, unknown> | null = null;
    if (!row.deleted) localD = codec.encode(row.local_key, this.ctx);
    if (!row.deleted && localD === null) {
      // The local row no longer encodes (gone or not syncable): the server version stands.
      this.takeRemote(row, id, seq, codec, remote, pt, fx);
      return;
    }
    const local: Version = row.deleted ? { d: {}, h: localH, deleted: true } : { d: localD!, h: localH, deleted: false };
    let base: Version | null = null;
    if (row.base_json) {
      try {
        const b: unknown = JSON.parse(row.base_json);
        if (isPlainObject(b)) base = { d: b, h: row.hlc ?? '', deleted: false };
      } catch { base = null; }
    }
    const adapter = this.kinds.get(kind)?.adapter;
    const outcome = mergeOutcomeFor(codec.type, local, remote, base, { recordId: id, merge: adapter?.merge });
    fx.conflicts++;
    const remoteBase = remote.deleted ? null : JSON.stringify(remote.d);
    const remoteH = remote.h;

    switch (outcome.kind) {
      case 'takeRemote':
        this.takeRemote(row, id, seq, codec, remote, pt, fx);
        return;
      case 'keepLocal':
        this.rebase(row, id, seq, remoteH, remoteBase);
        return;
      case 'merged':
        if (!this.writeMerged(row, id, seq, codec, outcome.d, maxHlc(localH, remoteH), remoteBase, pt, fx)) fx.defer.push(rowKey);
        return;
      case 'conflictCopy': {
        // Check that everything decodes before writing anything (a loser may reference parents we lack).
        const copyDecoded = adapter?.conflictCopy ? null : codec.decode(outcome.copy, this.ctx);
        if (copyDecoded && !copyDecoded.ok) { this.park(id, seq, pt, copyDecoded.missing, rowKey, fx); return; }
        if (outcome.d) {
          if (!this.writeMerged(row, id, seq, codec, outcome.d, maxHlc(localH, remoteH), remoteBase, pt, fx)) {
            fx.defer.push(rowKey);
            return;
          }
        } else if (outcome.winner === 'remote') {
          if (!this.takeRemote(row, id, seq, codec, remote, pt, fx)) return;
        } else {
          this.rebase(row, id, seq, remoteH, remoteBase);
        }
        if (adapter?.conflictCopy) {
          fx.copies.push({ adapter, localKey: row.local_key, copy: outcome.copy });
        } else if (copyDecoded && copyDecoded.ok) {
          const key = codec.upsert(copyDecoded.row, undefined, this.ctx);
          this.tracker.touch(kind, key);
          fx.changed.push({ kind, localKey: key, deleted: false });
        }
        fx.conflictCopies++;
        return;
      }
    }
  }

  /** The server version wins over a dirty row. False when it had to wait for parents (row left as it was). */
  private takeRemote(row: SyncRow, id: RecordId, seq: number, codec: RecordCodec, remote: Version,
    pt: RecordPlaintext | null, fx: Effects): boolean {
    const kind = row.table_name;
    if (remote.deleted) {
      if (!row.deleted) {
        codec.remove(row.local_key, this.ctx);
        fx.changed.push({ kind, localKey: row.local_key, deleted: true });
      }
      this.markClean(row, id, seq, remote.h, null, true);
      return true;
    }
    const r = codec.decode(remote.d, this.ctx);
    if (!r.ok) { this.park(id, seq, pt, r.missing, keyOf(kind, row.local_key), fx); return false; }
    const key = this.upsertRow(codec, r.row, row);
    this.tracker.markSynced(kind, key, { recordId: id, serverSeq: seq, hlc: remote.h, baseJson: JSON.stringify(remote.d), deleted: false });
    fx.changed.push({ kind, localKey: key, deleted: false });
    return true;
  }

  /** Write merged content locally; the row stays dirty on top of the remote base (pushed later with an HLC above both). */
  private writeMerged(row: SyncRow, id: RecordId, seq: number, codec: RecordCodec, d: Record<string, unknown>,
    hlc: HlcString, remoteBase: string | null, pt: RecordPlaintext | null, fx: Effects): boolean {
    const r = codec.decode(d, this.ctx);
    if (!r.ok) { this.park(id, seq, pt, r.missing, keyOf(row.table_name, row.local_key), fx); return false; }
    const key = this.upsertRow(codec, r.row, row);
    const moved = key === row.local_key ? row : { ...row, local_key: key };
    if (moved !== row) this.tracker.touch(row.table_name, key);
    this.rebase(this.rowByKey(row.table_name, key) ?? moved, id, seq, hlc, remoteBase);
    fx.changed.push({ kind: row.table_name, localKey: key, deleted: false });
    return true;
  }

  private park(id: RecordId, seq: number, pt: RecordPlaintext | null, missing: RecordId[], rowKey: string, fx: Effects): void {
    if (pt) this.tracker.pending.put(id, seq, pt, missing);
    fx.defer.push(rowKey);
  }

  private markClean(row: SyncRow, id: RecordId, seq: number, hlc: HlcString, baseJson: string | null, deleted: boolean): void {
    this.tracker.markSynced(row.table_name, row.local_key, { recordId: id, serverSeq: seq, hlc, baseJson, deleted });
  }

  /** Record a server version as the row's base while keeping the row dirty (markSynced with a never-matching rev). */
  private rebase(row: SyncRow, id: RecordId, seq: number, hlc: HlcString, baseJson: string | null): void {
    this.tracker.markSynced(row.table_name, row.local_key, {
      recordId: id, serverSeq: seq, hlc, baseJson, deleted: row.deleted === 1, expectRev: -1,
    });
  }

  private receiveHlc(h: HlcString): void {
    try { this.o.hlc.receive(h, this.now()); } catch { /* too far ahead: applied, but our clock does not jump */ }
  }

  /**
   * HLC of the local version of a dirty row: the wall time of the change, but always above the version it was based
   * on (so an edit made after seeing a version orders after it even with a slow clock).
   */
  private localHlc(row: SyncRow): HlcString {
    const fromWall = formatHlc(Math.min(row.changed_ms, this.now() + 60_000), 0, this.dev);
    const base = tryParseHlc(row.hlc);
    if (!base) return fromWall;
    return maxHlc(fromWall, formatHlc(base.ms, base.counter + 1, this.dev));
  }

  // --- record ids ----------------------------------------------------------------------------------------------

  private makeContext(): CodecContext {
    return {
      sql: this.sql,
      tracker: this.tracker,
      modules: this.o.modules,
      recordIdFor: (kind, localKey) => {
        const existing = this.tracker.lookupByLocal(kind, localKey)?.recordId;
        if (existing) return existing;
        // Natural-key parents get derived ids asynchronously (ensureDerivedIds); never a random one here.
        if (this.kinds.get(kind)?.codec.naturalKey) throw new NeedParentIdError();
        const id = this.newId();
        this.tracker.assignRecordId(kind, localKey, id);
        return id;
      },
      localKeyFor: (recordId, expectedKind) => {
        const hit = this.tracker.lookupByRecordId(recordId);
        if (!hit || hit.deleted) return undefined;
        // A reference to a record of another kind must never link to a row of the wrong table (R1 L5).
        if (expectedKind !== undefined && hit.kind !== expectedKind) {
          throw new RecordDecodeError('A reference points at a record of another type');
        }
        return hit.localKey;
      },
    };
  }

  private newId(): RecordId {
    for (;;) {
      const id = hexEncode(this.random.bytes(16));
      if (!this.rowById(id)) return id;
    }
  }

  /** Give every live natural-key row without a record id its derived id (parents before children). */
  private async ensureDerivedIds(run: Run): Promise<void> {
    const kinds = [...this.kinds.entries()].filter(([, e]) => e.codec.naturalKey).map(([k]) => k);
    if (kinds.length === 0) return;
    for (let pass = 0; pass < 16; pass++) {
      const rows = this.sql.queryAll<{ table_name: string; local_key: string }>(
        `SELECT table_name, local_key FROM sync_record WHERE record_id IS NULL AND deleted = 0
         AND table_name IN (${kinds.map(() => '?').join(', ')})`, kinds);
      if (rows.length === 0) return;
      let progress = false;
      let blocked = false;
      for (const r of rows) {
        this.check(run);
        const codec = this.kinds.get(r.table_name)!.codec;
        let nk: { scope: string; key: string } | null;
        try {
          const d = codec.encode(r.local_key, this.ctx);
          if (d === null) continue;
          nk = codec.naturalKey!(d);
        } catch (e) {
          if (e instanceof NeedParentIdError) { blocked = true; continue; }
          continue; // push reports it
        }
        const id = nk ? await deriveRecordId(this.o.unlocked.recordIdKey, nk.scope, nk.key) : this.newId();
        if (this.claimId(r.table_name, r.local_key, id)) progress = true;
      }
      if (!progress || !blocked) return;
    }
  }

  /**
   * Assign `id` to a row. If an old local tombstone of the same kind holds it (deleted and re-created), the new row
   * takes over its server version; if a live row holds it (a local duplicate natural key), a random id is used.
   */
  private claimId(kind: string, localKey: string, id: RecordId): boolean {
    return this.sql.transaction(() => {
      const me = this.rowByKey(kind, localKey);
      if (!me || me.record_id) return false;
      const holder = this.rowById(id);
      if (!holder) {
        this.tracker.assignRecordId(kind, localKey, id);
      } else if (holder.table_name === kind && holder.deleted) {
        this.sql.execute('DELETE FROM sync_record WHERE table_name = ? AND local_key = ?', [holder.table_name, holder.local_key]);
        this.sql.execute('UPDATE sync_record SET record_id = ?, server_seq = ?, hlc = ? WHERE table_name = ? AND local_key = ?',
          [id, holder.server_seq, holder.hlc, kind, localKey]);
      } else {
        this.tracker.assignRecordId(kind, localKey, this.newId());
      }
      return true;
    });
  }

  private rowById(id: RecordId): SyncRow | undefined {
    return this.sql.queryOne<SyncRow>('SELECT * FROM sync_record WHERE record_id = ?', [id]);
  }

  private rowByKey(kind: string, localKey: string): SyncRow | undefined {
    return this.sql.queryOne<SyncRow>('SELECT * FROM sync_record WHERE table_name = ? AND local_key = ?', [kind, localKey]);
  }

  // --- push ----------------------------------------------------------------------------------------------------

  private async push(run: Run): Promise<void> {
    for (const a of this.o.adapters ?? []) {
      this.check(run);
      if (a.collect) await a.collect();
    }
    await this.ensureDerivedIds(run);
    this.categorise();
    this.syncWritingFlag();
    this.assignBatches();
    this.sendBrake(run);
    const attempts = new Map<string, number>();
    const retryable = new Set<string>();
    let stopPushing = false;
    while (!stopPushing) {
      this.check(run);
      this.categorise();          // conflict copies made by the previous round
      this.assignBatches();
      const skip = attempts.size + run.defer.size + this.failed.size + this.unsyncable.size;
      this.releaseTooLarge();
      const rows = this.tracker.dirty(this.maxPushRecords + skip).filter((d) => {
        const k = keyOf(d.kind, d.localKey);
        if (run.defer.has(k)) return false;
        const f = this.failed.get(k) ?? this.unsyncable.get(k);
        if (f !== undefined && f === d.rev) return false;
        const n = attempts.get(k) ?? 0;
        return n === 0 || (retryable.has(k) && n <= MAX_CONFLICT_RETRIES);
      }).slice(0, this.maxPushRecords);
      if (rows.length === 0) break;
      for (const d of rows) {
        const k = keyOf(d.kind, d.localKey);
        attempts.set(k, (attempts.get(k) ?? 0) + 1);
        retryable.delete(k);
      }
      const items = await this.prepare(run, rows.map((d) => keyOf(d.kind, d.localKey)));
      for (const batch of this.batches(items)) {
        this.check(run);
        try {
          await this.send(run, batch, retryable);
        } catch (e) {
          if (e instanceof SyncHttpError && e.status === 403 && e.body?.error === 'email_unverified') {
            run.error = { code: 'email_unverified', message: 'Verify your email address to upload changes' };
            stopPushing = true;
            break;
          }
          throw e;
        }
      }
    }
    this.pruneTooLarge();
  }

  /** Forget too-large rows that are no longer dirty (deleted before ever syncing, or reset). */
  private pruneTooLarge(): void {
    if (this.tooLarge.size === 0) return;
    for (const k of [...this.tooLarge.keys()]) {
      const i = k.indexOf(US);
      const row = this.rowByKey(k.slice(0, i), k.slice(i + 1));
      if (!row || !row.dirty) {
        this.tooLarge.delete(k);
        this.failed.delete(k);
      }
    }
  }

  private async prepare(run: Run, keys: string[]): Promise<PushItem[]> {
    // Phase 1 (synchronous, a consistent snapshot): read each row, encode it, assign random ids.
    const drafts: Array<{ row: SyncRow; codec: RecordCodec; d: Record<string, unknown> | null }> = [];
    for (const k of keys) {
      const i = k.indexOf(US);
      const row = this.rowByKey(k.slice(0, i), k.slice(i + 1));
      if (!row || !row.dirty) continue;
      const entry = this.kinds.get(row.table_name);
      if (!entry) { this.unsyncable.set(k, row.rev); continue; }
      if (row.deleted) {
        // Never on the server and never carried an HLC: nothing to delete. A detached tombstone (HLC kept, A7) goes
        // out as a new tombstone (baseSeq null).
        if (!row.record_id || (row.server_seq === null && row.hlc === null)) {
          this.sql.execute('DELETE FROM sync_record WHERE table_name = ? AND local_key = ?', [row.table_name, row.local_key]);
          continue;
        }
        drafts.push({ row, codec: entry.codec, d: null });
        continue;
      }
      let d: Record<string, unknown> | null;
      try {
        d = entry.codec.encode(row.local_key, this.ctx);
      } catch (e) {
        if (e instanceof NeedParentIdError) { run.defer.add(k); continue; }
        // A codec/adapter that sizes its own rows (e.g. .bn files) signals "too large" the same way the cipher does.
        if (e instanceof RecordTooLargeError) { this.failRecord(run, k, row.rev, 'too_large', 'A change is too large to sync'); continue; }
        this.failRecord(run, k, row.rev, 'internal', 'A change could not be prepared for upload');
        continue;
      }
      if (d === null) {
        if (row.server_seq !== null && row.record_id) {
          // No longer syncable: the server keeps its last version; stop tracking this change.
          this.tracker.markSynced(row.table_name, row.local_key, {
            recordId: row.record_id, serverSeq: row.server_seq, hlc: row.hlc ?? '', baseJson: row.base_json, deleted: false, expectRev: row.rev,
          });
        } else {
          this.unsyncable.set(k, row.rev);
        }
        continue;
      }
      if (!row.record_id) {
        if (entry.codec.naturalKey?.(d)) { run.defer.add(k); continue; } // derived next run (ensureDerivedIds)
        const id = this.newId();
        this.tracker.assignRecordId(row.table_name, row.local_key, id);
        row.record_id = id;
      }
      drafts.push({ row, codec: entry.codec, d });
    }

    // Phase 2 (async): seal.
    const items: PushItem[] = [];
    for (const { row, codec, d } of drafts) {
      this.check(run);
      const k = keyOf(row.table_name, row.local_key);
      const h = this.localHlc(row);
      const id = row.record_id!;
      // D11: the batch is sealed as `b` and sent in the clear; a reseal push carries neither (14 B3).
      const reseal = row.reseal === 1;
      const batch = !reseal && row.batch ? row.batch : undefined;
      const tag = (rec: PushRecord): PushRecord => {
        if (batch) rec.batch = batch;
        if (reseal) rec.reseal = true;
        return rec;
      };
      if (d === null) {
        // Sealed tombstone (R1 H1): authenticates the delete and carries its HLC. Sealed even past the nonce budget.
        let tomb: Uint8Array;
        try {
          tomb = await this.o.cipher.seal(id, { t: codec.type, cv: codec.version, h, dev: this.dev, d: {}, del: true, ...(batch ? { b: batch } : {}) });
        } catch {
          this.failRecord(run, k, row.rev, 'crypto', 'A change could not be encrypted');
          continue;
        }
        items.push({ kind: row.table_name, localKey: row.local_key, rev: row.rev, h, baseJson: null,
          rec: tag({ id, baseSeq: row.server_seq, deleted: true, blob: b64urlEncode(tomb) }) });
        continue;
      }
      if (this.o.cipher.sealsThisEpoch >= SEAL_LIMIT) {
        run.error = { code: 'crypto', message: 'The encryption key has been used too often; it must be rotated' };
        if (!this.epochWarned) {
          this.epochWarned = true;
          try { this.o.onNeedNewEpoch?.(); } catch { /* host callback */ }
        }
        run.defer.add(k);
        continue;
      }
      let blob: Uint8Array;
      try {
        try {
          blob = await this.o.cipher.seal(id, { t: codec.type, cv: codec.version, h, dev: this.dev, d, ...(batch ? { b: batch } : {}) });
        } catch (e) {
          if (!(e instanceof RecordTooLargeError) || !batch) throw e;
          blob = await this.o.cipher.seal(id, { t: codec.type, cv: codec.version, h, dev: this.dev, d }); // D11: drop `b`
        }
      } catch (e) {
        if (e instanceof RecordTooLargeError) this.failRecord(run, k, row.rev, 'too_large', 'A change is too large to sync');
        else this.failRecord(run, k, row.rev, 'crypto', 'A change could not be encrypted');
        continue;
      }
      const rec: PushRecord = tag({ id, baseSeq: row.server_seq, deleted: false, blob: b64urlEncode(blob) });
      items.push({ kind: row.table_name, localKey: row.local_key, rev: row.rev, h, baseJson: JSON.stringify(d), rec });
    }
    return items;
  }

  /** A raised record limit (the host updated the cipher after `info`) gives every too-large row another try. */
  private releaseTooLarge(): void {
    const limit = this.o.cipher.maxJson;
    for (const [k, t] of this.tooLarge) {
      if (limit > t.limit) {
        this.tooLarge.delete(k);
        this.failed.delete(k);
      }
    }
  }

  private failRecord(run: Run, key: string, rev: number, code: ApiErrorCode | 'crypto' | 'internal', message: string): void {
    this.failed.set(key, rev);
    if (code === 'too_large') this.tooLarge.set(key, { rev, limit: this.o.cipher.maxJson });
    else this.tooLarge.delete(key);
    run.error = { code, message };
  }

  /** Split by record count and by JSON body size (`{"records":[...]}`). */
  private batches(items: PushItem[]): PushItem[][] {
    const out: PushItem[][] = [];
    let cur: PushItem[] = [];
    let bytes = 14;
    for (const it of items) {
      const size = JSON.stringify(it.rec).length + 1;
      if (cur.length > 0 && (cur.length >= this.maxPushRecords || bytes + size > this.maxPushBytes)) {
        out.push(cur);
        cur = [];
        bytes = 14;
      }
      cur.push(it);
      bytes += size;
    }
    if (cur.length > 0) out.push(cur);
    return out;
  }

  private async send(run: Run, batch: PushItem[], retryable: Set<string>): Promise<void> {
    let res: Awaited<ReturnType<ISyncTransport['push']>>;
    try {
      res = await this.o.transport.push(batch.map((b) => b.rec), run.signal);
    } catch (e) {
      if (e instanceof SyncHttpError && e.status === 413) {
        if (batch.length > 1) {
          const mid = Math.ceil(batch.length / 2);
          await this.send(run, batch.slice(0, mid), retryable);
          await this.send(run, batch.slice(mid), retryable);
          return;
        }
        const code = e.body?.error === 'quota_exceeded' ? 'quota_exceeded' : 'too_large';
        this.failRecord(run, keyOf(batch[0].kind, batch[0].localKey), batch[0].rev, code,
          code === 'quota_exceeded' ? 'The sync storage quota is full' : 'A change is too large to sync');
        return;
      }
      throw e;
    }
    // No abort check here: the server has accepted these records, so their acceptance is recorded first (R1 L12).
    const byId = new Map(batch.map((b) => [b.rec.id, b]));
    this.sql.transaction(() => {
      for (const a of res.accepted) {
        const it = byId.get(a.id);
        if (!it) continue;
        this.tracker.markSynced(it.kind, it.localKey, {
          recordId: it.rec.id, serverSeq: a.seq, hlc: it.h, baseJson: it.baseJson, deleted: it.rec.deleted, expectRev: it.rev,
        });
        run.result.pushed++;
        this.failed.delete(keyOf(it.kind, it.localKey));
        this.tooLarge.delete(keyOf(it.kind, it.localKey));
      }
    });
    for (const a of res.accepted) {
      const it = byId.get(a.id);
      if (it) this.receiveHlc(it.h);
    }
    this.check(run);
    if (res.conflicts.length === 0) return;

    // No server row although we sent a base: forget the base, so the retry goes out as new (or drop a tombstone).
    const real: EncryptedRecord[] = [];
    for (const c of res.conflicts) {
      const it = byId.get(c.id);
      if (!it) continue;
      if (c.current.seq === 0 && c.current.deleted && c.current.blob === null) {
        if (it.rec.deleted) {
          this.sql.execute('DELETE FROM sync_record WHERE table_name = ? AND local_key = ? AND deleted = 1', [it.kind, it.localKey]);
        } else {
          this.sql.execute('UPDATE sync_record SET server_seq = NULL, base_json = NULL WHERE table_name = ? AND local_key = ?',
            [it.kind, it.localKey]);
          retryable.add(keyOf(it.kind, it.localKey));
        }
        continue;
      }
      real.push(c.current);
    }
    if (real.length === 0) return;
    await this.applyRecords(run, real, undefined);
    for (const c of real) {
      const it = byId.get(c.id);
      if (!it) continue;
      const k = keyOf(it.kind, it.localKey);
      const row = this.rowByKey(it.kind, it.localKey);
      if (row?.dirty && !run.defer.has(k)) retryable.add(k);
    }
  }
}

interface PushItem { kind: string; localKey: string; rev: number; h: HlcString; baseJson: string | null; rec: PushRecord }

function merge(into: Effects, from: Effects): void {
  into.changed.push(...from.changed);
  into.copies.push(...from.copies);
  into.defer.push(...from.defer);
  into.conflicts += from.conflicts;
  into.conflictCopies += from.conflictCopies;
  into.applied += from.applied;
  into.opaque += from.opaque;
}

function httpMessage(e: SyncHttpError): string {
  switch (e.body?.error) {
    case 'rate_limited': return 'The sync server is busy; trying again later';
    case 'forbidden': return 'The sync server refused the request';
    case 'server_error': return 'The sync server had a problem';
    default: return e.status >= 500 ? 'The sync server had a problem' : 'The sync server rejected the request';
  }
}

/** A valid acct.settings payload, or null. */
function parseSettings(v: unknown): AccountSettings | null {
  if (!isPlainObject(v) || typeof v.syncWriting !== 'boolean') return null;
  const g = v.purgeGen;
  const purgeGen = typeof g === 'number' && Number.isSafeInteger(g) && g >= 0 ? g : 0;
  return { syncWriting: v.syncWriting, purgeGen };
}

function emptyResult(): SyncResult {
  return { pulled: 0, pushed: 0, conflicts: 0, conflictCopies: 0, opaque: 0 };
}

/**
 * The worker's sync host (S4, design §6): `{op:'sync'}` requests (configure/account/api/status/syncNow) over
 * SyncApiClient + AccountClient + SyncEngine, and local-write notifications for push scheduling.
 *
 * Security (keys live in this worker only):
 * - every `account` result is sanitised to `AccountResult` (`{ resumed }`, `{ recoveryCode }` or null), never keys;
 * - `api` results are plain server JSON (device names are opened here; the export is ciphertext + metadata);
 * - every error leaving `handle` is rebuilt as a `SyncHostError` with a fixed message and a code, so no password,
 *   key, token, recovery code or record content can ride along in a message;
 * - `syncStatus` events carry the core `SyncStatus` only (fixed error messages).
 *
 * State lives per opened database (`ctx.sql`): a wipe closes it, and the next request builds fresh state over the new
 * database. Persisted config: `setting` rows (category `web`, keys `sync.*`). With `remember` the keys are kept in
 * IndexedDB (`IndexedDbSecretStore`, `kth-secrets`); without, in memory only, so after a leader change (a new worker)
 * the session is `locked` until the user signs in again.
 *
 * Shape follows the desktop host (`DesktopSyncService`): resume only when signed in before; sign-out stops the engine,
 * uninstalls the tracker and deletes the secrets; key rotation runs `reencryptAll`; `onWipe` deletes local data (web
 * only: `ctx.wipe()`, then the handler's `onWipe` deletes `kth-secrets` and `kth-user-data`).
 * No side effects at module load.
 */
import { Sync } from '@bible/core/browser';
import type { ExtCtx } from '../handler';
import { IndexedDbSecretStore } from '../IndexedDbSecretStore';
import { createHostFetch } from '../../phone/nativeHttp';
import { KeystoreSecretStore } from '../../phone/keystoreSecretStore';
import { createAutoBackupStore, parseBackupName, type AutoBackupStore } from '../autoBackups';
import { exportBackup } from '../backupExport';
import type {
  AccountClientMethods, AccountResult, EngineMethod, HistoryMethod, ModuleRef, SyncApiMethod, UserDbRequest,
} from '../protocol';
import {
  cleanModuleRefs, createModuleResolver, planModuleRemap, remapModuleIds, MODULE_ID_TABLES, type WebModuleResolver,
} from './moduleResolver';
import { createWorkerScheduler } from './scheduler';

/** R1 M1: wait briefly for the server's advertised record limit before the first sync, so it runs under that limit. */
const INFO_WAIT_MS = 5000;
export async function applyServerLimit(info: () => Promise<{ maxRecordBytes?: number }>, cipher: { setMaxRecordBytes(n: number): void }, waitMs = INFO_WAIT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const i = await Promise.race([
      info(),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); }),
    ]);
    if (i && i.maxRecordBytes !== undefined) cipher.setMaxRecordBytes(i.maxRecordBytes);
  } catch { /* keep the default */ } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export interface SyncHost {
  handle(req: Extract<UserDbRequest, { op: 'sync' }>, ctx: ExtCtx): Promise<unknown>;
  notifyLocalChange(tables: string[]): void;
}

export interface SyncHostOptions {
  fetch: typeof fetch;
  indexedDB: IDBFactory;
  origin: string;
  now?: () => number;
  timers?: Sync.SyncTimers;
  online?: EventTarget;
  /** For the device name (browser + OS). Default `navigator.userAgent`. */
  userAgent?: string;
  /** Test seams for AccountClient (Argon2 cost, strength floor, random source, KDF). */
  account?: Pick<Sync.AccountClientDeps, 'kdfCost' | 'minStrength' | 'random' | 'kdf'>;
  /** Engine tuning (tests). */
  engine?: { debounceMs?: number; pageSize?: number };
  /** Automatic backups (OPFS `kth-backups/`). Tests pass one over a fake directory. */
  backups?: AutoBackupStore;
  /**
   * Phone build (A2, design P3.4): bearer auth over native HTTP (`hostCall('native.http')`), secrets in the Android
   * Keystore (`native.secrets`), any https server URL (the app origin is not the server), and no timer-driven sync:
   * the engine runs on local writes and on the foreground `syncNow` only. Default: the Vite mode is `android`.
   */
  phone?: boolean;
}

/** How often a signed-in worker checks whether a daily backup is due (it writes one only when the newest is over 24 h old). */
export const DAILY_BACKUP_CHECK_MS = 6 * 60 * 60 * 1000;
/** How long `beforeKeyChange` waits for an aborted run to end. */
const RUN_SETTLE_MS = 5000;

/** A device as the account screens show it: the sealed name opened in the worker ('' when it does not open). */
export interface WebDevice {
  id: string; name: string; createdAt: string; lastSeenAt: string; userAgent: string | null; current: boolean;
}

/**
 * Codes a sync request can fail with (the `code` of the wire error):
 * AccountError codes (`invalid_credentials`, `damaged_keys`, `unsafe_kdf`, `invalid_recovery_code`, `not_signed_in`),
 * `weak_password`, server ApiErrorCodes (`bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict_email`,
 * `email_unverified`, `quota_exceeded`, `too_large`, `rate_limited`, `signup_closed`, `server_error`), `network`,
 * `not_configured`, `unknown_method`, `internal`; 0235: `conflict_username`, `unsupported_auth`, the HistoryClient
 * refusals (`not_idle`, `system_batch`, `unknown_batch`, `failed`).
 */
export type SyncHostErrorCode =
  | Sync.AccountErrorCode | Sync.ApiErrorCode | Sync.HistoryErrorCode
  | 'weak_password' | 'network' | 'not_configured' | 'unknown_method' | 'internal';

export class SyncHostError extends Error {
  constructor(readonly code: SyncHostErrorCode, message: string, name = 'SyncHostError') {
    super(message);
    this.name = name;
  }
}

const SETTING_CATEGORY = 'web';
const K = {
  baseUrl: 'sync.baseUrl', remember: 'sync.remember', modules: 'sync.modules', deviceId: 'sync.deviceId',
  signedIn: 'sync.signedIn', email: 'sync.email',
} as const;

const ACCOUNT_METHODS: ReadonlySet<string> = new Set<keyof AccountClientMethods>([
  'signUp', 'signIn', 'signInWithRecoveryCode', 'resume', 'changePassword', 'regenerateRecoveryCode', 'rotateKeys',
  'startOver', 'signOut', 'deleteAccount',
  'setMode', 'mode', 'addOrChangeEmail', 'resendEmailVerification', 'removeEmail', 'setUsername', 'profile', 'resetMode', 'restoreWithEmailLink',
  'deleteHistory',
]);
const HISTORY_METHODS: ReadonlySet<string> = new Set<HistoryMethod>([
  'deleted', 'versions', 'activity', 'restore', 'restoreVersion', 'undo', 'recordFor',
]);
const ENGINE_METHODS: ReadonlySet<string> = new Set<EngineMethod>([
  'setSyncWriting', 'getSyncWriting', 'confirmDeletes', 'keepMine', 'keepDeleted',
]);
const API_METHODS: ReadonlySet<string> = new Set<SyncApiMethod>([
  'info', 'account', 'devices', 'revokeDevice', 'exportAll', 'reset', 'resendVerification', 'verifyEmail', 'setDeviceName',
]);
const API_ERROR_CODES: ReadonlySet<string> = new Set<Sync.ApiErrorCode>([
  'bad_request', 'unauthorized', 'forbidden', 'not_found', 'conflict_email', 'email_unverified', 'quota_exceeded',
  'too_large', 'rate_limited', 'signup_closed', 'server_error', 'conflict_username', 'unsupported_auth',
]);
const STATUS_CODES: Record<number, Sync.ApiErrorCode> = {
  400: 'bad_request', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 409: 'conflict_email', 413: 'too_large',
  429: 'rate_limited',
};

/** Tracked user tables (sync kind -> table), for `notifyLocalChange` and `changed` events. */
const TRACKED = Sync.coreTrackedTables();
const TRACKED_TABLES: ReadonlySet<string> = new Set(TRACKED.map((t) => t.table));
const TABLE_OF_KIND: ReadonlyMap<string, string> = new Map(TRACKED.map((t) => [t.kind, t.table]));

/** Rebuild any error as a SyncHostError with a fixed message (never the original message: it may echo input). */
export function sanitizeSyncError(err: unknown): SyncHostError {
  if (err instanceof SyncHostError) return err;
  if (err instanceof Sync.AccountError) return new SyncHostError(err.code, err.message, 'AccountError');
  if (err instanceof Sync.HistoryError) return new SyncHostError(err.code, err.message, 'HistoryError');
  if (err instanceof Sync.WeakPasswordError) return new SyncHostError('weak_password', 'Password is too weak', 'WeakPasswordError');
  if (err instanceof Sync.SyncHttpError) {
    const body = err.body?.error;
    const code: Sync.ApiErrorCode = body && API_ERROR_CODES.has(body)
      ? body
      : STATUS_CODES[err.status] ?? (err.status >= 500 ? 'server_error' : 'bad_request');
    return new SyncHostError(code, `The server refused the request (${code})`, 'SyncHttpError');
  }
  if (err instanceof Sync.SyncNetworkError) return new SyncHostError('network', 'Network request failed', 'SyncNetworkError');
  if (err instanceof Sync.SyncResponseError) return new SyncHostError('server_error', 'Malformed server response', 'SyncResponseError');
  return new SyncHostError('internal', 'Sync request failed');
}

const bad = (what: string): never => { throw new SyncHostError('bad_request', `Invalid ${what}`); };
function str(v: unknown, what: string): string { return typeof v === 'string' ? v : bad(what); }
function bool(v: unknown, what: string): boolean { return typeof v === 'boolean' ? v : bad(what); }
/** `x` or `{ [key]: x }` (both shapes are accepted for the one-field API requests). */
function field(v: unknown, key: string, what: string): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && v !== null && typeof (v as Record<string, unknown>)[key] === 'string') {
    return (v as Record<string, string>)[key];
  }
  return bad(what);
}

/** "Firefox on Linux" style, without version numbers. */
export function deviceNameFromUserAgent(ua: string | undefined): string {
  const s = ua ?? '';
  const browser =
    /Edg(e|A|iOS)?\//.test(s) ? 'Edge'
      : /OPR\/|Opera/.test(s) ? 'Opera'
        : /SamsungBrowser\//.test(s) ? 'Samsung Internet'
          : /Firefox\/|FxiOS\//.test(s) ? 'Firefox'
            : /Chrome\/|CriOS\/|Chromium\//.test(s) ? 'Chrome'
              : /Safari\//.test(s) ? 'Safari'
                : 'Browser';
  const os =
    /iPhone|iPad|iPod/.test(s) ? 'iOS'
      : /Android/.test(s) ? 'Android'
        : /CrOS/.test(s) ? 'ChromeOS'
          : /Windows/.test(s) ? 'Windows'
            : /Mac OS X|Macintosh/.test(s) ? 'macOS'
              : /Linux/.test(s) ? 'Linux'
                : '';
  return os ? `${browser} on ${os}` : browser;
}

/** An email (a login with an `@`), else undefined: usernames are never shown as an email. */
function emailOf(login: string | null | undefined): string | undefined {
  return login && login.includes('@') ? login : undefined;
}

function randomHex(bytes: number): string {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(bytes));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// --- persisted settings ----------------------------------------------------------------------------------------

function readSetting(sql: Sync.ISql, key: string): string | null {
  const row = sql.queryOne<{ value: string | null }>(
    'SELECT value FROM setting WHERE category = ? AND key = ?', [SETTING_CATEGORY, key]);
  return row?.value ?? null;
}
function writeSetting(sql: Sync.ISql, key: string, value: string | null, type: 'string' | 'bool' | 'json' = 'string'): void {
  if (value === null) {
    sql.execute('DELETE FROM setting WHERE category = ? AND key = ?', [SETTING_CATEGORY, key]);
    return;
  }
  sql.execute(
    `INSERT INTO setting (category, key, value, value_type) VALUES (?, ?, ?, ?)
     ON CONFLICT (category, key) DO UPDATE SET value = excluded.value, value_type = excluded.value_type`,
    [SETTING_CATEGORY, key, value, type],
  );
}

interface SyncConfig { baseUrl: string; remember: boolean; modules: ModuleRef[] }

function readConfig(sql: Sync.ISql): SyncConfig | null {
  const baseUrl = readSetting(sql, K.baseUrl);
  if (!baseUrl) return null;
  let modules: ModuleRef[] = [];
  try { modules = cleanModuleRefs(JSON.parse(readSetting(sql, K.modules) ?? '[]')); } catch { modules = []; }
  return { baseUrl, remember: readSetting(sql, K.remember) === 'true', modules };
}
function writeConfig(sql: Sync.ISql, c: SyncConfig): void {
  sql.transaction(() => {
    writeSetting(sql, K.baseUrl, c.baseUrl);
    writeSetting(sql, K.remember, c.remember ? 'true' : 'false', 'bool');
    writeSetting(sql, K.modules, JSON.stringify(c.modules), 'json');
  });
}

// --- secrets ---------------------------------------------------------------------------------------------------

const SECRET_NAMES: readonly Sync.SecretName[] = ['sync.unlocked', 'sync.token'];

/**
 * `remember` on: IndexedDB (`kth-secrets`); off: memory. Switching carries the current values across and deletes them
 * from the old place. IndexedDB is never opened while `remember` has been off for this database's whole session.
 */
class WebSecretStore implements Sync.ISecretStore {
  private readonly memory = new Sync.MemorySecretStore();
  private persistentStore: IndexedDbSecretStore | null = null;
  private persistentUsed: boolean;
  /**
   * Every operation runs after the previous one: a `set` landing in the middle of `setRemember` (a sign-in racing a
   * configure) would otherwise go to the store being emptied, and two overlapping `setRemember` calls (remember
   * toggled twice quickly) could leave the keys in IndexedDB although the last choice was "do not remember".
   */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly idb: IDBFactory, private remember: boolean) {
    this.persistentUsed = remember;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private get persistent(): IndexedDbSecretStore {
    this.persistentUsed = true;
    this.persistentStore ??= new IndexedDbSecretStore({ indexedDB: this.idb });
    return this.persistentStore;
  }
  private get active(): Sync.ISecretStore { return this.remember ? this.persistent : this.memory; }

  get persistence(): 'persistent' | 'memory' { return this.remember ? 'persistent' : 'memory'; }
  get(name: Sync.SecretName) { return this.serial(() => this.active.get(name)); }
  set(name: Sync.SecretName, value: Uint8Array) { return this.serial(() => this.active.set(name, value)); }
  delete(name: Sync.SecretName): Promise<void> {
    return this.serial(async () => {
      await this.memory.delete(name);
      if (this.persistentUsed) await this.persistent.delete(name);
    });
  }

  /** Sign-out: every value, and the IndexedDB wrapping key with them. */
  deleteAll(): Promise<void> {
    return this.serial(async () => {
      for (const n of SECRET_NAMES) await this.memory.delete(n);
      if (this.persistentUsed) await this.persistent.deleteAll();
    });
  }

  setRemember(on: boolean): Promise<void> {
    return this.serial(() => this.switchTo(on));
  }

  private async switchTo(on: boolean): Promise<void> {
    if (on === this.remember) return;
    const from = this.active;
    const to = on ? this.persistent : this.memory;
    for (const n of SECRET_NAMES) {
      let v: Uint8Array | null = null;
      try { v = await from.get(n); } catch { v = null; }
      if (v) {
        try { await to.set(n, v); } finally { v.fill(0); }
      }
    }
    this.remember = on;
    if (on) {
      for (const n of SECRET_NAMES) await this.memory.delete(n);
    } else {
      try { await this.persistent.deleteAll(); } catch { /* nothing stored, or the store is gone */ }
    }
  }

  close(): void {
    this.persistentStore?.close();
  }
}

/** The secret store surface the host uses (web: `WebSecretStore`; phone: `PhoneSecretStore`). */
interface HostSecretStore extends Sync.ISecretStore {
  deleteAll(): Promise<void>;
  setRemember(on: boolean): Promise<void>;
  close(): void;
}

/** Phone: always the Keystore (persistent); "remember" has no meaning because nothing is kept in memory only. */
class PhoneSecretStore implements HostSecretStore {
  readonly persistence = 'persistent' as const;
  constructor(private readonly inner: KeystoreSecretStore) {}
  get(name: Sync.SecretName) { return this.inner.get(name); }
  set(name: Sync.SecretName, value: Uint8Array) { return this.inner.set(name, value); }
  delete(name: Sync.SecretName) { return this.inner.delete(name); }
  deleteAll() { return this.inner.deleteAll(); }
  setRemember(): Promise<void> { return Promise.resolve(); }
  close(): void { /* nothing held open */ }
}

/** Phone server URLs: https, or plain http only for a local development server. */
function phoneUrlAllowed(url: URL): boolean {
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname);
}

// --- per-database state ----------------------------------------------------------------------------------------

interface Bundle { baseUrl: string; api: Sync.SyncApiClient; account: Sync.AccountClient }

interface DbState {
  sql: Sync.ISql;
  ctx: ExtCtx;
  status: Sync.SyncStatusStore;
  secrets: HostSecretStore;
  resolver: WebModuleResolver;
  deviceId: string;
  config: SyncConfig | null;
  bundle: Bundle | null;
  tracker: Sync.ChangeTracker | null;
  engine: Sync.SyncEngine | null;
  cipher?: Sync.RecordCipher;
  /** 0235: Recently deleted / item history / Activity, over the current engine (null while signed out or locked). */
  history: Sync.HistoryClient | null;
  /** Device id -> opened name, for Activity (filled before each history call; best effort). */
  deviceNames: Map<string, string>;
  /** The login (email or username) typed at sign-in / sign-up, until `onUnlocked` has stored it. */
  pendingLogin?: string;
  /** Timer of the daily-backup check (cleared on stop, sign-out and wipe). */
  dailyTimer?: unknown;
  ready: Promise<void>;
  /** Tail of the configure queue: configures run one at a time, in arrival order. */
  configuring: Promise<unknown>;
  unsubscribe: () => void;
  disposed: boolean;
}

const SIGNED_OUT: Partial<Sync.SyncStatus> = {
  state: 'signed-out', accountEmail: undefined, lastSyncedAt: undefined, error: undefined, pending: 0, opaque: 0,
};

export function createSyncHost(o: SyncHostOptions): SyncHost {
  const phone = o.phone ?? import.meta.env.MODE === 'android';
  let state: DbState | null = null;
  /** The last configuration, kept across a wipe so the fresh database gets it back. */
  let lastConfig: SyncConfig | null = null;
  const workerScheduler = createWorkerScheduler({ timers: o.timers, online: o.online });
  // Phone: no interval and no `online` trigger (nothing runs while the app is in the background); foreground syncNow only.
  const scheduler: Sync.SyncScheduler = phone ? { every: () => () => undefined, onOnline: () => () => undefined } : workerScheduler;
  const backups = o.backups ?? createAutoBackupStore();
  const defaultTimers: Sync.SyncTimers = {
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
  };
  const deviceName = (): string => deviceNameFromUserAgent(o.userAgent ?? globalThis.navigator?.userAgent);

  const isOpen = (s: DbState): boolean => {
    try { return s.sql.isOpen(); } catch { return false; }
  };

  function dispose(s: DbState): void {
    if (s.disposed) return;
    s.disposed = true;
    try { s.engine?.stop(); } catch { /* engine already stopped */ }
    s.engine = null;
    s.unsubscribe();
    s.secrets.close();
    stopDaily(s);
    s.history = null;
    if (state === s) state = null;
  }

  function stopDaily(s: DbState): void {
    if (s.dailyTimer === undefined) return;
    try { (o.timers ?? defaultTimers).clearTimeout(s.dailyTimer); } catch { /* timers gone */ }
    s.dailyTimer = undefined;
  }

  /** Daily backup: now (when the newest is over 24 h old) and every 6 h while signed in. A failure sets the warning. */
  function scheduleDaily(s: DbState): void {
    stopDaily(s);
    const tick = (): void => {
      if (s.disposed || !s.engine) return;
      void backups.maybeDaily(() => makeBackup(s)).catch(() => {
        if (!s.disposed) s.status.set({ warning: { code: 'backup_failed', message: 'An automatic backup could not be made' } });
      });
      s.dailyTimer = (o.timers ?? defaultTimers).setTimeout(tick, DAILY_BACKUP_CHECK_MS);
    };
    tick();
  }

  async function makeBackup(s: DbState): Promise<Uint8Array> {
    return (await exportBackup(s.sql)).bytes;
  }

  function emitStatus(s: DbState): void {
    if (s.disposed) return;
    // The database went away under us (a wipe that did not come through the account flow): drop this state.
    if (!isOpen(s)) { dispose(s); return; }
    s.ctx.emit({ event: 'syncStatus', status: s.status.getSnapshot() });
  }

  function deviceIdFor(sql: Sync.ISql): string {
    let id = readSetting(sql, K.deviceId);
    if (!id || !/^[0-9a-f]{16}$/.test(id)) {
      id = randomHex(8);
      writeSetting(sql, K.deviceId, id);
    }
    return id;
  }

  function ensureState(ctx: ExtCtx): DbState {
    if (state && state.sql === ctx.sql && !state.disposed) {
      state.ctx = ctx;
      return state;
    }
    if (state) dispose(state);
    const sql = ctx.sql;
    let config = readConfig(sql);
    if (!config && lastConfig) {
      config = { ...lastConfig, modules: [...lastConfig.modules] };
      writeConfig(sql, config);
    }
    if (config) lastConfig = config;
    const signedIn = config !== null && readSetting(sql, K.signedIn) === 'true';
    const email = emailOf(readSetting(sql, K.email));
    const s: DbState = {
      sql, ctx,
      status: Sync.createSyncStatusStore(signedIn ? { state: 'locked', accountEmail: email } : { state: 'signed-out' }),
      secrets: phone
        ? new PhoneSecretStore(new KeystoreSecretStore((api, m, a) => s.ctx.hostCall(api, m, a)))
        : new WebSecretStore(o.indexedDB, config?.remember ?? false),
      resolver: createModuleResolver(config?.modules ?? []),
      deviceId: deviceIdFor(sql),
      config, bundle: null, tracker: null, engine: null, history: null, deviceNames: new Map(),
      ready: Promise.resolve(), configuring: Promise.resolve(), unsubscribe: () => undefined, disposed: false,
    };
    state = s;
    s.unsubscribe = s.status.subscribe(() => emitStatus(s));
    if (config) buildBundle(s, config.baseUrl);
    if (signedIn) s.ready = resumeOnce(s).then(() => undefined);
    emitStatus(s);
    return s;
  }

  /** Signed in before: try the stored keys; without them the session is `locked` until the user signs in again. */
  async function resumeOnce(s: DbState): Promise<boolean> {
    const email = emailOf(readSetting(s.sql, K.email));
    try {
      const u = await s.bundle!.account.resume();
      if (!u && !s.disposed) s.status.set({ state: 'locked', accountEmail: email });
      return u !== null;
    } catch {
      if (!s.disposed) s.status.set({ state: 'locked', accountEmail: email });
      return false;
    }
  }

  function buildBundle(s: DbState, baseUrl: string): void {
    const ref: { current: Bundle | null } = { current: null };
    const api = new Sync.SyncApiClient({
      baseUrl,
      auth: phone ? { kind: 'bearer', token: () => Sync.loadSyncToken(s.secrets) } : { kind: 'cookie' },
      fetch: phone ? createHostFetch((api, m, a) => s.ctx.hostCall(api, m, a)) : o.fetch,
      // A 401 on an authenticated call means the server dropped the session; a failed sign-in is not a lock.
      onUnauthorized: () => {
        if (ref.current?.account.unlocked && !s.disposed) s.status.set({ state: 'locked' });
      },
    });
    const account = new Sync.AccountClient({
      api, secrets: s.secrets, status: s.status, deviceId: s.deviceId, deviceName,
      kdf: o.account?.kdf, kdfCost: o.account?.kdfCost, minStrength: o.account?.minStrength, random: o.account?.random,
      wantToken: phone,
      onUnlocked: (u) => onUnlocked(s, u, ref.current),
      onSignedOut: () => onSignedOut(s),
      onWipe: () => onWipe(s),
      beforeKeyChange: () => stopEngineAndSettle(s),
    });
    ref.current = { baseUrl, api, account };
    s.bundle = ref.current;
  }

  /** Stop the engine and wait (bounded) for its aborted run to end, so no old-epoch push is in flight (0235 D7). */
  async function stopEngineAndSettle(s: DbState): Promise<void> {
    try { s.engine?.stop(); } catch { /* see dispose */ }
    stopDaily(s);
    if (s.status.getSnapshot().state !== 'syncing') return;
    await new Promise<void>((resolve) => {
      let off: () => void = () => undefined;
      const timer = setTimeout(() => { off(); resolve(); }, RUN_SETTLE_MS);
      off = s.status.subscribe(() => {
        if (s.status.getSnapshot().state === 'syncing') return;
        clearTimeout(timer);
        off();
        resolve();
      });
    });
  }

  async function onUnlocked(s: DbState, u: Sync.UnlockedAccount, bundle: Bundle | null): Promise<void> {
    // A client replaced by a configure (new baseUrl) while its sign-in was in flight must not start an engine.
    if (s.disposed || !bundle || s.bundle !== bundle) return;
    try { s.engine?.stop(); } catch { /* see dispose */ }
    const tracker = Sync.createChangeTracker(s.sql);
    tracker.install(TRACKED);
    tracker.state.set('device_id', s.deviceId);
    s.tracker = tracker;
    const cipher = Sync.createRecordCipher(u, o.account?.random);
    // The server advertises its record limit in info: wait briefly for it so the first run uses it (default on timeout);
    // the engine also retries rows skipped as too large once the limit is raised.
    s.cipher = cipher;
    await applyServerLimit(() => bundle.api.info(), cipher);
    if (s.disposed || s.bundle !== bundle || s.cipher !== cipher) return;
    const codecs = Sync.createCodecRegistry(Sync.createCoreCodecs({ extKvSyncs: () => false }));
    const engine = new Sync.SyncEngine({
      sql: s.sql, tracker, codecs,
      // 0235 section 13: "Sync my writing" is off until the user turns it on.
      syncWritingDefault: false,
      // 0235 section 5: an automatic backup before the first pull and when the receive brake trips. A failure sets the
      // `backup_failed` status warning (the engine does that) and never blocks sync.
      onBackup: async () => { await backups.write('event', await makeBackup(s)); },
      cipher, transport: bundle.api.transport(), unlocked: u,
      hlc: Sync.createHlc(s.deviceId, tracker.state.get('hlc_last') as Sync.HlcString | undefined),
      status: s.status, modules: s.resolver, now: o.now, random: o.account?.random,
      timers: o.timers, debounceMs: o.engine?.debounceMs, pageSize: o.engine?.pageSize,
      onApplied: (rows) => {
        const tables = [...new Set(rows.map((r) => TABLE_OF_KIND.get(r.kind) ?? r.kind))];
        if (tables.length > 0 && !s.disposed) s.ctx.emit({ event: 'changed', tables });
      },
    });
    s.engine = engine;
    s.history = new Sync.HistoryClient({
      api: bundle.api, cipher, engine, status: s.status, tracker, codecs,
      deviceName: (dev) => s.deviceNames.get(dev),
    });
    const login = s.pendingLogin ?? readSetting(s.sql, K.email) ?? s.status.getSnapshot().accountEmail ?? undefined;
    s.pendingLogin = undefined;
    writeSetting(s.sql, K.signedIn, 'true', 'bool');
    writeSetting(s.sql, K.email, login ?? null);
    if (emailOf(login)) s.status.set({ accountEmail: emailOf(login) });
    // The login is not known after a start-over or a restore in a fresh session: read it from the sealed profile once.
    if (!login) void fillLogin(s, bundle);
    engine.start(scheduler);
    scheduleDaily(s);
    if (bundle.account.consumeReencrypt()) void engine.reencryptAll().catch(() => undefined);
  }

  /** After a start-over / restore in a fresh session the login is not known locally: read the sealed profile once (best effort). */
  async function fillLogin(s: DbState, bundle: Bundle): Promise<void> {
    try {
      const p = await bundle.account.profile();
      if (s.disposed || s.bundle !== bundle || !bundle.account.unlocked) return;
      const login = p.email ?? p.username;
      if (!login) return;
      writeSetting(s.sql, K.email, login);
      if (p.email) s.status.set({ accountEmail: p.email });
    } catch { /* cosmetic */ }
  }

  async function onSignedOut(s: DbState): Promise<void> {
    try { s.engine?.stop(); } catch { /* see dispose */ }
    s.engine = null;
    s.history = null;
    stopDaily(s);
    if (isOpen(s)) {
      try { (s.tracker ?? Sync.createChangeTracker(s.sql)).uninstall(); } catch { /* no sync tables */ }
      try {
        writeSetting(s.sql, K.signedIn, null);
        writeSetting(s.sql, K.email, null);
      } catch { /* database closing */ }
    }
    s.tracker = null;
    try { await s.secrets.deleteAll(); } catch { /* the store may already be gone */ }
    s.status.set(SIGNED_OUT);
  }

  async function onWipe(s: DbState): Promise<void> {
    const ctx = s.ctx;
    dispose(s);
    // The automatic backups hold the data being wiped: they go with it (a failure to clear must not stop the wipe).
    try { await backups.clear(); } catch { /* nothing to clear */ }
    await ctx.wipe();
  }

  // --- actions -------------------------------------------------------------------------------------------------

  /**
   * One configure at a time: two overlapping ones (the catalog re-sent while the user flips "remember") would
   * interleave their config writes, remember switches and bundle rebuilds.
   */
  function configure(s: DbState, req: Extract<UserDbRequest, { action: 'configure' }>): Promise<Sync.SyncStatus> {
    const run = s.configuring.then(() => configureNow(s, req), () => configureNow(s, req));
    s.configuring = run.catch(() => undefined);
    return run;
  }

  async function configureNow(s: DbState, req: Extract<UserDbRequest, { action: 'configure' }>): Promise<Sync.SyncStatus> {
    let url: URL;
    try { url = new URL(str(req.baseUrl, 'baseUrl')); } catch { return bad('baseUrl'); }
    if (phone ? !phoneUrlAllowed(url) : url.origin !== o.origin || (url.protocol !== 'https:' && url.protocol !== 'http:')) bad('baseUrl');
    const baseUrl = url.origin + url.pathname.replace(/\/+$/, '');
    const incoming = cleanModuleRefs(req.modules);
    await s.ready;
    const previous = s.config;
    // The persisted choice is authoritative: `remember` only seeds the first configure ever (see `setRemember`).
    const remember = previous ? previous.remember : req.remember === undefined ? false : bool(req.remember, 'remember');
    // A catalog that is not loaded yet (empty) keeps the last known one.
    const modules = incoming.length > 0 ? incoming : previous?.modules ?? [];
    if (previous) {
      const moves = planModuleRemap(previous.modules, modules);
      if (moves.length > 0 && remapModuleIds(s.sql, moves) > 0) s.ctx.emit({ event: 'changed', tables: [...MODULE_ID_TABLES] });
    }
    s.resolver.update(modules);
    const config: SyncConfig = { baseUrl, remember, modules };
    writeConfig(s.sql, config);
    s.config = config;
    lastConfig = config;
    await s.secrets.setRemember(remember);
    if (!s.bundle || s.bundle.baseUrl !== baseUrl) {
      const hadSession = readSetting(s.sql, K.signedIn) === 'true';
      try { s.engine?.stop(); } catch { /* see dispose */ }
      s.engine = null;
      buildBundle(s, baseUrl);
      if (hadSession) {
        const ready = resumeOnce(s).then(() => undefined);
        s.ready = ready;
        await ready;
      }
    }
    return s.status.getSnapshot();
  }

  /** The user's explicit remember choice. Serialised with `configure`; needs a configuration to persist into. */
  function setRemember(s: DbState, remember: boolean): Promise<Sync.SyncStatus> {
    const run = s.configuring.then(() => setRememberNow(s, remember), () => setRememberNow(s, remember));
    s.configuring = run.catch(() => undefined);
    return run;
  }

  async function setRememberNow(s: DbState, remember: boolean): Promise<Sync.SyncStatus> {
    await s.ready;
    if (!s.config) throw new SyncHostError('not_configured', 'Sync is not configured');
    const config: SyncConfig = { ...s.config, remember };
    writeConfig(s.sql, config);
    s.config = config;
    lastConfig = config;
    await s.secrets.setRemember(remember);
    return s.status.getSnapshot();
  }

  function requireBundle(s: DbState): Bundle {
    if (!s.bundle) throw new SyncHostError('not_configured', 'Sync is not configured');
    return s.bundle;
  }

  async function account(s: DbState, method: string, args: unknown[]): Promise<AccountResult> {
    if (!ACCOUNT_METHODS.has(method)) throw new SyncHostError('unknown_method', 'Unknown account method');
    const a = requireBundle(s).account;
    const code = (r: { recoveryCode: string }): AccountResult => ({ recoveryCode: String(r.recoveryCode) });
    /** Remember the login typed (email or username) for the unlock screen; `onUnlocked` stores it. */
    const typed = (login: string): string => { s.pendingLogin = login.trim(); return login; };
    switch (method as keyof AccountClientMethods) {
      case 'signUp': {
        const first = args[0];
        let r: { recoveryCode: string; syncWriting: boolean };
        if (typeof first === 'object' && first !== null) {
          // 0235 object form: ({ email?, username?, password, private?, syncWriting? }, consent)
          const f = first as Record<string, unknown>;
          const consent = args[1] as { terms?: unknown; ageConfirmed?: unknown } | undefined;
          if (consent?.terms !== true || consent.ageConfirmed !== true) bad('consent');
          const email = f.email === undefined || f.email === '' ? undefined : str(f.email, 'email');
          const username = f.username === undefined || f.username === '' ? undefined : str(f.username, 'username');
          s.pendingLogin = (username ?? email ?? '').trim() || undefined;
          r = await a.signUp({
            ...(email ? { email } : {}), ...(username ? { username } : {}), password: str(f.password, 'password'),
            consent: { terms: true, ageConfirmed: true },
            private: f.private === true, syncWriting: f.syncWriting === true,
          });
        } else {
          const consent = args[2] as { terms?: unknown; ageConfirmed?: unknown } | undefined;
          if (consent?.terms !== true || consent.ageConfirmed !== true) bad('consent');
          typed(str(args[0], 'email'));
          r = await a.signUp(str(args[0], 'email'), str(args[1], 'password'), { terms: true, ageConfirmed: true });
        }
        s.pendingLogin = undefined;
        // The sign-up checkbox: the engine owns the setting record (never inside an onApplied callback: we are not in one).
        try { await s.engine?.setSyncWriting(r.syncWriting); } catch { /* the setting is retried by the toggle; status shows sync errors */ }
        return code(r);
      }
      case 'signIn':
        await a.signIn(typed(str(args[0], 'login')), str(args[1], 'password'));
        s.pendingLogin = undefined;
        return null;
      case 'signInWithRecoveryCode': {
        const r = code(await a.signInWithRecoveryCode(typed(str(args[0], 'login')), str(args[1], 'recovery code'), str(args[2], 'password')));
        s.pendingLogin = undefined;
        return r;
      }
      case 'resume': {
        // Unlocked but the server dropped the session (401 -> locked): the user has to sign in again.
        if (a.unlocked) return { resumed: s.status.getSnapshot().state !== 'locked' };
        // Never signed in on this database: nothing to resume (and the status stays signed-out, not locked).
        if (readSetting(s.sql, K.signedIn) !== 'true') return { resumed: false };
        return { resumed: await resumeOnce(s) };
      }
      case 'changePassword':
        await a.changePassword(str(args[0], 'password'), str(args[1], 'password'), bool(args[2] ?? false, 'signOutOthers'));
        return null;
      case 'regenerateRecoveryCode':
        return code(await a.regenerateRecoveryCode(str(args[0], 'password')));
      case 'rotateKeys':
        return code(await a.rotateKeys(str(args[0], 'password')));
      case 'startOver': {
        const email = args[2] === undefined || args[2] === '' ? undefined : str(args[2], 'email');
        return code(await a.startOver(str(args[0], 'token'), str(args[1], 'password'), email));
      }
      case 'signOut': {
        const opts = args[0] as { wipeLocal?: unknown } | undefined;
        await a.signOut({ wipeLocal: opts?.wipeLocal === true });
        return null;
      }
      case 'deleteAccount':
        await a.deleteAccount(str(args[0], 'password'));
        return null;
      case 'setMode': {
        const mode = str(args[0], 'mode');
        if (mode !== 'recoverable' && mode !== 'private') bad('mode');
        const opts = args[2] as { purgeHistory?: unknown } | undefined;
        const r = await a.setMode(mode as 'recoverable' | 'private', str(args[1], 'password'), { purgeHistory: opts?.purgeHistory !== false });
        return r.recoveryCode ? { recoveryCode: String(r.recoveryCode) } : null;
      }
      case 'mode': {
        const m = await a.mode();
        return { mode: m.mode, escrowStale: m.escrowStale, escrowStored: m.escrowStored };
      }
      case 'addOrChangeEmail':
        await a.addOrChangeEmail(str(args[0], 'email'), str(args[1], 'password'));
        return null;
      case 'resendEmailVerification':
        await a.resendEmailVerification();
        return null;
      case 'removeEmail':
        await a.removeEmail(str(args[0], 'password'));
        return null;
      case 'setUsername':
        await a.setUsername(str(args[0], 'username'), str(args[1], 'password'));
        return null;
      case 'profile': {
        const p = await a.profile();
        // Only the display fields (never `pendingRev`, the sealed form or any key).
        return { ...(p.email ? { email: p.email } : {}), ...(p.emailPending ? { emailPending: p.emailPending } : {}), ...(p.username ? { username: p.username } : {}) };
      }
      case 'resetMode':
        return { mode: await a.resetMode(str(args[0], 'token')) };
      case 'restoreWithEmailLink': {
        const opts = args[2] as { signIn?: unknown } | undefined;
        return code(await a.restoreWithEmailLink(str(args[0], 'token'), str(args[1], 'password'), { signIn: opts?.signIn === true }));
      }
      case 'deleteHistory':
        await a.deleteHistory(str(args[0], 'password'));
        return null;
    }
    throw new SyncHostError('unknown_method', 'Unknown account method');
  }

  /** Refresh the device-name cache Activity uses (best effort; ids stay as they are when a name does not open). */
  async function refreshDeviceNames(s: DbState): Promise<void> {
    const b = s.bundle;
    const u = b?.account.unlocked;
    if (!b || !u) return;
    try {
      for (const d of (await b.api.devices()).devices) {
        try { s.deviceNames.set(d.id, await Sync.openDeviceName(u, d.id, d.nameSealed)); } catch { /* keep the id */ }
      }
    } catch { /* offline */ }
  }

  /** `HistoryClient` calls. Record plaintext (`pt`) stays in the worker: restores go by id. */
  async function history(s: DbState, method: string, args: unknown[]): Promise<unknown> {
    if (!HISTORY_METHODS.has(method)) throw new SyncHostError('unknown_method', 'Unknown history method');
    const h = s.history;
    if (!h || !s.engine) throw new Sync.AccountError('not_signed_in');
    // 0235: a local note -> its sync record id (null when it was never synced), for the note's History entry.
    if (method === 'recordFor') {
      const kind = str(args[0], 'kind');
      if (!TABLE_OF_KIND.has(kind)) bad('kind');
      return s.tracker?.lookupByLocal(kind, str(args[1], 'key'))?.recordId ?? null;
    }
    const opt = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? v as Record<string, unknown> : {});
    switch (method as HistoryMethod) {
      case 'deleted': {
        await refreshDeviceNames(s);
        const page = await h.deleted({ before: typeof opt(args[0]).before === 'number' ? opt(args[0]).before as number : undefined });
        return { ...page, items: page.items.map(({ pt: _pt, ...rest }) => rest) };
      }
      case 'versions':
        await refreshDeviceNames(s);
        return (await h.versions(str(args[0], 'id') as Sync.RecordId)).map(({ pt: _pt, ...rest }) => rest);
      case 'activity': {
        await refreshDeviceNames(s);
        return h.activity({ before: typeof opt(args[0]).before === 'number' ? opt(args[0]).before as number : undefined });
      }
      case 'restore': {
        if (!Array.isArray(args[0]) || !args[0].every((x) => typeof x === 'string')) bad('ids');
        const o = opt(args[1]);
        return h.restore(args[0] as Sync.RecordId[], { withLinks: o.withLinks !== false, confirm: o.confirm === true });
      }
      case 'restoreVersion':
        return h.restoreVersion(str(args[0], 'id') as Sync.RecordId, str(args[1], 'version id'));
      case 'undo': {
        const o = opt(args[1]);
        return h.undo(str(args[0], 'batch id'), { force: o.force === true, confirm: o.confirm === true });
      }
    }
    throw new SyncHostError('unknown_method', 'Unknown history method');
  }

  /** Engine calls: "Sync my writing" and the delete brake. */
  async function engineCall(s: DbState, method: string, args: unknown[]): Promise<unknown> {
    if (!ENGINE_METHODS.has(method)) throw new SyncHostError('unknown_method', 'Unknown engine method');
    const engine = s.engine;
    if (!engine) throw new Sync.AccountError('not_signed_in');
    switch (method as EngineMethod) {
      case 'getSyncWriting':
        return engine.getSyncWriting();
      case 'setSyncWriting': {
        const on = bool(args[0], 'enabled');
        if (on) { await engine.setSyncWriting(true); return null; }
        // Turning off purges the server copies: the server wants the current auth key. It is derived here from the
        // password the user typed and goes straight to the engine; it never reaches the page.
        const bundle = requireBundle(s);
        const currentAuthKey = await bundle.account.currentAuthKeyFor(str(args[1], 'password'));
        // Check the password with the server before anything is written: the engine would otherwise record "off" and
        // then have its purge refused, leaving the server copies behind while the switch reads off.
        try {
          await bundle.api.purgeRecords({ ids: [], currentAuthKey });
        } catch (e) {
          if (e instanceof Sync.SyncHttpError && e.status === 401) throw new Sync.AccountError('not_signed_in');
          if (e instanceof Sync.SyncHttpError && e.status === 403) throw new Sync.AccountError('invalid_credentials');
          throw e;
        }
        await engine.setSyncWriting(false, { currentAuthKey });
        return null;
      }
      case 'confirmDeletes': {
        const dir = args[0];
        if (dir !== 'send' && dir !== 'receive') bad('direction');
        await engine.confirmDeletes(dir as 'send' | 'receive');
        return null;
      }
      case 'keepMine':
        await engine.keepMine();
        return null;
      case 'keepDeleted': {
        const r = await engine.keepDeleted();
        return { restored: r.restored, notRestored: r.notRestored.length };
      }
    }
    throw new SyncHostError('unknown_method', 'Unknown engine method');
  }

  async function api(s: DbState, method: string, args: unknown[]): Promise<unknown> {
    if (!API_METHODS.has(method)) throw new SyncHostError('unknown_method', 'Unknown API method');
    const { api: client, account: acct } = requireBundle(s);
    const unlocked = (): Sync.UnlockedAccount => {
      const u = acct.unlocked;
      if (!u) throw new Sync.AccountError('not_signed_in');
      return u;
    };
    switch (method as SyncApiMethod) {
      case 'info': {
        const info = await client.info();
        if (info.maxRecordBytes !== undefined) s.cipher?.setMaxRecordBytes(info.maxRecordBytes);
        return info;
      }
      case 'account':
        // Signed out here: a session cookie left behind by a logout that never reached the server must not show
        // the previous user's account.
        if (readSetting(s.sql, K.signedIn) !== 'true') throw new Sync.AccountError('not_signed_in');
        return client.account();
      case 'devices': {
        const u = unlocked();
        const res = await client.devices();
        const out: WebDevice[] = [];
        for (const d of res.devices) {
          let name = '';
          try { name = await Sync.openDeviceName(u, d.id, d.nameSealed); } catch { name = ''; }
          out.push({ id: d.id, name, createdAt: d.createdAt, lastSeenAt: d.lastSeenAt, userAgent: d.userAgent, current: d.current });
        }
        return { devices: out };
      }
      case 'revokeDevice':
        // Same reason: only a signed-in (unlocked) device may revoke others.
        unlocked();
        await client.revokeDevice(str(args[0], 'device id'));
        return null;
      case 'exportAll':
        unlocked();
        return client.exportAll();
      case 'reset':
        await client.reset({ email: field(args[0], 'email', 'email').trim() });
        return null;
      case 'resendVerification': {
        const email = args[0] === undefined
          ? s.status.getSnapshot().accountEmail ?? emailOf(readSetting(s.sql, K.email))
          : field(args[0], 'email', 'email');
        if (!email) throw new Sync.AccountError('not_signed_in');
        await client.resendVerification({ email: email.trim() });
        return null;
      }
      case 'verifyEmail':
        await client.verifyEmail({ token: field(args[0], 'token', 'token') });
        return null;
      case 'setDeviceName': {
        const u = unlocked();
        const name = field(args[0], 'name', 'device name').trim().slice(0, 100);
        await client.setDeviceName({ nameSealed: await Sync.sealDeviceName(u, s.deviceId, name || deviceName(), o.account?.random) });
        return null;
      }
    }
    throw new SyncHostError('unknown_method', 'Unknown API method');
  }

  async function dispatch(req: Extract<UserDbRequest, { op: 'sync' }>, ctx: ExtCtx): Promise<unknown> {
    const s = ensureState(ctx);
    switch (req.action) {
      case 'configure':
        return configure(s, req);
      case 'setRemember':
        return setRemember(s, bool(req.remember, 'remember'));
      case 'status':
        await s.ready;
        return s.status.getSnapshot();
      case 'syncNow': {
        await s.ready;
        if (!s.engine) return null;
        try { return await s.engine.syncNow(); } catch { return null; }
      }
      case 'account':
        await s.ready;
        return account(s, String(req.method), Array.isArray(req.args) ? req.args : []);
      case 'api':
        await s.ready;
        return api(s, String(req.method), Array.isArray(req.args) ? req.args : []);
      case 'history':
        await s.ready;
        return history(s, String(req.method), Array.isArray(req.args) ? req.args : []);
      case 'engine':
        await s.ready;
        return engineCall(s, String(req.method), Array.isArray(req.args) ? req.args : []);
      case 'backups': {
        await s.ready;
        if (req.method === 'list') return backups.list();
        if (req.method !== 'read') throw new SyncHostError('unknown_method', 'Unknown backups method');
        const name = str(Array.isArray(req.args) ? req.args[0] : undefined, 'name');
        if (!parseBackupName(name)) bad('name');
        try { return await backups.read(name); } catch { throw new SyncHostError('not_found', 'That backup is not on this device'); }
      }
      case 'login':
        return readSetting(s.sql, K.email);
      default:
        throw new SyncHostError('unknown_method', 'Unknown sync action');
    }
  }

  return {
    async handle(req, ctx) {
      try {
        return await dispatch(req, ctx);
      } catch (err) {
        throw sanitizeSyncError(err);
      }
    },
    notifyLocalChange(tables) {
      const s = state;
      if (!s?.engine || s.disposed || !isOpen(s)) return;
      if (!tables.some((t) => TRACKED_TABLES.has(t))) return;
      try { s.engine.notifyLocalChange(); } catch { /* the engine reports through its status */ }
    },
  };
}

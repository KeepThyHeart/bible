/**
 * Desktop sync host (task 0150 M3, subtask A): the accounts module's brain, with no Electron import. Everything the
 * outside world provides arrives through `DesktopSyncDeps` (user DB, safeStorage, fetch, KDF, settings file, dialogs,
 * timers), so tests drive it with fakes. `modules/accounts/service.ts` builds the real deps.
 *
 * Shape: one `AccountClient` per server URL over a `SyncApiClient` (bearer token from the secret store, fetch from the
 * network gateway). When an account is unlocked (sign-up, sign-in, recovery, resume, key rotation) the host installs the
 * change tracker over the user DB, builds a `SyncEngine` (core tables + the `.bn` file adapter) and starts it with the
 * desktop scheduler. Sign-out stops the engine, removes the triggers and `sync_*` tables and deletes the stored secrets.
 * Wiping local data is NOT done on desktop (`onWipe` does nothing): the user's notes stay on disk.
 *
 * Secrets: `SafeStorageSecretStore` unless the OS keyring is weak (Linux basic_text) or the user asked to be asked for the
 * password at each launch; then keys live in memory only and the next launch is `locked` until `unlock({password})`.
 *
 * Nothing here logs or puts a key, password, recovery code, token or record content in a message.
 */
import { mkdirSync, readdirSync, rmSync, statSync } from 'fs';
import { join } from 'path';
import { Sync } from '@bible/core';
import { IpcKnownError, type IpcErrorCode } from '../../ipc/result';
import { ACCOUNTS_IPC_ERROR_CODES } from '../../modules/accounts/types';
import type {
  AccountDevice, AccountsFailure, AccountsInfo, AccountsProfile, ActivityPageDto, DeletedPageDto, DesktopSyncSettings,
  HistoryReportDto, VersionDto,
} from '../../modules/accounts/types';
import { NetworkBlockedError } from '../NetworkGateway';
import { createBnFileSyncAdapter, type BnFileSyncAdapter } from './BnFileSyncAdapter';
import { SafeStorageSecretStore, type SafeStorageLike } from './SafeStorageSecretStore';
import { createLocalChangePoller, type SchedulerTimers } from './scheduler';
import type { SyncSettingsStore } from './syncSettings';
import { normalizeServerUrl } from './syncSettings';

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

export interface DesktopSyncLog {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface SaveTextFileRequest {
  kind: 'recovery-code' | 'server-export';
  suggestedName: string;
  /** Produced after the user picked a destination, so a cancelled dialog costs nothing (no download). */
  content: () => Promise<string>;
}

export interface DesktopSyncDeps {
  getUserDb(): Promise<Sync.ISql>;
  /** Folder for the encrypted secret files (`<userData>/secrets`). */
  secretDir: string;
  safeStorage: SafeStorageLike;
  /** The network gateway's fetch (`createGatewayFetch`). */
  fetch: typeof fetch;
  kdf?: ConstructorParameters<typeof Sync.AccountClient>[0]['kdf'];
  moduleResolver: Sync.ModuleRefResolver;
  notesDir(): string;
  /** `<userData>/sync/bn-state.json`. */
  bnStateFile: string;
  settings: SyncSettingsStore;
  /** The app-wide "Allow web requests" switch. */
  networkAllowed(): boolean;
  /** Extension key-value opt-in (`ModuleExtensionsPort.kvSyncOptIn`). */
  extKvSyncs?(extensionId: string): boolean;
  scheduler: Sync.SyncScheduler;
  saveTextFile(req: SaveTextFileRequest): Promise<{ path: string } | null>;
  deviceName(): string;
  log: DesktopSyncLog;
  /** `.bn` files the engine changed (the app refreshes its watcher / lists). */
  onFilesChanged?(changed: Array<{ localKey: string; deleted: boolean }>): void;
  // Tuning and test seams.
  pollTimers?: SchedulerTimers;
  engineTimers?: Sync.SyncTimers;
  debounceMs?: number;
  pageSize?: number;
  kdfCost?: ConstructorParameters<typeof Sync.AccountClient>[0]['kdfCost'];
  minStrength?: number;
  random?: ConstructorParameters<typeof Sync.AccountClient>[0]['random'];
  now?(): number;
  /** How long `pause()` waits for a running sync to stop. Default 10 s. */
  pauseTimeoutMs?: number;
  /** `<userData>/backups/auto`: automatic backups (0235). Without it, no automatic backups are made. */
  backupsDir?: string;
  /** Writes a plain backup zip of the user's data to `destPath` (the existing backup service, wired in `service.ts`). */
  createBackup?(destPath: string): Promise<void>;
  /** Opens a folder in the file manager (`shell.openPath`); resolves to '' or an error text. */
  openPath?(path: string): Promise<string>;
  /** How often the daily-backup check runs while signed in. Default 6 h; 0 turns the timer off (tests call `runDailyBackupIfDue`). */
  dailyBackupCheckMs?: number;
}

/** Automatic backup retention (0235 section 6): 7 daily and 5 event backups. */
export const KEEP_DAILY_BACKUPS = 7;
export const KEEP_EVENT_BACKUPS = 5;
const DAILY_DUE_MS = 24 * 3600_000;
const AUTO_BACKUP_NAME = /^kth-auto-(daily|event)-(\d{8}T\d{6}\d{3}Z)(?:-\d+)?\.zip$/;

/** A failure of a known class (the message is the `AccountsFailure` token). */
export class AccountsServiceError extends Error {
  constructor(readonly failure: AccountsFailure) {
    super(failure);
    this.name = 'AccountsServiceError';
  }
}

const STATUS_TO_FAILURE: Record<number, AccountsFailure> = {
  400: 'bad_request', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 409: 'conflict_email',
  413: 'too_large', 429: 'rate_limited',
};

const API_FAILURES: readonly string[] = [
  'bad_request', 'unauthorized', 'forbidden', 'not_found', 'conflict_email', 'email_unverified', 'quota_exceeded',
  'too_large', 'rate_limited', 'signup_closed', 'server_error', 'conflict_username', 'unsupported_auth',
];

/** The failure class of an error thrown by the sync stack, or null when it is not one of ours. */
export function failureOf(err: unknown): AccountsFailure | null {
  if (err instanceof AccountsServiceError) return err.failure;
  if (err instanceof Sync.WeakPasswordError) return 'weak_password';
  if (err instanceof Sync.AccountError) {
    switch (err.code) {
      case 'invalid_credentials':
      case 'not_signed_in':
        return 'unauthorized';
      case 'damaged_keys':
      case 'unsafe_kdf':
        return 'crypto';
      case 'invalid_recovery_code':
        return 'bad_request';
      case 'invalid_username':
      case 'invalid_email':
      case 'identifier_required':
      case 'unsupported_auth':
      case 'conflict_username':
      case 'escrow_unavailable':
        return err.code;
    }
  }
  if (err instanceof Sync.HistoryError) {
    return err.code === 'failed' ? 'history_failed' : err.code;
  }
  if (err instanceof Sync.SyncHttpError) {
    const code = err.body?.error;
    if (code && API_FAILURES.includes(code)) return code;
    return STATUS_TO_FAILURE[err.status] ?? (err.status >= 500 ? 'server_error' : 'bad_request');
  }
  if (err instanceof NetworkBlockedError) return 'network_blocked';
  if (err instanceof Sync.SyncNetworkError) return 'network';
  if (err instanceof Sync.SyncResponseError) return 'server_error';
  return null;
}

/**
 * Turn a sync-stack error into the `IpcKnownError` the renderer expects (the message is the `AccountsFailure` token; the
 * renderer localises `accounts.error.<token>`). Anything unrecognised becomes an error with code `internal` and the bare
 * message `internal`: the original message and stack never reach the renderer or the log (R2 L3). `onUnknown` receives
 * only the error's name.
 */
export function toAccountsError(err: unknown, onUnknown?: (errorName: string) => void): IpcKnownError {
  if (err instanceof IpcKnownError) return err;
  const failure = failureOf(err);
  if (failure !== null && failure !== 'internal') {
    return new IpcKnownError(ACCOUNTS_IPC_ERROR_CODES[failure] as Exclude<IpcErrorCode, 'internal'>, failure);
  }
  onUnknown?.(err instanceof Error && /^\w{1,64}$/.test(err.name) ? err.name : 'UnknownError');
  // IpcKnownError's constructor refuses 'internal'; moduleIpc then logs one `warn` line (`internal: internal`) and
  // sends `{ code: 'internal', message: 'internal' }`, with no stack.
  const e = new IpcKnownError('unavailable', 'internal');
  Object.defineProperty(e, 'code', { value: 'internal' });
  e.stack = undefined;
  return e;
}

const SECRET_NAMES: readonly Sync.SecretName[] = ['sync.unlocked', 'sync.token'];

/** Delegates to the OS-keyring store or to a memory store; moves the values when the choice changes. */
class SwitchableSecretStore implements Sync.ISecretStore {
  private memoryMode: boolean;
  private readonly memory = new Sync.MemorySecretStore();
  constructor(private readonly persistent: SafeStorageSecretStore, memoryMode: boolean) {
    this.memoryMode = memoryMode;
  }
  private get active(): Sync.ISecretStore { return this.memoryMode ? this.memory : this.persistent; }
  get persistence(): 'persistent' | 'memory' { return this.active.persistence; }
  get(name: Sync.SecretName) { return this.active.get(name); }
  set(name: Sync.SecretName, value: Uint8Array) { return this.active.set(name, value); }
  async delete(name: Sync.SecretName): Promise<void> {
    await this.memory.delete(name);
    await this.persistent.delete(name);
  }
  /** Delete every secret from both stores (sign-out). */
  async deleteAll(): Promise<void> {
    for (const n of SECRET_NAMES) await this.delete(n);
  }
  /** Switch where secrets live, carrying the current values across (and removing them from the old place). */
  async useMemory(on: boolean): Promise<void> {
    if (on === this.memoryMode) return;
    const from = this.active;
    const to = on ? this.memory : this.persistent;
    for (const n of SECRET_NAMES) {
      let v: Uint8Array | null = null;
      try { v = await from.get(n); } catch { v = null; }
      if (v) {
        try { await to.set(n, v); } finally { v.fill(0); }
      }
    }
    this.memoryMode = on;
    for (const n of SECRET_NAMES) {
      try { await (on ? this.persistent : this.memory).delete(n); } catch { /* nothing stored */ }
    }
  }
}

interface ClientBundle {
  url: string;
  api: Sync.SyncApiClient;
  account: Sync.AccountClient;
}

const MAX_BN_WARNINGS = 50;
const DEFAULT_PAGE_SIZE = 200;
const ZERO_RESULT: Sync.SyncResult = { pulled: 0, pushed: 0, conflicts: 0, conflictCopies: 0, opaque: 0 };

export class DesktopSyncService {
  readonly status: Sync.SyncStatusStore;
  private readonly secrets: SwitchableSecretStore;
  private readonly persistent: SafeStorageSecretStore;
  private bundle: ClientBundle | null = null;
  private tracker: Sync.ChangeTracker | null = null;
  private engine: Sync.SyncEngine | null = null;
  private cipher: Sync.RecordCipher | null = null;
  private history: Sync.HistoryClient | null = null;
  private dailyTimer: ReturnType<typeof setInterval> | null = null;
  private backupSeq = 0;
  private stopPoll: (() => void) | null = null;
  private paused = false;
  private closed = false;
  /** A key rotation asked for every record to be re-encrypted; drained once the engine runs. */
  private pendingReencrypt = false;
  private readonly appliedListeners = new Set<(changed: Sync.ChangedRow[]) => void>();
  private readonly bnWarnings = new Map<string, { path: string; reason: string }>();

  /** Called after a pull committed remote changes (the UI refreshes). Returns the unsubscribe. */
  onDataApplied(listener: (changed: Sync.ChangedRow[]) => void): () => void {
    this.appliedListeners.add(listener);
    return () => { this.appliedListeners.delete(listener); };
  }

  constructor(private readonly d: DesktopSyncDeps) {
    this.persistent = new SafeStorageSecretStore(d.safeStorage, d.secretDir);
    const s = d.settings.get();
    this.secrets = new SwitchableSecretStore(this.persistent, s.askPasswordEachLaunch || this.persistent.persistence === 'memory');
    this.status = Sync.createSyncStatusStore(
      s.signedIn ? { state: 'locked', accountEmail: s.email ?? undefined } : { state: 'signed-out' },
    );
  }

  // --- settings --------------------------------------------------------------------------------------------------

  private publicSettings(): DesktopSyncSettings {
    const s = this.d.settings.get();
    return {
      serverUrl: s.serverUrl,
      askPasswordEachLaunch: s.askPasswordEachLaunch,
      secretStoreWeak: this.persistent.persistence === 'memory',
      networkAllowed: this.d.networkAllowed(),
      recoveryDismissedAt: s.recoveryDismissedAt,
    };
  }

  async setServerUrl(url: string): Promise<DesktopSyncSettings> {
    if (this.d.settings.get().signedIn) throw new AccountsServiceError('bad_request');
    const normalized = normalizeServerUrl(url);
    if (normalized === null) throw new AccountsServiceError('bad_request');
    this.d.settings.update({ serverUrl: normalized });
    this.bundle = null;
    return this.publicSettings();
  }

  async setAskPasswordEachLaunch(on: boolean): Promise<DesktopSyncSettings> {
    this.d.settings.update({ askPasswordEachLaunch: on === true });
    await this.secrets.useMemory(on === true || this.persistent.persistence === 'memory');
    return this.publicSettings();
  }

  // --- client ----------------------------------------------------------------------------------------------------

  private requireNetwork(): void {
    if (!this.d.networkAllowed()) throw new NetworkBlockedError('sync');
  }

  /** Run a call that talks to the server: SyncNetworkError while the switch is off means "blocked", not "offline". */
  private async net<T>(fn: () => Promise<T>): Promise<T> {
    this.requireNetwork();
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Sync.SyncNetworkError && !this.d.networkAllowed()) throw new NetworkBlockedError('sync');
      throw err;
    }
  }

  private client(): ClientBundle {
    const url = this.d.settings.get().serverUrl;
    if (url === '') throw new AccountsServiceError('bad_request');
    if (this.bundle?.url === url) return this.bundle;
    const api = new Sync.SyncApiClient({
      baseUrl: url,
      auth: { kind: 'bearer', token: () => Sync.loadSyncToken(this.secrets) },
      fetch: this.d.fetch,
    });
    const account = new Sync.AccountClient({
      api, secrets: this.secrets, status: this.status, kdf: this.d.kdf,
      deviceId: this.d.settings.get().deviceId, deviceName: () => this.d.deviceName(), wantToken: true,
      kdfCost: this.d.kdfCost, minStrength: this.d.minStrength, random: this.d.random,
      // D7 step 1: no run may be in flight while the keys rotate.
      beforeKeyChange: async () => { this.stopEngine(); await this.waitNotSyncing(this.d.pauseTimeoutMs ?? 10_000); },
      onUnlocked: (u) => this.onUnlocked(u),
      onSignedOut: () => this.onSignedOut(),
      onWipe: async () => { /* desktop keeps the user's data: wipe means sync bookkeeping only (see onSignedOut) */ },
    });
    this.bundle = { url, api, account };
    return this.bundle;
  }

  // --- unlock / sign-out hooks -------------------------------------------------------------------------------------

  /** The login typed at sign-up / sign-in, remembered as soon as the account is unlocked (never logged). */
  private pendingLogin: string | undefined;

  private rememberLogin(login: string | undefined): void {
    const l = login?.trim();
    if (!l) return;
    this.pendingLogin = l;
    if (this.d.settings.get().signedIn && !this.d.settings.get().email) this.d.settings.update({ email: l });
  }

  private async onUnlocked(u: Sync.UnlockedAccount): Promise<void> {
    const db = await this.d.getUserDb();
    this.stopEngine();
    const settings = this.d.settings.get();
    const tracker = Sync.createChangeTracker(db);
    tracker.install(Sync.coreTrackedTables());
    tracker.state.set('device_id', settings.deviceId);
    this.tracker = tracker;
    const bn = this.makeBnAdapter(tracker);
    const bundle = this.client();
    // The login (email or username) the user just signed up / in with is what a later Unlock needs.
    const email = this.status.getSnapshot().accountEmail ?? this.pendingLogin ?? settings.email ?? undefined;
    const cipher = Sync.createRecordCipher(u, this.d.random);
    const codecs = Sync.createCodecRegistry(Sync.createCoreCodecs({ extKvSyncs: (id) => this.d.extKvSyncs?.(id) ?? false }));
    this.cipher = cipher;
    // The server advertises its record limit in info: wait briefly for it so the first run uses it (default on timeout);
    // the engine also retries rows skipped as too large once the limit is raised.
    await applyServerLimit(() => bundle.api.info(), cipher);
    if (this.cipher !== cipher || this.closed) return; // signed out / replaced / app closing while waiting
    const engine = new Sync.SyncEngine({
      sql: db, tracker,
      codecs,
      cipher, transport: bundle.api.transport(), unlocked: u,
      hlc: Sync.createHlc(settings.deviceId, tracker.state.get('hlc_last') as Sync.HlcString | undefined),
      status: this.status, modules: this.d.moduleResolver, adapters: [bn],
      pageSize: this.d.pageSize ?? DEFAULT_PAGE_SIZE, now: this.d.now, random: this.d.random,
      timers: this.d.engineTimers, debounceMs: this.d.debounceMs,
      onApplied: (changed) => {
        for (const l of [...this.appliedListeners]) { try { l(changed); } catch { /* a listener never breaks sync */ } }
      },
      syncWritingDefault: false,
      onBackup: this.d.createBackup && this.d.backupsDir ? () => this.autoBackup('event') : undefined,
    });
    this.engine = engine;
    this.history = new Sync.HistoryClient({
      api: bundle.api, cipher, engine, status: this.status, tracker, codecs,
      deviceName: (dev) => (dev === settings.deviceId ? this.d.deviceName() : undefined),
      now: this.d.now,
    });
    this.d.settings.update({ signedIn: true, email: email ?? null });
    if (email?.includes('@')) this.status.set({ accountEmail: email });
    // A key rotation asks for a re-encrypt once; keep the request until the engine actually runs (R3 M-1).
    if (bundle.account.consumeReencrypt()) this.pendingReencrypt = true;
    if (this.paused) {
      // A backup restore is in progress (paused before or during the wait): leave the engine stopped; resume() starts it.
    } else {
      this.startEngine();
      this.drainReencrypt();
    }
  }

  private async onSignedOut(): Promise<void> {
    this.stopEngine();
    this.pendingReencrypt = false;
    let tracker = this.tracker;
    this.tracker = null;
    try {
      tracker ??= Sync.createChangeTracker(await this.d.getUserDb());
      tracker.uninstall();
    } catch (err) {
      this.d.log.warn('[accounts] could not remove the sync tables', errName(err));
    }
    this.engine = null;
    this.history = null;
    this.stopDailyTimer();
    try { rmSync(this.d.bnStateFile, { force: true }); } catch { /* best effort */ }
    this.bnWarnings.clear();
    try { await this.secrets.deleteAll(); } catch (err) { this.d.log.warn('[accounts] could not delete the stored secrets', errName(err)); }
    this.pendingLogin = undefined;
    this.d.settings.update({ signedIn: false, email: null });
  }

  private makeBnAdapter(tracker: Sync.ChangeTracker): BnFileSyncAdapter {
    this.bnWarnings.clear();
    const bn = createBnFileSyncAdapter({
      notesDir: this.d.notesDir(),
      markDirty: (kind, key, deleted) => tracker.touch(kind, key, { deleted }),
      warn: (path, reason) => {
        if (this.bnWarnings.size < MAX_BN_WARNINGS) this.bnWarnings.set(`${reason}\u0000${path}`, { path, reason });
      },
      stateFile: this.d.bnStateFile,
      onFilesChanged: (c) => { try { this.d.onFilesChanged?.(c); } catch { /* host callback */ } },
      maxRecordJson: () => this.cipher?.maxJson ?? 1024 * 1024 - 4,
    });
    const collect = bn.collect?.bind(bn);
    if (collect) {
      bn.collect = async () => {
        this.bnWarnings.clear(); // the scan reports again whatever is still wrong
        await collect();
      };
    }
    return bn;
  }

  private startEngine(): void {
    const engine = this.engine;
    const tracker = this.tracker;
    if (!engine || !tracker) return;
    engine.start(this.d.scheduler);
    this.stopPoll?.();
    this.stopPoll = createLocalChangePoller({
      pendingCount: () => tracker.pendingCount(),
      notify: () => engine.notifyLocalChange(),
      timers: this.d.pollTimers,
    });
    this.startDailyTimer();
  }

  private stopEngine(): void {
    this.stopDailyTimer();
    this.stopPoll?.();
    this.stopPoll = null;
    this.engine?.stop();
  }

  // --- lifecycle -------------------------------------------------------------------------------------------------

  /** At launch: signed in before? Try the stored keys; without them the account is `locked` until `unlock`. */
  async resumeIfSignedIn(): Promise<void> {
    const s = this.d.settings.get();
    if (!s.signedIn) {
      this.status.set({ state: 'signed-out', accountEmail: undefined });
      return;
    }
    this.status.set({ state: 'locked', accountEmail: s.email ?? undefined });
    if (s.serverUrl === '') return;
    try {
      const u = await this.client().account.resume();
      if (!u) this.status.set({ state: 'locked', accountEmail: s.email ?? undefined });
    } catch (err) {
      this.d.log.warn('[accounts] could not resume the account', errName(err));
      this.status.set({ state: 'locked', accountEmail: s.email ?? undefined });
    }
  }

  /** Before a backup restore writes: stop the engine and wait (bounded) for a running sync to end. */
  async pause(): Promise<void> {
    this.paused = true;
    this.stopEngine();
    await this.waitNotSyncing(this.d.pauseTimeoutMs ?? 10_000);
  }

  /** After a restore: restart the engine and tell it the data changed. */
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    if (this.closed || !this.engine) return;
    this.startEngine();
    this.engine.notifyLocalChange();
    this.drainReencrypt();
  }

  private drainReencrypt(): void {
    const engine = this.engine;
    if (!this.pendingReencrypt || !engine) return;
    this.pendingReencrypt = false;
    void engine.reencryptAll().catch((err: unknown) => this.d.log.warn('[accounts] re-encrypt failed', errName(err)));
  }

  private waitNotSyncing(timeoutMs: number): Promise<void> {
    if (this.status.getSnapshot().state !== 'syncing') return Promise.resolve();
    return new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const off = this.status.subscribe(() => {
        if (this.status.getSnapshot().state === 'syncing') return;
        off();
        if (timer) clearTimeout(timer);
        resolve();
      });
      timer = setTimeout(() => { off(); resolve(); }, timeoutMs);
      (timer as { unref?: () => void }).unref?.();
    });
  }

  /** App quit: stop timers and the engine; keep the stored secrets and the tracker tables. */
  close(): void {
    this.closed = true;
    this.stopEngine();
  }

  /** Nudge the engine after something outside it changed the data. */
  notifyLocalChange(): void {
    if (!this.paused) this.engine?.notifyLocalChange();
  }

  // --- AccountsApi -----------------------------------------------------------------------------------------------

  async getStatus(): Promise<Sync.SyncStatus> {
    return this.status.getSnapshot();
  }

  async info(): Promise<AccountsInfo> {
    const settings = this.publicSettings();
    const stored = this.d.settings.get();
    let server: Sync.InfoResponse | null = null;
    let account: Sync.AccountResponse | null = null;
    if (stored.serverUrl !== '' && settings.networkAllowed) {
      const { api, account: client } = this.client();
      try { server = await api.info(); } catch { server = null; }
      if (server?.maxRecordBytes !== undefined) this.cipher?.setMaxRecordBytes(server.maxRecordBytes);
      if (stored.signedIn && client.unlocked) {
        try { account = await api.account(); } catch { account = null; }
      }
    }
    return {
      settings, server, account, email: stored.signedIn ? stored.email : null,
      bnWarnings: [...this.bnWarnings.values()],
    };
  }

  async signUp(v: {
    email?: string; username?: string; password: string; consent: Sync.SignupRequest['consent'];
    private?: boolean; syncWriting?: boolean;
  }): Promise<{ recoveryCode: string }> {
    // With a username the address is only pending until verified, so the username is the login to remember.
    this.pendingLogin = v.username?.trim() || v.email?.trim() || undefined;
    let res: { recoveryCode: string; syncWriting: boolean };
    try {
      res = await this.net(() => this.client().account.signUp({
        email: v.email, username: v.username, password: v.password, consent: v.consent,
        private: v.private === true, syncWriting: v.syncWriting === true,
      }));
    } catch (err) {
      this.pendingLogin = undefined; // a failed attempt (a typo) must not be remembered as the login
      throw err;
    }
    this.rememberLogin(this.pendingLogin);
    // The account exists now: a failure to record the checkbox must not lose the recovery code (the user can switch later).
    try { await this.engine?.setSyncWriting(res.syncWriting); } catch (err) {
      this.d.log.warn('[accounts] could not apply the sync-writing choice', errName(err));
    }
    return { recoveryCode: res.recoveryCode };
  }

  async signIn(v: { login: string; password: string; remember: boolean }): Promise<void> {
    const before = this.d.settings.get().askPasswordEachLaunch;
    const ask = v.remember !== true;
    this.d.settings.update({ askPasswordEachLaunch: ask });
    await this.secrets.useMemory(ask || this.persistent.persistence === 'memory');
    this.pendingLogin = v.login?.trim() || undefined;
    try {
      await this.net(() => this.client().account.signIn(v.login, v.password));
      this.rememberLogin(this.pendingLogin);
    } catch (err) {
      this.pendingLogin = undefined;
      if (!this.d.settings.get().signedIn) {
        this.d.settings.update({ askPasswordEachLaunch: before });
        await this.secrets.useMemory(before || this.persistent.persistence === 'memory');
      }
      throw err;
    }
  }

  async unlock(v: { password: string }): Promise<void> {
    const email = this.d.settings.get().email;
    if (!email || !this.d.settings.get().signedIn) throw new AccountsServiceError('unauthorized');
    await this.net(() => this.client().account.signIn(email, v.password));
  }

  async recover(v: { login: string; code: string; newPassword: string }): Promise<{ recoveryCode: string }> {
    this.pendingLogin = v.login?.trim() || undefined;
    try {
      const r = await this.net(() => this.client().account.signInWithRecoveryCode(v.login, v.code, v.newPassword));
      this.rememberLogin(this.pendingLogin);
      return r;
    } catch (err) {
      this.pendingLogin = undefined;
      throw err;
    }
  }

  /** After a restore / start-over the login is not known here: read it from the sealed profile (username, else verified email). */
  private async fillLoginFromProfile(): Promise<void> {
    if (this.pendingLogin || this.d.settings.get().email) return;
    try {
      const p = await this.client().account.profile();
      const login = p.username ?? p.email;
      if (login) this.rememberLogin(login);
    } catch { /* cosmetic */ }
  }

  async signOut(v: { wipeLocal: boolean }): Promise<void> {
    if (this.d.settings.get().serverUrl === '') {
      await this.onSignedOut();
      this.status.set({ state: 'signed-out', accountEmail: undefined, lastSyncedAt: undefined, error: undefined, pending: 0, opaque: 0 });
      return;
    }
    await this.client().account.signOut({ wipeLocal: v.wipeLocal === true });
    if (v.wipeLocal === true) this.clearAutoBackups();
  }

  async changePassword(v: { current: string; next: string; signOutOthers: boolean }): Promise<void> {
    await this.net(() => this.client().account.changePassword(v.current, v.next, v.signOutOthers === true));
  }

  async newRecoveryCode(v: { currentPassword: string }): Promise<{ recoveryCode: string }> {
    return this.net(() => this.client().account.regenerateRecoveryCode(v.currentPassword));
  }

  async rotate(v: { currentPassword: string }): Promise<{ recoveryCode: string }> {
    return this.net(() => this.client().account.rotateKeys(v.currentPassword));
  }

  async devices(): Promise<AccountDevice[]> {
    const { api, account } = this.client();
    const u = account.unlocked;
    if (!u) throw new AccountsServiceError('unauthorized');
    const res = await this.net(() => api.devices());
    const out: AccountDevice[] = [];
    for (const dev of res.devices) {
      let name = '';
      try { name = await Sync.openDeviceName(u, dev.id, dev.nameSealed); } catch { name = ''; }
      out.push({ id: dev.id, name, createdAt: dev.createdAt, lastSeenAt: dev.lastSeenAt, userAgent: dev.userAgent, current: dev.current });
    }
    return out;
  }

  async revokeDevice(id: Sync.DeviceId): Promise<void> {
    await this.net(() => this.client().api.revokeDevice(id));
  }

  async syncNow(): Promise<Sync.SyncResult> {
    if (this.paused) return { ...ZERO_RESULT };
    if (!this.engine) throw new AccountsServiceError('unauthorized');
    return this.engine.syncNow();
  }

  async requestStartOver(v: { login: string }): Promise<void> {
    await this.net(() => this.client().api.reset({ email: String(v.login).trim() }));
  }

  async resendVerification(): Promise<void> {
    const { api, account } = this.client();
    const email = this.d.settings.get().email;
    if (!email || !account.unlocked) throw new AccountsServiceError('unauthorized');
    await this.net(() => api.resendVerification({ email }));
  }

  async saveRecoveryCode(v: { code: string }): Promise<{ path: string } | null> {
    const code = String(v.code);
    return this.d.saveTextFile({
      kind: 'recovery-code',
      suggestedName: 'keep-thy-heart-recovery-code.txt',
      content: async () =>
        `Keep Thy Heart account recovery code\n\n${code}\n\nKeep this file somewhere safe and private. With this code you can sign in and set a new password if you forget yours. Anyone who has it can do the same.\n`,
    });
  }

  async deleteAccount(v: { password: string }): Promise<void> {
    await this.net(() => this.client().account.deleteAccount(v.password));
    this.clearAutoBackups();
  }

  async exportServerData(): Promise<{ path: string } | null> {
    const { api, account } = this.client();
    if (!account.unlocked) throw new AccountsServiceError('unauthorized');
    this.requireNetwork();
    const day = new Date((this.d.now ?? Date.now)()).toISOString().slice(0, 10);
    return this.d.saveTextFile({
      kind: 'server-export',
      suggestedName: `keep-thy-heart-server-export-${day}.json`,
      content: async () => JSON.stringify(await this.net(() => api.exportAll())),
    });
  }

  // --- 0235: identity, mode, reset link --------------------------------------------------------------------------

  async profile(): Promise<AccountsProfile> {
    const p = await this.net(() => this.client().account.profile());
    return {
      ...(p.email ? { email: p.email } : {}),
      ...(p.emailPending ? { emailPending: p.emailPending } : {}),
      ...(p.username ? { username: p.username } : {}),
    };
  }

  async addOrChangeEmail(v: { email: string; password: string }): Promise<void> {
    await this.net(() => this.client().account.addOrChangeEmail(v.email, v.password));
  }

  async resendEmailVerification(): Promise<void> {
    await this.net(() => this.client().account.resendEmailVerification());
  }

  async dismissRecoveryNotice(v: { at: string }): Promise<void> {
    if (typeof v?.at !== 'string' || v.at === '' || v.at.length > 64) throw new AccountsServiceError('bad_request');
    this.d.settings.update({ recoveryDismissedAt: v.at });
  }

  async removeEmail(v: { password: string }): Promise<void> {
    await this.net(() => this.client().account.removeEmail(v.password));
  }

  async setUsername(v: { username: string; password: string }): Promise<void> {
    await this.net(() => this.client().account.setUsername(v.username, v.password));
  }

  async mode(): Promise<{ mode: 'recoverable' | 'private'; escrowStale: boolean; escrowStored: boolean }> {
    return this.net(() => this.client().account.mode());
  }

  async setMode(v: { mode: 'recoverable' | 'private'; password: string; clearHistory: boolean }): Promise<{ recoveryCode?: string }> {
    return this.net(() => this.client().account.setMode(v.mode, v.password, { purgeHistory: v.clearHistory === true }));
  }

  async deleteHistory(v: { password: string }): Promise<void> {
    await this.net(() => this.client().account.deleteHistory(v.password));
  }

  async resetMode(v: { token: string }): Promise<{ mode: 'recoverable' | 'private' }> {
    return { mode: await this.net(() => this.client().account.resetMode(String(v.token).trim())) };
  }

  async restoreWithEmailLink(v: { token: string; newPassword: string; signIn: boolean }): Promise<{ recoveryCode: string }> {
    const r = await this.net(() => this.client().account.restoreWithEmailLink(String(v.token).trim(), v.newPassword, { signIn: v.signIn === true }));
    if (v.signIn === true) await this.fillLoginFromProfile();
    return r;
  }

  async startOver(v: { token: string; password: string; email?: string }): Promise<{ recoveryCode: string }> {
    const r = await this.net(() => this.client().account.startOver(String(v.token).trim(), v.password, v.email?.trim() || undefined));
    await this.fillLoginFromProfile();
    return r;
  }

  // --- 0235: "Sync my writing", the brake ------------------------------------------------------------------------

  private requireEngine(): Sync.SyncEngine {
    if (!this.engine) throw new AccountsServiceError('unauthorized');
    return this.engine;
  }

  async getSyncWriting(): Promise<{ enabled: boolean }> {
    return { enabled: this.engine?.getSyncWriting() ?? false };
  }

  /** Turning off needs the password: its auth key authorises the server-side purge. The renderer never receives a key. */
  async setSyncWriting(v: { enabled: boolean; password?: string }): Promise<{ enabled: boolean }> {
    const engine = this.requireEngine();
    if (v.enabled === true) {
      await this.net(() => engine.setSyncWriting(true));
    } else {
      if (!v.password) throw new AccountsServiceError('password_required');
      const password = v.password;
      await this.net(async () => {
        const bundle = this.client();
        const currentAuthKey = await bundle.account.currentAuthKeyFor(password);
        // Check the password with the server first (an empty purge changes nothing): the engine would otherwise record
        // "off" and have its purge refused, leaving the server copies behind while the switch reads off.
        try {
          await bundle.api.purgeRecords({ ids: [], currentAuthKey });
        } catch (e) {
          if (e instanceof Sync.SyncHttpError && e.status === 401) throw new Sync.AccountError('not_signed_in');
          if (e instanceof Sync.SyncHttpError && e.status === 403) throw new Sync.AccountError('invalid_credentials');
          throw e;
        }
        await engine.setSyncWriting(false, { currentAuthKey });
      });
    }
    return { enabled: engine.getSyncWriting() };
  }

  async confirmDeletes(v: { direction: 'send' | 'receive' }): Promise<void> {
    await this.net(() => this.requireEngine().confirmDeletes(v.direction === 'receive' ? 'receive' : 'send'));
  }

  async keepMine(): Promise<void> {
    await this.net(() => this.requireEngine().keepMine());
  }

  async keepDeleted(): Promise<void> {
    await this.requireEngine().keepDeleted();
    this.engine?.notifyLocalChange();
  }

  // --- 0235: history (Recently deleted, item history, Activity, Undo) --------------------------------------------

  private requireHistory(): Sync.HistoryClient {
    if (!this.history) throw new AccountsServiceError('unauthorized');
    return this.history;
  }

  private reportDto(r: Sync.HistoryReport): HistoryReportDto {
    return {
      restored: r.restored.length, deleted: r.deleted.length,
      skipped: r.skipped.map((s) => ({ id: s.id, reason: s.reason })),
      ...(r.needsConfirm !== undefined ? { needsConfirm: r.needsConfirm } : {}),
    };
  }

  async historyDeleted(v: { before?: number } = {}): Promise<DeletedPageDto> {
    const page = await this.net(() => this.requireHistory().deleted(v.before !== undefined ? { before: v.before } : {}));
    return {
      items: page.items.map((i) => ({
        id: i.id, type: i.type, typeLabel: i.type, deletedAt: i.deletedAt, summary: i.summary,
        ...(i.device !== undefined ? { device: i.device } : {}),
      })),
      more: page.more, ...(page.before !== undefined ? { before: page.before } : {}), unreadable: page.unreadable,
    };
  }

  /** The record id of a local note: a `user_note` row, or a `.bn` file path on desktop. */
  private noteRecordId(noteId: string): Sync.RecordId | null {
    const tracker = this.tracker;
    if (!tracker) return null;
    for (const kind of ['user_note', 'bn.file']) {
      const id = tracker.lookupByLocal(kind, String(noteId))?.recordId;
      if (id) return id as Sync.RecordId;
    }
    return null;
  }

  async historyVersions(v: { noteId: string } | { id: string }): Promise<{ id: string; versions: VersionDto[] }> {
    const id = 'noteId' in v ? this.noteRecordId(v.noteId) : (v.id as Sync.RecordId);
    if (!id) throw new AccountsServiceError('not_found');
    const versions = await this.net(() => this.requireHistory().versions(id));
    return {
      id,
      versions: versions.map((x) => ({
        id: x.id, at: x.at, ...(x.device !== undefined ? { device: x.device } : {}), deleted: x.deleted, text: x.text, current: x.current,
      })),
    };
  }

  async historyActivity(v: { before?: number } = {}): Promise<ActivityPageDto> {
    const page = await this.net(() => this.requireHistory().activity(v.before !== undefined ? { before: v.before } : {}));
    return {
      batches: page.batches.map((b) => ({
        id: b.id, at: b.at, ...(b.device !== undefined ? { device: b.device } : {}), system: b.system, undoDeletes: b.undoDeletes, ...(b.partial ? { partial: true } : {}),
        items: b.items.map((i) => ({ id: i.id, type: i.type, typeLabel: i.typeLabel, summary: i.summary, op: i.op, unverified: i.unverified })),
      })),
      more: page.more, ...(page.before !== undefined ? { before: page.before } : {}), unreadable: page.unreadable,
    };
  }

  async historyRestore(v: { ids: string[]; withLinks?: boolean; confirm?: boolean }): Promise<HistoryReportDto> {
    const r = await this.net(() => this.requireHistory().restore(v.ids as Sync.RecordId[], {
      withLinks: v.withLinks !== false, confirm: v.confirm === true,
    }));
    return this.reportDto(r);
  }

  async historyRestoreVersion(v: { id: string; versionId: string }): Promise<HistoryReportDto> {
    return this.reportDto(await this.net(() => this.requireHistory().restoreVersion(v.id as Sync.RecordId, v.versionId)));
  }

  async historyUndo(v: { batchId: string; confirm?: boolean; force?: boolean }): Promise<HistoryReportDto> {
    return this.reportDto(await this.net(() => this.requireHistory().undo(v.batchId, { confirm: v.confirm === true, force: v.force === true })));
  }

  // --- 0235: automatic backups -----------------------------------------------------------------------------------

  /** Write one automatic backup; prune to 7 daily + 5 event. Throws (a fixed message) on failure. */
  private async autoBackup(kind: 'daily' | 'event'): Promise<void> {
    const dir = this.d.backupsDir;
    const create = this.d.createBackup;
    if (!dir || !create) return;
    const stamp = new Date((this.d.now ?? Date.now)()).toISOString().replace(/[-:.]/g, '');
    // Sortable by name; the counter keeps two backups in the same millisecond apart.
    const dest = join(dir, `kth-auto-${kind}-${stamp}-${this.backupSeq++}.zip`);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      await create(dest);
      this.pruneAutoBackups();
    } catch (err) {
      try { rmSync(dest, { force: true }); } catch { /* nothing written */ }
      this.d.log.warn('[accounts] automatic backup failed', errName(err));
      throw new Error('backup failed');
    }
  }

  /** Keep the newest KEEP_DAILY_BACKUPS daily and KEEP_EVENT_BACKUPS event backups. */
  private pruneAutoBackups(): void {
    const dir = this.d.backupsDir;
    if (!dir) return;
    for (const [kind, keep] of [['daily', KEEP_DAILY_BACKUPS], ['event', KEEP_EVENT_BACKUPS]] as const) {
      const files = this.listAutoBackups(kind).sort().reverse(); // names sort by time
      for (const old of files.slice(keep)) {
        try { rmSync(join(dir, old), { force: true }); } catch { /* best effort */ }
      }
    }
  }

  private listAutoBackups(kind?: 'daily' | 'event'): string[] {
    const dir = this.d.backupsDir;
    if (!dir) return [];
    try {
      return readdirSync(dir).filter((n) => { const m = AUTO_BACKUP_NAME.exec(n); return m !== null && (!kind || m[1] === kind); });
    } catch {
      return [];
    }
  }

  /** Delete every automatic backup (account wipe / delete). */
  private clearAutoBackups(): void {
    const dir = this.d.backupsDir;
    if (!dir) return;
    for (const n of this.listAutoBackups()) {
      try { rmSync(join(dir, n), { force: true }); } catch { /* best effort */ }
    }
  }

  /** At start and every few hours while signed in: a daily backup when the newest one is over 24 h old. */
  async runDailyBackupIfDue(): Promise<void> {
    if (!this.d.createBackup || !this.d.backupsDir || !this.engine || this.paused || this.closed) return;
    const dir = this.d.backupsDir;
    const now = (this.d.now ?? Date.now)();
    let newest = 0;
    for (const n of this.listAutoBackups('daily')) {
      try { newest = Math.max(newest, statSync(join(dir, n)).mtimeMs); } catch { /* gone */ }
    }
    if (newest > 0 && now - newest < DAILY_DUE_MS) return;
    try {
      await this.autoBackup('daily');
      if (this.status.getSnapshot().warning?.code === 'backup_failed') this.status.set({ warning: undefined });
    } catch {
      this.status.set({ warning: { code: 'backup_failed', message: 'backup failed' } });
    }
  }

  private startDailyTimer(): void {
    this.stopDailyTimer();
    if (!this.d.createBackup || !this.d.backupsDir) return;
    void this.runDailyBackupIfDue();
    const every = this.d.dailyBackupCheckMs ?? 6 * 3600_000;
    if (every <= 0) return;
    this.dailyTimer = setInterval(() => { void this.runDailyBackupIfDue(); }, every);
    (this.dailyTimer as { unref?: () => void }).unref?.();
  }

  private stopDailyTimer(): void {
    if (this.dailyTimer) clearInterval(this.dailyTimer);
    this.dailyTimer = null;
  }

  /** Open `<userData>/backups/auto` in the file manager (creating it first). */
  async openBackupsFolder(): Promise<void> {
    const dir = this.d.backupsDir;
    if (!dir || !this.d.openPath) throw new AccountsServiceError('not_found');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const err = await this.d.openPath(dir);
    if (err) throw new AccountsServiceError('not_found');
  }
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'error';
}

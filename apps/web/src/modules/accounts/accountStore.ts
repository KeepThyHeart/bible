/**
 * The accounts store (lazy chunk): what the header badge, the account dialog and the Settings tab show, and every
 * action behind their buttons. It talks to the worker's sync host only through an `AccountsTransport` (the user-DB
 * client in the page, a fake in tests); the worker holds all keys, so nothing secret passes through here except the
 * passwords the user types (sent once, never stored, never logged) and the recovery code shown on screen.
 *
 * Actions never reject: a failure sets `error` (a scope and a token the UI localizes) and the action resolves `false`.
 */
import { Sync } from '@bible/core/browser';
import { formatVerseRange } from '../../utils/verseId';
import type { ModuleRef, UserDbEvent, UserDbRequest } from '../../userdb/protocol';
import { failureToken } from './errors';
import type { AccountsFailureToken } from './errors';

export interface AccountsTransport {
  request(req: UserDbRequest): Promise<unknown>;
  onEvent(cb: (event: UserDbEvent) => void): () => void;
}

export type AccountDialogId =
  | 'signUp' | 'recovery' | 'signIn' | 'recover' | 'startOver' | 'resetPassword' | 'unlock'
  | 'account' | 'changePassword' | 'newRecoveryCode' | 'privacy' | 'exportPassword'
  // 0235
  | 'identity' | 'mode' | 'trash' | 'activity' | 'history' | 'rotateKeys' | 'deleteHistory';

export type ErrorScope = 'signUp' | 'signIn' | 'recover' | 'resetPassword' | 'unlock' | 'account' | 'changePassword' | 'privacy' | 'recoveryCode'
  | 'identity' | 'mode' | 'syncWriting' | 'history' | 'rotateKeys' | 'deleteHistory' | 'pause';

/** The account's own identity as the sealed profile holds it (display only). */
export interface ProfileView { email?: string; emailPending?: string; username?: string }
export interface DeletedRow { id: string; type: string; typeLabel: string; summary: string; deletedAt: number }
export interface VersionRow { id: string; at: number; device: string; text: string; deleted: boolean; current: boolean }
export interface ActivityRow {
  id: string; at: number; device: string; system: boolean; undoDeletes: number; partial?: boolean;
  items: Array<{ id: string; type: string; summary: string; op: 'add' | 'edit' | 'delete' }>;
}
/** A confirmation the user must give before a mass delete / restore goes on. */
export type PendingConfirm =
  | { kind: 'brake'; direction: 'send' | 'receive'; count: number }
  | { kind: 'restore'; ids: string[]; count: number };

/** One automatic backup kept in this browser (`kth-backups/` in OPFS): its file name, kind, time (ms) and size. */
export interface BackupRow { name: string; kind: 'daily' | 'event'; at: number; size: number }
export interface DeviceRow { id: string; name: string; lastSeenAt: string; current: boolean }

export type NoticeId = 'verified' | 'verifyFailed' | 'resent' | 'exported' | 'signedOut';

export interface AccountState {
  /** The worker could be reached (false: unsupported browser, or the worker never opened). */
  available: boolean;
  status: Sync.SyncStatus;
  info?: Sync.InfoResponse;
  account?: Sync.AccountResponse;
  devices: DeviceRow[];
  dialog: AccountDialogId | null;
  /** Shown on the recovery step until the user confirms it. */
  recoveryCode?: string;
  busy: boolean;
  error?: { scope: ErrorScope; token: AccountsFailureToken };
  notice?: { id: NoticeId; token?: AccountsFailureToken };
  /** The login (email or username) this device remembers; for the unlock screen. */
  login?: string;
  profile?: ProfileView;
  accountMode?: { mode: 'recoverable' | 'private'; escrowStale: boolean; escrowStored?: boolean };
  /** Set when the user dismisses the recovery notice in this session (the choice itself is in storage). */
  recoveryDismissedAt?: string;
  /** "Sync my writing" (undefined until read). */
  syncWriting?: boolean;
  /** Sign-up: the server answered 409 `conflict_username`. */
  usernameTaken?: boolean;
  /** What the reset link offers (`resetMode`): restore by email (recoverable) or start over (private). */
  resetMode?: 'recoverable' | 'private';
  /** The automatic backups on this device (listed by name only; bytes are read on an explicit Download). */
  backups?: BackupRow[];
  deleted?: DeletedRow[];
  deletedMore?: boolean;
  /** The record whose history is open, its versions and its current text. */
  historyId?: string;
  versions?: VersionRow[];
  activity?: ActivityRow[];
  activityMore?: boolean;
  confirm?: PendingConfirm;
}

export const REMEMBER_KEY = 'kth.accounts.remember';
/** The `lastRecoveryAt` whose "recovered by email" notice the user dismissed on this device. */
export const RECOVERY_DISMISSED_KEY = 'kth.accounts.recoveryDismissed';
export const SYNC_THROTTLE_MS = 60_000;

export interface AccountStoreDeps {
  connect(): Promise<AccountsTransport>;
  /** Defaults to `location.origin`. */
  baseUrl?: string;
  /** The module catalog (server ids + abbreviations); `subscribe` fires when it changes (loads). */
  modules?: { list(): ModuleRef[]; subscribe(cb: () => void): () => void };
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  now?: () => number;
  /** Save a file the user asked for (a Blob download in the page). */
  saveFile?(name: string, mime: string, text: string): void;
  /** Save bytes the user asked for (a Blob download: object URL, then revoked). */
  saveBytes?(name: string, mime: string, bytes: Uint8Array): void;
  /** The full export of the worker database (instance.ts asks the user-DB worker for it and downloads the file). */
  backup?(password?: string): Promise<unknown>;
}

/** Ask before an undo / restore that deletes this many items (matches the HistoryClient's own threshold). */
export const CONFIRM_DELETES_AT = 5;

const SIGNED_OUT: Sync.SyncStatus = { state: 'signed-out', pending: 0, opaque: 0 };

/** The sync server's base: this origin plus the deployment's base path (`import.meta.env.BASE_URL`, no trailing slash). */
export function defaultBaseUrl(basePath: string = import.meta.env?.BASE_URL ?? '/'): string {
  // The phone app is served from its own origin, so its sync server comes from the build (task 0279).
  const phoneServer = import.meta.env?.MODE === 'android' ? import.meta.env?.VITE_SERVER_URL : undefined;
  if (phoneServer) return String(phoneServer).replace(/\/+$/, '');
  return location.origin + basePath.replace(/\/+$/, '');
}

export class AccountStore {
  private state: AccountState = { available: true, status: SIGNED_OUT, devices: [], dialog: null, busy: false };
  private readonly listeners = new Set<() => void>();
  private transport: AccountsTransport | null = null;
  private started: Promise<void> | null = null;
  private offEvents: (() => void) | null = null;
  private offModules: (() => void) | null = null;
  private lastVisibleSync = -Infinity;
  private infoInFlight: Promise<void> | null = null;
  private infoRetryAt = 0;
  private resetToken: string | null = null;
  private lastEmail = '';
  /** Titles of the lists the host last showed, to name skipped items (never sent anywhere). */
  private summaries = new Map<string, string>();
  private remember: boolean;

  /** A listed item's summary for a skipped-items report, with verse ids written as references. */
  private summaryOf(id: string): string {
    return Sync.expandVerseTokens(this.summaries.get(id) ?? '', (a, b) => formatVerseRange(a, b));
  }

  constructor(private readonly deps: AccountStoreDeps) {
    this.remember = this.readRemember();
  }

  // --- external store ------------------------------------------------------------------------------------------

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  };
  getSnapshot = (): AccountState => this.state;

  private set(patch: Partial<AccountState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of [...this.listeners]) fn();
  }

  private readRemember(): boolean {
    try { return (this.deps.storage ?? localStorage).getItem(REMEMBER_KEY) === 'true'; } catch { return false; }
  }

  /** The persisted "keep me signed in" choice (default off). */
  get rememberChoice(): boolean { return this.remember; }

  private writeRemember(v: boolean): void {
    this.remember = v;
    try { (this.deps.storage ?? localStorage).setItem(REMEMBER_KEY, String(v)); } catch { /* per-visit only */ }
  }

  /** True when this device already dismissed the recovery notice for `at`. */
  recoveryNoticeDismissed(at: string | null | undefined): boolean {
    if (!at) return true;
    try { return (this.deps.storage ?? localStorage).getItem(RECOVERY_DISMISSED_KEY) === at; } catch { return false; }
  }

  /** Remember the dismissal (per device, by timestamp); a later recovery shows the notice again. */
  dismissRecoveryNotice(at: string | null | undefined): void {
    if (at) {
      try { (this.deps.storage ?? localStorage).setItem(RECOVERY_DISMISSED_KEY, at); } catch { /* hidden until the page reloads */ }
    }
    this.set({ recoveryDismissedAt: at ?? undefined });
  }

  // --- lifecycle -----------------------------------------------------------------------------------------------

  /** Connect, send `configure` (which resumes a remembered session in the worker) and read the status. Idempotent. */
  start(): Promise<void> {
    this.started ??= this.doStart();
    return this.started;
  }

  private async doStart(): Promise<void> {
    try {
      this.transport = await this.deps.connect();
    } catch {
      this.set({ available: false });
      return;
    }
    this.offEvents = this.transport.onEvent((e) => {
      if (e.event === 'syncStatus') this.onStatus(e.status);
    });
    try { globalThis.addEventListener?.('storage', this.onStorage as EventListener); } catch { /* no window */ }
    const mods = this.deps.modules;
    if (mods) this.offModules = mods.subscribe(() => { void this.configure(); });
    try {
      const status = await this.configure();
      if (status) this.onStatus(status);
    } catch {
      this.set({ available: false });
    }
  }

  /** Send `configure` with the current catalog; re-sent when the catalog loads. `remember` only seeds the first one. */
  private async configure(): Promise<Sync.SyncStatus | null> {
    if (!this.transport) return null;
    try {
      const status = (await this.transport.request({
        op: 'sync', action: 'configure',
        baseUrl: this.deps.baseUrl ?? defaultBaseUrl(),
        remember: this.remember,
        modules: this.deps.modules?.list() ?? [],
      })) as Sync.SyncStatus;
      return status;
    } catch (err) {
      this.set({ error: { scope: 'account', token: failureToken(err) } });
      return null;
    }
  }

  dispose(): void {
    try { globalThis.removeEventListener?.('storage', this.onStorage as EventListener); } catch { /* no window */ }
    this.offEvents?.();
    this.offModules?.();
    this.offEvents = this.offModules = null;
    this.transport = null;
    this.started = null;
  }

  private onStatus(status: Sync.SyncStatus): void {
    const wasSignedIn = isSignedIn(this.state.status);
    const nowSignedIn = isSignedIn(status);
    const wasPaused = !!this.state.status.paused;
    this.set({ status });
    // The retention days (info.historyDays) decide which history screens show: read them once signed in.
    if (nowSignedIn && !this.state.info) void this.loadInfo(true);
    // A brake / pause is where an automatic backup is written: refresh the list on the way in.
    if (nowSignedIn && status.paused && !wasPaused) void this.loadBackups();
    if (nowSignedIn && !wasSignedIn && this.state.dialog === 'account') void this.loadAccount();
    if (!nowSignedIn && wasSignedIn) this.set({ account: undefined, devices: [], profile: undefined, accountMode: undefined, syncWriting: undefined, backups: undefined, deleted: undefined, activity: undefined, versions: undefined });
    if (status.state === 'locked' && !this.state.login) void this.loadLogin();
  }

  /** The page became visible: sync, at most once a minute. */
  onVisible(): void {
    const t = (this.deps.now ?? Date.now)();
    if (t - this.lastVisibleSync < SYNC_THROTTLE_MS) return;
    if (!isSignedIn(this.state.status)) return;
    this.lastVisibleSync = t;
    void this.syncNow();
  }

  // --- requests ------------------------------------------------------------------------------------------------

  private async api(method: Extract<UserDbRequest, { action: 'api' }>['method'], ...args: unknown[]): Promise<unknown> {
    await this.start();
    if (!this.transport) throw { code: 'unavailable' };
    return this.transport.request({ op: 'sync', action: 'api', method, args });
  }

  private async accountCall(method: Extract<UserDbRequest, { action: 'account' }>['method'], ...args: unknown[]): Promise<unknown> {
    await this.start();
    if (!this.transport) throw { code: 'unavailable' };
    return this.transport.request({ op: 'sync', action: 'account', method, args });
  }

  private async backupsCall(method: 'list' | 'read', ...args: unknown[]): Promise<unknown> {
    await this.start();
    if (!this.transport) throw { code: 'unavailable' };
    return this.transport.request({ op: 'sync', action: 'backups', method, args });
  }

  private async engineCall(method: Extract<UserDbRequest, { action: 'engine' }>['method'], ...args: unknown[]): Promise<unknown> {
    await this.start();
    if (!this.transport) throw { code: 'unavailable' };
    return this.transport.request({ op: 'sync', action: 'engine', method, args });
  }

  private async historyCall(method: Extract<UserDbRequest, { action: 'history' }>['method'], ...args: unknown[]): Promise<unknown> {
    await this.start();
    if (!this.transport) throw { code: 'unavailable' };
    return this.transport.request({ op: 'sync', action: 'history', method, args });
  }

  /** Run an action: busy flag, error capture. Resolves true on success. */
  private async run(scope: ErrorScope, fn: () => Promise<void>): Promise<boolean> {
    this.set({ busy: true, error: undefined });
    try {
      await fn();
      return true;
    } catch (err) {
      this.set({ error: { scope, token: failureToken(err) } });
      return false;
    } finally {
      this.set({ busy: false });
    }
  }

  // --- dialog routing ------------------------------------------------------------------------------------------

  /** Open the account dialog on the screen that fits the current state. */
  open(): void {
    const s = this.state.status;
    this.openDialog(s.state === 'signed-out' ? 'signIn' : s.state === 'locked' ? 'unlock' : 'account');
  }

  openDialog(dialog: AccountDialogId): void {
    // The lists show a loading line until their first page arrives.
    this.set({ dialog, error: undefined, ...(dialog === 'trash' ? { deleted: undefined } : {}), ...(dialog === 'activity' ? { activity: undefined } : {}) });
    void this.start().then(() => {
      if (dialog === 'account' || dialog === 'privacy' || dialog === 'identity' || dialog === 'mode') void this.loadAccount();
      if (dialog === 'trash') void this.loadDeleted();
      if (dialog === 'activity') void this.loadActivity();
      if (dialog === 'signUp' || dialog === 'signIn' || dialog === 'recover' || dialog === 'startOver' || dialog === 'resetPassword') void this.loadInfo();
    });
  }

  close(): void {
    // A recovery code is only dismissed by confirming it.
    if (this.state.dialog === 'recovery' && this.state.recoveryCode) return;
    this.set({ dialog: null, error: undefined, usernameTaken: undefined, confirm: undefined });
  }

  clearError(): void { if (this.state.error) this.set({ error: undefined }); }
  dismissNotice(): void { if (this.state.notice) this.set({ notice: undefined }); }

  // --- loading -------------------------------------------------------------------------------------------------

  /** `quiet`: called from status updates, so after a failure it waits `SYNC_THROTTLE_MS` before asking again. */
  loadInfo(quiet = false): Promise<void> {
    if (this.state.info) return Promise.resolve();
    if (this.infoInFlight) return this.infoInFlight;
    const now = (this.deps.now ?? Date.now)();
    if (quiet && now < this.infoRetryAt) return Promise.resolve();
    const run = (async () => {
      try { this.set({ info: (await this.api('info')) as Sync.InfoResponse }); } catch {
        this.infoRetryAt = (this.deps.now ?? Date.now)() + SYNC_THROTTLE_MS; // the forms still work
      } finally { this.infoInFlight = null; }
    })();
    this.infoInFlight = run;
    return run;
  }

  async loadAccount(): Promise<void> {
    if (!isSignedIn(this.state.status)) return;
    await this.loadInfo();
    try { this.set({ account: (await this.api('account')) as Sync.AccountResponse }); } catch { /* shown without usage */ }
    await Promise.all([this.loadDevices(), this.loadProfile(), this.loadSyncWriting(), this.loadBackups()]);
  }

  /** The remembered login, for the unlock screen. */
  async loadLogin(): Promise<void> {
    try {
      await this.start();
      const login = (await this.transport?.request({ op: 'sync', action: 'login' })) as string | null | undefined;
      if (login) this.set({ login });
    } catch { /* the unlock screen asks for nothing else */ }
  }

  /** Identity (email, pending email, username) and mode: opened inside the worker, shown here. */
  async loadProfile(): Promise<void> {
    try {
      const profile = (await this.accountCall('profile')) as ProfileView;
      const accountMode = (await this.accountCall('mode')) as { mode: 'recoverable' | 'private'; escrowStale: boolean; escrowStored?: boolean };
      this.set({ profile, accountMode });
    } catch { /* shown without them */ }
  }

  /** The automatic backups kept on this device (names, times, sizes; no content). */
  async loadBackups(): Promise<void> {
    try { this.set({ backups: (await this.backupsCall('list')) as BackupRow[] }); } catch { /* no list shown */ }
  }

  /** Download one automatic backup the user picked: the worker reads it by name, the page saves the bytes. */
  downloadBackup(name: string): Promise<boolean> {
    return this.run('account', async () => {
      if (!this.state.backups?.some((b) => b.name === name)) throw { code: 'not_found' };
      const bytes = (await this.backupsCall('read', name)) as Uint8Array;
      this.deps.saveBytes?.(name, 'application/zip', bytes);
    });
  }

  async loadSyncWriting(): Promise<void> {
    try { this.set({ syncWriting: (await this.engineCall('getSyncWriting')) === true }); } catch { /* unknown */ }
  }

  private async loadDevices(): Promise<void> {
    try {
      const r = (await this.api('devices')) as { devices: Array<DeviceRow & { name: string }> };
      this.set({ devices: r.devices.map((d) => ({ id: d.id, name: d.name, lastSeenAt: d.lastSeenAt, current: d.current })) });
    } catch { /* an empty list */ }
  }

  // --- sign up / in / recover ----------------------------------------------------------------------------------

  signUp(v: { email?: string; username?: string; password: string; private?: boolean; syncWriting?: boolean }): Promise<boolean> {
    this.set({ usernameTaken: undefined });
    return this.run('signUp', async () => {
      try {
        const r = (await this.accountCall('signUp', {
          email: v.email || undefined, username: v.username || undefined, password: v.password,
          private: v.private === true, syncWriting: v.syncWriting === true,
        }, { terms: true, ageConfirmed: true })) as { recoveryCode: string };
        this.lastEmail = v.email ?? v.username ?? '';
        this.set({ recoveryCode: r.recoveryCode, dialog: 'recovery', syncWriting: v.syncWriting === true });
      } catch (err) {
        if (failureToken(err) === 'conflict_username') this.set({ usernameTaken: true });
        throw err;
      }
    });
  }

  /** The user typed the recovery code's check characters correctly. */
  confirmRecoveryCode(): void {
    this.set({ recoveryCode: undefined, dialog: 'account', error: undefined });
    void this.loadAccount();
  }

  signIn(v: { login: string; password: string; remember: boolean }): Promise<boolean> {
    return this.run('signIn', async () => {
      await this.applyRemember(v.remember);
      await this.accountCall('signIn', v.login, v.password);
      this.lastEmail = v.login;
      this.set({ dialog: 'account' });
      void this.loadAccount();
    });
  }

  /** Unlock a locked session: a sign-in with the remembered e-mail. */
  unlock(password: string): Promise<boolean> {
    return this.run('unlock', async () => {
      const login = this.state.login ?? this.state.status.accountEmail;
      if (!login) throw { code: 'not_signed_in' };
      await this.accountCall('signIn', login, password);
      this.set({ dialog: 'account' });
      void this.loadAccount();
    });
  }

  /**
   * The user's sign-in choice. Always sent (the worker's persisted value is authoritative and may differ from this
   * tab's copy, which another tab can have changed); `configure` never carries a change of it.
   */
  private async applyRemember(next: boolean): Promise<void> {
    this.writeRemember(next);
    await this.start();
    await this.transport?.request({ op: 'sync', action: 'setRemember', remember: next }); // the worker moves the stored secrets
  }

  /** Another tab changed the choice: follow it (display only; the worker already has it). */
  private onStorage = (e: { key?: string | null }): void => {
    if (e.key === REMEMBER_KEY || e.key === null) this.remember = this.readRemember();
  };

  recover(v: { login: string; code: string; newPassword: string }): Promise<boolean> {
    return this.run('recover', async () => {
      const r = (await this.accountCall('signInWithRecoveryCode', v.login, v.code, v.newPassword)) as { recoveryCode: string };
      this.lastEmail = v.login;
      this.set({ recoveryCode: r.recoveryCode, dialog: 'recovery' });
    });
  }

  /** "I do not have my code": e-mail a reset link. Always looks successful to the user (no enumeration). */
  requestStartOver(login: string): Promise<boolean> {
    return this.run('recover', async () => {
      await this.api('reset', login); // the form itself says "if an account exists, an email is on its way"
    });
  }

  /** The reset e-mail's link: ask the server which flow it offers (restore by email, or start over), then show it. */
  beginReset(token: string): void {
    this.resetToken = token;
    this.set({ resetMode: undefined });
    this.openDialog('resetPassword');
    void this.start().then(async () => {
      try {
        const r = (await this.accountCall('resetMode', token)) as { mode: 'recoverable' | 'private' };
        this.set({ resetMode: r.mode });
      } catch (err) {
        // An unknown or used link: show the start-over form; the server decides when it is submitted.
        this.set({ resetMode: 'private', error: { scope: 'resetPassword', token: failureToken(err) } });
      }
    });
  }

  /** Recoverable account: set a new password from the link, keeping the data. `signIn` also signs this device in. */
  restoreWithEmailLink(v: { newPassword: string; signIn: boolean }): Promise<boolean> {
    return this.run('resetPassword', async () => {
      const token = this.resetToken;
      if (!token) throw { code: 'bad_request' };
      const r = (await this.accountCall('restoreWithEmailLink', token, v.newPassword, { signIn: v.signIn })) as { recoveryCode: string };
      this.resetToken = null;
      this.set({ recoveryCode: r.recoveryCode, dialog: 'recovery' });
    });
  }

  /** Start fresh from the link (private accounts, or by choice): a new password for an empty account. */
  resetPassword(v: { newPassword: string; email?: string }): Promise<boolean> {
    return this.run('resetPassword', async () => {
      const token = this.resetToken;
      if (!token) throw { code: 'bad_request' };
      const r = (await this.accountCall('startOver', token, v.newPassword, v.email)) as { recoveryCode: string };
      this.resetToken = null;
      this.set({ recoveryCode: r.recoveryCode, dialog: 'recovery' });
    });
  }

  // --- signed-in actions ---------------------------------------------------------------------------------------

  changePassword(v: { current: string; next: string; signOutOthers: boolean }): Promise<boolean> {
    return this.run('changePassword', async () => {
      await this.accountCall('changePassword', v.current, v.next, v.signOutOthers);
      this.set({ dialog: 'account' });
      void this.loadDevices();
    });
  }

  newRecoveryCode(password: string): Promise<boolean> {
    return this.run('changePassword', async () => {
      const r = (await this.accountCall('regenerateRecoveryCode', password)) as { recoveryCode: string };
      this.set({ recoveryCode: r.recoveryCode, dialog: 'recovery' });
    });
  }

  revokeDevice(id: string): Promise<boolean> {
    return this.run('account', async () => {
      await this.api('revokeDevice', id);
      await this.loadDevices();
    });
  }

  signOut(wipeLocal: boolean): Promise<boolean> {
    return this.run('account', async () => {
      await this.accountCall('signOut', { wipeLocal });
      this.set({ dialog: null, account: undefined, devices: [], notice: { id: 'signedOut' } });
    });
  }

  deleteAccount(password: string): Promise<boolean> {
    return this.run('privacy', async () => {
      await this.accountCall('deleteAccount', password);
      this.set({ dialog: null, account: undefined, devices: [], notice: { id: 'signedOut' } });
    });
  }

  async syncNow(): Promise<void> {
    await this.start();
    try { await this.transport?.request({ op: 'sync', action: 'syncNow' }); } catch { /* the status shows it */ }
  }

  resendVerification(): Promise<boolean> {
    return this.run('account', async () => {
      await this.api('resendVerification');
      this.set({ notice: { id: 'resent' } });
    });
  }

  /** Mail the pending address's verification link again (the worker reads the address from the sealed profile). */
  resendEmail(): Promise<boolean> {
    return this.run('identity', async () => { await this.accountCall('resendEmailVerification'); this.set({ notice: { id: 'resent' } }); });
  }

  /** The verification e-mail's link. */
  async verifyEmail(token: string): Promise<boolean> {
    try {
      await this.api('verifyEmail', token);
      this.set({ notice: { id: 'verified' } });
      if (isSignedIn(this.state.status)) void this.loadAccount();
      return true;
    } catch (err) {
      this.set({ notice: { id: 'verifyFailed', token: failureToken(err) } });
      return false;
    }
  }

  // --- 0235: identity, mode, sync writing, history ---------------------------------------------------------------

  setEmail(v: { email: string; password: string }): Promise<boolean> {
    return this.run('identity', async () => { await this.accountCall('addOrChangeEmail', v.email, v.password); await this.loadProfile(); });
  }
  removeEmail(v: { password: string }): Promise<boolean> {
    return this.run('identity', async () => { await this.accountCall('removeEmail', v.password); await this.loadProfile(); });
  }
  setUsername(v: { username: string; password: string }): Promise<boolean> {
    return this.run('identity', async () => { await this.accountCall('setUsername', v.username, v.password); await this.loadProfile(); });
  }

  /** Recoverable / Only I can unlock. Going private mints a new recovery code (shown at once). */
  setMode(v: { mode: 'recoverable' | 'private'; password: string; clearHistory: boolean }): Promise<boolean> {
    return this.run('mode', async () => {
      const r = (await this.accountCall('setMode', v.mode, v.password, { purgeHistory: v.clearHistory })) as { recoveryCode?: string } | null;
      await this.loadProfile();
      if (r?.recoveryCode) this.set({ recoveryCode: r.recoveryCode, dialog: 'recovery' });
      else this.set({ dialog: 'account' });
    });
  }

  /** The "Sync my writing" switch. Off needs the password (the worker derives the auth key; it never comes here). */
  setSyncWriting(v: { enabled: boolean; password?: string }): Promise<boolean> {
    return this.run('syncWriting', async () => {
      await this.engineCall('setSyncWriting', v.enabled, v.password);
      await this.loadSyncWriting();
    });
  }

  /** rotateRecommended: new account keys (and a new recovery code). */
  rotateKeys(password: string): Promise<boolean> {
    return this.run('rotateKeys', async () => {
      const r = (await this.accountCall('rotateKeys', password)) as { recoveryCode: string };
      this.set({ recoveryCode: r.recoveryCode, dialog: 'recovery' });
    });
  }

  deleteHistory(password: string): Promise<boolean> {
    return this.run('deleteHistory', async () => {
      await this.accountCall('deleteHistory', password);
      this.set({ dialog: 'account' });
    });
  }

  async loadDeleted(): Promise<void> {
    await this.run('history', async () => {
      const page = (await this.historyCall('deleted')) as {
        items: Array<{ id: string; type: string; summary: string; deletedAt: number }>; more: boolean;
      };
      for (const i of page.items) this.summaries.set(i.id, i.summary);
      this.set({ deleted: page.items.map((i) => ({ ...i, typeLabel: i.type })), deletedMore: page.more });
    });
  }

  /** Restore deleted items (with the links deleted alongside). Resolves the report the list component shows. */
  async restoreDeleted(ids: string[], confirm = false): Promise<{ restored: number; skipped: Array<{ id: string; summary: string; reason: string }> } | undefined> {
    let out: { restored: number; skipped: Array<{ id: string; summary: string; reason: string }> } | undefined;
    await this.run('history', async () => {
      const r = (await this.historyCall('restore', ids, { withLinks: true, confirm })) as {
        restored: string[]; skipped: Array<{ id: string; reason: string }>; needsConfirm?: number;
      };
      if (r.needsConfirm !== undefined) { this.set({ confirm: { kind: 'restore', ids, count: r.needsConfirm } }); return; }
      out = { restored: r.restored.length, skipped: r.skipped.map((x) => ({ id: x.id, summary: this.summaryOf(x.id), reason: x.reason })) };
      await this.loadDeleted();
    });
    return out;
  }

  openHistory(id: string): void {
    this.set({ historyId: id, versions: undefined, dialog: 'history', error: undefined });
    void this.loadVersions();
  }

  /**
   * A local note's History: resolves the note to its sync record id (the worker's tracker) and opens the history
   * dialog. No record id (never synced) or not signed in: the dialog opens on its empty "no history" state.
   */
  async openNoteHistory(noteId: string | number, kind = 'user_note'): Promise<void> {
    let recordId: string | null = null;
    if (isSignedIn(this.state.status)) {
      try {
        const r = await this.historyCall('recordFor', kind, String(noteId));
        recordId = typeof r === 'string' ? r : null;
      } catch { recordId = null; }
    }
    if (recordId) { this.openHistory(recordId); return; }
    this.set({ historyId: undefined, versions: [], dialog: 'history', error: undefined });
  }

  async loadVersions(): Promise<void> {
    const id = this.state.historyId;
    if (!id) return;
    await this.run('history', async () => {
      const v = (await this.historyCall('versions', id)) as Array<{ id: string; at: number; device?: string; text: string; deleted: boolean; current: boolean }>;
      this.set({ versions: v.map((x) => ({ id: x.id, at: x.at, device: x.device ?? '', text: x.text, deleted: x.deleted, current: x.current })) });
    });
  }

  restoreVersion(versionId: string): Promise<boolean> {
    return this.run('history', async () => {
      const id = this.state.historyId;
      if (!id) throw { code: 'bad_request' };
      await this.historyCall('restoreVersion', id, versionId);
      await this.loadVersions();
    });
  }

  async loadActivity(): Promise<void> {
    await this.run('history', async () => {
      const page = (await this.historyCall('activity')) as {
        batches: Array<{ id: string; at: number; device?: string; system: boolean; undoDeletes: number; partial?: boolean; items: Array<{ id: string; type: string; summary: string; op: 'add' | 'edit' | 'delete' }> }>;
        more: boolean;
      };
      for (const b of page.batches) for (const i of b.items) this.summaries.set(i.id, i.summary);
      this.set({
        activity: page.batches.map((b) => ({ id: b.id, at: b.at, device: b.device ?? '', system: b.system, undoDeletes: b.undoDeletes, ...(b.partial ? { partial: true } : {}), items: b.items })),
        activityMore: page.more,
      });
    });
  }

  /** Undo one batch. The component has already asked when it deletes `CONFIRM_DELETES_AT` or more. */
  async undo(batchId: string, confirm = true): Promise<{ skipped: Array<{ id: string; summary: string; reason: string }>; needsConfirm?: number } | undefined> {
    let out: { skipped: Array<{ id: string; summary: string; reason: string }>; needsConfirm?: number } | undefined;
    await this.run('history', async () => {
      const r = (await this.historyCall('undo', batchId, { confirm })) as { skipped: Array<{ id: string; reason: string }>; needsConfirm?: number };
      // `confirm: false` (a partial batch): the host counted the whole batch and says what it would delete.
      if (!confirm && r.needsConfirm !== undefined) { out = { skipped: [], needsConfirm: r.needsConfirm }; return; }
      out = { skipped: r.skipped.map((x) => ({ id: x.id, summary: this.summaryOf(x.id), reason: x.reason })) };
      await this.loadActivity();
    });
    return out;
  }

  // The delete brake (`status.paused`): Continue asks first, then the engine goes on; Keep restores / keeps mine.
  askContinueDeletes(direction: 'send' | 'receive', count: number): void {
    this.set({ confirm: { kind: 'brake', direction, count } });
  }
  cancelConfirm(): void { this.set({ confirm: undefined }); }

  async acceptConfirm(): Promise<void> {
    const c = this.state.confirm;
    if (!c) return;
    this.set({ confirm: undefined });
    if (c.kind === 'brake') await this.run('pause', async () => { await this.engineCall('confirmDeletes', c.direction); });
    else await this.restoreDeleted(c.ids, true);
  }

  /** Banner "Keep them" (send: rebuild the deleted rows) / "Keep mine" (receive). */
  keepFromBrake(direction: 'send' | 'receive'): Promise<boolean> {
    return this.run('pause', async () => { await this.engineCall(direction === 'send' ? 'keepDeleted' : 'keepMine'); });
  }

  // --- privacy exports -----------------------------------------------------------------------------------------

  exportServerData(): Promise<boolean> {
    return this.run('privacy', async () => {
      const data = await this.api('exportAll');
      const day = new Date((this.deps.now ?? Date.now)()).toISOString().slice(0, 10);
      this.deps.saveFile?.(`kth-sync-export-${day}.json`, 'application/json', JSON.stringify(data, null, 2));
      this.set({ notice: { id: 'exported' } });
    });
  }

  /** Readable (zip) export of all local user data. */
  exportPlain(): Promise<boolean> {
    return this.run('privacy', async () => {
      await this.deps.backup?.();
      this.set({ notice: { id: 'exported' } });
    });
  }

  exportEncrypted(password: string): Promise<boolean> {
    return this.run('privacy', async () => {
      await this.deps.backup?.(password);
      this.set({ dialog: 'privacy', notice: { id: 'exported' } });
    });
  }

  /** Offer the recovery code as a text file (the code is also on screen). */
  saveRecoveryCode(): void {
    const code = this.state.recoveryCode;
    if (!code) return;
    const text = `Keep Thy Heart recovery code\n${this.knownEmail}\n\n${code}\n\nAnyone with this code can recover your account. Keep it private.\n`;
    this.deps.saveFile?.('kth-recovery-code.txt', 'text/plain', text);
  }

  /** The e-mail typed last (for the password-strength dictionary). */
  get knownEmail(): string { return this.state.status.accountEmail ?? this.lastEmail; }
}

export function isSignedIn(status: Sync.SyncStatus): boolean {
  return status.state !== 'signed-out' && status.state !== 'locked';
}

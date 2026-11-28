/**
 * Accounts renderer state (task 0150): the sync status pushed by main, the settings/server info, the device list
 * and the one-off UI state of the Account section. Nothing secret is kept except `pendingRecoveryCode`, which lives
 * in memory only until the user confirms they saved it (it is never persisted or logged).
 */
import { create } from 'zustand';
import type { Sync } from '@bible/core/browser';
import type {
  AccountDevice, AccountsInfo, AccountsProfile, ActivityPageDto, DeletedPageDto, HistoryReportDto, VersionDto,
} from '../../../../electron/modules/accounts/types';
import { accountsClient } from './accountsClient';
import { failureToken, type AccountsFailureToken } from './errors';

/** Which part of the section an error belongs to, so a failure shows next to the form that caused it. */
export type AccountsErrorScope =
  | 'server' | 'signIn' | 'signUp' | 'recover' | 'unlock' | 'changePassword' | 'account' | 'recoveryCode'
  | 'identity' | 'mode' | 'syncWriting' | 'history' | 'reset' | 'rotate' | 'deleteHistory';

/** A reset link the user pasted: `mode` is what the server says the link offers. */
export interface ResetFlow { token: string; mode: 'recoverable' | 'private' }

/** Pull the token out of a pasted reset link (a URL with `token=`, a `#token=` fragment or a last path segment) or a bare code. */
export function tokenFromLink(text: string): string {
  const raw = text.trim();
  try {
    const u = new URL(raw);
    const q = u.searchParams.get('token');
    if (q) return q;
    const h = /(?:^|[#&?])token=([^&]+)/.exec(u.hash);
    if (h?.[1]) return decodeURIComponent(h[1]);
    const seg = u.pathname.split('/').filter(Boolean).pop();
    if (seg) return decodeURIComponent(seg);
  } catch { /* not a URL: a bare code */ }
  return raw;
}

export interface AccountsState {
  status: Sync.SyncStatus | null;
  info: AccountsInfo | null;
  devices: AccountDevice[];
  /** A request is in flight (disables the forms). */
  busy: boolean;
  error: { scope: AccountsErrorScope; token: AccountsFailureToken } | null;
  /** Shown by the RecoveryCodeStep after signUp/recover/newRecoveryCode/rotate; cleared only by `confirmRecoveryCode`. */
  pendingRecoveryCode: string | null;
  /** The sealed profile (email, pending email, username), read in main; null until loaded. */
  profile: AccountsProfile | null;
  mode: { mode: 'recoverable' | 'private'; escrowStale: boolean; escrowStored?: boolean } | null;
  syncWriting: boolean;
  /** A note whose history the user asked for (set by the `accounts.noteHistory` command). */
  noteHistoryId: string | null;
  resetFlow: ResetFlow | null;
  setStatus(status: Sync.SyncStatus): void;
  refreshStatus(): Promise<void>;
  refresh(): Promise<void>;
  clearError(): void;
  confirmRecoveryCode(): void;
  setServerUrl(url: string): Promise<void>;
  setAskPasswordEachLaunch(on: boolean): Promise<void>;
  signUp(v: {
    email?: string; username?: string; password: string; consent: Sync.SignupRequest['consent'];
    private?: boolean; syncWriting?: boolean;
  }): Promise<void>;
  signIn(v: { login: string; password: string; remember: boolean }): Promise<void>;
  unlock(password: string): Promise<void>;
  recover(v: { login: string; code: string; newPassword: string }): Promise<void>;
  requestStartOver(login: string): Promise<void>;
  changePassword(v: { current: string; next: string; signOutOthers: boolean }): Promise<void>;
  newRecoveryCode(currentPassword: string): Promise<void>;
  signOut(wipeLocal: boolean): Promise<void>;
  syncNow(): Promise<void>;
  revokeDevice(id: string): Promise<void>;
  resendVerification(): Promise<void>;
  saveRecoveryCode(): Promise<void>;
  exportServerData(): Promise<void>;
  deleteAccount(password: string): Promise<void>;
  // 0235
  addOrChangeEmail(v: { email: string; password: string }): Promise<void>;
  resendEmail(): Promise<void>;
  dismissRecoveryNotice(at: string): Promise<void>;
  removeEmail(password: string): Promise<void>;
  setUsername(v: { username: string; password: string }): Promise<void>;
  setMode(v: { mode: 'recoverable' | 'private'; password: string; clearHistory: boolean }): Promise<void>;
  rotate(password: string): Promise<void>;
  deleteHistory(password: string): Promise<boolean>;
  setSyncWriting(v: { enabled: boolean; password?: string }): Promise<void>;
  confirmDeletes(direction: 'send' | 'receive'): Promise<void>;
  keepMine(): Promise<void>;
  keepDeleted(): Promise<void>;
  openBackupsFolder(): Promise<void>;
  openNoteHistory(noteId: string): void;
  closeNoteHistory(): void;
  loadDeleted(before?: number): Promise<DeletedPageDto | undefined>;
  loadActivity(before?: number): Promise<ActivityPageDto | undefined>;
  loadVersions(ref: { noteId: string } | { id: string }): Promise<{ id: string; versions: VersionDto[] } | undefined>;
  restoreDeleted(ids: string[]): Promise<HistoryReportDto | undefined>;
  restoreVersion(id: string, versionId: string): Promise<HistoryReportDto | undefined>;
  undo(batchId: string, confirm?: boolean): Promise<HistoryReportDto | undefined>;
  checkResetLink(text: string): Promise<boolean>;
  restoreWithEmailLink(v: { newPassword: string; signIn: boolean }): Promise<void>;
  startOver(v: { newPassword: string; email?: string }): Promise<void>;
  cancelReset(): void;
}

export const useAccountsStore = create<AccountsState>((set, get) => {
  /** Runs one request: busy flag, error capture (scoped), then a refresh of what a state change may have altered. */
  async function run<T>(scope: AccountsErrorScope, fn: () => Promise<T>, opts: { rethrow?: boolean } = {}): Promise<T | undefined> {
    set({ busy: true, error: null });
    try {
      const out = await fn();
      return out;
    } catch (err) {
      set({ error: { scope, token: failureToken(err) } });
      if (opts.rethrow) throw err;
      return undefined;
    } finally {
      set({ busy: false });
    }
  }

  return {
    status: null,
    info: null,
    devices: [],
    busy: false,
    error: null,
    pendingRecoveryCode: null,
    profile: null,
    mode: null,
    syncWriting: false,
    noteHistoryId: null,
    resetFlow: null,

    setStatus(status) {
      const was = get().status;
      set({ status });
      // Signing in/out (or an unlock) changes what the section shows: re-read info and devices.
      if (!was || was.state !== status.state && (was.state === 'signed-out' || was.state === 'locked' || status.state === 'signed-out' || status.state === 'locked')) {
        void get().refresh();
      }
    },

    async refreshStatus() {
      try {
        set({ status: await accountsClient.status() });
      } catch {
        /* no bridge or main not ready: the section shows its loading state */
      }
    },

    async refresh() {
      try {
        const [status, info] = await Promise.all([accountsClient.status(), accountsClient.info()]);
        set({ status, info });
        if (status.state !== 'signed-out' && status.state !== 'locked') {
          const [devices, profile, mode, sw] = await Promise.all([
            accountsClient.devices().catch(() => get().devices),
            accountsClient.profile().catch(() => get().profile),
            accountsClient.mode().catch(() => get().mode),
            accountsClient.getSyncWriting().catch(() => ({ enabled: get().syncWriting })),
          ]);
          set({ devices, profile: profile ?? null, mode: mode ?? null, syncWriting: sw?.enabled === true });
        } else {
          set({ devices: [], profile: null, mode: null, syncWriting: false });
        }
      } catch (err) {
        set({ error: { scope: 'account', token: failureToken(err) } });
      }
    },

    clearError() { set({ error: null }); },
    confirmRecoveryCode() { set({ pendingRecoveryCode: null }); },

    async setServerUrl(url) {
      const settings = await run('server', () => accountsClient.setServerUrl(url));
      if (settings) await get().refresh();
    },

    async setAskPasswordEachLaunch(on) {
      const settings = await run('account', () => accountsClient.setAskPasswordEachLaunch(on));
      if (settings) await get().refresh();
    },

    async signUp(v) {
      const out = await run('signUp', () => accountsClient.signUp(v));
      if (out) set({ pendingRecoveryCode: out.recoveryCode });
      await get().refresh();
    },

    async signIn(v) {
      const ok = await run('signIn', async () => { await accountsClient.signIn(v); return true; });
      if (ok) await get().refresh();
    },

    async unlock(password) {
      const ok = await run('unlock', async () => { await accountsClient.unlock({ password }); return true; });
      if (ok) await get().refresh();
    },

    async recover(v) {
      const out = await run('recover', () => accountsClient.recover(v));
      if (out) set({ pendingRecoveryCode: out.recoveryCode });
      await get().refresh();
    },

    async requestStartOver(login) {
      await run('recover', () => accountsClient.requestStartOver({ login }), { rethrow: true });
    },

    async changePassword(v) {
      const ok = await run('changePassword', async () => { await accountsClient.changePassword(v); return true; });
      if (ok) await get().refresh();
    },

    async newRecoveryCode(currentPassword) {
      const out = await run('changePassword', () => accountsClient.newRecoveryCode({ currentPassword }));
      if (out) set({ pendingRecoveryCode: out.recoveryCode });
    },

    async signOut(wipeLocal) {
      const ok = await run('account', async () => { await accountsClient.signOut({ wipeLocal }); return true; });
      if (ok) set({ pendingRecoveryCode: null });
      await get().refresh();
    },

    async syncNow() {
      await run('account', () => accountsClient.syncNow());
      await get().refresh();
    },

    async revokeDevice(id) {
      await run('account', () => accountsClient.revokeDevice(id));
      await get().refresh();
    },

    async resendVerification() {
      await run('account', () => accountsClient.resendVerification());
    },

    async saveRecoveryCode() {
      const code = get().pendingRecoveryCode;
      if (!code) return;
      await run('recoveryCode', () => accountsClient.saveRecoveryCode({ code }));
    },

    async exportServerData() {
      await run('account', () => accountsClient.exportServerData());
    },

    async deleteAccount(password) {
      const ok = await run('account', async () => { await accountsClient.deleteAccount({ password }); return true; });
      if (ok) set({ pendingRecoveryCode: null });
      await get().refresh();
    },

    // --- 0235 ---

    async addOrChangeEmail(v) {
      const ok = await run('identity', async () => { await accountsClient.addOrChangeEmail(v); return true; }, { rethrow: true });
      if (ok) await get().refresh();
    },
    async resendEmail() {
      await run('identity', async () => { await accountsClient.resendEmailVerification(); return true; }, { rethrow: true });
    },
    async dismissRecoveryNotice(at) {
      try { await accountsClient.dismissRecoveryNotice({ at }); } catch { /* shown again next time */ }
      await get().refresh();
    },
    async removeEmail(password) {
      const ok = await run('identity', async () => { await accountsClient.removeEmail({ password }); return true; }, { rethrow: true });
      if (ok) await get().refresh();
    },
    async setUsername(v) {
      const ok = await run('identity', async () => { await accountsClient.setUsername(v); return true; }, { rethrow: true });
      if (ok) await get().refresh();
    },
    async setMode(v) {
      const out = await run('mode', () => accountsClient.setMode(v), { rethrow: true });
      if (out?.recoveryCode) set({ pendingRecoveryCode: out.recoveryCode });
      await get().refresh();
    },
    async rotate(password) {
      const out = await run('rotate', () => accountsClient.rotate({ currentPassword: password }));
      if (out) set({ pendingRecoveryCode: out.recoveryCode });
      await get().refresh();
    },
    async deleteHistory(password) {
      const ok = await run('deleteHistory', async () => { await accountsClient.deleteHistory({ password }); return true; });
      return ok === true;
    },
    async setSyncWriting(v) {
      await run('syncWriting', async () => { await accountsClient.setSyncWriting(v); return true; }, { rethrow: true });
      await get().refresh();
    },
    async confirmDeletes(direction) {
      await run('account', () => accountsClient.confirmDeletes({ direction }));
      await get().refreshStatus();
    },
    async keepMine() {
      await run('account', () => accountsClient.keepMine());
      await get().refreshStatus();
    },
    async keepDeleted() {
      await run('account', () => accountsClient.keepDeleted());
      await get().refreshStatus();
    },
    async openBackupsFolder() {
      await run('account', () => accountsClient.openBackupsFolder());
    },
    openNoteHistory(noteId) { set({ noteHistoryId: noteId }); },
    closeNoteHistory() { set({ noteHistoryId: null }); },

    loadDeleted: (before) => run('history', () => accountsClient.historyDeleted(before !== undefined ? { before } : {})),
    loadActivity: (before) => run('history', () => accountsClient.historyActivity(before !== undefined ? { before } : {})),
    loadVersions: (ref) => run('history', () => accountsClient.historyVersions(ref)),
    // The UI asked for confirmation first (Activity's own dialog), so the main side is told it is confirmed.
    restoreDeleted: (ids) => run('history', () => accountsClient.historyRestore({ ids, withLinks: true, confirm: true }), { rethrow: true }),
    restoreVersion: (id, versionId) => run('history', () => accountsClient.historyRestoreVersion({ id, versionId }), { rethrow: true }),
    undo: (batchId, confirm = true) => run('history', () => accountsClient.historyUndo({ batchId, confirm }), { rethrow: true }),

    async checkResetLink(text) {
      const token = tokenFromLink(text);
      if (!token) { set({ error: { scope: 'reset', token: 'bad_request' } }); return false; }
      const out = await run('reset', () => accountsClient.resetMode({ token }));
      if (!out) return false;
      set({ resetFlow: { token, mode: out.mode } });
      return true;
    },
    async restoreWithEmailLink(v) {
      const flow = get().resetFlow;
      if (!flow) return;
      const out = await run('reset', () => accountsClient.restoreWithEmailLink({ token: flow.token, ...v }));
      if (out) set({ pendingRecoveryCode: out.recoveryCode, resetFlow: null });
      await get().refresh();
    },
    async startOver(v) {
      const flow = get().resetFlow;
      if (!flow) return;
      const out = await run('reset', () => accountsClient.startOver({ token: flow.token, password: v.newPassword, email: v.email }));
      if (out) set({ pendingRecoveryCode: out.recoveryCode, resetFlow: null });
      await get().refresh();
    },
    cancelReset() { set({ resetFlow: null, error: null }); },
  };
});

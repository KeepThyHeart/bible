/**
 * The accounts module's main-process API (contracts 0063 §13, as refreshed for task 0150): shared by
 * `./index.ts` (a `FeatureMainModule` hosting `DesktopSyncService`, implements it through `ipc.handle`) and the
 * renderer's `createModuleClient<AccountsApi, AccountsEvents>('accounts')`. Channels are `module:accounts:<method>`
 * and `module:accounts:event:<name>`. Type-only imports, so the renderer pulls no main-process code in.
 *
 * Failures: handlers throw `IpcKnownError` (`../../ipc/result.ts`) with the code from `ACCOUNTS_IPC_ERROR_CODES`
 * below and a user-facing message; the renderer client turns the envelope into a rejection.
 */
import type { Sync } from '@bible/core/browser';
import type { IpcErrorCode } from '../../ipc/result';

export interface DesktopSyncSettings {
  /** '' until the user sets one (there is no official server yet). https only; http only for localhost. */
  serverUrl: string;
  askPasswordEachLaunch: boolean;
  secretStoreWeak: boolean;       // linux basic_text
  /** The app-wide "Allow web requests" switch; sync needs it on. */
  networkAllowed: boolean;
  /** The `lastRecoveryAt` whose notice was dismissed on this install; null when none. */
  recoveryDismissedAt: string | null;
}

/** One signed-in device, name already decrypted. */
export interface AccountDevice {
  id: Sync.DeviceId; name: string; createdAt: string; lastSeenAt: string; userAgent: string | null; current: boolean;
}

/** What the preferences section shows besides the status. */
export interface AccountsInfo {
  settings: DesktopSyncSettings;
  /** Null when the server cannot be reached. */
  server: Sync.InfoResponse | null;
  /** Null when signed out or offline. */
  account: Sync.AccountResponse | null;
  /** The remembered (non-secret) account email, also while locked; null when signed out. */
  email: string | null;
  /** `.bn` files skipped by sync (over 1 MiB, unreadable): path relative to the notes folder + reason token. */
  bnWarnings: Array<{ path: string; reason: string }>;
}

/** The signed-in account's sealed profile, opened in main (the email never comes from the server in clear). */
export interface AccountsProfile { email?: string; emailPending?: string; username?: string }

/** Where a history list item comes from, so a skipped one can be named by the UI from the list it holds. */
export interface TrashItemDto { id: string; type: string; typeLabel: string; deletedAt: number; summary: string; device?: string }
export interface DeletedPageDto { items: TrashItemDto[]; more: boolean; before?: number; unreadable: number }
export interface VersionDto { id: string; at: number; device?: string; deleted: boolean; text: string; current: boolean }
export interface ActivityItemDto { id: string; type: string; typeLabel: string; summary: string; op: 'add' | 'edit' | 'delete'; unverified: boolean }
export interface ActivityBatchDto { id: string; at: number; device?: string; system: boolean; undoDeletes: number; partial?: boolean; items: ActivityItemDto[] }
export interface ActivityPageDto { batches: ActivityBatchDto[]; more: boolean; before?: number; unreadable: number }
export interface HistoryReportDto {
  restored: number; deleted: number; skipped: Array<{ id: string; reason: string }>;
  /** An undo / restore that would delete this many items needs the user's confirmation (call again with `confirm: true`). */
  needsConfirm?: number;
}
/** A note named for history: the local note id (`user_note` row) or, on desktop, a `.bn` file path. */
export interface NoteRef { noteId: string }

export interface AccountsApi {
  status(): Sync.SyncStatus;
  info(): AccountsInfo;
  /** At least one of `email` / `username`. `syncWriting` (default off) is applied to the engine after sign-up. */
  signUp(v: {
    email?: string; username?: string; password: string; consent: Sync.SignupRequest['consent'];
    private?: boolean; syncWriting?: boolean;
  }): { recoveryCode: string };
  /** `login` is an email or a username. `remember: false` keeps the keys in memory only (asked again next launch). */
  signIn(v: { login: string; password: string; remember: boolean }): void;
  /** Locked (keys not available at launch): re-enter the password for the remembered email. */
  unlock(v: { password: string }): void;
  /** Recovery-code sign-in: sets the new password and returns a new recovery code. */
  recover(v: { login: string; code: string; newPassword: string }): { recoveryCode: string };
  signOut(v: { wipeLocal: boolean }): void;
  changePassword(v: { current: string; next: string; signOutOthers: boolean }): void;
  newRecoveryCode(v: { currentPassword: string }): { recoveryCode: string };
  rotate(v: { currentPassword: string }): { recoveryCode: string };
  devices(): AccountDevice[];
  revokeDevice(id: Sync.DeviceId): void;
  syncNow(): Sync.SyncResult;
  /** Refused (bad_request) while signed in. */
  setServerUrl(url: string): DesktopSyncSettings;
  setAskPasswordEachLaunch(on: boolean): DesktopSyncSettings;
  /** Mails a start-over (reset) link: the lost-password-and-code path. Always succeeds (no enumeration). */
  requestStartOver(v: { login: string }): void;
  resendVerification(): void;
  /** Saves the recovery code to a text file through a save dialog; null when cancelled. */
  saveRecoveryCode(v: { code: string }): { path: string } | null;
  deleteAccount(v: { password: string }): void;
  /** Saves the server's ciphertext export through a save dialog; null when the user cancelled. */
  exportServerData(): { path: string } | null;

  // --- 0235: identity, mode, "Sync my writing", history, brake, backups ---
  profile(): AccountsProfile;
  addOrChangeEmail(v: { email: string; password: string }): void;
  /** Mail the pending address's verification link again (the address comes from the sealed profile). */
  resendEmailVerification(): void;
  removeEmail(v: { password: string }): void;
  setUsername(v: { username: string; password: string }): void;
  mode(): { mode: 'recoverable' | 'private'; escrowStale: boolean; escrowStored: boolean };
  /** Remember (in the settings file) that the recovery notice for this `lastRecoveryAt` was dismissed. */
  dismissRecoveryNotice(v: { at: string }): void;
  /** Going private returns a new recovery code. */
  setMode(v: { mode: 'recoverable' | 'private'; password: string; clearHistory: boolean }): { recoveryCode?: string };
  deleteHistory(v: { password: string }): void;
  /** What a reset link offers (does not consume the token). */
  resetMode(v: { token: string }): { mode: 'recoverable' | 'private' };
  restoreWithEmailLink(v: { token: string; newPassword: string; signIn: boolean }): { recoveryCode: string };
  startOver(v: { token: string; password: string; email?: string }): { recoveryCode: string };
  getSyncWriting(): { enabled: boolean };
  /** Turning off needs the password (the server copies are purged with it); turning on does not. */
  setSyncWriting(v: { enabled: boolean; password?: string }): { enabled: boolean };
  confirmDeletes(v: { direction: 'send' | 'receive' }): void;
  keepMine(): void;
  keepDeleted(): void;
  historyDeleted(v: { before?: number }): DeletedPageDto;
  historyVersions(v: NoteRef | { id: string }): { id: string; versions: VersionDto[] };
  historyActivity(v: { before?: number }): ActivityPageDto;
  historyRestore(v: { ids: string[]; withLinks?: boolean; confirm?: boolean }): HistoryReportDto;
  historyRestoreVersion(v: { id: string; versionId: string }): HistoryReportDto;
  historyUndo(v: { batchId: string; confirm?: boolean; force?: boolean }): HistoryReportDto;
  /** Opens `<userData>/backups/auto` in the file manager. */
  openBackupsFolder(): void;
}

export interface AccountsEvents {
  statusChanged: [status: Sync.SyncStatus];
  /** A pull committed remote changes (kinds of the changed rows, at most 20, and how many). Lets screens refetch. */
  dataApplied: [info: { kinds: string[]; count: number }];
}

/** Failure classes a handler can raise (the old `SyncIpcResult` codes). */
export type AccountsFailure = Sync.ApiErrorCode | 'weak_password' | 'crypto' | 'network' | 'network_blocked' | 'internal'
  | 'invalid_username' | 'invalid_email' | 'identifier_required' | 'escrow_unavailable'
  | 'not_idle' | 'system_batch' | 'unknown_batch' | 'history_failed' | 'password_required';

/** How each failure maps onto the shared IPC error codes (`internal` is never thrown as `IpcKnownError`). */
export const ACCOUNTS_IPC_ERROR_CODES: Readonly<Record<AccountsFailure, IpcErrorCode>> = {
  bad_request: 'invalid_input',
  unauthorized: 'unauthorized',
  forbidden: 'unauthorized',
  not_found: 'not_found',
  conflict_email: 'conflict',
  email_unverified: 'unauthorized',
  quota_exceeded: 'conflict',
  too_large: 'invalid_input',
  rate_limited: 'unavailable',
  signup_closed: 'unavailable',
  server_error: 'unavailable',
  weak_password: 'invalid_input',
  crypto: 'unauthorized',
  network: 'unavailable',
  network_blocked: 'network_blocked',
  internal: 'internal',
  conflict_username: 'conflict',
  unsupported_auth: 'unavailable',
  invalid_username: 'invalid_input',
  invalid_email: 'invalid_input',
  identifier_required: 'invalid_input',
  escrow_unavailable: 'unavailable',
  not_idle: 'unavailable',
  system_batch: 'invalid_input',
  unknown_batch: 'not_found',
  history_failed: 'unavailable',
  password_required: 'invalid_input',
};

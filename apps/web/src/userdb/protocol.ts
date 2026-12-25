/**
 * Main thread <-> user-DB worker wire protocol (contracts 0063 §12, as refreshed for task 0150; M3 additions per
 * `m3/web-design.md` §2). One leader tab owns OPFS via navigator.locks 'kth-userdb'; others proxy over
 * BroadcastChannel 'kth-userdb'. Types only (nothing that runs): both sides import this one file so they cannot drift.
 *
 * Security rules the types encode:
 * - `{op:'sync', action:'account'}` answers an `AccountResult`: the worker sync host sanitises every AccountClient
 *   result, so keys (`UnlockedAccount`) never reach the main thread or the BroadcastChannel.
 * - `hostCall` events (worker -> leader tab main thread) are delivered to the leader tab only and are never posted on
 *   the BroadcastChannel (leader.ts). Followers never see one.
 */
import type { Sync } from '@bible/core/browser';
import type { MemoryPush } from '@bible/memory/api';

/** The wire's error shape (`errors.ts` builds it as `WireError`; `UserDbError` rebuilds it). */
export interface WireErrorShape { name: string; message: string; code?: string }

/** A Bible module as the web knows it: the server catalog id (stored in user rows) and its abbreviation (portable ref). */
export interface ModuleRef { id: number; abbr: string }

/** Allow-listed `SyncApiClient` methods behind `{op:'sync', action:'api'}` (account screens beyond AccountClient). */
export type SyncApiMethod = 'info' | 'account' | 'devices' | 'revokeDevice' | 'exportAll' | 'reset'
  | 'resendVerification' | 'verifyEmail' | 'setDeviceName';

/** 0235: the allow-listed `HistoryClient` methods behind `{op:'sync', action:'history'}`. */
export type HistoryMethod = 'deleted' | 'versions' | 'activity' | 'restore' | 'restoreVersion' | 'undo' | 'recordFor';

/** 0235: the allow-listed engine calls behind `{op:'sync', action:'engine'}`. */
export type EngineMethod = 'setSyncWriting' | 'getSyncWriting' | 'confirmDeletes' | 'keepMine' | 'keepDeleted';

/** Main-thread APIs the worker may call back into (`hostCall`); the leader tab registers them (`client.ts`). */
export type HostApiName = 'memory.bible' | 'native.userdb' | 'native.http' | 'native.secrets';

export type UserDbRequest =
  | { op: 'open' }                                          // create/upgrade schema (core createUserSchema)
  | { op: 'call'; repo: UserRepoName; method: string; args: unknown[] }
  /**
   * Persisted in the worker (`setting` web/sync.*); re-sent when the module catalog loads. `remember` only seeds the
   * very first configure: afterwards the worker's persisted choice is authoritative (a stale tab cannot override it),
   * and only `setRemember` changes it.
   */
  | { op: 'sync'; action: 'configure'; baseUrl: string; remember?: boolean; modules: ModuleRef[] }
  /** The user's explicit "keep me signed in" choice (sign-in form); moves the stored secrets. Answers the status. */
  | { op: 'sync'; action: 'setRemember'; remember: boolean }
  /** Answers an `AccountResult` (sanitised: never keys). */
  | { op: 'sync'; action: 'account'; method: keyof AccountClientMethods; args: unknown[] }
  | { op: 'sync'; action: 'syncNow' }                       // -> Sync.SyncResult | null (never rejects)
  | { op: 'sync'; action: 'status' }                        // -> Sync.SyncStatus
  | { op: 'sync'; action: 'api'; method: SyncApiMethod; args: unknown[] }
  /** 0235: Recently deleted, item history, Activity and Undo (HistoryClient runs in the worker that owns the engine). */
  | { op: 'sync'; action: 'history'; method: HistoryMethod; args: unknown[] }
  /** 0235: "Sync my writing" and the delete brake (engine calls). `setSyncWriting(false)` takes the password as args[1]. */
  | { op: 'sync'; action: 'engine'; method: EngineMethod; args: unknown[] }
  /**
   * 0235 review 2: the automatic backups kept in OPFS. `list` -> `AutoBackupEntry[]` (name, kind, time, size; never bytes);
   * `read` (args[0] = a name from the list) -> the backup's bytes, only on the user's explicit Download.
   */
  | { op: 'sync'; action: 'backups'; method: 'list' | 'read'; args?: unknown[] }
  /** 0235: the login (email or username) this device remembers for the unlock screen; null when none. */
  | { op: 'sync'; action: 'login' }
  | { op: 'backup'; action: 'exportPlain' | 'exportEncrypted'; password?: string }
  | { op: 'import'; source: 'kth-user-data' }               // one-shot copy of the 0084 IndexedDB store (plan-refresh item 9)
  | { op: 'wipe' }                                          // sign-out with wipeLocal / delete account
  /** Leader main thread -> worker: the answer to a `hostCall` event. */
  | { op: 'hostReply'; callId: number; ok: true; value: unknown }
  | { op: 'hostReply'; callId: number; ok: false; error: WireErrorShape };

/** A request on the wire: the client numbers it, the response echoes the id. */
export type UserDbRequestMessage = UserDbRequest & { id: number };

/**
 * `userData` = core UserDataRepository (user_data_item + verse_link, replaces the `kth-user-data` IndexedDB store);
 * `userDataMirror` = snapshot/reserveIds/applyChanges for the main-thread `MemoryUserDb` mirror (S1);
 * `annotations` = plain-DTO facade over markup/notes/collections (S2);
 * `memory` = MemoryService over the worker's sqlPort (S3).
 */
export type UserRepoName = 'notes' | 'commentaries' | 'markup' | 'collections' | 'crossRefs' | 'verseLinks' | 'readingPlans' | 'prayer' | 'journal'
  | 'userData' | 'memory' | 'annotations' | 'userDataMirror';
export type UserDbResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: WireErrorShape };
export type UserDbEvent =
  | { event: 'changed'; tables: string[]; wiped?: true }
  | { event: 'syncStatus'; status: Sync.SyncStatus }
  | { event: 'leader'; isLeader: boolean }
  | { event: 'memoryPush'; push: MemoryPush }
  /** Worker -> leader tab only (never on the BroadcastChannel); answered with `{op:'hostReply'}`. */
  | { event: 'hostCall'; callId: number; api: HostApiName; method: string; args: unknown[] };
/**
 * Allow-listed `AccountClient` methods. `currentAuthKeyFor` is deliberately absent: an auth key never leaves the worker
 * (the sync-writing turn-off derives it inside the worker from the password).
 */
export type AccountClientMethods = Pick<Sync.AccountClient, 'signUp' | 'signIn' | 'signInWithRecoveryCode' | 'resume' | 'changePassword'
  | 'regenerateRecoveryCode' | 'rotateKeys' | 'startOver' | 'signOut' | 'deleteAccount'
  | 'setMode' | 'mode' | 'addOrChangeEmail' | 'resendEmailVerification' | 'removeEmail' | 'setUsername' | 'profile' | 'resetMode' | 'restoreWithEmailLink'
  | 'deleteHistory'>;

/**
 * Sanitised results of `{op:'sync', action:'account'}`: never keys. `resume` -> `{ resumed }`; `signUp`,
 * `regenerateRecoveryCode`, `startOver`, `rotateKeys`, `restoreWithEmailLink`, `signInWithRecoveryCode` (anything that
 * mints a recovery code) -> `{ recoveryCode }`; `setMode` -> `{ recoveryCode? }` (going private); `mode` ->
 * `{ mode, escrowStale }`; `resetMode` -> `{ mode }`; `profile` -> the account's own `{ email?, emailPending?, username? }`
 * (for display); others -> `null`.
 */
export type AccountResult = null | { recoveryCode: string } | { resumed: boolean } | { recoveryCode?: string }
  | { mode: 'recoverable' | 'private'; escrowStale?: boolean; escrowStored?: boolean }
  | { email?: string; emailPending?: string; username?: string };

/** Signature of `createWasmSql` (W1-E, `./createWasmSql.ts`): sync ISql over @sqlite.org/sqlite-wasm oo1 + opfs-sahpool VFS (worker only). */
export type CreateWasmSql = (db: unknown /* oo1.DB */, path: string) => Sync.ISql;

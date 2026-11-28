/**
 * Sync server API (contracts 0063 §7; used by the W1-F server and the W3-A/B client).
 *
 * All under `/api/sync/v1`. JSON bodies; byte fields are b64url strings. Web authenticates with the HttpOnly cookie
 * `kth_sync` (+ Origin check on mutating requests); desktop with `Authorization: Bearer <token>`.
 *
 * Routes: GET info | POST prelogin, signup, login, recover, logout, verify-email, reset, reset/confirm
 *         GET account | PUT keys | GET changes?since=&limit= | POST push | GET devices | DELETE devices/:id
 *         GET export | DELETE account
 */
import type { KdfParamsJson } from '../Crypto';
import type { AccountId, DeviceId, RecordId } from './types';
import type { AccountKeyMaterial, KeysetWire, WrappedKey } from './crypto/keys';
import type { EscrowPublicKey } from './crypto/escrow';

export const SYNC_API_PREFIX = '/api/sync/v1';
/** `maxRecordBytes` is the DEFAULT sealed-blob limit; a server may raise or lower it (`InfoResponse.maxRecordBytes`). */
export const LIMITS = { maxRecordBytes: 1024 * 1024 + 64, maxPushRecords: 500, maxPushBodyBytes: 8 * 1024 * 1024,
  maxPullLimit: 1000, defaultQuotaBytes: 100 * 1024 * 1024 } as const;

/** Bounds a server's configured (and a client's accepted) `maxRecordBytes`, in sealed-blob bytes. */
export const RECORD_LIMIT_MIN = 64 * 1024 + 64;
export const RECORD_LIMIT_MAX = 16 * 1024 * 1024 + 64;
export function isValidMaxRecordBytes(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= RECORD_LIMIT_MIN && n <= RECORD_LIMIT_MAX;
}

export interface ApiError { error: ApiErrorCode; message?: string; retryAfterSec?: number }
export type ApiErrorCode = 'bad_request' | 'unauthorized' | 'forbidden' | 'not_found' | 'conflict_email'
  | 'email_unverified' | 'quota_exceeded' | 'too_large' | 'rate_limited' | 'signup_closed' | 'server_error'
  | 'conflict_username' | 'unsupported_auth';

/** The SYSTEM change batch (0235 D11): initial upload / reset enrolment; never offered for Undo. */
export const SYSTEM_BATCH = '0000000000000000';
/** Usernames (0235 D1): after NFKC + lower-casing. */
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
/** Normalises a username (NFKC, trim, lower-case); null when it does not match USERNAME_RE. */
export function normaliseUsername(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const n = v.normalize('NFKC').trim().toLowerCase();
  return USERNAME_RE.test(n) ? n : null;
}
/** A sign-in identifier with `@` is an email, anything else a username (0235 D1). */
export function loginKind(login: string): 'email' | 'user' {
  return login.includes('@') ? 'email' : 'user';
}

export interface InfoResponse { apiVersion: 1; signupOpen: boolean; quotaBytes: number; minKdf: { m: number; t: number };
  termsUrl?: string; privacyUrl?: string; minAge: number;
  /** Largest sealed record blob the server accepts, in bytes. Absent on older servers: use `LIMITS.maxRecordBytes`. */
  maxRecordBytes?: number;
  /** 0235: the escrow public key for Recoverable mode, or null when the server does not offer it. Absent on older servers. */
  escrow?: EscrowPublicKey | null;
  /** 0235: days of server-side history kept (0 = none). */
  historyDays?: number;
  /** 0235: whether accounts without an email (username only) may sign up. */
  allowUsernameOnly?: boolean }

export interface DeviceWire { id: DeviceId; nameSealed: string }

/** `login` = email or username (0235 D1); `email` is the pre-0235 field, still accepted by the server. */
export interface PreloginRequest  { login?: string; email?: string }
/** Fake but stable for unknown logins. `auth.v` (0235 D21): 1 = Argon2id authKey + HMAC verifier; absent = 1. */
export interface PreloginResponse { kdf: KdfParamsJson; auth?: { v: number } }

/** At least one of `email` / `username` (0235 D1). `material.escrowWrap` only with an email (Recoverable mode). */
export interface SignupRequest { email?: string; username?: string; accountId: AccountId; material: AccountKeyMaterial; device: DeviceWire;
  consent: { terms: true; ageConfirmed: true }; wantToken?: boolean;
  /** 0235 D4: the client-sealed profile (email/username), stored as given. */
  profileSealed?: string }
export interface SessionResponse {
  accountId: AccountId; emailVerified: boolean;
  wrappedAk: WrappedKey;              // password wrap on login, recovery wrap on /recover
  wrappedRecordIdKey: WrappedKey; keysets: KeysetWire[]; currentEpoch: number;
  token?: string;                     // only when wantToken (desktop); web gets the cookie
}
export interface LoginRequest   { login?: string; email?: string; authKey: string; device: DeviceWire; wantToken?: boolean }
export interface RecoverRequest { login?: string; email?: string; recoveryAuthKey: string; device: DeviceWire; wantToken?: boolean }
export interface VerifyEmailRequest { token: string }
export interface ResetRequest  { email: string }                                  // always 204
export interface ResendVerificationRequest { email: string }                       // always 204; POST resend-verification
export interface DeviceNameRequest { nameSealed: string }                          // PUT devices/current
export interface ResetConfirmRequest { token: string; accountId: AccountId; material: AccountKeyMaterial; device: DeviceWire; wantToken?: boolean;
  /** 0235 D9c: the address retyped by the user (the server compares its HMAC with the account's); needed to seal the profile. */
  email?: string; profileSealed?: string }
/** 0235 D9: POST reset/check (does not consume the token). */
export interface ResetCheckRequest { token: string }
export interface ResetCheckResponse { mode: 'recoverable' | 'private' }
/** 0235 D9: POST reset/restore (Recoverable): consumes the token; answers a RECOVERY session plus the account key. */
export interface ResetRestoreRequest { token: string; device: DeviceWire; wantToken?: boolean }
export type ResetRestoreResponse = SessionResponse & { accountKey: string } // wipes records; the account is re-keyed under the NEW accountId (the wraps' AAD binds it)

export type KeysRequest =
  | { kind: 'password'; currentAuthKey: string; kdf: KdfParamsJson; authKey: string; wrappedAkPassword: WrappedKey; signOutOthers: boolean;
      /** Required (and only used) from a recovery session: the used code is replaced in the same request. */
      recoveryAuthKey?: string; wrappedAkRecovery?: WrappedKey }
  | { kind: 'recovery'; currentAuthKey: string; recoveryAuthKey: string; wrappedAkRecovery: WrappedKey }
  | { kind: 'rotate';   currentAuthKey: string; material: AccountKeyMaterial;
      /** 0235 D7: the new escrow wrap (keep Recoverable); null or absent = the server drops the escrow (private). */
      escrowWrap?: string | null; profileSealed?: string;
      /** 0235 D7: also delete the server's history in the same transaction. */
      purgeHistory?: boolean }    // revokes all other sessions
  /** 0235 D7: switch to Recoverable (needs a verified email and server escrow). */
  | { kind: 'escrow'; currentAuthKey: string; escrowWrap: string };
/** 0235 D9a: from a recovery session, `PUT keys {kind:'password'}` may carry these and then answers a normal SessionResponse. */
export interface RecoveryPasswordExtras { device?: DeviceWire; wantToken?: boolean }
// 'currentAuthKey' may instead be proof from a recovery session (server accepts a session created by /recover for 'password').

/**
 * `next` is the seq of the last record in the page, or `since` when the page is empty; records come in strictly
 * increasing seq order, each above `since`. Clients reject any other page (SyncResponseError, 0150 R1).
 */
export interface PullResponse { records: EncryptedRecordWire[]; next: number; more: boolean;
  /** 0235 section 14 A3: bumped by every records/purge. Absent on older servers. */
  purgeGen?: number }
/**
 * Blob rule (0150 R1): a live record's blob is its sealed version; a tombstone's (`deleted: true`) blob is the SEALED
 * TOMBSTONE the deleting client pushed (`RecordPlaintext` with `del: true`, `d: {}`). The server returns it unchanged.
 * `blob: null` with `deleted: true` appears only in the synthetic `{ seq: 0, deleted: true, blob: null }` push-conflict
 * answer for "no such row" (and on rows written before this rule); clients ignore such tombstones (kept opaque).
 */
export interface EncryptedRecordWire { id: RecordId; seq: number; deleted: boolean; blob: string | null }
/** A tombstone push (`deleted: true`) MUST carry the sealed tombstone as a non-null `blob` (the server refuses null). */
export interface PushRecord { id: RecordId; baseSeq: number | null; deleted: boolean; blob: string | null;
  /** 0235 D11: change batch tag (16 hex), the same as the sealed `b`. */
  batch?: string;
  /** 0235 D11b: a re-encryption of the same content (no history version, keeps the batch). */
  reseal?: true }
export interface PushRequest  { records: PushRecord[] }
export interface PushResponse { accepted: Array<{ id: RecordId; seq: number }>; conflicts: Array<{ id: RecordId; current: EncryptedRecordWire }> }
// Server rule: accept iff (no row and baseSeq === null) or row.seq === baseSeq. Tombstones keep id+seq+sealed blob forever.

export interface AccountResponse {
  /** @deprecated pre-0235 servers only (the address in clear); 0235 servers omit it. */
  email?: string;
  emailVerified: boolean; bytesUsed: number; quotaBytes: number; createdAt: string; recordCount: number;
  // 0235 (optional so a pre-0235 server still parses)
  hasEmail?: boolean; hasUsername?: boolean; emailRev?: number;
  mode?: 'recoverable' | 'private'; escrowStale?: boolean;
  /** 0235 review 1 #3: true when any escrow wrap is stored (even while the email is unverified). */
  escrowStored?: boolean;
  profileSealed?: string | null; kdf?: KdfParamsJson; lastRecoveryAt?: string | null; historyBytes?: number;
  /** 0235 D23: a compromise-flagged master-key rotation asks the client to rotate its account keys. */
  rotateRecommended?: boolean }
/** 0235: POST account/email (always 204), DELETE account/email, PUT account/username, DELETE history. */
export interface EmailChangeRequest { email: string; currentAuthKey: string }
export interface AuthOnlyRequest { currentAuthKey: string }
export interface UsernameRequest { username: string; currentAuthKey: string }
export interface ProfileRequest { profileSealed: string }
/** 0235 section 13: POST records/purge (no tombstones). */
export interface PurgeRecordsRequest { ids: RecordId[]; currentAuthKey?: string }
export interface PurgeRecordsResponse { purged: number; purgeGen: number }

/** 0235 section 3: GET history. */
export type HistoryKind = 'deleted' | 'record' | 'activity' | 'batch';
export interface HistoryQuery { kind: HistoryKind; record?: RecordId; batch?: string; before?: number; limit?: number }
export interface HistoryWire { seq: number; deleted: boolean; blob: string }
export interface HistoryItem {
  id: RecordId;
  /** Paging key: the immutable change_seq of the change that replaced this version (born_seq for a creation). */
  cursor: number;
  /** Epoch ms of the change. */
  at: number;
  /** Server-visible batch tag of the change (null from older clients). */
  batch: string | null;
  afterSeq: number; afterDeleted: boolean; currentSeq: number;
  /** The version before the change; null when the change created the record. */
  before: HistoryWire | null;
  /** The version the change wrote, while retained (equal to the current version when currentSeq === afterSeq). */
  after: HistoryWire | null;
  /** The live row, only when it differs from `after`. */
  current: HistoryWire | null;
}
export interface HistoryResponse { items: HistoryItem[]; more: boolean; before?: number }
export interface DevicesResponse { devices: Array<{ id: DeviceId; nameSealed: string; createdAt: string; lastSeenAt: string; userAgent: string | null; current: boolean }> }
export interface DeleteAccountRequest { authKey: string }
export interface ServerExport { format: 'kth-sync-export'; version: 1; account: AccountResponse & { accountId: AccountId; kdf: KdfParamsJson };
  devices: DevicesResponse['devices']; keysets: KeysetWire[]; records: EncryptedRecordWire[];
  /** 0235: every retained history version (ciphertext). */
  history?: Array<HistoryWire & { id: RecordId; replacedAt: number; replacedBySeq: number }> }

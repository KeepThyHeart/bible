/**
 * End-to-end encrypted sync (task 0063 design, built in task 0150). Browser-safe: no Node imports and nothing runs
 * at module load. Exposed as the `Sync` namespace from both core barrels (`export * as Sync from './Sync'`).
 * Explicit names only, so a new export in one file cannot silently collide with another.
 */
export type {
  HexId, AccountId, RecordId, DeviceId, HlcString, RecordType, RecordPlaintext, EncryptedRecord, KdfParamsJson,
} from './types';
/** Re-exported for the hosts of Sync (web user-DB worker), which reach core only through `@bible/core/browser`. */
export type { ISql, SqlParameter, SqlRow, SqlResult } from '../Data/Core/ISql';

// crypto
export { LABELS } from './crypto/labels';
export type { PasswordKeys, UnlockedAccount, WrappedKey, KeysetWire, AccountKeyMaterial } from './crypto/keys';
export {
  derivePasswordKeys, createAccountMaterial, unlockWithPassword, unlockWithRecoveryCode, rewrapForNewPassword,
  newRecoveryWrap, rotateAccountKey, generateRecoveryCode, parseRecoveryCode, deriveRecordId, sealDeviceName,
  openDeviceName, validateKdfParams, recoveryAuthKeyFor, unlockWithAccountKey,
} from './crypto/keys';
export type { EscrowPublicKey, EscrowRecipient, AccountProfile } from './crypto/escrow';
export {
  ESCROW_WRAP_LEN, ESCROW_PUB_LEN, escrowKeyId, parseEscrowPublicKey, makeEscrowWrap, escrowWrapKeyId, openEscrowWrap,
  sealProfile, openProfile,
} from './crypto/escrow';
export type { RecordCipher } from './crypto/RecordCipher';
export {
  RECORD_BLOB_VERSION, MAX_RECORD_JSON, maxJsonFor, maxPaddedFor, RecordTooLargeError, UnknownEpochError, createRecordCipher,
} from './crypto/RecordCipher';

// tracking
export type { HlcClock } from './tracking/Hlc';
export { createHlc, compareHlc, parseHlc } from './tracking/Hlc';
export type { TrackedTable, DirtyRow, ChangeTracker, RowCategory } from './tracking/ChangeTracker';
export { createChangeTracker, coreTrackedTables } from './tracking/ChangeTracker';

// codecs and merge
export type {
  ModuleRefResolver, CodecContext, CodecNote, DecodeResult, RecordCodec, CodecRegistry, RecordCategory,
} from './codecs/RecordCodec';
export { createCoreCodecs, createCodecRegistry, RecordDecodeError } from './codecs/RecordCodec';
export type {
  Version, MergeOutcome, MergePolicy, ConflictCopyPolicy, FieldLwwOptions, MergeContext, ExtDbMerge,
} from './merge/MergePolicy';
export {
  lwwPolicy, appendOnlyPolicy, fieldLwwPolicy, fieldLwwWithBodyCopy, policyFor, knownPolicyTypes, mergeOutcomeFor,
  bindConflictLink, CONFLICT_WINNER_PLACEHOLDER, CONFLICT_LINK_FIELD, keyBetween, isOrderKey, ORDER_KEY_DEVICE_TAG_LENGTH,
} from './merge/MergePolicy';

// server API
export {
  SYNC_API_PREFIX, LIMITS, RECORD_LIMIT_MIN, RECORD_LIMIT_MAX, isValidMaxRecordBytes, SYSTEM_BATCH, USERNAME_RE,
  normaliseUsername, loginKind,
} from './api';
export type {
  ApiError, ApiErrorCode, InfoResponse, DeviceWire, PreloginRequest, PreloginResponse, SignupRequest, SessionResponse,
  LoginRequest, RecoverRequest, VerifyEmailRequest, ResetRequest, ResendVerificationRequest, DeviceNameRequest, ResetConfirmRequest, KeysRequest, PullResponse,
  EncryptedRecordWire, PushRecord, PushRequest, PushResponse, AccountResponse, DevicesResponse, DeleteAccountRequest,
  ServerExport, ResetCheckRequest, ResetCheckResponse, ResetRestoreRequest, ResetRestoreResponse, RecoveryPasswordExtras,
  EmailChangeRequest, AuthOnlyRequest, UsernameRequest, ProfileRequest, PurgeRecordsRequest, PurgeRecordsResponse,
  HistoryKind, HistoryQuery, HistoryWire, HistoryItem, HistoryResponse,
} from './api';

// engine
export type { ISecretStore, SecretName } from './engine/ISecretStore';
export { serializeUnlocked, deserializeUnlocked, MemorySecretStore } from './engine/ISecretStore';
export type { ISyncTransport, HttpClientOptions } from './engine/ISyncTransport';
export { SyncHttpError, SyncNetworkError, SyncResponseError } from './engine/ISyncTransport';
export { SyncApiClient } from './engine/SyncApiClient';
export type { SyncStatus, SyncStatusStore } from './engine/SyncStatus';
export { createSyncStatusStore } from './engine/SyncStatus';
export type {
  SyncEngineOptions, SyncAdapter, SyncResult, SyncScheduler, SyncTimers, ChangedRow, AccountSettings, RestoreItem,
  RestoreSkipReason, RestoreReport, KeepDeletedReport, BackupReason,
} from './engine/SyncEngine';
export {
  SyncEngine, SEAL_LIMIT, SYNC_INTERVAL_MS, DEBOUNCE_MS, MAX_CONFLICT_RETRIES, SETTINGS_TYPE, BN_FILE_KIND, BATCH_GAP_MS,
  BATCH_SPAN_MS, BRAKE_LIMITS, PURGE_BATCH,
} from './engine/SyncEngine';

// account
export type { AccountClientDeps, AccountErrorCode, SignUpOptions } from './account/AccountClient';
export { AccountClient, WeakPasswordError, AccountError, UNSEALED_DEVICE_NAME, loadSyncToken } from './account/AccountClient';
export type { PasswordScore } from './password';
export { passwordStrength, emailUserInputs, usernameUserInputs, identityUserInputs } from './password';

// history (0235 section 5)
export * from './history';

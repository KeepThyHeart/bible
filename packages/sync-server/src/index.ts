/** @bible/sync-server: explicit named exports only (CJS build, required by the web server through a bridge). */
export { createSyncServer } from './createSyncServer';
export type { SyncServerOptions, EmailSender, SyncServer } from './types';
export type {
  SyncStore, AccountRow, NewAccount, SessionRow, DeviceRow, DeviceDetail, EmailTokenRow, HistoryOptions,
} from './store/SyncStore';
export { createSqliteSyncStore, SyncDbOutdatedError } from './store/SqliteSyncStore';
export type { SqliteSyncStore, KeyStats, StoreOptions } from './store/SqliteSyncStore';
export { createKeyRing, deriveIdentityKeys, MasterKeyError, MASTER_KEY_BYTES } from './auth/serverKeys';
export type { KeyRing, IdentityKeys } from './auth/serverKeys';
export { deriveEscrowKeys } from './auth/escrow';
export type { EscrowKeys } from './auth/escrow';
export { rotateMasterKey } from './rotateMasterKey';
export type { RotateMasterKeyResult } from './rotateMasterKey';
export { consoleEmailSender, createSmtpEmailSender } from './email';
export type { SmtpOptions, MailTransport, TransportFactory } from './email';

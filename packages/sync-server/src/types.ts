/** Public options and handle of the sync server (contracts 0063 §11, 0235 design). */
import type { Router } from 'express';
import type { ISql } from '@bible/core';
import type { IdentityKeys } from './auth/serverKeys';
import type { KeyStats } from './store/SqliteSyncStore';

export interface SyncServerOptions {
  sql: ISql;                               // its own SQLite file (WAL), never a module DB
  /**
   * The master secret, exactly 32 bytes (D18). Every server subkey comes from it: lookup hashes, verifier MAC, the
   * outer seal of stored wraps, the escrow key pair and fake prelogin salts. Losing it makes logins fatal (D24):
   * back it up apart from the database, with equal protection.
   */
  masterKey: Uint8Array;
  /**
   * Explicit identity subkeys (lookup, auth MAC, prelogin), 32 bytes each. Only after a master-key rotation (D23):
   * they stay the ones of the original master while the master itself changes. Default: derived from `masterKey`.
   */
  identityKeys?: IdentityKeys;
  /** Recoverable mode (escrow, D6): advertise the escrow key and accept escrow wraps. Default true. */
  recoverable?: boolean;
  /** Accept sign-ups with a username and no email (D3). Default true. */
  allowUsernameOnly?: boolean;
  /** Server-side history (section 4). Defaults: days 30 (0 = off), coalesceMs 10 min, maxVersions 50, bytes = the account quota. */
  history?: { days?: number; coalesceMs?: number; maxVersions?: number; bytes?: number };
  publicUrl: string;                       // for email links
  email: EmailSender;
  signupOpen?: boolean; quotaBytes?: number; minAge?: number; defaultKdf?: { m: number; t: number; p: number };
  maxRecordsPerAccount?: number;       // default 1,000,000
  /** Largest sealed record blob accepted, in bytes (advertised in GET info). Default Sync.LIMITS.maxRecordBytes (1 MiB + 64); integer in [64 KiB + 64, 16 MiB + 64]. */
  maxRecordBytes?: number;
  termsUrl?: string; privacyUrl?: string;
  allowedOrigins: string[];                // Origin check for cookie-auth writes
  cookieSecure?: boolean;                  // false only for http://localhost dev
  now?: () => number; random?: (n: number) => Uint8Array; log?: (level: 'info' | 'warn' | 'error', msg: string, meta?: object) => void;
}
export interface EmailSender { send(m: { to: string; subject: string; text: string; html?: string }): Promise<void> }
export interface SyncServer {
  router: Router;                          // mount at SYNC_API_PREFIX; carries its own json parser (8 MB) and rate limits
  /** Host runs hourly: expired accounts, tokens, sessions and history; ends with a compaction (D25). */
  purgeExpired(): Promise<{ accounts: number; tokens: number; sessions: number; history: number }>;
  /** Counts for the operator (no identifiers): accounts per master key id, escrow wraps current/stale, rotation flags. */
  keysStatus(): KeyStats & { escrowKeyId: string | null; sealKeyId: string };
  close(): void;
}

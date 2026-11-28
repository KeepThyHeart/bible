/** Builds the sync server (contracts 0063 §11; W1-F: store, auth, router; 0235: key ring, escrow, history). */
import { randomBytes } from 'node:crypto';
import { Crypto, Sync } from '@bible/core';
import type { SyncServer, SyncServerOptions } from './types';
import type { ResolvedOptions, ServerContext } from './http';
import { createSqliteSyncStore } from './store/SqliteSyncStore';
import { createRateLimiter } from './rateLimit';
import { buildRouter } from './router';
import { createKeyRing } from './auth/serverKeys';
import { deriveEscrowKeys } from './auth/escrow';
import { DEFAULT_HISTORY } from './store/SyncStore';

const DEFAULT_MIN_AGE = 16;

function resolveOptions(o: SyncServerOptions): ResolvedOptions {
  const maxRecordBytes = o.maxRecordBytes ?? Sync.LIMITS.maxRecordBytes;
  if (!Sync.isValidMaxRecordBytes(maxRecordBytes)) {
    throw new Error(`createSyncServer: maxRecordBytes must be an integer between ${Sync.RECORD_LIMIT_MIN} and ${Sync.RECORD_LIMIT_MAX}`);
  }
  const h = o.history ?? {};
  const intIn = (v: number | undefined, d: number, what: string): number => {
    if (v === undefined) return d;
    if (!Number.isSafeInteger(v) || v < 0) throw new Error(`createSyncServer: history.${what} must be a non-negative integer`);
    return v;
  };
  // Room for one max-size record as base64 JSON plus 64 KiB of envelope, never below the 8 MiB default.
  const maxPushBodyBytes = Math.max(Sync.LIMITS.maxPushBodyBytes, Math.ceil((maxRecordBytes * 4) / 3) + 64 * 1024);
  return {
    maxRecordBytes,
    maxPushBodyBytes,
    maxPullBytes: maxPushBodyBytes,
    publicUrl: o.publicUrl,
    email: o.email,
    signupOpen: o.signupOpen ?? true,
    quotaBytes: o.quotaBytes ?? Sync.LIMITS.defaultQuotaBytes,
    minAge: o.minAge ?? DEFAULT_MIN_AGE,
    defaultKdf: o.defaultKdf ?? { m: Crypto.DEFAULT_KDF.m, t: Crypto.DEFAULT_KDF.t, p: Crypto.DEFAULT_KDF.p },
    maxRecordsPerAccount: o.maxRecordsPerAccount ?? 1_000_000,
    termsUrl: o.termsUrl,
    privacyUrl: o.privacyUrl,
    allowedOrigins: new Set(o.allowedOrigins),
    cookieSecure: o.cookieSecure !== false,
    recoverable: o.recoverable !== false,
    allowUsernameOnly: o.allowUsernameOnly !== false,
    history: {
      days: intIn(h.days, DEFAULT_HISTORY.days, 'days'),
      coalesceMs: intIn(h.coalesceMs, DEFAULT_HISTORY.coalesceMs, 'coalesceMs'),
      maxVersions: Math.max(1, intIn(h.maxVersions, DEFAULT_HISTORY.maxVersions, 'maxVersions')),
      ...(h.bytes !== undefined ? { bytes: intIn(h.bytes, 0, 'bytes') } : {}),
    },
    now: o.now ?? Date.now,
    random: o.random ?? ((n: number) => new Uint8Array(randomBytes(n))),
    log: o.log ?? (() => {}),
  };
}

/**
 * Creates the server over `o.sql` (migrated on creation). The server owns `o.sql` from here on: `close()`
 * closes it. Throws `MasterKeyError` for a bad master key and `SyncDbOutdatedError` for a pre-release database
 * that holds accounts (the host answers 503 and tells the operator to move sync.db aside).
 */
export function createSyncServer(o: SyncServerOptions): SyncServer {
  const opts = resolveOptions(o);
  const ring = createKeyRing({ masterKey: o.masterKey, identityKeys: o.identityKeys });
  const store = createSqliteSyncStore(o.sql, ring, { history: opts.history, now: opts.now, log: opts.log });
  store.migrate();
  const escrow = opts.recoverable ? deriveEscrowKeys(ring.escrowSeed) : null;
  if (!opts.recoverable) {
    // Recoverable mode is off: no wrap may stay openable by this server (review 1, finding 3).
    const n = store.accounts.clearEscrowWraps();
    if (n > 0) opts.log('info', 'sync-server: escrow wraps cleared (recoverable mode is off)', { count: n });
  }
  const ctx: ServerContext = { store, opts, ring, escrow, limiter: createRateLimiter(opts.now) };
  const router = buildRouter(ctx);
  let closed = false;
  return {
    router,
    purgeExpired() {
      try {
        ctx.limiter.sweep();
        return Promise.resolve(store.purgeExpired(opts.now()));
      } catch (e) {
        return Promise.reject(e);
      }
    },
    keysStatus() {
      return { ...store.keyStats(escrow?.keyId ?? null), escrowKeyId: escrow?.keyId ?? null, sealKeyId: ring.keyId };
    },
    close(): void {
      if (closed) return;
      closed = true;
      ctx.limiter.clear();
      if (o.sql.isOpen()) o.sql.close();
    },
  };
}

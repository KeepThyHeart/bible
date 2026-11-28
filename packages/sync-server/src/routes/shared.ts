/** Helpers shared by the route modules. Nothing here logs; subjects and keys are lookup hashes, never addresses. */
import type { Sync } from '@bible/core';
import type { ServerContext } from '../http';
import type { AccountRow } from '../store/SyncStore';
import { bytesToB64url } from '../auth/tokens';
import type { LoginId } from '../auth/validate';

/** Opaque rate-limit / gate subject for a login (its lookup hash). */
export function subjectOf(h: Uint8Array): string {
  return bytesToB64url(h);
}

export function lookupOf(ctx: ServerContext, id: LoginId): Uint8Array {
  return ctx.ring.lookup(id.kind, id.normalised);
}

export function accountByLogin(ctx: ServerContext, id: LoginId, lookup: Uint8Array): AccountRow | undefined {
  return id.kind === 'email' ? ctx.store.accounts.byEmailHash(lookup) : ctx.store.accounts.byUsernameHash(lookup);
}

/** Runs `fn` after the response is out (timing must not tell which branch ran); failures are logged by name only. */
export function after(ctx: ServerContext, fn: () => void | Promise<void>): void {
  setImmediate(() => {
    Promise.resolve().then(fn).catch((e: unknown) => {
      ctx.opts.log('warn', 'sync-server: deferred work failed', { name: (e as Error)?.name });
    });
  });
}

export function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; message?: string };
  return (typeof err?.code === 'string' && err.code.startsWith('SQLITE_CONSTRAINT'))
    || /UNIQUE constraint failed/.test(String(err?.message ?? ''));
}

/** D8: the mode follows what actually works. A stale escrow key id reports private plus `escrowStale`. */
export function modeOf(ctx: ServerContext, a: AccountRow): { mode: 'recoverable' | 'private'; escrowStale: boolean } {
  const hasWrap = a.escrowWrap !== null;
  const current = hasWrap && ctx.escrow !== null && a.escrowKeyId === ctx.escrow.keyId;
  return {
    mode: current && a.emailVerified && a.emailHash !== null ? 'recoverable' : 'private',
    escrowStale: hasWrap && !current,
  };
}

/** True when Recoverable mode works for this account right now (restore by email needs it). */
export function canRestore(ctx: ServerContext, a: AccountRow): boolean {
  return modeOf(ctx, a).mode === 'recoverable';
}

export type AccountBody = Sync.AccountResponse & { rotateRecommended?: boolean };

export function accountBody(ctx: ServerContext, a: AccountRow): AccountBody {
  const { mode, escrowStale } = modeOf(ctx, a);
  const out: AccountBody = {
    emailVerified: a.emailVerified, bytesUsed: a.bytesUsed, quotaBytes: a.quotaBytes ?? ctx.opts.quotaBytes,
    createdAt: new Date(a.createdAt).toISOString(), recordCount: ctx.store.records.count(a.id),
    hasEmail: a.emailHash !== null, hasUsername: a.usernameHash !== null, emailRev: a.emailRev, mode, escrowStale,
    profileSealed: a.profileSealed, kdf: a.kdf,
    lastRecoveryAt: a.lastRecoveryAt === null ? null : new Date(a.lastRecoveryAt).toISOString(),
    historyBytes: a.historyBytes,
  };
  if (a.rotateRecommended) out.rotateRecommended = true;
  return out;
}

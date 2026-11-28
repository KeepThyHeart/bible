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

/**
 * D8 + review 1 (finding 3): a stored wrap means Recoverable (the wrap stays openable by the server until it is
 * dropped), whether or not the email is verified yet. A stale escrow key id adds `escrowStale`.
 */
export function modeOf(ctx: ServerContext, a: AccountRow): { mode: 'recoverable' | 'private'; escrowStale: boolean; escrowStored: boolean } {
  const hasWrap = a.escrowWrap !== null;
  const current = hasWrap && ctx.escrow !== null && a.escrowKeyId === ctx.escrow.keyId;
  return { mode: hasWrap ? 'recoverable' : 'private', escrowStale: hasWrap && !current, escrowStored: hasWrap };
}

/** True when restore by email works for this account right now (a usable wrap and a verified email). */
export function canRestore(ctx: ServerContext, a: AccountRow): boolean {
  const { escrowStored, escrowStale } = modeOf(ctx, a);
  return escrowStored && !escrowStale && a.emailVerified && a.emailHash !== null;
}

export type AccountBody = Sync.AccountResponse & { rotateRecommended?: boolean; escrowStored: boolean };

export function accountBody(ctx: ServerContext, a: AccountRow): AccountBody {
  const { mode, escrowStale, escrowStored } = modeOf(ctx, a);
  const out: AccountBody = {
    emailVerified: a.emailVerified, bytesUsed: a.bytesUsed, quotaBytes: a.quotaBytes ?? ctx.opts.quotaBytes,
    createdAt: new Date(a.createdAt).toISOString(), recordCount: ctx.store.records.count(a.id),
    hasEmail: a.emailHash !== null, hasUsername: a.usernameHash !== null, emailRev: a.emailRev, mode, escrowStale, escrowStored,
    profileSealed: a.profileSealed, kdf: a.kdf,
    lastRecoveryAt: a.lastRecoveryAt === null ? null : new Date(a.lastRecoveryAt).toISOString(),
    historyBytes: a.historyBytes,
  };
  if (a.rotateRecommended) out.rotateRecommended = true;
  return out;
}

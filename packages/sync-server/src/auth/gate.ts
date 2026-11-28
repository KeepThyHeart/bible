/**
 * Failure-counted credential gates. A guess budget is kept per (subject, client IP /64) and a much higher one per
 * subject overall, and only FAILED attempts spend them, so a stranger hammering a login cannot lock its owner out
 * (the owner signs in from another IP /64 and a correct key is never counted).
 *
 * The subject is an opaque string: the lookup hash of the login before a session exists, the account id inside one.
 * It is never an address or a username.
 */
import type { Request } from 'express';
import { clientIp, type ServerContext } from '../http';
import { RATE_LIMITS, checkLimit } from '../rateLimit';

const pairKey = (subject: string, req: Request): string => `${subject}|${clientIp(req)}`;

/** Throws 429 when either budget is already spent. Counts nothing. */
export function authGate(ctx: ServerContext, req: Request, subject: string): void {
  checkLimit(ctx.limiter, 'emailAuth', pairKey(subject, req));
  checkLimit(ctx.limiter, 'emailAuthGlobal', subject);
}

/** Spends one failure from both budgets. */
export function authFail(ctx: ServerContext, req: Request, subject: string): void {
  ctx.limiter.hit(RATE_LIMITS.emailAuth, `emailAuth:${pairKey(subject, req)}`);
  ctx.limiter.hit(RATE_LIMITS.emailAuthGlobal, `emailAuthGlobal:${subject}`);
}

/**
 * Email flows (contracts §7, W2-D; 0235 D5, D9): POST verify-email | resend-verification | reset | reset/check |
 * reset/restore | reset/confirm. Tokens are 32 random bytes, stored only as SHA-256, single use (consumed on first
 * presentation, valid or not past expiry), 24 h for verification and 1 h for reset.
 *
 * The server holds no address: a mail goes to the address in the request that asked for it. A verify token carries
 * the lookup hash of the address it verifies; `verify-email` copies it onto the account and bumps `email_rev`.
 * Reset and restore act only on a verified address (an unverified email-only account may still start over: it
 * holds no data).
 *
 * Enumeration: `reset` answers 204 and takes the same rate-limit hits whether or not the address has an account;
 * the mail (when there is an account) is started but not awaited.
 */
import { Router } from 'express';
import type { Sync } from '@bible/core';
import { ApiHttpError, clientIp, handler, type ServerContext } from '../http';
import { enforceLimit } from '../rateLimit';
import { issueSession } from '../auth/sessions';
import { bytesToB64url, hashPresentedToken, newToken } from '../auth/tokens';
import { verifierFor } from '../auth/verify';
import { checkEscrowWrap, openEscrow } from '../auth/escrow';
import { macEquals } from '../auth/serverKeys';
import * as v from '../auth/validate';
import {
  RESET_TOKEN_TTL_MS, VERIFY_TOKEN_TTL_MS, dispatchMail, resetMail, verifyMail,
} from '../email/messages';
import type { AccountRow } from '../store/SyncStore';
import { after, canRestore, isUniqueViolation, subjectOf } from './shared';

const BAD_LINK = 'This link is invalid or has expired';

/** Writes a fresh single-use token of `purpose` (replacing the account's older ones); returns the plain token. */
export function issueToken(ctx: ServerContext, accountId: string, purpose: 'verify' | 'reset',
  emailHash?: Uint8Array | null): string {
  const { token, hash } = newToken(ctx.opts.random);
  const ttl = purpose === 'verify' ? VERIFY_TOKEN_TTL_MS : RESET_TOKEN_TTL_MS;
  ctx.store.transaction(() => {
    ctx.store.emailTokens.deleteForAccount(accountId, purpose);
    ctx.store.emailTokens.create({ tokenHash: hash, accountId, purpose, emailHash: emailHash ?? null,
      expiresAt: ctx.opts.now() + ttl });
  });
  return token;
}

export function emailFlowRoutes(ctx: ServerContext): Router {
  const r = Router();
  const { store, opts, ring } = ctx;

  /** Per-(address, IP /64) budget against junk plus a higher per-address ceiling; counts known and unknown alike. */
  function sendLimits(req: Parameters<typeof clientIp>[0], kind: 'verify' | 'reset', lookup: Uint8Array): void {
    const s = subjectOf(lookup);
    enforceLimit(ctx.limiter, 'emailSend', `${kind}:${s}|${clientIp(req)}`);
    enforceLimit(ctx.limiter, 'emailSendGlobal', `${kind}:${s}`);
  }

  function presentedToken(body: Record<string, unknown>): Uint8Array {
    const h = hashPresentedToken(body.token);
    if (!h) throw new ApiHttpError(400, 'bad_request', BAD_LINK);
    return h;
  }

  /** A start-over / restore needs a verified address, except an unverified email-only account (no data yet). */
  function mayStartOver(a: AccountRow): boolean {
    return a.emailVerified || (a.usernameHash === null && a.emailHash !== null);
  }

  r.post('/verify-email', handler((req, res) => {
    enforceLimit(ctx.limiter, 'ipAuth', clientIp(req));
    const hash = presentedToken(v.obj(req.body));
    store.transaction(() => {
      const t = store.emailTokens.consume(hash, 'verify', opts.now());
      const account = t && store.accounts.byId(t.accountId);
      if (!t || !account) throw new ApiHttpError(400, 'bad_request', BAD_LINK);
      try {
        store.accounts.update(account.id, {
          emailVerified: true, deleteAfter: null,
          ...(t.emailHash ? { emailHash: t.emailHash, emailRev: account.emailRev + 1 } : {}),
        });
      } catch (e) {
        // Another account verified this address first.
        if (isUniqueViolation(e)) throw new ApiHttpError(400, 'bad_request', BAD_LINK);
        throw e;
      }
      // A reset link issued for the old address must not outlive the change.
      if (t.emailHash) store.emailTokens.deleteForAccount(account.id, 'reset');
    });
    res.status(204).end();
  }));

  // Always 204. Counted in the same per-address bucket whether or not the address exists or is verified.
  r.post('/resend-verification', handler((req, res) => {
    enforceLimit(ctx.limiter, 'ipAuth', clientIp(req));
    const email = v.email(v.obj(req.body).email);
    const lookup = ring.lookup('email', email);
    sendLimits(req, 'verify', lookup);
    const account = store.accounts.byEmailHash(lookup);
    res.status(204).end();
    if (account && !account.emailVerified) {
      after(ctx, () => {
        dispatchMail(ctx, verifyMail(email, opts.publicUrl, issueToken(ctx, account.id, 'verify', account.emailHash)));
      });
    }
  }));

  r.post('/reset', handler((req, res) => {
    enforceLimit(ctx.limiter, 'ipAuth', clientIp(req));
    const email = v.email(v.obj(req.body).email);
    const lookup = ring.lookup('email', email);
    // Counted per address whether or not it has an account, so a 429 reveals nothing.
    sendLimits(req, 'reset', lookup);
    const account = store.accounts.byEmailHash(lookup);
    res.status(204).end();
    if (account) {
      after(ctx, () => {
        dispatchMail(ctx, resetMail(email, opts.publicUrl, issueToken(ctx, account.id, 'reset')));
      });
    }
  }));

  // D9a: what would the link do? Does not consume the token.
  r.post('/reset/check', handler((req, res) => {
    enforceLimit(ctx.limiter, 'ipAuth', clientIp(req));
    const hash = presentedToken(v.obj(req.body));
    const t = store.emailTokens.peek(hash, 'reset', opts.now());
    const account = t && store.accounts.byId(t.accountId);
    if (!t || !account) throw new ApiHttpError(400, 'bad_request', BAD_LINK);
    const out: Sync.ResetCheckResponse = { mode: canRestore(ctx, account) ? 'recoverable' : 'private' };
    res.json(out);
  }));

  // D9a: Recoverable restore. Consumes the token, drops every session, answers a RECOVERY session plus the account key.
  r.post('/reset/restore', handler(async (req, res) => {
    enforceLimit(ctx.limiter, 'ipAuth', clientIp(req));
    const body = v.obj(req.body);
    const hash = presentedToken(body);
    const device = v.deviceWire(body.device);
    const wantToken = v.optBool(body.wantToken, 'wantToken');
    const peeked = store.emailTokens.peek(hash, 'reset', opts.now());
    const pre = peeked && store.accounts.byId(peeked.accountId);
    if (!peeked || !pre || !ctx.escrow || !pre.escrowWrap || !canRestore(ctx, pre)) {
      throw new ApiHttpError(400, 'bad_request', BAD_LINK);
    }
    const ak = await openEscrow(ctx.escrow, pre.escrowWrap, pre.id);
    if (!ak) throw new ApiHttpError(400, 'bad_request', BAD_LINK);
    try {
      const out = store.transaction(() => {
        const t = store.emailTokens.consume(hash, 'reset', opts.now());
        const account = t && store.accounts.byId(t.accountId);
        if (!t || !account || account.id !== pre.id || !canRestore(ctx, account)) {
          throw new ApiHttpError(400, 'bad_request', BAD_LINK);
        }
        // Mailbox access equals data access here, so the restore is never silent: every normal session goes and the
        // account records the recovery (D9b).
        store.sessions.deleteAllExcept(account.id);
        store.accounts.update(account.id, { lastRecoveryAt: opts.now() });
        store.emailTokens.deleteForAccount(account.id, 'reset');
        const session = issueSession(ctx, res, {
          account: store.accounts.byId(account.id)!, device, kind: 'recovery', wantToken, userAgent: req.get('user-agent'),
        });
        return { ...session, accountKey: bytesToB64url(ak) } satisfies Sync.ResetRestoreResponse;
      });
      opts.log('info', 'sync-server: restore by email', { accountId: pre.id });
      res.json(out);
    } finally {
      ak.fill(0);
    }
  }));

  r.post('/reset/confirm', handler(async (req, res) => {
    enforceLimit(ctx.limiter, 'ipAuth', clientIp(req));
    const body = v.obj(req.body);
    // Validate everything before spending the single-use token.
    const hash = presentedToken(body);
    const accountId = v.accountId(body.accountId);
    const material = v.material(body.material);
    const device = v.deviceWire(body.device);
    const wantToken = v.optBool(body.wantToken, 'wantToken');
    const email = body.email === undefined || body.email === null ? undefined : v.email(body.email);
    const profileSealed = body.profileSealed === undefined ? null : v.profileSealed(body.profileSealed);
    let escrowWrap: string | null = null;
    if (material.escrowWrap) {
      if (!ctx.escrow) v.bad('Recoverable mode is not available');
      if (!(await checkEscrowWrap(ctx.escrow, material.escrowWrap, accountId, material.wrappedRecordIdKey,
        material.keysets, material.currentEpoch))) v.bad('invalid escrowWrap');
      escrowWrap = material.escrowWrap;
    }
    const out = store.transaction(() => {
      const t = store.emailTokens.consume(hash, 'reset', opts.now());
      const account = t && store.accounts.byId(t.accountId);
      if (!t || !account || !mayStartOver(account)) throw new ApiHttpError(400, 'bad_request', BAD_LINK);
      // D9c: the retyped address must match the account's (generic bad-link error otherwise).
      if (email !== undefined
        && (account.emailHash === null || !macEquals(ring.lookup('email', email), account.emailHash))) {
        throw new ApiHttpError(400, 'bad_request', BAD_LINK);
      }
      if (escrowWrap !== null && (account.emailHash === null)) v.bad('Recoverable mode needs an email address');
      const taken = accountId !== account.id && store.accounts.byId(accountId);
      if (taken) throw new ApiHttpError(400, 'bad_request', 'accountId already in use');
      // Without the old password and recovery code the synced data is unreadable: start the account afresh.
      store.records.wipe(account.id);
      store.sessions.deleteAllExcept(account.id);
      for (const d of store.devices.list(account.id)) store.devices.delete(account.id, d.id);
      store.emailTokens.deleteForAccount(account.id, 'reset');
      store.emailTokens.deleteForAccount(account.id, 'verify');
      store.keysets.replaceAll(account.id, []);
      // The new wraps bind the new account id: re-key the row (next_seq, the hashes and the username stay).
      store.accounts.rekey(account.id, accountId);
      store.keysets.replaceAll(accountId, material.keysets);
      store.accounts.update(accountId, {
        kdf: material.kdf,
        authHash: verifierFor(ring, 'auth', accountId, material.authKey),
        recoveryAuthHash: verifierFor(ring, 'recovery', accountId, material.recoveryAuthKey),
        wrappedAkPassword: material.wrappedAkPassword, wrappedAkRecovery: material.wrappedAkRecovery,
        wrappedIdk: material.wrappedRecordIdKey, currentEpoch: material.currentEpoch,
        escrowWrap, escrowKeyId: escrowWrap !== null && ctx.escrow ? ctx.escrow.keyId : null,
        profileSealed, rotateRecommended: false,
        // The reset link proved control of the address.
        emailVerified: account.emailHash !== null, deleteAfter: null,
        ...(account.emailHash !== null && !account.emailVerified ? { emailRev: account.emailRev + 1 } : {}),
      });
      const fresh = store.accounts.byId(accountId)!;
      return issueSession(ctx, res, { account: fresh, device, kind: 'normal', wantToken, userAgent: req.get('user-agent') });
    });
    store.compact();
    opts.log('info', 'sync-server: password reset');
    res.json(out);
  }));

  return r;
}


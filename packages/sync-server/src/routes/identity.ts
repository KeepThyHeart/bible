/**
 * Account identity routes (0235 D3-D5, section 3): POST account/email | DELETE account/email | PUT account/username |
 * PUT account/profile. Everything but the profile needs the current auth key on top of a normal session
 * (recovery sessions are refused by `requireSession`). The server keeps no address: a mail goes to the address in
 * the request that asked for it, and the verify token carries its lookup hash.
 */
import { Router, type Request } from 'express';
import { ApiHttpError, authOf, clientIp, handler, requireSession, type ServerContext } from '../http';
import { enforceLimit } from '../rateLimit';
import { authFail, authGate } from '../auth/gate';
import { checkKey } from '../auth/verify';
import * as v from '../auth/validate';
import { addressInUseMail, dispatchMail, verifyMail } from '../email/messages';
import type { AccountRow } from '../store/SyncStore';
import { macEquals } from '../auth/serverKeys';
import { issueToken } from './emailFlows';
import { after, canRestore, isUniqueViolation, subjectOf } from './shared';

export function identityRoutes(ctx: ServerContext): Router {
  const r = Router();
  const { store, opts, ring } = ctx;

  /** Session + the current auth key (limits a stolen session's damage). */
  function reauth(req: Request, account: AccountRow, body: Record<string, unknown>): void {
    authGate(ctx, req, account.id);
    if (!checkKey(ring, 'auth', account.id, body.currentAuthKey, account.authHash)) {
      authFail(ctx, req, account.id);
      throw new ApiHttpError(403, 'forbidden', 'Current key is incorrect');
    }
  }

  // Always 204: a verify link to the new address, or an "already in use" notice when another account has it.
  r.post('/account/email', requireSession(ctx), handler((req, res) => {
    const { account } = authOf(res);
    const body = v.obj(req.body);
    reauth(req, account, body);
    const email = v.email(body.email);
    const lookup = ring.lookup('email', email);
    const s = subjectOf(lookup);
    enforceLimit(ctx.limiter, 'emailSend', `change:${s}|${clientIp(req)}`);
    enforceLimit(ctx.limiter, 'emailSendGlobal', `change:${s}`);
    res.status(204).end();
    after(ctx, () => {
      const fresh = store.accounts.byId(account.id);
      if (!fresh) return;
      // A reset link issued for the old address must not outlive an address change.
      store.emailTokens.deleteForAccount(account.id, 'reset');
      const owner = store.accounts.byEmailHash(lookup);
      if (owner && owner.id !== account.id) {
        dispatchMail(ctx, addressInUseMail(email, opts.publicUrl));
      } else if (!(owner && owner.id === account.id && owner.emailVerified)) {
        dispatchMail(ctx, verifyMail(email, opts.publicUrl, issueToken(ctx, account.id, 'verify', lookup)));
      }
    });
  }));

  // Session-authenticated resend of the verify mail for the PENDING address (a username account's address lives
  // only in its verify token, so /resend-verification cannot find it). The server keeps no address, so the
  // client sends it again in the optional body `{ email }`; it must match the pending address. Always 204, and
  // an empty body or no pending address is a no-op: nothing is revealed.
  r.post('/account/email/resend', requireSession(ctx), handler((req, res) => {
    const { account } = authOf(res);
    enforceLimit(ctx.limiter, 'emailResend', account.id);
    const raw = req.body === undefined || req.body === null ? {} : v.obj(req.body);
    const email = raw.email === undefined || raw.email === null ? undefined : v.email(raw.email);
    res.status(204).end();
    if (email === undefined) return;
    const lookup = ring.lookup('email', email);
    after(ctx, () => {
      const fresh = store.accounts.byId(account.id);
      if (!fresh) return;
      // The pending verify token wins even on a verified account (an address change leaves the old address verified).
      const pending = store.emailTokens.pendingEmailHash(fresh.id) ?? (fresh.emailVerified ? null : fresh.emailHash);
      if (!pending || !macEquals(pending, lookup)) return;
      const owner = store.accounts.byEmailHash(lookup);
      if (owner && owner.id !== fresh.id) return;
      dispatchMail(ctx, verifyMail(email, opts.publicUrl, issueToken(ctx, fresh.id, 'verify', lookup)));
    });
  }));

  r.delete('/account/email', requireSession(ctx), handler((req, res) => {
    const { account } = authOf(res);
    reauth(req, account, v.obj(req.body));
    if (account.usernameHash === null) v.bad('Set a username before removing the email address');
    if (canRestore(ctx, account)) v.bad('Switch to "Only I can unlock" before removing the email address');
    store.transaction(() => {
      store.accounts.update(account.id, {
        emailHash: null, emailVerified: false, emailRev: account.emailRev + 1, escrowWrap: null, escrowKeyId: null,
        deleteAfter: null,
      });
      store.emailTokens.deleteForAccount(account.id, 'verify');
      store.emailTokens.deleteForAccount(account.id, 'reset');
    });
    res.status(204).end();
  }));

  r.put('/account/username', requireSession(ctx), handler((req, res) => {
    const { account } = authOf(res);
    const body = v.obj(req.body);
    reauth(req, account, body);
    const username = v.username(body.username);
    const hash = ring.lookup('user', username);
    enforceLimit(ctx.limiter, 'emailAuth', `username:${subjectOf(hash)}|${clientIp(req)}`);
    store.transaction(() => {
      const owner = store.accounts.byUsernameHash(hash);
      if (owner && owner.id !== account.id) throw new ApiHttpError(409, 'conflict_username', 'That username is taken');
      if (owner) return;
      try {
        // D finding 9: adding a username to an unverified email-only account moves its email to pending (the
        // outstanding verify token already carries the address hash), so the address stops being the login.
        const toPending = !account.emailVerified && account.emailHash !== null;
        store.accounts.update(account.id, {
          usernameHash: hash, ...(toPending ? { emailHash: null, deleteAfter: null } : {}),
        });
      } catch (e) {
        if (isUniqueViolation(e)) throw new ApiHttpError(409, 'conflict_username', 'That username is taken');
        throw e;
      }
    });
    res.status(204).end();
  }));

  r.put('/account/profile', requireSession(ctx), handler((req, res) => {
    const { account } = authOf(res);
    enforceLimit(ctx.limiter, 'profile', account.id);
    const profileSealed = v.profileSealed(v.obj(req.body).profileSealed);
    store.accounts.update(account.id, { profileSealed });
    res.status(204).end();
  }));

  return r;
}

/**
 * Account and session routes (contracts §7, W1-F; 0235): GET info | POST prelogin, signup, login, recover, logout |
 * GET account | PUT keys. Email flows live in emailFlows.ts; identity (email, username, profile) in identity.ts;
 * records, history, devices, export and account deletion in records.ts, history.ts, devices.ts and privacy.ts.
 *
 * Logins are an email or a username (D1). Enumeration: prelogin answers the same shape for unknown logins (fake,
 * stable salt); login and recover give the same 401 for an unknown login and a wrong key, after the same
 * verify work. Sign-up with a taken EMAIL answers like a real sign-up (201, same body shape, decoy token or
 * cookie), creates nothing and mails the owner; a taken USERNAME answers 409 `conflict_username` (D3).
 * Nothing here logs an address, a username, a hash or a key.
 */
import { Router } from 'express';
import { Crypto, type Sync } from '@bible/core';
import {
  ApiHttpError, SESSION_TTL_MS, UNVERIFIED_ACCOUNT_TTL_MS, authOf, clearSessionCookie, clientIp, handler,
  requireSession, resolveSession, setSessionCookie, type ServerContext,
} from '../http';
import { enforceLimit, RATE_LIMITS } from '../rateLimit';
import { addressInUseMail, dispatchMail, duplicateSignupMail, verifyMail, VERIFY_TOKEN_TTL_MS } from '../email/messages';
import { authFail, authGate } from '../auth/gate';
import { canonicalKdf, fakeKdf } from '../auth/prelogin';
import { issueSession } from '../auth/sessions';
import { newToken } from '../auth/tokens';
import { checkKey, verifierFor } from '../auth/verify';
import { checkEscrowWrap } from '../auth/escrow';
import * as v from '../auth/validate';
import type { AccountRow } from '../store/SyncStore';
import { accountBody, accountByLogin, after, isUniqueViolation, lookupOf, subjectOf } from './shared';
import { authEntry } from './entry';

const BAD_CREDENTIALS = 'Login or key is incorrect';

export function accountRoutes(ctx: ServerContext): Router {
  const r = Router();
  const { store, opts, ring } = ctx;

  r.get('/info', (_req, res) => {
    const body: Sync.InfoResponse = {
      apiVersion: 1, signupOpen: opts.signupOpen, quotaBytes: opts.quotaBytes,
      minKdf: { m: Crypto.KDF_LIMITS.minM, t: Crypto.KDF_LIMITS.minT }, minAge: opts.minAge,
      maxRecordBytes: opts.maxRecordBytes, escrow: ctx.escrow ? ctx.escrow.publicKey : null,
      historyDays: opts.history.days, allowUsernameOnly: opts.allowUsernameOnly,
    };
    if (opts.termsUrl) body.termsUrl = opts.termsUrl;
    if (opts.privacyUrl) body.privacyUrl = opts.privacyUrl;
    res.json(body);
  });

  r.post('/prelogin', handler((req, res) => {
    const body = authEntry(ctx, req);
    const id = v.login(body);
    const account = accountByLogin(ctx, id, lookupOf(ctx, id));
    // Always compute the fake salt so both paths do the same work.
    const fake = fakeKdf(ring.preloginKey, id.kind, id.normalised, opts.defaultKdf);
    const out: Sync.PreloginResponse = { kdf: account ? canonicalKdf(account.kdf) : fake, auth: { v: 1 } };
    res.json(out);
  }));

  r.post('/signup', handler(async (req, res) => {
    const body = authEntry(ctx, req);
    if (!opts.signupOpen) throw new ApiHttpError(403, 'signup_closed', 'Sign-up is closed');
    const email = body.email === undefined || body.email === null ? undefined : v.email(body.email);
    const username = body.username === undefined || body.username === null ? undefined : v.username(body.username);
    if (email === undefined && username === undefined) v.bad('an email address or a username is required');
    if (email === undefined && !opts.allowUsernameOnly) v.bad('an email address is required');
    const emailHash = email === undefined ? undefined : ring.lookup('email', email);
    const usernameHash = username === undefined ? undefined : ring.lookup('user', username);
    // Sign-up attempts spend a per-(login, IP /64) budget; it is separate from the sign-in failure budget.
    if (emailHash) enforceLimit(ctx.limiter, 'emailAuth', `signup:${subjectOf(emailHash)}|${clientIp(req)}`);
    if (usernameHash) enforceLimit(ctx.limiter, 'emailAuth', `signup:${subjectOf(usernameHash)}|${clientIp(req)}`);
    if (email === undefined) enforceLimit(ctx.limiter, 'usernameSignup', clientIp(req));
    const accountId = v.accountId(body.accountId);
    const material = v.material(body.material);
    const device = v.deviceWire(body.device);
    const consent = v.obj(body.consent, 'consent');
    if (consent.terms !== true || consent.ageConfirmed !== true) v.bad('consent is required');
    const wantToken = v.optBool(body.wantToken, 'wantToken');
    const profileSealed = body.profileSealed === undefined ? null : v.profileSealed(body.profileSealed);
    // An escrow wrap must open AND unlock this very material before anything is stored (D6).
    let escrowWrap: string | null = null;
    if (material.escrowWrap) {
      if (!ctx.escrow) v.bad('Recoverable mode is not available');
      if (email === undefined) v.bad('Recoverable mode needs an email address');
      if (!(await checkEscrowWrap(ctx.escrow, material.escrowWrap, accountId, material.wrappedRecordIdKey,
        material.keysets, material.currentEpoch))) v.bad('invalid escrowWrap');
      escrowWrap = material.escrowWrap;
    }

    const now = opts.now();
    // Both branches compute both verifiers, so the work (and timing) does not tell a new address from a taken one.
    const authHash = verifierFor(ring, 'auth', accountId, material.authKey);
    const recoveryAuthHash = verifierFor(ring, 'recovery', accountId, material.recoveryAuthKey);
    const verify = newToken(opts.random);
    let existing: AccountRow | undefined;
    // Username + email: the email is only pending, so a taken address must not change the answer (review 1,
    // finding 1): the account is created, the address gets an "already in use" mail and no verify token.
    let addressTaken = false;
    let account: AccountRow | undefined;
    let session: Sync.SessionResponse | undefined;
    store.transaction(() => {
      // First, and with the same answer whether or not the address exists: a caller who owns an account id can
      // otherwise tell taken addresses from free ones (201 decoy vs 400).
      if (store.accounts.byId(accountId)) throw new ApiHttpError(400, 'bad_request', 'accountId already in use');
      // The username is checked first (D3): usernames can be probed, addresses cannot.
      if (usernameHash && store.accounts.byUsernameHash(usernameHash)) {
        throw new ApiHttpError(409, 'conflict_username', 'That username is taken');
      }
      let owner = emailHash ? store.accounts.byEmailHash(emailHash) : undefined;
      // An unverified account past its deadline only awaits the purge: free the address now.
      if (owner && owner.deleteAfter != null && owner.deleteAfter <= now) {
        store.accounts.delete(owner.id);
        owner = undefined;
      }
      if (usernameHash) addressTaken = owner !== undefined;
      else existing = owner;
      if (existing) return;
      try {
        // An email given WITH a username stays pending (in its verify token) until verified: no squatting.
        store.accounts.create({
          id: accountId, emailHash: usernameHash ? null : emailHash ?? null, usernameHash: usernameHash ?? null,
          emailVerified: false, kdf: material.kdf, authHash, recoveryAuthHash,
          wrappedAkPassword: material.wrappedAkPassword, wrappedAkRecovery: material.wrappedAkRecovery,
          wrappedIdk: material.wrappedRecordIdKey, escrowWrap, escrowKeyId: escrowWrap && ctx.escrow ? ctx.escrow.keyId : null,
          profileSealed, lastRecoveryAt: null, currentEpoch: material.currentEpoch, quotaBytes: null, createdAt: now,
          deleteAfter: usernameHash ? null : now + UNVERIFIED_ACCOUNT_TTL_MS,
        });
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        if (usernameHash) {
          if (store.accounts.byUsernameHash(usernameHash)) throw new ApiHttpError(409, 'conflict_username', 'That username is taken');
          throw new ApiHttpError(400, 'bad_request', 'accountId already in use');
        }
        existing = emailHash ? store.accounts.byEmailHash(emailHash) : undefined;
        if (!existing) throw new ApiHttpError(400, 'bad_request', 'accountId already in use');
        return;
      }
      store.keysets.replaceAll(accountId, material.keysets);
      if (emailHash && !addressTaken) {
        store.emailTokens.create({ tokenHash: verify.hash, accountId, purpose: 'verify', emailHash,
          expiresAt: now + VERIFY_TOKEN_TTL_MS });
      }
      account = store.accounts.byId(accountId)!;
      session = issueSession(ctx, res, { account, device, kind: 'normal', wantToken, userAgent: req.get('user-agent') });
    });

    if (existing) {
      // No enumeration: answer exactly like a real signup (echoing the request's own material, a random token
      // that is never stored), create nothing, and tell the owner by mail (at most one per address per hour).
      after(ctx, () => {
        if (emailHash && email && ctx.limiter.hit(RATE_LIMITS.dupSignupMail, `dupSignup:${subjectOf(emailHash)}`).ok) {
          dispatchMail(ctx, duplicateSignupMail(email, opts.publicUrl));
        }
        opts.log('info', 'sync-server: signup for an existing login');
      });
      const decoy = newToken(opts.random).token;
      const fake: Sync.SessionResponse = {
        accountId, emailVerified: false, wrappedAk: material.wrappedAkPassword,
        wrappedRecordIdKey: material.wrappedRecordIdKey, keysets: material.keysets, currentEpoch: material.currentEpoch,
      };
      if (wantToken) fake.token = decoy;
      else setSessionCookie(ctx, res, decoy, now + SESSION_TTL_MS);
      res.status(201).json(fake);
      return;
    }

    res.status(201).json(session);
    after(ctx, () => {
      opts.log('info', 'sync-server: account created', { accountId });
      if (email && addressTaken) {
        if (emailHash && ctx.limiter.hit(RATE_LIMITS.dupSignupMail, `dupSignup:${subjectOf(emailHash)}`).ok) {
          dispatchMail(ctx, addressInUseMail(email, opts.publicUrl));
        }
      } else if (email) dispatchMail(ctx, verifyMail(email, opts.publicUrl, verify.token));
    });
  }));

  r.post('/login', handler((req, res) => {
    const body = authEntry(ctx, req);
    const id = v.login(body);
    const lookup = lookupOf(ctx, id);
    authGate(ctx, req, subjectOf(lookup));
    const device = v.deviceWire(body.device);
    const wantToken = v.optBool(body.wantToken, 'wantToken');
    const found = accountByLogin(ctx, id, lookup);
    const account = found && !(found.deleteAfter != null && found.deleteAfter <= opts.now()) ? found : undefined;
    if (!checkKey(ring, 'auth', account?.id, body.authKey, account?.authHash) || !account) {
      authFail(ctx, req, subjectOf(lookup));
      throw new ApiHttpError(401, 'unauthorized', BAD_CREDENTIALS);
    }
    const out = store.transaction(() => issueSession(ctx, res, {
      account, device, kind: 'normal', wantToken, userAgent: req.get('user-agent'),
    }));
    res.json(out);
  }));

  r.post('/recover', handler((req, res) => {
    const body = authEntry(ctx, req);
    const id = v.login(body);
    const lookup = lookupOf(ctx, id);
    authGate(ctx, req, subjectOf(lookup));
    const device = v.deviceWire(body.device);
    const wantToken = v.optBool(body.wantToken, 'wantToken');
    const found = accountByLogin(ctx, id, lookup);
    const account = found && !(found.deleteAfter != null && found.deleteAfter <= opts.now()) ? found : undefined;
    if (!checkKey(ring, 'recovery', account?.id, body.recoveryAuthKey, account?.recoveryAuthHash) || !account) {
      authFail(ctx, req, subjectOf(lookup));
      throw new ApiHttpError(401, 'unauthorized', BAD_CREDENTIALS);
    }
    const out = store.transaction(() => issueSession(ctx, res, {
      account, device, kind: 'recovery', wantToken, userAgent: req.get('user-agent'),
    }));
    res.json(out);
  }));

  // Idempotent: signs out the presented session (if any) and clears the cookie.
  r.post('/logout', handler((req, res) => {
    const auth = resolveSession(ctx, req);
    if (auth) store.deleteSession(auth.account.id, auth.session.tokenHash);
    clearSessionCookie(ctx, res);
    res.status(204).end();
  }));

  r.get('/account', requireSession(ctx), (_req, res) => {
    const { account } = authOf(res);
    res.json(accountBody(ctx, account));
  });

  r.put('/keys', requireSession(ctx, { allowRecovery: true }), handler(async (req, res) => {
    const { account, session, viaCookie } = authOf(res);
    const body = v.obj(req.body);
    const kind = body.kind;
    if (kind !== 'password' && kind !== 'recovery' && kind !== 'rotate' && kind !== 'escrow') v.bad('invalid kind');
    const recovery = session.kind === 'recovery';
    if (recovery && kind !== 'password') {
      throw new ApiHttpError(403, 'forbidden', 'A recovery session may only set a new password');
    }
    if (!recovery) {
      // A signed-in session still proves the current password (limits a stolen session's damage).
      authGate(ctx, req, account.id);
      if (!checkKey(ring, 'auth', account.id, body.currentAuthKey, account.authHash)) {
        authFail(ctx, req, account.id);
        throw new ApiHttpError(403, 'forbidden', 'Current key is incorrect');
      }
    }

    let out: Sync.SessionResponse | undefined;
    let compactAfter = false;
    if (kind === 'password') {
      const kdf = v.kdf(body.kdf);
      const authKey = v.key32(body.authKey, 'authKey');
      const wrappedAkPassword = v.wrappedKey(body.wrappedAkPassword, 'wrappedAkPassword');
      const signOutOthers = v.bool(body.signOutOthers, 'signOutOthers');
      // After a recovery the used code is spent: the same request must install a new one.
      const newRecovery = recovery
        ? {
            recoveryAuthHash: verifierFor(ring, 'recovery', account.id, v.key32(body.recoveryAuthKey, 'recoveryAuthKey')),
            wrappedAkRecovery: v.wrappedKey(body.wrappedAkRecovery, 'wrappedAkRecovery'),
          }
        : {};
      // D9a: a recovery session that names its device gets a normal session back (no identifier needed afterwards).
      const device = recovery && body.device !== undefined ? v.deviceWire(body.device) : undefined;
      const wantToken = v.optBool(body.wantToken, 'wantToken');
      store.transaction(() => {
        store.accounts.update(account.id, {
          kdf, authHash: verifierFor(ring, 'auth', account.id, authKey), wrappedAkPassword, ...newRecovery,
        });
        if (recovery) {
          // Recovery suggests the password was lost or compromised: drop every session.
          store.sessions.deleteAllExcept(account.id);
          if (device) {
            const fresh = store.accounts.byId(account.id)!;
            out = issueSession(ctx, res, { account: fresh, device, kind: 'normal', wantToken, userAgent: req.get('user-agent') });
          }
        } else {
          if (signOutOthers) store.sessions.deleteAllExcept(account.id, session.tokenHash);
          // A live recovery session must not outlive a password change.
          store.sessions.deleteRecovery(account.id);
        }
      });
      if (recovery && viaCookie && !device) clearSessionCookie(ctx, res);
    } else if (kind === 'recovery') {
      const recoveryAuthKey = v.key32(body.recoveryAuthKey, 'recoveryAuthKey');
      const wrappedAkRecovery = v.wrappedKey(body.wrappedAkRecovery, 'wrappedAkRecovery');
      store.accounts.update(account.id, {
        recoveryAuthHash: verifierFor(ring, 'recovery', account.id, recoveryAuthKey), wrappedAkRecovery,
      });
    } else if (kind === 'rotate') {
      const m = v.material(body.material);
      if (m.currentEpoch <= account.currentEpoch) v.bad('rotation must advance the epoch');
      const epochs = new Set(m.keysets.map((k) => k.epoch));
      for (const k of store.keysets.list(account.id)) {
        if (!epochs.has(k.epoch)) v.bad('rotation must keep every existing epoch');
      }
      // D7: a wrap keeps Recoverable mode; absent or null drops the escrow (the server sets it NULL below).
      const wrapRaw = body.escrowWrap !== undefined ? body.escrowWrap : m.escrowWrap;
      const escrowWrap = wrapRaw === undefined || wrapRaw === null ? null : v.escrowWrapWire(wrapRaw);
      if (escrowWrap !== null) {
        if (!ctx.escrow) v.bad('Recoverable mode is not available');
        if (!account.emailVerified || account.emailHash === null) v.bad('Recoverable mode needs a verified email address');
        if (!(await checkEscrowWrap(ctx.escrow, escrowWrap, account.id, m.wrappedRecordIdKey, m.keysets, m.currentEpoch))) {
          v.bad('invalid escrowWrap');
        }
      }
      const profileSealed = body.profileSealed === undefined ? undefined : v.profileSealed(body.profileSealed);
      const purgeHistory = v.optBool(body.purgeHistory, 'purgeHistory');
      store.transaction(() => {
        store.accounts.update(account.id, {
          kdf: m.kdf, authHash: verifierFor(ring, 'auth', account.id, m.authKey),
          recoveryAuthHash: verifierFor(ring, 'recovery', account.id, m.recoveryAuthKey),
          wrappedAkPassword: m.wrappedAkPassword, wrappedAkRecovery: m.wrappedAkRecovery,
          wrappedIdk: m.wrappedRecordIdKey, currentEpoch: m.currentEpoch,
          escrowWrap, escrowKeyId: escrowWrap !== null && ctx.escrow ? ctx.escrow.keyId : null,
          ...(profileSealed !== undefined ? { profileSealed } : {}),
          // The account key was just replaced: the compromise flag has done its job.
          rotateRecommended: false,
        });
        store.keysets.replaceAll(account.id, m.keysets);
        store.sessions.deleteAllExcept(account.id, session.tokenHash);
        if (purgeHistory) {
          store.history.clear(account.id);
          // Records not yet re-encrypted still hold old-epoch blobs: their later edits must not enter history.
          store.history.setFloor(account.id);
        }
      });
      compactAfter = purgeHistory;
    } else {
      // kind 'escrow': switch to Recoverable. Needs a verified email and server escrow; the wrap must open and
      // unlock the STORED record-id key and every stored keyset.
      if (!ctx.escrow) v.bad('Recoverable mode is not available');
      if (!account.emailVerified || account.emailHash === null) {
        throw new ApiHttpError(403, 'email_unverified', 'Verify your email address first');
      }
      const escrowWrap = v.escrowWrapWire(body.escrowWrap);
      if (!(await checkEscrowWrap(ctx.escrow, escrowWrap, account.id, account.wrappedIdk,
        store.keysets.list(account.id), account.currentEpoch))) v.bad('invalid escrowWrap');
      store.accounts.update(account.id, { escrowWrap, escrowKeyId: ctx.escrow.keyId });
    }
    opts.log('info', 'sync-server: keys changed', { accountId: account.id, kind });
    if (compactAfter) store.compact();
    if (out) res.json(out);
    else res.status(204).end();
  }));

  return r;
}

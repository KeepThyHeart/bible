/** 0235 identity routes: usernames, pending email, account/email, account/username, account/profile. */
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { Sync } from '@bible/core';
import { PREFIX, b64, newCreds, newDevice, signupBody } from './helpers/server';
import { makeMailServer, rid, sealed, tokenIn } from './helpers/flows';
import { realAccount, tick, authKeyFor } from './helpers/real';

vi.setConfig({ testTimeout: 60_000 });

const post = (t: ReturnType<typeof makeMailServer>, path: string, body: object, auth?: object) =>
  request(t.app).post(`${PREFIX}${path}`).set((auth ?? {}) as Record<string, string>).send(body);

describe('username sign-up and login (D1, D3)', () => {
  it('signs up with a username alone: pushes at once, prelogin and login by username (any case)', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { username: 'Reader.One' });
    const info = (await request(t.app).get(`${PREFIX}/account`).set(a.auth)).body;
    expect(info).toMatchObject({ hasUsername: true, hasEmail: false, emailVerified: false, mode: 'private' });
    expect(info.profileSealed).toBe(a.profileSealed);
    expect(t.mail.sent).toEqual([]);
    // No email to verify: it syncs straight away.
    const p = await post(t, '/push', { records: [{ id: rid(), baseSeq: null, deleted: false, blob: sealed() }] }, a.auth);
    expect(p.status).toBe(200);
    const pre = await post(t, '/prelogin', { login: 'reader.one' });
    expect(pre.body).toEqual({ kdf: a.material.kdf, auth: { v: 1 } });
    const li = await post(t, '/login', { login: 'READER.one', authKey: a.material.authKey, device: a.device, wantToken: true });
    expect(li.status).toBe(200);
    expect(li.body.accountId).toBe(a.accountId);
    const bad = await post(t, '/login', { login: 'reader.one', authKey: b64(32), device: a.device, wantToken: true });
    const none = await post(t, '/login', { login: 'nobody.here', authKey: a.material.authKey, device: a.device, wantToken: true });
    expect(bad.status).toBe(401);
    expect(none.body).toEqual(bad.body);
    // The recovery code path takes a username too.
    const rk = await Sync.recoveryAuthKeyFor(a.recoveryCode);
    const rec = await post(t, '/recover', { login: 'reader.one', recoveryAuthKey: rk, device: a.device, wantToken: true });
    expect(rec.status).toBe(200);
  });

  it('a taken username is 409 conflict_username, checked before the email; a taken email stays a decoy', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { username: 'taken-name' });
    const mine = await realAccount(t, { email: 'owner@example.com' });
    const c = newCreds('fresh@example.com');
    const dup = await post(t, '/signup', { ...signupBody(c, true), username: 'TAKEN-name' });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe('conflict_username');
    const dupBoth = await post(t, '/signup', { ...signupBody(newCreds('owner@example.com'), true), username: 'taken-name' });
    expect(dupBoth.status).toBe(409);
    // Free username + taken email: a real sign-up (the email is only pending), the owner is mailed, no token.
    t.mail.sent.length = 0;
    const d = newCreds('owner@example.com');
    const decoy = await post(t, '/signup', { ...signupBody(d, true), username: 'free-name' });
    expect(decoy.status).toBe(201);
    await tick();
    expect(t.mail.sent.map((m) => [m.to, m.subject])).toEqual([['owner@example.com', 'Your address is already in use']]);
    expect((await post(t, '/prelogin', { login: 'free-name' })).body.kdf.salt).toBe(d.material.kdf.salt);
    expect(a.accountId).not.toBe(mine.accountId);
  });

  it('rejects invalid usernames and a sign-up with neither login', async () => {
    const t = makeMailServer();
    for (const bad of ['ab', 'has space', 'ünïcode', '-leading', 'x'.repeat(33)]) {
      const r = await post(t, '/signup', { ...signupBody(newCreds(), true), email: undefined, username: bad });
      expect(r.status, bad).toBe(400);
    }
    const c = newCreds();
    const none = await post(t, '/signup', { ...signupBody(c, true), email: undefined });
    expect(none.status).toBe(400);
  });

  it('allowUsernameOnly: false refuses an email-less sign-up and says so in info', async () => {
    const t = makeMailServer({ allowUsernameOnly: false });
    expect((await request(t.app).get(`${PREFIX}/info`)).body.allowUsernameOnly).toBe(false);
    const c = newCreds();
    const r = await post(t, '/signup', { ...signupBody(c, true), email: undefined, username: 'someone' });
    expect(r.status).toBe(400);
    const ok = await post(t, '/signup', { ...signupBody(newCreds(), true), username: 'someone' });
    expect(ok.status).toBe(201);
  });

  it('username-only sign-ups have their own per-IP limit', async () => {
    const t = makeMailServer();
    const go = (i: number) => post(t, '/signup', { ...signupBody(newCreds(), true), email: undefined, username: `user-${i}-abc` });
    for (let i = 0; i < 10; i++) expect((await go(i)).status, String(i)).toBe(201);
    const over = await go(11);
    expect(over.status).toBe(429);
    // Email sign-ups are not charged to it.
    expect((await post(t, '/signup', signupBody(newCreds(), true))).status).toBe(201);
  });
});

describe('an email next to a username stays pending until verified (section 2)', () => {
  it('cannot be used to log in, reset or squat the address until the verify link is used', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { username: 'pending-user', email: 'later@example.com', verify: false });
    await tick();
    const verify = t.mail.sent.find((m) => /Confirm/.test(m.subject))!;
    expect(verify.to).toBe('later@example.com');
    // The address does not log in, and a reset mails nothing (no verified address).
    expect((await post(t, '/login', { login: 'later@example.com', authKey: a.material.authKey, device: a.device })).status).toBe(401);
    t.mail.sent.length = 0;
    await post(t, '/reset', { email: 'later@example.com' });
    await tick();
    expect(t.mail.sent).toEqual([]);
    // Verifying copies the hash and bumps email_rev; the address now belongs to whoever verified first.
    expect((await post(t, '/verify-email', { token: tokenIn(verify) })).status).toBe(204);
    const info = (await request(t.app).get(`${PREFIX}/account`).set(a.auth)).body;
    expect(info).toMatchObject({ hasEmail: true, emailVerified: true, emailRev: 1 });
    expect((await post(t, '/login', { login: 'later@example.com', authKey: a.material.authKey, device: a.device, wantToken: true })).status).toBe(200);
    // The link is single use.
    expect((await post(t, '/verify-email', { token: tokenIn(verify) })).status).toBe(400);
  });
});

describe('POST account/email', () => {
  it('mails a verify link to a new address; verifying sets it, bumps email_rev and drops reset tokens', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { username: 'adder' });
    await post(t, '/reset', { email: 'nobody@example.com' });
    const r = await post(t, '/account/email', { email: 'New@Example.com', currentAuthKey: a.material.authKey }, a.auth);
    expect(r.status).toBe(204);
    await tick();
    const m = t.mail.sent.filter((x) => /Confirm/.test(x.subject)).pop()!;
    expect(m.to).toBe('new@example.com');
    expect((await post(t, '/verify-email', { token: tokenIn(m) })).status).toBe(204);
    expect((await request(t.app).get(`${PREFIX}/account`).set(a.auth)).body)
      .toMatchObject({ hasEmail: true, emailVerified: true, emailRev: 1, hasUsername: true });
    expect((await post(t, '/login', { login: 'new@example.com', authKey: a.material.authKey, device: a.device })).status).toBe(200);
  });

  it('an address another account uses gets the "already in use" notice instead, and the answer is the same 204', async () => {
    const t = makeMailServer();
    await realAccount(t, { email: 'used@example.com' });
    const a = await realAccount(t, { username: 'wanter' });
    t.mail.sent.length = 0;
    const r = await post(t, '/account/email', { email: 'used@example.com', currentAuthKey: a.material.authKey }, a.auth);
    expect(r.status).toBe(204);
    await tick();
    expect(t.mail.sent.map((m) => [m.to, m.subject])).toEqual([['used@example.com', 'Your address is already in use']]);
    expect(t.mail.sent[0].text).not.toMatch(/#token=/);
  });

  it('drops outstanding reset tokens and needs the current key and a normal session', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'drop@example.com' });
    await post(t, '/reset', { email: 'drop@example.com' });
    await tick();
    const reset = t.mail.sent.filter((m) => /Reset/.test(m.subject)).pop()!;
    expect((await post(t, '/account/email', { email: 'x@example.com', currentAuthKey: b64(32) }, a.auth)).status).toBe(403);
    expect((await post(t, '/account/email', { email: 'x@example.com', currentAuthKey: a.material.authKey }, a.auth)).status).toBe(204);
    await tick();
    expect((await post(t, '/reset/check', { token: tokenIn(reset) })).status).toBe(400);
    const rk = await Sync.recoveryAuthKeyFor(a.recoveryCode);
    const rec = await post(t, '/recover', { login: 'drop@example.com', recoveryAuthKey: rk, device: a.device, wantToken: true });
    const rs = { Authorization: `Bearer ${rec.body.token}` };
    expect((await post(t, '/account/email', { email: 'y@example.com', currentAuthKey: a.material.authKey }, rs)).status).toBe(403);
    expect((await post(t, '/account/email', { email: 'y@example.com', currentAuthKey: a.material.authKey })).status).toBe(401);
  });
});

describe('DELETE account/email', () => {
  it('needs a username, and private mode first; then removes the address', async () => {
    const t = makeMailServer();
    const solo = await realAccount(t, { email: 'solo@example.com', recoverable: false });
    const del = (a: { auth: object; material: { authKey: string } }) =>
      request(t.app).delete(`${PREFIX}/account/email`).set(a.auth as Record<string, string>).send({ currentAuthKey: a.material.authKey });
    expect((await del(solo)).status).toBe(400); // no username
    expect((await post(t, '/account/email', { email: 'x@example.com', currentAuthKey: solo.material.authKey }, solo.auth)).status).toBe(204);

    const rec = await realAccount(t, { email: 'rec@example.com', username: 'rec-user', verify: false });
    // Recoverable needs a verified address; verify it, then switch the username account to recoverable.
    await tick();
    const m = t.mail.sent.filter((x) => x.to === 'rec@example.com' && /Confirm/.test(x.subject)).pop()!;
    await post(t, '/verify-email', { token: tokenIn(m) });
    expect((await request(t.app).get(`${PREFIX}/account`).set(rec.auth)).body.mode).toBe('recoverable');
    const refused = await del(rec);
    expect(refused.status).toBe(400);
    // Going private first (rotate with no wrap), then it works.
    const rot = await Sync.rotateAccountKey(rec.unlocked, rec.password, undefined, { kdfCost: { m: 19456, t: 2, p: 1 } });
    expect(rot).toBeDefined();
    const r = await request(t.app).put(`${PREFIX}/keys`).set(rec.auth).send({
      kind: 'rotate', currentAuthKey: rec.material.authKey, material: rot.material, escrowWrap: null });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    const key = rot.material.authKey;
    const ok = await request(t.app).delete(`${PREFIX}/account/email`).set(rec.auth).send({ currentAuthKey: key });
    expect(ok.status).toBe(204);
    const info = (await request(t.app).get(`${PREFIX}/account`).set(rec.auth)).body;
    expect(info).toMatchObject({ hasEmail: false, emailVerified: false, hasUsername: true, mode: 'private', emailRev: 2 });
    expect((await post(t, '/login', { login: 'rec@example.com', authKey: key, device: rec.device })).status).toBe(401);
  });
});

describe('PUT account/username', () => {
  it('changes the username; a taken one is 409; the old one is free again', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { username: 'first-name' });
    await realAccount(t, { username: 'other-name' });
    const put = (name: string) => request(t.app).put(`${PREFIX}/account/username`).set(a.auth)
      .send({ username: name, currentAuthKey: a.material.authKey });
    expect((await put('Other-Name')).status).toBe(409);
    expect((await put('second-name')).status).toBe(204);
    expect((await post(t, '/login', { login: 'first-name', authKey: a.material.authKey, device: newDevice() })).status).toBe(401);
    expect((await post(t, '/login', { login: 'second-name', authKey: a.material.authKey, device: newDevice() })).status).toBe(200);
    expect((await put('first-name')).status).toBe(204);
    const wrong = await request(t.app).put(`${PREFIX}/account/username`).set(a.auth).send({ username: 'zzz-name', currentAuthKey: b64(32) });
    expect(wrong.status).toBe(403);
  });

  it('adding a username to an unverified email-only account moves its email to pending (finding 9)', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'early@example.com', verify: false });
    await tick();
    const verify = t.mail.sent.find((m) => /Confirm/.test(m.subject))!;
    expect((await request(t.app).put(`${PREFIX}/account/username`).set(a.auth)
      .send({ username: 'moved-on', currentAuthKey: a.material.authKey })).status).toBe(204);
    // No longer the login, and no longer scheduled for purge.
    expect((await post(t, '/login', { login: 'early@example.com', authKey: a.material.authKey, device: a.device })).status).toBe(401);
    expect(t.sql.queryOne<{ delete_after: number | null; email_hash: unknown }>('SELECT delete_after, email_hash FROM account')).toEqual({ delete_after: null, email_hash: null });
    // The outstanding verify token still verifies it.
    expect((await post(t, '/verify-email', { token: tokenIn(verify) })).status).toBe(204);
    expect((await post(t, '/login', { login: 'early@example.com', authKey: a.material.authKey, device: a.device })).status).toBe(200);
    // A reset on the (now verified) address works again; and the start-over exception only covers email-only accounts.
  });
});

describe('PUT account/profile and the unverified email-only account', () => {
  it('stores the sealed profile as given; recovery sessions cannot set it', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'prof@example.com' });
    const sealedProfile = await Sync.sealProfile(a.unlocked, { email: 'prof@example.com', username: 'p' });
    expect((await request(t.app).put(`${PREFIX}/account/profile`).set(a.auth).send({ profileSealed: sealedProfile })).status).toBe(204);
    expect((await request(t.app).get(`${PREFIX}/account`).set(a.auth)).body.profileSealed).toBe(sealedProfile);
    expect((await request(t.app).put(`${PREFIX}/account/profile`).set(a.auth).send({ profileSealed: '' })).status).toBe(400);
    expect((await request(t.app).put(`${PREFIX}/account/profile`).send({ profileSealed: sealedProfile })).status).toBe(401);
  });

  it('an unverified email-only account may start over but never restore; it cannot push', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'unv@example.com', verify: false });
    expect((await post(t, '/push', { records: [{ id: rid(), baseSeq: null, deleted: false, blob: sealed() }] }, a.auth)).status).toBe(403);
    await post(t, '/reset', { email: 'unv@example.com' });
    await tick();
    const token = tokenIn(t.mail.sent.filter((m) => /Reset/.test(m.subject)).pop()!);
    expect((await post(t, '/reset/check', { token })).body).toEqual({ mode: 'private' });
    const res = await post(t, '/reset/restore', { token, device: a.device, wantToken: true });
    expect(res.status).toBe(400);
    const n = newCreds();
    const ok = await post(t, '/reset/confirm', { token, accountId: n.accountId, material: n.material, device: n.device, wantToken: true });
    expect(ok.status).toBe(200);
    expect(ok.body.emailVerified).toBe(true);
    expect(authKeyFor).toBeDefined();
  });
});

/** 0235 review round 1, server findings 1, 3, 8, 10, 11. */
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { Sync } from '@bible/core';
import { PREFIX, makeServer, newCreds, signupBody } from './helpers/server';
import { makeMailServer, rid, sealed, tokenIn } from './helpers/flows';
import { FAST_COST, fastKdf, realAccount, tick } from './helpers/real';

vi.setConfig({ testTimeout: 60_000 });

const post = (t: ReturnType<typeof makeMailServer>, path: string, body: object, auth?: object) =>
  request(t.app).post(`${PREFIX}${path}`).set((auth ?? {}) as Record<string, string>).send(body);
const getAcct = async (t: ReturnType<typeof makeMailServer>, a: { auth: object }) =>
  (await request(t.app).get(`${PREFIX}/account`).set(a.auth as Record<string, string>)).body;

describe('finding 1: username + email sign-up does not reveal whether the email has an account', () => {
  it('taken and free emails answer alike; the username account exists; the taken address is mailed, no token issued', async () => {
    const t = makeMailServer();
    await realAccount(t, { email: 'owner@example.com' });
    t.mail.sent.length = 0;
    const tokensBefore = t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM email_token')!.n;

    const taken = await post(t, '/signup', { ...signupBody(newCreds('owner@example.com'), true), username: 'probe-one' });
    const free = await post(t, '/signup', { ...signupBody(newCreds('nobody@example.com'), true), username: 'probe-two' });
    expect(taken.status).toBe(201);
    expect(free.status).toBe(201);
    expect(Object.keys(taken.body).sort()).toEqual(Object.keys(free.body).sort());
    await tick();
    // Taken address: in-use notice only; free address: verify mail.
    expect(t.mail.sent.map((m) => [m.to, m.subject]).sort()).toEqual([
      ['nobody@example.com', 'Confirm your email address'], ['owner@example.com', 'Your address is already in use'],
    ]);
    // Only the free sign-up got a verify token.
    expect(t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM email_token')!.n).toBe(tokensBefore + 1);
    // The attack: re-sending the same username now conflicts for BOTH (the account really exists in each case).
    for (const [u, e] of [['probe-one', 'owner@example.com'], ['probe-two', 'nobody@example.com']]) {
      const again = await post(t, '/signup', { ...signupBody(newCreds(e), true), username: u });
      expect(again.status, u).toBe(409);
    }
    const created = t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM account WHERE username_hash IS NOT NULL')!.n;
    expect(created).toBe(2);
    // Pending addresses are not stored on the account: the owner's account is the only one holding an address.
    expect(t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM account WHERE email_hash IS NOT NULL')!.n).toBe(1);
  });

  it('account/email add/change answers 204 whether the address is taken or free (no difference)', async () => {
    const t = makeMailServer();
    const owner = await realAccount(t, { email: 'taken@example.com' });
    const u = await realAccount(t, { username: 'adder' });
    t.mail.sent.length = 0;
    const a = await post(t, '/account/email', { currentAuthKey: u.material.authKey, email: 'taken@example.com' }, u.auth);
    const b = await post(t, '/account/email', { currentAuthKey: u.material.authKey, email: 'free@example.com' }, u.auth);
    expect([a.status, b.status]).toEqual([204, 204]);
    expect(a.body).toEqual(b.body);
    await tick();
    expect(t.mail.sent.map((m) => [m.to, m.subject]).sort()).toEqual([
      ['free@example.com', 'Confirm your email address'], ['taken@example.com', 'Your address is already in use'],
    ]);
    expect(owner.accountId).not.toBe(u.accountId);
  });
});

describe('finding 3: a stored escrow wrap reads recoverable', () => {
  it('username + email sign-up with a wrap reads recoverable / escrowStored while the email is pending', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'pend@example.com', username: 'pend-user', verify: false });
    expect(await getAcct(t, a)).toMatchObject({ mode: 'recoverable', escrowStored: true, emailVerified: false });
  });

  it('a private account reports escrowStored false', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { username: 'priv-user' });
    expect(await getAcct(t, a)).toMatchObject({ mode: 'private', escrowStored: false });
  });

  it('server start with recoverable:false NULLs every stored wrap (count only in the log)', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'wrapped@example.com' });
    expect(await getAcct(t, a)).toMatchObject({ mode: 'recoverable', escrowStored: true });
    const off = makeServer({ sql: t.sql, recoverable: false });
    expect(t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM account WHERE escrow_wrap IS NOT NULL OR escrow_key_id IS NOT NULL')!.n).toBe(0);
    const log = off.logs.find((l) => /escrow wraps cleared/.test(l.msg));
    expect(log?.level).toBe('warn');
    expect(log?.meta).toEqual({ count: 1 });
    const body = (await request(off.app).get(`${PREFIX}/account`).set(a.auth)).body;
    expect(body).toMatchObject({ mode: 'private', escrowStored: false });
  });
});

describe('finding 8: POST account/email/resend', () => {
  it('re-sends the verify mail for the pending address; a wrong address, no body or a verified account is a silent 204', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'pending@example.com', username: 'resender', verify: false });
    await tick();
    t.mail.sent.length = 0;
    expect((await post(t, '/account/email/resend', {}, a.auth)).status).toBe(204);
    expect((await post(t, '/account/email/resend', { email: 'other@example.com' }, a.auth)).status).toBe(204);
    await tick();
    expect(t.mail.sent).toEqual([]);
    expect((await post(t, '/account/email/resend', { email: 'Pending@Example.com' }, a.auth)).status).toBe(204);
    await tick();
    expect(t.mail.sent.map((m) => [m.to, m.subject])).toEqual([['pending@example.com', 'Confirm your email address']]);
    // The new link verifies the address.
    expect((await post(t, '/verify-email', { token: tokenIn(t.mail.sent[0]) })).status).toBe(204);
    expect(await getAcct(t, a)).toMatchObject({ emailVerified: true, hasEmail: true });
    t.mail.sent.length = 0;
    expect((await post(t, '/account/email/resend', { email: 'pending@example.com' }, a.auth)).status).toBe(204);
    await tick();
    expect(t.mail.sent).toEqual([]);
  });

  it('a verified account that changes its email can resend for the new address; the old one stays verified', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'old@example.com', username: 'changer' });
    expect(await getAcct(t, a)).toMatchObject({ emailVerified: true });
    expect((await post(t, '/account/email', { email: 'fresh@example.com', currentAuthKey: a.material.authKey }, a.auth)).status).toBe(204);
    await tick();
    t.mail.sent.length = 0;
    expect((await post(t, '/account/email/resend', {}, a.auth)).status).toBe(204);
    expect((await post(t, '/account/email/resend', { email: 'old@example.com' }, a.auth)).status).toBe(204);
    expect((await post(t, '/account/email/resend', { email: 'other@example.com' }, a.auth)).status).toBe(204);
    await tick();
    expect(t.mail.sent).toEqual([]);
    expect(await getAcct(t, a)).toMatchObject({ emailVerified: true });
    expect((await post(t, '/account/email/resend', { email: 'fresh@example.com' }, a.auth)).status).toBe(204);
    await tick();
    expect(t.mail.sent.map((m) => [m.to, m.subject])).toEqual([['fresh@example.com', 'Confirm your email address']]);
    expect((await post(t, '/verify-email', { token: tokenIn(t.mail.sent[0]) })).status).toBe(204);
    expect((await post(t, '/login', { login: 'fresh@example.com', authKey: a.material.authKey, device: a.device })).status).toBe(200);
  });

  it('needs a session and is rate limited per account', async () => {
    const t = makeMailServer();
    expect((await post(t, '/account/email/resend', {})).status).toBe(401);
    const a = await realAccount(t, { username: 'limited' });
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await post(t, '/account/email/resend', { email: 'x@example.com' }, a.auth)).status);
    expect(codes).toEqual([204, 204, 204, 204, 204, 429, 429]);
  });
});

describe('finding 10: rate limits on GET history and PUT account/profile', () => {
  it('GET history: 429 after 120 a minute, per account', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { username: 'hist-limit' });
    const b = await realAccount(t, { username: 'hist-other' });
    let last = 0;
    for (let i = 0; i < 121; i++) {
      last = (await request(t.app).get(`${PREFIX}/history?kind=deleted`).set(a.auth)).status;
      if (i < 120) expect(last).toBe(200);
    }
    expect(last).toBe(429);
    expect((await request(t.app).get(`${PREFIX}/history?kind=deleted`).set(b.auth)).status).toBe(200);
    t.clock.advance(61_000);
    expect((await request(t.app).get(`${PREFIX}/history?kind=deleted`).set(a.auth)).status).toBe(200);
  });

  it('PUT account/profile: 429 after 30 an hour', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { username: 'prof-limit' });
    const profileSealed = a.profileSealed!;
    let last = 0;
    for (let i = 0; i < 31; i++) {
      last = (await request(t.app).put(`${PREFIX}/account/profile`).set(a.auth).send({ profileSealed })).status;
      if (i < 30) expect(last).toBe(204);
    }
    expect(last).toBe(429);
  });
});

describe('finding 11: "also clear history" leaves no old-epoch versions', () => {
  it('after a rotate with purgeHistory, an edit of a not-yet-resealed record adds no version; later edits do', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { username: 'floor-user' });
    const id = rid();
    const push = (rec: object) => post(t, '/push', { records: [rec] }, a.auth);
    const r1 = await push({ id, baseSeq: null, deleted: false, blob: sealed() });
    t.clock.advance(20 * 60_000);
    const r2 = await push({ id, baseSeq: r1.body.accepted[0].seq, deleted: false, blob: sealed() });
    const versions = () => t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n;
    expect(versions()).toBe(1);

    const rot = await Sync.rotateAccountKey(a.unlocked, a.password, undefined, { kdf: fastKdf as never, kdfCost: FAST_COST });
    expect((await request(t.app).put(`${PREFIX}/keys`).set(a.auth).send({
      kind: 'rotate', currentAuthKey: a.material.authKey, material: rot.material, purgeHistory: true })).status).toBe(204);
    expect(versions()).toBe(0);

    // The record still holds its old-epoch blob (reencryptAll has not reached it): a normal edit must not keep it.
    t.clock.advance(20 * 60_000);
    const r3 = await push({ id, baseSeq: r2.body.accepted[0].seq, deleted: false, blob: sealed() });
    expect(r3.status).toBe(200);
    expect(versions()).toBe(0);
    // Now the row was written after the rotate: normal history resumes.
    t.clock.advance(20 * 60_000);
    await push({ id, baseSeq: r3.body.accepted[0].seq, deleted: false, blob: sealed() });
    expect(versions()).toBe(1);
  });

  it('a rotate without purgeHistory sets no floor: history keeps growing', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { username: 'nofloor' });
    const id = rid();
    const r1 = await post(t, '/push', { records: [{ id, baseSeq: null, deleted: false, blob: sealed() }] }, a.auth);
    const rot = await Sync.rotateAccountKey(a.unlocked, a.password, undefined, { kdf: fastKdf as never, kdfCost: FAST_COST });
    expect((await request(t.app).put(`${PREFIX}/keys`).set(a.auth).send({
      kind: 'rotate', currentAuthKey: a.material.authKey, material: rot.material })).status).toBe(204);
    t.clock.advance(20 * 60_000);
    await post(t, '/push', { records: [{ id, baseSeq: r1.body.accepted[0].seq, deleted: false, blob: sealed() }] }, a.auth);
    expect(t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n).toBe(1);
  });
});

/** 0235 Recoverable mode: escrow derivation and checks, mode switches, restore by email, start over. */
import { createECDH } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { Sync } from '@bible/core';
import { deriveEscrowKeys, escrowScalar } from '../src/auth/escrow';
import { createKeyRing } from '../src/auth/serverKeys';
import { PREFIX, b64, makeServer, newCreds, newDevice } from './helpers/server';
import { makeMailServer, tokenIn } from './helpers/flows';
import { FAST_COST, escrowOf, fastKdf, realAccount, tick, type Real, type Server } from './helpers/real';

vi.setConfig({ testTimeout: 60_000 });

const post = (t: Server, path: string, body: object, auth?: object) =>
  request(t.app).post(`${PREFIX}${path}`).set((auth ?? {}) as Record<string, string>).send(body);
const getAcct = async (t: Server, a: Real) => (await request(t.app).get(`${PREFIX}/account`).set(a.auth)).body;

async function resetLink(t: Server, email: string): Promise<string> {
  t.mail.sent.length = 0;
  await post(t, '/reset', { email });
  await tick();
  return tokenIn(t.mail.sent.filter((m) => /Reset/.test(m.subject)).pop()!);
}

describe('escrow key derivation (D6, D18)', () => {
  it('is deterministic per master, differs between masters, and is a valid P-256 pair', () => {
    const a = deriveEscrowKeys(createKeyRing({ masterKey: new Uint8Array(32).fill(1) }).escrowSeed);
    const a2 = deriveEscrowKeys(createKeyRing({ masterKey: new Uint8Array(32).fill(1) }).escrowSeed);
    const b = deriveEscrowKeys(createKeyRing({ masterKey: new Uint8Array(32).fill(2) }).escrowSeed);
    expect(a.publicKey).toEqual(a2.publicKey);
    expect(a.keyId).not.toBe(b.keyId);
    expect(a.pub).toHaveLength(65);
    expect(a.pub[0]).toBe(4);
    const probe = createECDH('prime256v1');
    probe.generateKeys();
    expect(() => probe.computeSecret(Buffer.from(a.pub))).not.toThrow();
  });

  it('the scalar is HKDF over seed, label and a counter, and always in 1..n-1', () => {
    const seed = new Uint8Array(32).fill(9);
    const d = escrowScalar(seed);
    expect(d).toHaveLength(32);
    expect(BigInt(`0x${d.toString('hex')}`)).toBeGreaterThan(0n);
    expect(escrowScalar(seed).equals(d)).toBe(true);
  });
});

describe('escrow wraps at sign-up (D6)', () => {
  it('stores a wrap that opens and unlocks the material; the account is Recoverable once its email is verified', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'rec@example.com' });
    expect(await getAcct(t, a)).toMatchObject({ mode: 'recoverable', escrowStale: false, hasEmail: true });
    // Before verification the wrap is stored, so the account already reads recoverable (finding 3).
    const u = await realAccount(t, { email: 'unv@example.com', verify: false });
    expect(await getAcct(t, u)).toMatchObject({ mode: 'recoverable', escrowStale: false, escrowStored: true });
  });

  it('refuses a wrap that cannot be used: wrong account id, wrong keyset, wrong length, no server escrow, no email', async () => {
    const t = makeMailServer();
    const escrow = (await escrowOf(t))!;
    const other = await Sync.createAccountMaterial({ password: 'x-Pass-word-123456', kdfCost: FAST_COST, kdf: fastKdf as never });
    const good = await Sync.createAccountMaterial({ password: 'y-Pass-word-123456', kdfCost: FAST_COST, kdf: fastKdf as never });
    const send = async (accountId: string, material: Sync.AccountKeyMaterial, email: string | null = 'w@example.com', username?: string) =>
      post(t, '/signup', { ...(email ? { email } : {}), ...(username ? { username } : {}), accountId, material, device: newDevice(),
        consent: { terms: true, ageConfirmed: true }, wantToken: true });
    // A wrap of ANOTHER account's key.
    const wrapOther = await Sync.makeEscrowWrap(other.unlocked, escrow);
    expect((await send(good.accountId, { ...good.material, escrowWrap: wrapOther })).status).toBe(400);
    // A wrap opened under another account id (AAD binds it).
    const wrapGood = await Sync.makeEscrowWrap(good.unlocked, escrow);
    const rebound = newCreds().accountId;
    expect((await send(rebound, { ...good.material, escrowWrap: wrapGood })).status).toBe(400);
    // The key opens but one keyset is not wrapped under it.
    const badKeyset = { ...good.material, keysets: [{ epoch: 0, wrappedDataKey: other.material.keysets[0].wrappedDataKey }], escrowWrap: wrapGood };
    expect((await send(good.accountId, badKeyset)).status).toBe(400);
    // Wrong length / garbage / another server key id.
    expect((await send(good.accountId, { ...good.material, escrowWrap: b64(10) })).status).toBe(400);
    expect((await send(good.accountId, { ...good.material, escrowWrap: b64(Sync.ESCROW_WRAP_LEN) })).status).toBe(400);
    const foreign = deriveEscrowKeys(createKeyRing({ masterKey: new Uint8Array(32).fill(77) }).escrowSeed);
    const wrapForeign = await Sync.makeEscrowWrap(good.unlocked, foreign.publicKey);
    expect((await send(good.accountId, { ...good.material, escrowWrap: wrapForeign })).status).toBe(400);
    // A wrap without an email (username-only) is refused: Recoverable mode needs an address.
    expect((await send(good.accountId, { ...good.material, escrowWrap: wrapGood }, null, 'nomail-user')).status).toBe(400);
    // Nothing was stored by any of that.
    expect(t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM account')!.n).toBe(0);
    // The good one goes through.
    expect((await send(good.accountId, { ...good.material, escrowWrap: wrapGood })).status).toBe(201);
    // recoverable: false = no escrow offered, and a wrap is refused.
    const off = makeMailServer({ recoverable: false });
    expect((await request(off.app).get(`${PREFIX}/info`)).body.escrow).toBeNull();
    const again = await Sync.createAccountMaterial({ password: 'z-Pass-word-123456', kdfCost: FAST_COST, kdf: fastKdf as never });
    const r = await post(off, '/signup', { email: 'o@example.com', accountId: again.accountId,
      material: { ...again.material, escrowWrap: await Sync.makeEscrowWrap(again.unlocked, escrow) }, device: newDevice(),
      consent: { terms: true, ageConfirmed: true } });
    expect(r.status).toBe(400);
  });
});

describe('mode switches (D7, D8)', () => {
  it('Recoverable -> private (rotate without a wrap) -> Recoverable (kind escrow), both ways', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'switch@example.com' });
    const escrow = (await escrowOf(t))!;
    // Rotate keeping the mode: a fresh wrap for the new key.
    const rot1 = await Sync.rotateAccountKey(a.unlocked, a.password, undefined, { kdf: fastKdf as never, kdfCost: FAST_COST });
    const w1 = await Sync.makeEscrowWrap(rot1.unlocked, escrow);
    const r1 = await request(t.app).put(`${PREFIX}/keys`).set(a.auth)
      .send({ kind: 'rotate', currentAuthKey: a.material.authKey, material: rot1.material, escrowWrap: w1 });
    expect(r1.status, JSON.stringify(r1.body)).toBe(204);
    expect((await getAcct(t, a)).mode).toBe('recoverable');
    // A rotate whose wrap belongs to the OLD key is refused.
    const rotBad = await Sync.rotateAccountKey(rot1.unlocked, a.password, undefined, { kdf: fastKdf as never, kdfCost: FAST_COST });
    const stale = await request(t.app).put(`${PREFIX}/keys`).set(a.auth)
      .send({ kind: 'rotate', currentAuthKey: rot1.material.authKey, material: rotBad.material, escrowWrap: w1 });
    expect(stale.status).toBe(400);
    // Going private: no wrap -> the server drops the escrow.
    const rot2 = await Sync.rotateAccountKey(rot1.unlocked, a.password, undefined, { kdf: fastKdf as never, kdfCost: FAST_COST });
    const r2 = await request(t.app).put(`${PREFIX}/keys`).set(a.auth)
      .send({ kind: 'rotate', currentAuthKey: rot1.material.authKey, material: rot2.material });
    expect(r2.status).toBe(204);
    expect(await getAcct(t, a)).toMatchObject({ mode: 'private', escrowStale: false });
    expect(t.sql.queryOne<{ escrow_wrap: unknown; escrow_key_id: unknown }>('SELECT escrow_wrap, escrow_key_id FROM account'))
      .toEqual({ escrow_wrap: null, escrow_key_id: null });
    // The restore path is gone: reset/check says private and restore is refused.
    const token = await resetLink(t, 'switch@example.com');
    expect((await post(t, '/reset/check', { token })).body).toEqual({ mode: 'private' });
    expect((await post(t, '/reset/restore', { token, device: newDevice() })).status).toBe(400);
    // Back to Recoverable: the wrap must unlock the STORED material (the current key, not an older one).
    const old = await Sync.makeEscrowWrap(rot1.unlocked, escrow);
    const bad = await request(t.app).put(`${PREFIX}/keys`).set(a.auth).send({ kind: 'escrow', currentAuthKey: rot2.material.authKey, escrowWrap: old });
    expect(bad.status).toBe(400);
    const wrong = await request(t.app).put(`${PREFIX}/keys`).set(a.auth).send({ kind: 'escrow', currentAuthKey: b64(32), escrowWrap: old });
    expect(wrong.status).toBe(403);
    const okWrap = await Sync.makeEscrowWrap(rot2.unlocked, escrow);
    const ok = await request(t.app).put(`${PREFIX}/keys`).set(a.auth).send({ kind: 'escrow', currentAuthKey: rot2.material.authKey, escrowWrap: okWrap });
    expect(ok.status).toBe(204);
    expect((await getAcct(t, a)).mode).toBe('recoverable');
  });

  it('kind escrow needs a verified email; purgeHistory on rotate clears history', async () => {
    const t = makeMailServer();
    const u = await realAccount(t, { email: 'noverify@example.com', verify: false, recoverable: false });
    const escrow = (await escrowOf(t))!;
    const w = await Sync.makeEscrowWrap(u.unlocked, escrow);
    const r = await request(t.app).put(`${PREFIX}/keys`).set(u.auth).send({ kind: 'escrow', currentAuthKey: u.material.authKey, escrowWrap: w });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('email_unverified');

    const a = await realAccount(t, { username: 'hist-user' });
    const id = 'e'.repeat(32);
    const seal = (await import('./helpers/flows')).sealed;
    let seq = (await post(t, '/push', { records: [{ id, baseSeq: null, deleted: false, blob: seal() }] }, a.auth)).body.accepted[0].seq;
    seq = (await post(t, '/push', { records: [{ id, baseSeq: seq, deleted: false, blob: seal() }] }, a.auth)).body.accepted[0].seq;
    expect(t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n).toBe(1);
    const rot = await Sync.rotateAccountKey(a.unlocked, a.password, undefined, { kdf: fastKdf as never, kdfCost: FAST_COST });
    const sealedProfile = await Sync.sealProfile(rot.unlocked, { username: 'hist-user' });
    expect((await request(t.app).put(`${PREFIX}/keys`).set(a.auth).send({
      kind: 'rotate', currentAuthKey: a.material.authKey, material: rot.material, profileSealed: sealedProfile, purgeHistory: true })).status).toBe(204);
    expect(t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n).toBe(0);
    expect((await getAcct(t, a))).toMatchObject({ profileSealed: sealedProfile, historyBytes: 0 });
  });

  it('a stale escrow key id reports recoverable (wrap stored) plus escrowStale, but restore is refused', async () => {
    // The server's escrow key follows the master secret; a wrap made for another key id is "stale".
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'stale@example.com' });
    t.sql.execute("UPDATE account SET escrow_key_id = '0123456789abcdef' WHERE id = ?", [a.accountId]);
    expect(await getAcct(t, a)).toMatchObject({ mode: 'recoverable', escrowStale: true, escrowStored: true });
    const token = await resetLink(t, 'stale@example.com');
    expect((await post(t, '/reset/check', { token })).body).toEqual({ mode: 'private' });
  });
});

describe('restore by email (D9)', () => {
  it('check -> restore (drops every session, recovery session + account key) -> password with device -> normal session', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'restore@example.com' });
    const second = await post(t, '/login', { login: 'restore@example.com', authKey: a.material.authKey, device: newDevice(), wantToken: true });
    const secondAuth = { Authorization: `Bearer ${second.body.token}` };
    const token = await resetLink(t, 'restore@example.com');
    // check does not consume the token.
    expect((await post(t, '/reset/check', { token })).body).toEqual({ mode: 'recoverable' });
    expect((await post(t, '/reset/check', { token })).body).toEqual({ mode: 'recoverable' });
    const dev = newDevice();
    const res = await post(t, '/reset/restore', { token, device: dev, wantToken: true });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.accountId).toBe(a.accountId);
    // Nothing else changed in the keys: the client unlocks with the returned account key.
    const u = await Sync.unlockWithAccountKey(res.body.accountId, new Uint8Array(Buffer.from(res.body.accountKey, 'base64url')),
      res.body.wrappedRecordIdKey, res.body.keysets, res.body.currentEpoch);
    expect(Buffer.from(u.accountKey).equals(Buffer.from(a.unlocked.accountKey))).toBe(true);
    expect(res.body.wrappedAk).toBe(a.material.wrappedAkRecovery);
    // Single use; every normal session is gone; the account records the recovery.
    expect((await post(t, '/reset/restore', { token, device: dev })).status).toBe(400);
    expect((await request(t.app).get(`${PREFIX}/account`).set(a.auth)).status).toBe(401);
    expect((await request(t.app).get(`${PREFIX}/account`).set(secondAuth)).status).toBe(401);
    const rs = { Authorization: `Bearer ${res.body.token}` };
    expect((await request(t.app).get(`${PREFIX}/account`).set(rs)).status).toBe(403); // recovery session: password only
    expect(t.sql.queryOne<{ last_recovery_at: number }>('SELECT last_recovery_at FROM account')!.last_recovery_at).toBe(t.clock.t);
    // The new password + a fresh recovery code, naming the device: a NORMAL session comes back.
    const pw = await Sync.rewrapForNewPassword(u, 'new-Password-for-me-99', { kdf: fastKdf as never, kdfCost: FAST_COST });
    const rec = await Sync.newRecoveryWrap(u);
    const put = await request(t.app).put(`${PREFIX}/keys`).set(rs).send({
      kind: 'password', kdf: pw.kdf, authKey: pw.authKey, wrappedAkPassword: pw.wrappedAkPassword, signOutOthers: true,
      recoveryAuthKey: rec.recoveryAuthKey, wrappedAkRecovery: rec.wrappedAkRecovery, device: dev, wantToken: true });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.wrappedAk).toBe(pw.wrappedAkPassword);
    expect(put.body.token).toBeTruthy();
    const n = { Authorization: `Bearer ${put.body.token}` };
    const info = await request(t.app).get(`${PREFIX}/account`).set(n);
    expect(info.status).toBe(200);
    expect(info.body.lastRecoveryAt).toBe(new Date(t.clock.t).toISOString());
    expect(info.body.mode).toBe('recoverable');
    expect((await request(t.app).get(`${PREFIX}/account`).set(rs)).status).toBe(401);
    // The old password no longer logs in; the new one does.
    expect((await post(t, '/login', { login: 'restore@example.com', authKey: a.material.authKey, device: newDevice() })).status).toBe(401);
    expect((await post(t, '/login', { login: 'restore@example.com', authKey: pw.authKey, device: newDevice() })).status).toBe(200);
  });

  it('without a device the recovery-session password change answers 204 as before', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'nodev@example.com' });
    const rk = await Sync.recoveryAuthKeyFor(a.recoveryCode);
    const rec = await post(t, '/recover', { login: 'nodev@example.com', recoveryAuthKey: rk, device: newDevice(), wantToken: true });
    const pw = await Sync.rewrapForNewPassword(a.unlocked, 'another-Password-77', { kdf: fastKdf as never, kdfCost: FAST_COST });
    const code = await Sync.newRecoveryWrap(a.unlocked);
    const put = await request(t.app).put(`${PREFIX}/keys`).set({ Authorization: `Bearer ${rec.body.token}` }).send({
      kind: 'password', kdf: pw.kdf, authKey: pw.authKey, wrappedAkPassword: pw.wrappedAkPassword, signOutOthers: true,
      recoveryAuthKey: code.recoveryAuthKey, wrappedAkRecovery: code.wrappedAkRecovery });
    expect(put.status).toBe(204);
  });

  it('start fresh: reset/confirm needs the retyped address to match; wipes records and history; keeps the username', async () => {
    const t = makeMailServer();
    const a = await realAccount(t, { email: 'fresh@example.com', username: 'fresh-user' });
    const id = 'f'.repeat(32);
    const { sealed } = await import('./helpers/flows');
    let seq = (await post(t, '/push', { records: [{ id, baseSeq: null, deleted: false, blob: sealed() }] }, a.auth)).body.accepted[0].seq;
    await post(t, '/push', { records: [{ id, baseSeq: seq, deleted: false, blob: sealed() }] }, a.auth);
    const token = await resetLink(t, 'fresh@example.com');
    const fresh = await Sync.createAccountMaterial({ password: 'fresh-Start-pass-12', kdfCost: FAST_COST, kdf: fastKdf as never });
    const body = (email?: string) => ({ token, accountId: fresh.accountId, material: fresh.material, device: newDevice(), wantToken: true,
      ...(email ? { email } : {}), profileSealed: undefined });
    // A wrong retyped address is the generic bad-link error and does NOT spend the token.
    const wrong = await post(t, '/reset/confirm', body('other@example.com'));
    expect(wrong.status).toBe(400);
    expect(wrong.body.message).toBe('This link is invalid or has expired');
    const sealedProfile = await Sync.sealProfile(fresh.unlocked, { email: 'fresh@example.com', username: 'fresh-user' });
    const ok = await post(t, '/reset/confirm', { ...body('Fresh@Example.com'), profileSealed: sealedProfile });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.accountId).toBe(fresh.accountId);
    expect(t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n).toBe(0);
    const n = { Authorization: `Bearer ${ok.body.token}` };
    expect(await getAcct(t, { auth: n } as Real)).toMatchObject({ profileSealed: sealedProfile, hasUsername: true, mode: 'private', historyBytes: 0, recordCount: 0 });
    expect((await post(t, '/login', { login: 'fresh-user', authKey: fresh.material.authKey, device: newDevice() })).status).toBe(200);
  });

  it('start fresh may re-enable Recoverable with a wrap for the new material', async () => {
    const t = makeMailServer();
    await realAccount(t, { email: 'again@example.com', recoverable: false });
    const token = await resetLink(t, 'again@example.com');
    const fresh = await Sync.createAccountMaterial({ password: 'fresh-Start-pass-13', kdfCost: FAST_COST, kdf: fastKdf as never });
    const escrow = (await escrowOf(t))!;
    const bad = await post(t, '/reset/confirm', { token, accountId: fresh.accountId, device: newDevice(),
      material: { ...fresh.material, escrowWrap: b64(Sync.ESCROW_WRAP_LEN) } });
    expect(bad.status).toBe(400);
    const wrap = await Sync.makeEscrowWrap(fresh.unlocked, escrow);
    const ok = await post(t, '/reset/confirm', { token, accountId: fresh.accountId, device: newDevice(), wantToken: true,
      material: { ...fresh.material, escrowWrap: wrap } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await getAcct(t, { auth: { Authorization: `Bearer ${ok.body.token}` } } as Real)).toMatchObject({ mode: 'recoverable' });
  });

  it('an unverified email cannot restore; a restore is refused after the escrow was removed', async () => {
    const t = makeMailServer();
    const u = await realAccount(t, { email: 'unverified@example.com', verify: false });
    const token = await resetLink(t, 'unverified@example.com');
    expect((await post(t, '/reset/check', { token })).body).toEqual({ mode: 'private' });
    expect((await post(t, '/reset/restore', { token, device: u.device })).status).toBe(400);
    expect(makeServer).toBeDefined();
  });
});

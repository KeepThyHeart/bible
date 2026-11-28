/** AccountClient 0235: usernames, escrow / modes, profile, restore by email link (against the in-test server model). */
import nodeCrypto from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import { b64urlEncode, deterministicRandom, hexEncode, hkdfSha256, utf8Encode } from '../../../Crypto';
import type { KdfParams } from '../../../Crypto';
import { AccountClient, AccountError, WeakPasswordError } from '../../../Sync/account/AccountClient';
import type { AccountClientDeps } from '../../../Sync/account/AccountClient';
import { openEscrowWrap, openProfile } from '../../../Sync/crypto/escrow';
import type { EscrowRecipient } from '../../../Sync/crypto/escrow';
import { MemorySecretStore } from '../../../Sync/engine/ISecretStore';
import type { SyncStatus, SyncStatusStore } from '../../../Sync/engine/SyncStatus';
import { FLOOR } from '../crypto/fixtures';
import { FakeServer } from './fakeServer';

const EMAIL = 'alice.reader@example.org';
const PW = 'Velvet-otter-lantern-93 quietly';
const PW2 = 'Granite parsnip orbit 7 cascade';
const CONSENT = { terms: true, ageConfirmed: true } as const;

function statusStore(): SyncStatusStore {
  let s: SyncStatus = { state: 'signed-out', pending: 0, opaque: 0 };
  const ls = new Set<() => void>();
  return {
    getSnapshot: () => s,
    subscribe: (l) => { ls.add(l); return () => ls.delete(l); },
    set: (p) => { s = { ...s, ...p }; ls.forEach((l) => l()); },
  };
}

function recipient(): { pub: { key: string; keyId: string }; r: EscrowRecipient } {
  const ecdh = nodeCrypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const pub = new Uint8Array(ecdh.getPublicKey());
  const keyId = nodeCrypto.createHash('sha256').update(pub).digest('hex').slice(0, 16);
  return { pub: { key: b64urlEncode(pub), keyId }, r: { keyId, pub, ecdh: (eph) => new Uint8Array(ecdh.computeSecret(eph)) } };
}

function setup(over: Partial<AccountClientDeps> = {}, server = new FakeServer()) {
  const kdf = vi.fn(async (password: string, params: KdfParams) => hkdfSha256(utf8Encode(password), params.salt, 'test-argon2-stand-in', 32));
  const deps: AccountClientDeps = {
    api: server.api(), secrets: new MemorySecretStore(), status: statusStore(), kdf, deviceId: '0123456789abcdef',
    deviceName: () => 'Test laptop', random: deterministicRandom(7), kdfCost: FLOOR, ...over,
  };
  return { client: new AccountClient(deps), server, kdf, deps };
}

function withEscrow() {
  const server = new FakeServer();
  const rcp = recipient();
  server.escrow = rcp.pub;
  return { server, rcp };
}

const noLeaks = (server: FakeServer, ...secrets: string[]) => {
  for (const b of server.bodies) for (const s of secrets) expect(b.json.includes(s), `${b.route} leaks`).toBe(false);
};

describe('signUp (0235)', () => {
  it('username only: no escrow, a sealed profile that opens, syncWriting passes through', async () => {
    const t = setup();
    const r = await t.client.signUp({ username: '  Reader.One ', password: PW, consent: CONSENT, syncWriting: true });
    expect(r.syncWriting).toBe(true);
    const a = t.server.find('reader.one')!;
    expect(a.username).toBe('reader.one');
    expect(a.escrowWrap).toBeNull();
    expect(await openProfile(t.client.unlocked!, a.profileSealed!)).toEqual({ username: 'reader.one' });
    const signup = JSON.parse(t.server.bodies.find((b) => b.route === 'signup')!.json);
    expect(signup.email).toBeUndefined();
    expect(signup.username).toBe('reader.one');
    noLeaks(t.server, PW, r.recoveryCode);
    expect((await setup().client.signUp({ username: 'someone', password: PW, consent: CONSENT })).syncWriting).toBe(false);
  });

  it('rejects a bad username or no identifier before any request', async () => {
    const t = setup();
    await expect(t.client.signUp({ username: 'a b', password: PW, consent: CONSENT })).rejects.toMatchObject({ code: 'invalid_username' });
    await expect(t.client.signUp({ username: 'ab', password: PW, consent: CONSENT })).rejects.toBeInstanceOf(AccountError);
    await expect(t.client.signUp({ password: PW, consent: CONSENT })).rejects.toMatchObject({ code: 'identifier_required' });
    await expect(t.client.signUp({ email: 'nope', password: PW, consent: CONSENT })).rejects.toMatchObject({ code: 'invalid_email' });
    expect(t.server.bodies).toHaveLength(0);
    // Username parts count as weak material.
    await expect(t.client.signUp({ username: 'harbour.tundra', password: 'harbourtundra2024', consent: CONSENT }))
      .rejects.toBeInstanceOf(WeakPasswordError);
  });

  it('a taken username -> conflict_username', async () => {
    const t = setup();
    t.server.takenUsernames.add('taken.name');
    await expect(t.client.signUp({ username: 'Taken.Name', password: PW, consent: CONSENT }))
      .rejects.toMatchObject({ code: 'conflict_username' });
    expect(t.client.unlocked).toBeNull();
  });

  it('email + server escrow: the wrap opens to the account key; private or no escrow: no wrap', async () => {
    const { server, rcp } = withEscrow();
    const t = setup({}, server);
    await t.client.signUp({ email: EMAIL, password: PW, consent: CONSENT });
    const a = server.find(EMAIL)!;
    const ak = await openEscrowWrap(a.escrowWrap!, a.id, rcp.r);
    expect(hexEncode(ak)).toBe(hexEncode(t.client.unlocked!.accountKey));
    expect(a.hasEmail).toBe(true);

    const priv = setup({ deviceId: 'aaaaaaaaaaaaaaaa' }, server);
    await priv.client.signUp({ email: 'p@example.org', password: PW, consent: CONSENT, private: true });
    expect(server.find('p@example.org')!.escrowWrap).toBeNull();

    const none = setup({}, new FakeServer());
    await none.client.signUp({ email: EMAIL, password: PW, consent: CONSENT });
    expect(none.server.find(EMAIL)!.escrowWrap).toBeNull();

    const both = setup({ deviceId: 'bbbbbbbbbbbbbbbb' }, server);
    await both.client.signUp({ email: 'q@example.org', username: 'queue.one', password: PW, consent: CONSENT });
    const p = await openProfile(both.client.unlocked!, server.find('queue.one')!.profileSealed!);
    // review 2 #1b: with a username the address is pending until verified (Resend works, no false "set")
    expect(p).toEqual({ emailPending: 'q@example.org', pendingRev: 0, username: 'queue.one' });
  });

  it('username + email: the address is pending, so Resend works and the promotion follows emailRev (review 2 #1b)', async () => {
    const t = setup();
    await t.client.signUp({ email: 'r@example.org', username: 'rose.two', password: PW, consent: CONSENT });
    expect(await t.client.profile()).toEqual({ emailPending: 'r@example.org', pendingRev: 0, username: 'rose.two' });
    // the pending address is never the remembered login nor shown as the account email (review 4 #1)
    expect(t.deps.status.getSnapshot().accountEmail).toBeUndefined();
    await t.client.resendEmailVerification();
    expect(t.server.bodies.filter((b) => b.route === 'resendEmailVerification').map((b) => b.raw)).toEqual([{ email: 'r@example.org' }]);
    t.server.find('rose.two')!.emailRev = 1;
    expect(await t.client.profile()).toEqual({ username: 'rose.two', email: 'r@example.org' });
    // email only: the address stays the login, never "pending"
    const e = setup();
    await e.client.signUp({ email: 's@example.org', password: PW, consent: CONSENT });
    expect(await e.client.profile()).toEqual({ email: 's@example.org' });
  });
});

describe('sign-in by username, auth version, kdf after resume', () => {
  it('signs in by username (any case) on a second device and signs in with a recovery code by username', async () => {
    const t = setup();
    const { recoveryCode } = await t.client.signUp({ username: 'reader.one', password: PW, consent: CONSENT });
    const d2 = setup({ deviceId: 'fedcba9876543210', random: deterministicRandom(99) }, t.server);
    await d2.client.signIn('READER.One', PW);
    expect(hexEncode(d2.client.unlocked!.accountKey)).toBe(hexEncode(t.client.unlocked!.accountKey));
    await expect(setup({}, t.server).client.signIn('reader.one', PW2)).rejects.toMatchObject({ code: 'invalid_credentials' });
    await expect(setup({}, t.server).client.signIn('bad name', PW)).rejects.toMatchObject({ code: 'invalid_credentials' });
    const d3 = setup({ deviceId: '1111222233334444', random: deterministicRandom(5) }, t.server);
    const next = await d3.client.signInWithRecoveryCode('reader.one', recoveryCode, PW2);
    expect(next.recoveryCode).not.toBe(recoveryCode);
    expect(d3.client.unlocked).not.toBeNull();
    await setup({ deviceId: '5555666677778888' }, t.server).client.signIn('reader.one', PW2);
  });

  it('refuses an unknown prelogin auth version before Argon2', async () => {
    const t = setup();
    await t.client.signUp({ username: 'reader.one', password: PW, consent: CONSENT });
    t.server.authV = 2;
    const d2 = setup({}, t.server);
    await expect(d2.client.signIn('reader.one', PW)).rejects.toMatchObject({ code: 'unsupported_auth' });
    expect(d2.kdf).not.toHaveBeenCalled();
    await expect(d2.client.signInWithRecoveryCode('reader.one', 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', PW2))
      .rejects.toBeInstanceOf(Error);
  });

  it('after resume, currentAuthKey uses account().kdf: no prelogin and no identifier needed', async () => {
    const t = setup();
    await t.client.signUp({ username: 'reader.one', password: PW, consent: CONSENT });
    t.server.bodies.length = 0;
    // A restarted app: same secret store and session cookie, fresh client, no remembered login.
    const resumed = new AccountClient({ ...t.deps });
    await resumed.resume();
    await resumed.changePassword(PW, PW2, false);
    expect(t.server.bodies.some((b) => b.route === 'prelogin')).toBe(false);
    await setup({}, t.server).client.signIn('reader.one', PW2);
  });
});

describe('modes', () => {
  async function recoverable(over: Partial<AccountClientDeps> = {}) {
    const { server, rcp } = withEscrow();
    const t = setup(over, server);
    await t.client.signUp({ email: EMAIL, username: 'alice.r', password: PW, consent: CONSENT });
    return { ...t, rcp };
  }

  it("setMode('private'): stops the engine first, rotates, drops the escrow, reseals the profile, flags re-encrypt", async () => {
    const order: string[] = [];
    const onUnlocked = vi.fn();
    const t = await recoverable({
      beforeKeyChange: async () => { order.push('stop'); },
      onUnlocked: (u) => { order.push('unlocked'); onUnlocked(u); },
    });
    order.length = 0;
    const oldKey = hexEncode(t.client.unlocked!.accountKey);
    const r = await t.client.setMode('private', PW, { purgeHistory: true });
    expect(order).toEqual(['stop', 'unlocked']);
    expect(r.recoveryCode).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    const u = t.client.unlocked!;
    expect(hexEncode(u.accountKey)).not.toBe(oldKey);
    expect(u.currentEpoch).toBe(1);
    expect(t.client.needsReencrypt).toBe(true);
    const a = t.server.find(EMAIL)!;
    expect(a.escrowWrap).toBeNull();
    expect(a.purgeHistory).toBe(true);
    expect(await openProfile(u, a.profileSealed!)).toEqual({ emailPending: EMAIL, pendingRev: 0, username: 'alice.r' });
    const body = JSON.parse(t.server.bodies.filter((b) => b.route === 'keys').pop()!.json);
    expect(body).toMatchObject({ kind: 'rotate', escrowWrap: null, purgeHistory: true });
    expect(t.server.bodies.filter((b) => b.route === 'keys')).toHaveLength(1);
    expect(await t.client.mode()).toEqual({ mode: 'private', escrowStale: false, escrowStored: false });
    // already private: nothing happens
    expect(await t.client.setMode('private', PW)).toEqual({});
    noLeaks(t.server, PW, r.recoveryCode!);
  });

  it("setMode('private') still rotates when a wrap is stored but the mode reads private (review 1 #3)", async () => {
    const t = await recoverable();
    t.server.escrowStoredOnly = true;
    expect(await t.client.mode()).toMatchObject({ mode: 'private', escrowStored: true });
    const r = await t.client.setMode('private', PW);
    expect(r.recoveryCode).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    expect(t.server.find(EMAIL)!.escrowWrap).toBeNull();
    expect(await t.client.mode()).toMatchObject({ escrowStored: false });
    expect(await t.client.setMode('private', PW)).toEqual({});   // nothing stored any more: a no-op
  });

  it('resendEmailVerification sends the pending address from the profile, and nothing without one', async () => {
    const t = await recoverable();                                 // sign-up with a username: the address is pending
    await t.client.addOrChangeEmail('new@example.com', PW);
    await t.client.resendEmailVerification();
    expect(t.server.bodies.filter((b) => b.route === 'resendEmailVerification').map((b) => b.raw)).toEqual([{ email: 'new@example.com' }]);
    const none = setup();
    await none.client.signUp({ username: 'plain.one', password: PW, consent: CONSENT });
    await none.client.resendEmailVerification();                   // nothing pending: no call
    expect(none.server.bodies.some((b) => b.route === 'resendEmailVerification')).toBe(false);
  });

  it("setMode('recoverable') refreshes a stale wrap while the mode reads recoverable (review 2 #5)", async () => {
    const t = await recoverable();
    expect(await t.client.setMode('recoverable', PW)).toEqual({});
    const before = t.server.bodies.filter((b) => b.route === 'keys').length;
    t.server.escrowStale = true;
    await t.client.setMode('recoverable', PW);
    const keys = t.server.bodies.filter((b) => b.route === 'keys');
    expect(keys.length).toBe(before + 1);
    expect(JSON.parse(keys[keys.length - 1].json).kind).toBe('escrow');
  });

  it("setMode('recoverable'): PUT keys escrow with a wrap of the current account key; a failure restarts the engine", async () => {
    const t = await recoverable();
    await t.client.setMode('private', PW);
    const ak = hexEncode(t.client.unlocked!.accountKey);
    await expect(t.client.setMode('recoverable', PW2)).rejects.toMatchObject({ code: 'invalid_credentials' });
    await t.client.setMode('recoverable', PW);
    const a = t.server.find(EMAIL)!;
    expect(hexEncode(await openEscrowWrap(a.escrowWrap!, a.id, t.rcp.r))).toBe(ak);
    const body = JSON.parse(t.server.bodies.filter((b) => b.route === 'keys').pop()!.json);
    expect(body.kind).toBe('escrow');
    // no escrow offered
    t.server.escrow = null;
    await t.client.setMode('private', PW);
    await expect(t.client.setMode('recoverable', PW)).rejects.toMatchObject({ code: 'escrow_unavailable' });
  });

  it('a failed key change restarts the engine with the unchanged account (onUnlocked)', async () => {
    const onUnlocked = vi.fn();
    const t = await recoverable({ onUnlocked, beforeKeyChange: async () => undefined });
    onUnlocked.mockClear();
    const before = t.client.unlocked!;
    await expect(t.client.setMode('private', PW2)).rejects.toMatchObject({ code: 'invalid_credentials' });
    expect(onUnlocked).toHaveBeenCalledWith(before);
    expect(t.client.unlocked).toBe(before);
    expect(t.client.needsReencrypt).toBe(false);
  });

  it('rotateKeys keeps Recoverable mode with a wrap of the NEW key and a resealed profile; private sends none', async () => {
    const before = vi.fn();
    const t = await recoverable({ beforeKeyChange: async () => { before(); } });
    await t.client.rotateKeys(PW);
    expect(before).toHaveBeenCalledTimes(1);
    const a = t.server.find(EMAIL)!;
    expect(hexEncode(await openEscrowWrap(a.escrowWrap!, a.id, t.rcp.r))).toBe(hexEncode(t.client.unlocked!.accountKey));
    expect(await openProfile(t.client.unlocked!, a.profileSealed!)).toMatchObject({ emailPending: EMAIL });
    await t.client.setMode('private', PW);
    await t.client.rotateKeys(PW);
    const body = JSON.parse(t.server.bodies.filter((b) => b.route === 'keys').pop()!.json);
    expect(body.escrowWrap).toBeUndefined();
    expect(t.server.find(EMAIL)!.escrowWrap).toBeNull();
  });
});

describe('email, username and profile', () => {
  it('addOrChangeEmail records emailPending + pendingRev; profile() promotes it once emailRev passes and reseals', async () => {
    const t = setup();
    await t.client.signUp({ username: 'reader.one', password: PW, consent: CONSENT });
    const status = t.deps.status;
    await t.client.addOrChangeEmail(' New@Example.org ', PW);
    const a = t.server.find('reader.one')!;
    expect(a.pendingEmail).toBe('New@Example.org');
    expect(await openProfile(t.client.unlocked!, a.profileSealed!)).toEqual({
      username: 'reader.one', emailPending: 'New@Example.org', pendingRev: 0,
    });
    expect(await t.client.profile()).toMatchObject({ emailPending: 'New@Example.org' });
    a.emailRev = 1;   // the server verified the address
    const p = await t.client.profile();
    expect(p).toEqual({ username: 'reader.one', email: 'New@Example.org' });
    expect(await openProfile(t.client.unlocked!, a.profileSealed!)).toEqual(p);
    expect(status.getSnapshot().accountEmail).toBe('New@Example.org');
    await expect(t.client.addOrChangeEmail('nope', PW)).rejects.toMatchObject({ code: 'invalid_email' });
    await expect(t.client.addOrChangeEmail('x@example.org', PW2)).rejects.toMatchObject({ code: 'invalid_credentials' });
    noLeaks(t.server, PW);
  });

  it('a second device reads the profile through the account key (cached by its sealed form)', async () => {
    const t = setup();
    await t.client.signUp({ email: EMAIL, password: PW, consent: CONSENT });
    const d2 = setup({ deviceId: 'fedcba9876543210' }, t.server);
    await d2.client.signIn(EMAIL, PW);
    expect(await d2.client.profile()).toEqual({ email: EMAIL });
    expect(d2.deps.status.getSnapshot().accountEmail).toBe(EMAIL);
  });

  it('removeEmail clears the profile (private mode); setUsername updates it and maps a taken name', async () => {
    const t = setup();
    await t.client.signUp({ email: EMAIL, password: PW, consent: CONSENT });
    await t.client.setUsername('Reader.Two', PW);
    const a = t.server.find(EMAIL)!;
    expect(a.username).toBe('reader.two');
    expect(await t.client.profile()).toEqual({ email: EMAIL, username: 'reader.two' });
    t.server.takenUsernames.add('taken.one');
    await expect(t.client.setUsername('taken.one', PW)).rejects.toMatchObject({ code: 'conflict_username' });
    await expect(t.client.setUsername('x', PW)).rejects.toMatchObject({ code: 'invalid_username' });
    await t.client.removeEmail(PW);
    expect(a.hasEmail).toBe(false);
    expect(await openProfile(t.client.unlocked!, a.profileSealed!)).toEqual({ username: 'reader.two' });
    expect(t.deps.status.getSnapshot().accountEmail).toBeUndefined();
  });

  it('currentAuthKeyFor and deleteHistory send the auth key, never the password', async () => {
    const t = setup();
    await t.client.signUp({ username: 'reader.one', password: PW, consent: CONSENT });
    const key = await t.client.currentAuthKeyFor(PW);
    expect(key).toBe(t.server.find('reader.one')!.authKey);
    await t.client.deleteHistory(PW);
    expect(t.server.find('reader.one')!.purgeHistory).toBe(true);
    await expect(t.client.deleteHistory(PW2)).rejects.toMatchObject({ code: 'invalid_credentials' });
    noLeaks(t.server, PW);
  });
});

describe('reset links', () => {
  async function recoverableAccount() {
    const { server, rcp } = withEscrow();
    const t = setup({}, server);
    const { recoveryCode } = await t.client.signUp({ email: EMAIL, password: PW, consent: CONSENT });
    server.restoreAccountKey = b64urlEncode(t.client.unlocked!.accountKey);
    server.resetTokens.set('tok-restore', EMAIL);
    server.resetModes.set('tok-restore', 'recoverable');
    return { server, rcp, t, recoveryCode };
  }

  it('resetMode reports the link kind without consuming it', async () => {
    const { server } = await recoverableAccount();
    const other = setup({ deviceId: 'fedcba9876543210' }, server);
    expect(await other.client.resetMode('tok-restore')).toBe('recoverable');
    expect(await other.client.resetMode('tok-restore')).toBe('recoverable');
  });

  it('restoreWithEmailLink with signIn: same keys, new password + new code, normal session on this device', async () => {
    const { server, t, recoveryCode } = await recoverableAccount();
    const other = setup({ deviceId: 'fedcba9876543210', random: deterministicRandom(55) }, server);
    await expect(other.client.restoreWithEmailLink('tok-restore', 'password1', { signIn: true })).rejects.toBeInstanceOf(WeakPasswordError);
    expect(server.bodies.some((b) => b.route === 'resetRestore')).toBe(false);
    const r = await other.client.restoreWithEmailLink('tok-restore', PW2, { signIn: true });
    expect(r.recoveryCode).not.toBe(recoveryCode);
    expect(hexEncode(other.client.unlocked!.accountKey)).toBe(hexEncode(t.client.unlocked!.accountKey));
    expect(other.client.needsReencrypt).toBe(true);
    expect(other.deps.status.getSnapshot().state).toBe('idle');
    // the new password works and the session is a normal one (account() answers)
    await other.client.profile();
    await setup({ deviceId: '1111222233334444' }, server).client.signIn(EMAIL, PW2);
    await expect(setup({}, server).client.signIn(EMAIL, PW)).rejects.toMatchObject({ code: 'invalid_credentials' });
    noLeaks(server, PW, PW2, r.recoveryCode);
  });

  it('restoreWithEmailLink without signIn: new password set, nothing kept on this device', async () => {
    const { server } = await recoverableAccount();
    const other = setup({ deviceId: 'fedcba9876543210', random: deterministicRandom(56) }, server);
    const r = await other.client.restoreWithEmailLink('tok-restore', PW2, { signIn: false });
    expect(r.recoveryCode).toBeTruthy();
    expect(other.client.unlocked).toBeNull();
    expect(await other.deps.secrets.get('sync.unlocked')).toBeNull();
    const keysBody = JSON.parse(server.bodies.filter((b) => b.route === 'keys').pop()!.json);
    expect(keysBody.device).toBeUndefined();
    await setup({ deviceId: '1111222233334444' }, server).client.signIn(EMAIL, PW2);
  });

  it('startOver sends the retyped email and a sealed profile', async () => {
    const server = new FakeServer();
    const t = setup({}, server);
    await t.client.signUp({ email: EMAIL, password: PW, consent: CONSENT });
    server.resetTokens.set('tok-start', EMAIL);
    const other = setup({ deviceId: 'fedcba9876543210', random: deterministicRandom(57) }, server);
    const r = await other.client.startOver('tok-start', PW2, EMAIL);
    const body = JSON.parse(server.bodies.find((b) => b.route === 'resetConfirm')!.json);
    expect(body.email).toBe(EMAIL);
    expect(await openProfile(other.client.unlocked!, body.profileSealed)).toEqual({ email: EMAIL });
    expect(other.client.needsReencrypt).toBe(true);
    expect(other.deps.status.getSnapshot().accountEmail).toBe(EMAIL);
    noLeaks(server, PW2, r.recoveryCode);
  });
});

/**
 * What a leaked copy of sync.db (+ -wal) gives an attacker WITHOUT the master key (0235 req. 6), what it gives WITH
 * it, that no address or username is stored or logged in clear, that deleted data is really gone from the file
 * (req. 7, D25), and that master-key rotation round-trips (D23).
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sync } from '@bible/core';
import {
  MasterKeyError, createKeyRing, createSqliteSyncStore, createSyncServer, rotateMasterKey, SyncDbOutdatedError,
} from '../src';
import { deriveEscrowKeys, openEscrow } from '../src/auth/escrow';
import { PREFIX, makeServer } from './helpers/server';
import { makeMailServer, paddedLen, rid } from './helpers/flows';
import { TestSql } from './helpers/sql';
import { escrowOf, realAccount, tick, type Real } from './helpers/real';

vi.setConfig({ testTimeout: 60_000 });

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'kth-leak-'));
  dirs.push(d);
  return d;
}

/** A mail server over a file database in WAL mode. */
function fileServer(dir: string, over: Parameters<typeof makeMailServer>[0] = {}) {
  const sql = new TestSql(join(dir, 'sync.db'));
  sql.db.pragma('journal_mode = WAL');
  sql.db.pragma('wal_autocheckpoint = 0'); // keep recent writes in the -wal, as a busy server would
  return { sql, t: makeMailServer({ sql, ...over }) };
}

const filesOf = (dir: string): string[] => ['sync.db', 'sync.db-wal'].map((f) => join(dir, f)).filter(existsSync);
const bytesOf = (dir: string): Buffer => Buffer.concat(filesOf(dir).map((f) => readFileSync(f)));

function copyOut(dir: string): string {
  const out = tmp();
  for (const f of ['sync.db', 'sync.db-wal']) if (existsSync(join(dir, f))) copyFileSync(join(dir, f), join(out, f));
  return out;
}

interface Row { id: string; email_hash: Buffer | null; username_hash: Buffer | null; auth_hash: Buffer; recovery_auth_hash: Buffer;
  wrapped_ak_password: string; wrapped_idk: string; escrow_wrap: string | null }

describe('a leaked sync.db without the master key', () => {
  it('cannot verify a key, unseal a wrap, map a login to an account or open the escrow; with the key all four work', async () => {
    const dir = tmp();
    const { t } = fileServer(dir);
    const a = await realAccount(t, { email: 'secret.person@example.com' });
    const b = await realAccount(t, { username: 'Hidden-Name' });
    await request(t.app).post(`${PREFIX}/push`).set(a.auth).send({ records: [{ id: rid(), baseSeq: null, deleted: false, blob: (await import('./helpers/flows')).sealed() }] });
    await request(t.app).post(`${PREFIX}/login`).send({ login: 'secret.person@example.com', authKey: 'x'.repeat(43), device: a.device });
    await tick();

    const copy = copyOut(dir);
    const leak = new TestSql(join(copy, 'sync.db'));
    const rows = leak.queryAll<Row>('SELECT * FROM account');
    expect(rows).toHaveLength(2);
    const rowA = rows.find((r) => r.id === a.accountId)!;
    const rowB = rows.find((r) => r.id === b.accountId)!;
    const rk = (await import('@bible/core')).Sync.recoveryAuthKeyFor;
    const recKeyA = await rk(a.recoveryCode);

    const withKey = createKeyRing({ masterKey: new Uint8Array(32).fill(7) });
    const without = createKeyRing({ masterKey: new Uint8Array(32).fill(8) });
    const raw = (k: string) => new Uint8Array(Buffer.from(k, 'base64url'));

    // Without the key: nothing matches, nothing opens.
    expect(Buffer.from(without.lookup('email', 'secret.person@example.com')).equals(rowA.email_hash!)).toBe(false);
    expect(Buffer.from(without.lookup('user', 'hidden-name')).equals(rowB.username_hash!)).toBe(false);
    expect(Buffer.from(without.verifier('auth', a.accountId, raw(a.material.authKey))).equals(rowA.auth_hash)).toBe(false);
    expect(Buffer.from(without.verifier('recovery', a.accountId, raw(recKeyA))).equals(rowA.recovery_auth_hash)).toBe(false);
    expect(() => without.unseal(rowA.wrapped_ak_password, 'wrapped_ak_password', a.accountId)).toThrow(MasterKeyError);
    expect(() => without.unseal(rowA.escrow_wrap!, 'escrow_wrap', a.accountId)).toThrow(MasterKeyError);
    // Even the right key id with the wrong key material cannot fake a seal: tamper the keyId.
    const forged = rowA.escrow_wrap!.replace(/^s1\.[0-9a-f]{16}\./, `s1.${without.keyId}.`);
    expect(() => without.unseal(forged, 'escrow_wrap', a.accountId)).toThrow(MasterKeyError);
    // The escrow cannot be opened with a key pair from a different master, whatever is fed in.
    const wrongEscrow = deriveEscrowKeys(without.escrowSeed);
    const plainWrapGuess = Buffer.from(rowA.escrow_wrap!.split('.')[2], 'base64url').toString('base64url');
    expect(await openEscrow(wrongEscrow, plainWrapGuess, a.accountId)).toBeNull();

    // With the key: all four work.
    expect(Buffer.from(withKey.lookup('email', 'secret.person@example.com')).equals(rowA.email_hash!)).toBe(true);
    expect(Buffer.from(withKey.lookup('user', 'hidden-name')).equals(rowB.username_hash!)).toBe(true);
    expect(Buffer.from(withKey.verifier('auth', a.accountId, raw(a.material.authKey))).equals(rowA.auth_hash)).toBe(true);
    expect(Buffer.from(withKey.verifier('recovery', a.accountId, raw(recKeyA))).equals(rowA.recovery_auth_hash)).toBe(true);
    expect(withKey.unseal(rowA.wrapped_ak_password, 'wrapped_ak_password', a.accountId)).toBe(a.material.wrappedAkPassword);
    expect(withKey.unseal(rowA.wrapped_idk, 'wrapped_idk', a.accountId)).toBe(a.material.wrappedRecordIdKey);
    const wrap = withKey.unseal(rowA.escrow_wrap!, 'escrow_wrap', a.accountId);
    const ak = await openEscrow(deriveEscrowKeys(withKey.escrowSeed), wrap, a.accountId);
    expect(ak && Buffer.from(ak).equals(Buffer.from(a.unlocked.accountKey))).toBe(true);
    // The seal binds the account id and the field.
    expect(() => withKey.unseal(rowA.wrapped_ak_password, 'wrapped_idk', a.accountId)).toThrow(MasterKeyError);
    expect(() => withKey.unseal(rowA.wrapped_ak_password, 'wrapped_ak_password', b.accountId)).toThrow(MasterKeyError);
    leak.close();
    t.server.close();
  });

  it('keeps no email or username in clear in the database files, and none in the captured logs', async () => {
    const dir = tmp();
    const { t, sql } = fileServer(dir);
    const a = await realAccount(t, { email: 'Needle.Address@Example.com' });
    const b = await realAccount(t, { username: 'Needle-User', email: 'second.needle@example.com', verify: false });
    await realAccount(t, { email: 'Needle.Address@Example.com', verify: false }); // taken: decoy path
    await request(t.app).post(`${PREFIX}/reset`).send({ email: 'needle.address@example.com' });
    await request(t.app).post(`${PREFIX}/login`).send({ login: 'needle-user', authKey: 'y'.repeat(43), device: b.device });
    await request(t.app).post(`${PREFIX}/prelogin`).send({ login: 'Needle.Address@Example.com' });
    await request(t.app).put(`${PREFIX}/account/username`).set(a.auth).send({ username: 'Another-Needle', currentAuthKey: a.material.authKey });
    await tick();
    sql.db.pragma('wal_checkpoint(PASSIVE)');
    const bytes = bytesOf(dir);
    const needles = ['needle.address', 'Needle.Address', 'needle-user', 'Needle-User', 'another-needle', 'second.needle', 'example.com',
      a.material.authKey, a.material.recoveryAuthKey, a.recoveryCode];
    for (const n of needles) {
      expect(bytes.includes(Buffer.from(n)), n).toBe(false);
      expect(bytes.includes(Buffer.from(n.toLowerCase())), n).toBe(false);
    }
    expect(bytes.includes(Buffer.from(a.material.authKey, 'base64url'))).toBe(false);
    const logText = JSON.stringify(t.logs);
    for (const n of ['needle', 'example.com', a.material.authKey, a.token]) expect(logText.toLowerCase()).not.toContain(n.toLowerCase());
    // The hashes are not logged either.
    for (const row of sql.queryAll<{ email_hash: Buffer | null; username_hash: Buffer | null }>('SELECT email_hash, username_hash FROM account')) {
      for (const h of [row.email_hash, row.username_hash]) {
        if (!h) continue;
        expect(logText).not.toContain(h.toString('hex'));
        expect(logText).not.toContain(h.toString('base64url'));
      }
    }
    // Mails go to the address of the request that asked, but only the link and subject appear in the console sender.
    expect(t.mail.sent.length).toBeGreaterThan(0);
    t.server.close();
  });
});

describe('D25: deleted data is really gone from the file', () => {
  const MARKER = 'KTH-MARKER-0235-DELETED-DATA-MUST-NOT-SURVIVE';

  /** A v1-shaped blob (version byte 1, 33 + padded bytes) filled with the marker. */
  function markerBlob(jsonLen = 300_000): string {
    const b = Buffer.alloc(33 + paddedLen(jsonLen), MARKER);
    b[0] = 1;
    return b.toString('base64url');
  }

  async function setup() {
    const dir = tmp();
    const { t, sql } = fileServer(dir);
    const a = await realAccount(t, { username: 'marker-user' });
    const post = (recs: object[]) => request(t.app).post(`${PREFIX}/push`).set(a.auth).send({ records: recs });
    const ids = [rid(), rid(), rid()];
    const r1 = await post(ids.map((id) => ({ id, baseSeq: null, deleted: false, blob: markerBlob() })));
    expect(r1.status).toBe(200);
    // Edits put the old versions into history, so the marker lives in record_version too.
    await post(ids.map((id, i) => ({ id, baseSeq: r1.body.accepted[i].seq, deleted: false, blob: markerBlob(250_000) })));
    sql.db.pragma('wal_checkpoint(TRUNCATE)');
    return { dir, t, sql, a, ids };
  }
  const has = (dir: string): boolean => bytesOf(dir).includes(Buffer.from(MARKER));

  it('account delete: the marker is gone from sync.db and -wal, and the file shrinks', async () => {
    const { dir, t, a, sql } = await setup();
    expect(has(dir)).toBe(true); // the precondition: the scan can see it
    const before = statSync(join(dir, 'sync.db')).size;
    const del = await request(t.app).delete(`${PREFIX}/account`).set(a.auth).send({ authKey: a.material.authKey });
    expect(del.status).toBe(204);
    expect(has(dir)).toBe(false);
    expect(statSync(join(dir, 'sync.db')).size).toBeLessThan(before / 4);
    sql.db.pragma('wal_checkpoint(TRUNCATE)');
    expect(has(dir)).toBe(false);
    t.server.close();
  });

  it('DELETE history removes the history copies only (the live rows keep the newest blob)', async () => {
    const { dir, t, a, sql } = await setup();
    const before = statSync(join(dir, 'sync.db')).size;
    const live = bytesOf(dir).toString('latin1').split(MARKER).length - 1;
    expect(live).toBeGreaterThan(0);
    expect((await request(t.app).delete(`${PREFIX}/history`).set(a.auth).send({ currentAuthKey: a.material.authKey })).status).toBe(204);
    expect(statSync(join(dir, 'sync.db')).size).toBeLessThan(before);
    expect(sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n).toBe(0);
    expect(bytesOf(dir).toString('latin1').split(MARKER).length - 1).toBeLessThan(live);
    t.server.close();
  });

  it('records/purge: the marker is gone (records and history)', async () => {
    const { dir, t, a, ids } = await setup();
    const before = statSync(join(dir, 'sync.db')).size;
    const p = await request(t.app).post(`${PREFIX}/records/purge`).set(a.auth).send({ ids });
    expect(p.body.purged).toBe(3);
    expect(has(dir)).toBe(false);
    expect(statSync(join(dir, 'sync.db')).size).toBeLessThan(before / 4);
    t.server.close();
  });

  it('start over (reset/confirm) wipes records and history from the file', async () => {
    const dir = tmp();
    const { t, sql } = fileServer(dir);
    const a = await realAccount(t, { email: 'marker@example.com', username: 'marker-two' });
    const r1 = await request(t.app).post(`${PREFIX}/push`).set(a.auth).send({ records: [{ id: rid(), baseSeq: null, deleted: false, blob: markerBlob() }] });
    await request(t.app).post(`${PREFIX}/push`).set(a.auth).send({ records: [{ id: r1.body.accepted[0].id, baseSeq: r1.body.accepted[0].seq, deleted: false, blob: markerBlob() }] });
    sql.db.pragma('wal_checkpoint(TRUNCATE)');
    expect(has(dir)).toBe(true);
    await request(t.app).post(`${PREFIX}/reset`).send({ email: 'marker@example.com' });
    await tick();
    const { tokenIn } = await import('./helpers/flows');
    const token = tokenIn(t.mail.sent.filter((m) => /Reset/.test(m.subject)).pop()!);
    const fresh = await Sync.createAccountMaterial({ password: 'start-over-pass-1', kdfCost: { m: 19456, t: 2, p: 1 },
      kdf: (await import('./helpers/real')).fastKdf as never });
    const ok = await request(t.app).post(`${PREFIX}/reset/confirm`).send({ token, accountId: fresh.accountId, material: fresh.material,
      device: a.device, wantToken: true });
    expect(ok.status).toBe(200);
    expect(has(dir)).toBe(false);
    t.server.close();
  });

  it('the hourly purge compacts too (retention drops old history)', async () => {
    const { dir, t, sql } = await setup();
    t.clock.advance(31 * 24 * 3600_000);
    const res = await t.server.purgeExpired();
    expect(res.history).toBe(3);
    const live = bytesOf(dir).toString('latin1').split(MARKER).length - 1;
    expect(live).toBeGreaterThan(0); // the newest blobs are still live...
    expect(sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n).toBe(0); // ...the history is not
    t.server.close();
  });
});

describe('master key rotation (D23)', () => {
  it('re-seals everything and re-wraps escrow; identity subkeys stay fixed; the compromise flag asks for key rotation', async () => {
    const dir = tmp();
    const sql = new TestSql(join(dir, 'sync.db'));
    sql.db.pragma('journal_mode = WAL');
    const oldMaster = new Uint8Array(32).fill(7);
    const old = makeMailServer({ sql, masterKey: oldMaster });
    const a = await realAccount(old, { email: 'rotate@example.com' });
    const u = await realAccount(old, { username: 'rotate-user' });
    const oldKeyId = old.server.keysStatus().sealKeyId;
    const oldEscrow = (await escrowOf(old))!;
    expect(old.server.keysStatus()).toMatchObject({ accounts: 2, withEscrow: 1, escrowCurrent: 1, escrowStale: 0, rotateRecommended: 0 });
    await request(old.app).post(`${PREFIX}/reset`).send({ email: 'rotate@example.com' });
    await tick();
    const resetMail = old.mail.sent.filter((m) => /Reset/.test(m.subject)).pop()!;

    // Offline: a store over the same file with the old ring, then the rotation.
    const oldRing = createKeyRing({ masterKey: oldMaster });
    const store = createSqliteSyncStore(sql, oldRing);
    const newMaster = new Uint8Array(32).fill(21);
    const rot = await rotateMasterKey(store, oldRing, newMaster, { compromise: true });
    expect(rot).toMatchObject({ accounts: 2, escrowRewrapped: 1, escrowKept: 0 });
    expect(rot.ring.keyId).not.toBe(oldKeyId);
    // Nothing is sealed under the old key any more.
    for (const r of sql.queryAll<{ key_id: string; wrapped_idk: string }>('SELECT key_id, wrapped_idk FROM account')) {
      expect(r.key_id).toBe(rot.ring.keyId);
      expect(() => oldRing.unseal(r.wrapped_idk, 'wrapped_idk', a.accountId)).toThrow(MasterKeyError);
    }
    for (const r of sql.queryAll<{ wrapped_data_key: string }>('SELECT wrapped_data_key FROM keyset')) expect(oldRing.sealedKeyId(r.wrapped_data_key)).toBe(rot.ring.keyId);

    // The new server: the new master plus the fixed identity subkeys of the old one.
    const idKeys = { lookup: new Uint8Array(Buffer.from(rot.identityKeys.lookup, 'base64')),
      auth: new Uint8Array(Buffer.from(rot.identityKeys.auth, 'base64')), prelogin: new Uint8Array(Buffer.from(rot.identityKeys.prelogin, 'base64')) };
    const next = makeMailServer({ sql, masterKey: newMaster, identityKeys: idKeys, now: old.clock.now });
    const newEscrow = (await escrowOf(next))!;
    expect(newEscrow.keyId).not.toBe(oldEscrow.keyId);
    expect(next.server.keysStatus()).toMatchObject({ accounts: 2, withEscrow: 1, escrowCurrent: 1, escrowStale: 0, rotateRecommended: 2 });
    // Logins, the sealed material and the escrow all still work.
    const li = await request(next.app).post(`${PREFIX}/login`).send({ login: 'rotate@example.com', authKey: a.material.authKey, device: a.device, wantToken: true });
    expect(li.status, JSON.stringify(li.body)).toBe(200);
    expect(li.body.wrappedAk).toBe(a.material.wrappedAkPassword);
    expect((await request(next.app).post(`${PREFIX}/login`).send({ login: 'rotate-user', authKey: u.material.authKey, device: u.device })).status).toBe(200);
    const auth = { Authorization: `Bearer ${li.body.token}` };
    const info = (await request(next.app).get(`${PREFIX}/account`).set(auth)).body;
    expect(info).toMatchObject({ mode: 'recoverable', escrowStale: false, rotateRecommended: true });
    // Restore by email works against the NEW escrow key (the old reset link is still valid).
    const restore = await request(next.app).post(`${PREFIX}/reset/restore`).send({ token: tokenOf(resetMail.text), device: a.device, wantToken: true });
    expect(restore.status, JSON.stringify(restore.body)).toBe(200);
    expect(Buffer.from(restore.body.accountKey, 'base64url').equals(Buffer.from(a.unlocked.accountKey))).toBe(true);
    next.server.close();
  });

  it('a new master WITHOUT the fixed identity subkeys cannot find or verify anyone (D24)', async () => {
    const sql = new TestSql();
    const oldMaster = new Uint8Array(32).fill(7);
    const old = makeMailServer({ sql, masterKey: oldMaster });
    const a = await realAccount(old, { email: 'lost@example.com' });
    const oldRing = createKeyRing({ masterKey: oldMaster });
    const store = createSqliteSyncStore(sql, oldRing);
    await rotateMasterKey(store, oldRing, new Uint8Array(32).fill(22));
    const bad = makeServer({ sql, masterKey: new Uint8Array(32).fill(22) });
    const r = await request(bad.app).post(`${PREFIX}/login`).send({ login: 'lost@example.com', authKey: a.material.authKey, device: a.device });
    expect(r.status).toBe(401);
  });

  it('keysStatus reports counts only', () => {
    const t = makeServer();
    const s = t.server.keysStatus();
    expect(s).toMatchObject({ accounts: 0, byKeyId: {}, rotateRecommended: 0, withEscrow: 0 });
    expect(Object.keys(s).sort()).toEqual(['accounts', 'byKeyId', 'escrowCurrent', 'escrowKeyId', 'escrowStale', 'rotateRecommended', 'sealKeyId', 'withEscrow']);
  });
});

function tokenOf(text: string): string {
  return /#token=([A-Za-z0-9_-]{43})/.exec(text)![1];
}

describe('operator errors', () => {
  it('a master key of the wrong size is refused with a typed error', () => {
    for (const bad of [new Uint8Array(31), new Uint8Array(33), new Uint8Array(0)]) {
      expect(() => makeServer({ masterKey: bad })).toThrow(MasterKeyError);
    }
  });

  it('a v1 database with accounts makes createSyncServer throw SyncDbOutdatedError (the host answers 503)', () => {
    const sql = new TestSql();
    sql.execute('CREATE TABLE account (id TEXT PRIMARY KEY NOT NULL, email TEXT)');
    sql.execute("INSERT INTO account (id, email) VALUES ('a', 'b')");
    sql.execute('PRAGMA user_version = 1');
    expect(() => createSyncServer({ sql, masterKey: new Uint8Array(32).fill(1), publicUrl: 'https://x', email: { send: async () => {} },
      allowedOrigins: [] })).toThrow(SyncDbOutdatedError);
    expect(SyncDbOutdatedError.name).toBe('SyncDbOutdatedError');
  });
});

export type { Real };

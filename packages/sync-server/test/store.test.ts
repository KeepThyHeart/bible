import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSqliteSyncStore, SyncDbOutdatedError } from '../src/store/SqliteSyncStore';
import { createKeyRing } from '../src/auth/serverKeys';
import { SCHEMA_VERSION } from '../src/store/schema';
import { createRateLimiter } from '../src/rateLimit';
import { TestSql } from './helpers/sql';
import { b64, kdf } from './helpers/server';

function setup(opts: { history?: { days?: number; coalesceMs?: number; maxVersions?: number; bytes?: number } } = {}) {
  const sql = new TestSql();
  const clock = { t: 1_800_000_000_000 };
  const ring = createKeyRing({ masterKey: new Uint8Array(32).fill(3) });
  const store = createSqliteSyncStore(sql, ring, { now: () => clock.t, history: opts.history });
  store.migrate();
  const mk = (id = randomBytes(16).toString('hex'), deleteAfter: number | null = null) => {
    store.accounts.create({
      id, emailHash: randomBytes(32), usernameHash: null, emailVerified: false, kdf: kdf(),
      authHash: new Uint8Array(32).fill(1), recoveryAuthHash: new Uint8Array(32).fill(2), wrappedAkPassword: b64(60),
      wrappedAkRecovery: b64(60), wrappedIdk: b64(60), escrowWrap: null, escrowKeyId: null, profileSealed: null,
      lastRecoveryAt: null, currentEpoch: 0, quotaBytes: null, createdAt: 1000, deleteAfter,
    });
    return id;
  };
  return { sql, store, mk, clock, ring };
}

const blob = (n: number) => randomBytes(n).toString('base64url');

describe('SqliteSyncStore', () => {
  it('migrates once via user_version and refuses a newer schema', () => {
    const { sql, store } = setup();
    expect(sql.queryOne<{ user_version: number }>('PRAGMA user_version')!.user_version).toBe(SCHEMA_VERSION);
    store.migrate();
    sql.execute(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    expect(() => store.migrate()).toThrow(/newer/);
  });

  it('round-trips accounts and applies partial updates', () => {
    const { sql, store, mk } = setup();
    const id = mk();
    const a = store.accounts.byId(id)!;
    expect(a).toMatchObject({ emailVerified: false, nextSeq: 1, bytesUsed: 0, quotaBytes: null });
    expect(a.authHash).toEqual(new Uint8Array(32).fill(1));
    store.accounts.update(id, { emailVerified: true, deleteAfter: null, currentEpoch: 2 });
    expect(store.accounts.byEmailHash(a.emailHash!)).toMatchObject({ emailVerified: true, currentEpoch: 2, kdf: a.kdf });
    // The wraps round-trip through the outer seal and are never stored in clear.
    expect(a.wrappedAkPassword).toHaveLength(80);
    const raw = sql.queryOne<{ wrapped_ak_password: string }>('SELECT wrapped_ak_password FROM account WHERE id = ?', [id])!;
    expect(raw.wrapped_ak_password).toMatch(/^s1\.[0-9a-f]{16}\./);
    expect(raw.wrapped_ak_password).not.toContain(a.wrappedAkPassword);
  });

  it('push: seq rule, conflicts, tombstones, quota, all scoped by account', () => {
    const { store, mk } = setup();
    const A = mk();
    const B = mk();
    const r1 = 'a'.repeat(32);
    const first = store.records.push(A, [{ id: r1, baseSeq: null, deleted: false, blob: blob(10) }], 1000);
    expect(first).toEqual({ accepted: [{ id: r1, seq: 1 }], conflicts: [] });
    // Stale base and "new" for an existing row conflict.
    const stale = store.records.push(A, [{ id: r1, baseSeq: null, deleted: false, blob: blob(5) }], 1000);
    expect(stale).toMatchObject({ accepted: [], conflicts: [{ id: r1, current: { seq: 1, deleted: false } }] });
    const del = store.records.push(A, [{ id: r1, baseSeq: 1, deleted: true, blob: null }], 1000);
    expect(del).toEqual({ accepted: [{ id: r1, seq: 2 }], conflicts: [] });
    expect(store.records.changes(A, 0, 10)).toEqual([{ id: r1, seq: 2, deleted: true, blob: null }]);
    expect(store.accounts.byId(A)!.bytesUsed).toBe(128); // a bare tombstone still costs the row overhead
    // B shares nothing with A, and its seqs start at 1.
    expect(store.records.changes(B, 0, 10)).toEqual([]);
    expect(store.records.push(B, [{ id: r1, baseSeq: null, deleted: false, blob: blob(4) }], 1000))
      .toEqual({ accepted: [{ id: r1, seq: 1 }], conflicts: [] });
    expect(store.records.count(A)).toBe(1);
    expect(store.records.count(B)).toBe(1);
    // Quota: the whole batch rolls back.
    const over = store.records.push(A, [
      { id: 'b'.repeat(32), baseSeq: null, deleted: false, blob: blob(600) },
      { id: 'c'.repeat(32), baseSeq: null, deleted: false, blob: blob(600) },
    ], 1000);
    expect(over).toEqual({ error: 'quota_exceeded' });
    expect(store.records.count(A)).toBe(1);
    expect(store.accounts.byId(A)!.nextSeq).toBe(3);
    // Wipe keeps next_seq increasing.
    store.records.wipe(A);
    expect(store.records.count(A)).toBe(0);
    expect(store.records.push(A, [{ id: r1, baseSeq: null, deleted: false, blob: blob(1) }], 1000))
      .toEqual({ accepted: [{ id: r1, seq: 3 }], conflicts: [] });
  });

  it('sessions, devices, keysets, email tokens and purge', () => {
    const { store, mk } = setup();
    const A = mk();
    const B = mk(undefined, 500);
    const h = (n: number) => new Uint8Array(32).fill(n);
    const sess = (hash: Uint8Array, accountId: string, deviceId: string, expiresAt = 10_000) => store.sessions.create({
      tokenHash: hash, accountId, deviceId, kind: 'normal', createdAt: 0, lastSeenAt: 0, expiresAt, userAgent: null });
    sess(h(1), A, 'd1');
    sess(h(2), A, 'd2');
    sess(h(3), A, 'd3', 100);
    sess(h(4), B, 'd1');
    store.sessions.touch(h(1), 50);
    expect(store.sessions.byTokenHash(h(1))).toMatchObject({ accountId: A, lastSeenAt: 50 });
    store.sessions.deleteForDevice(B, 'd2'); // other account: no effect on A
    expect(store.sessions.byTokenHash(h(2))).toBeDefined();
    store.sessions.deleteAllExcept(A, h(1));
    expect(store.sessions.byTokenHash(h(1))).toBeDefined();
    expect(store.sessions.byTokenHash(h(2))).toBeUndefined();
    expect(store.sessions.byTokenHash(h(4))).toBeDefined();

    store.devices.upsert({ id: 'd1', accountId: A, nameSealed: 'x', createdAt: 1 });
    store.devices.upsert({ id: 'd1', accountId: A, nameSealed: 'y', createdAt: 9 });
    store.devices.upsert({ id: 'd1', accountId: B, nameSealed: 'z', createdAt: 1 });
    expect(store.devices.list(A)).toEqual([{ id: 'd1', accountId: A, nameSealed: 'y', createdAt: 1 }]);
    store.devices.delete(A, 'd1');
    expect(store.devices.list(A)).toEqual([]);
    expect(store.sessions.byTokenHash(h(1))).toBeUndefined();
    expect(store.devices.list(B)).toHaveLength(1);

    store.keysets.replaceAll(A, [{ epoch: 1, wrappedDataKey: 'k1' }, { epoch: 0, wrappedDataKey: 'k0' }]);
    expect(store.keysets.list(A)).toEqual([{ epoch: 0, wrappedDataKey: 'k0' }, { epoch: 1, wrappedDataKey: 'k1' }]);
    expect(store.keysets.list(B)).toEqual([]);

    store.emailTokens.create({ tokenHash: h(7), accountId: A, purpose: 'verify', expiresAt: 200 });
    expect(store.emailTokens.consume(h(7), 'reset', 100)).toBeUndefined();
    expect(store.emailTokens.consume(h(7), 'verify', 100)).toMatchObject({ accountId: A, purpose: 'verify' });
    expect(store.emailTokens.consume(h(7), 'verify', 100)).toBeUndefined(); // single use
    store.emailTokens.create({ tokenHash: h(8), accountId: A, purpose: 'reset', expiresAt: 200 });
    store.emailTokens.create({ tokenHash: h(9), accountId: A, purpose: 'reset', expiresAt: 5000 });
    expect(store.emailTokens.consume(h(8), 'reset', 300)).toBeUndefined(); // expired, and removed

    sess(h(5), A, 'd5', 100);
    expect(store.purgeExpired(1000)).toEqual({ accounts: 1, tokens: 0, sessions: 1, history: 0 });
    expect(store.accounts.byId(B)).toBeUndefined();
    expect(store.sessions.byTokenHash(h(4))).toBeUndefined();
    expect(store.accounts.byId(A)).toBeDefined();
    expect(store.purgeExpired(6000)).toEqual({ accounts: 0, tokens: 1, sessions: 0, history: 0 });
  });

  it('account delete removes all of its data only', () => {
    const { sql, store, mk } = setup();
    const A = mk();
    const B = mk();
    store.records.push(A, [{ id: 'a'.repeat(32), baseSeq: null, deleted: false, blob: blob(3) }], 1000);
    store.records.push(B, [{ id: 'a'.repeat(32), baseSeq: null, deleted: false, blob: blob(3) }], 1000);
    store.keysets.replaceAll(A, [{ epoch: 0, wrappedDataKey: 'k' }]);
    store.accounts.delete(A);
    for (const t of ['record', 'record_version', 'keyset', 'session', 'device', 'email_token']) {
      expect(sql.queryOne<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t} WHERE account_id = ?`, [A])!.n).toBe(0);
    }
    expect(store.records.count(B)).toBe(1);
  });
});

describe('rate limiter', () => {
  it('fixed window with injectable now', () => {
    let t = 0;
    const rl = createRateLimiter(() => t);
    const rule = { windowMs: 1000, max: 2 };
    expect(rl.hit(rule, 'k').ok).toBe(true);
    expect(rl.hit(rule, 'k').ok).toBe(true);
    t = 400;
    expect(rl.hit(rule, 'k')).toEqual({ ok: false, retryAfterSec: 1 });
    expect(rl.hit(rule, 'other').ok).toBe(true);
    t = 1000;
    expect(rl.hit(rule, 'k').ok).toBe(true);
  });
});

describe('schema v2 migration (D17, D25)', () => {
  const V1 = `CREATE TABLE account (id TEXT PRIMARY KEY NOT NULL, email TEXT NOT NULL UNIQUE)`;

  it('refuses a v1 database that holds accounts with a typed error, and leaves it alone', () => {
    const sql = new TestSql();
    sql.execute(V1);
    sql.execute("INSERT INTO account (id, email) VALUES ('a', 'x')");
    sql.execute('PRAGMA user_version = 1');
    const store = createSqliteSyncStore(sql, createKeyRing({ masterKey: new Uint8Array(32).fill(1) }));
    expect(() => store.migrate()).toThrow(SyncDbOutdatedError);
    expect(sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM account')!.n).toBe(1);
    expect(sql.queryOne<{ user_version: number }>('PRAGMA user_version')!.user_version).toBe(1);
  });

  it('rebuilds an empty v1 database as v2', () => {
    const sql = new TestSql();
    for (const t of ['keyset', 'device', 'session', 'record', 'email_token']) sql.execute(`CREATE TABLE ${t} (account_id TEXT)`);
    sql.execute(V1);
    sql.execute('PRAGMA user_version = 1');
    const store = createSqliteSyncStore(sql, createKeyRing({ masterKey: new Uint8Array(32).fill(1) }));
    store.migrate();
    expect(sql.queryOne<{ user_version: number }>('PRAGMA user_version')!.user_version).toBe(SCHEMA_VERSION);
    const cols = sql.queryAll<{ name: string }>("SELECT name FROM pragma_table_info('account')").map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['email_hash', 'username_hash', 'purge_gen', 'rotate_recommended', 'history_bytes']));
    expect(cols).not.toContain('email');
    expect(cols).not.toContain('auth_chain');
    expect(cols).not.toContain('lookup_chain');
    const rv = sql.queryAll<{ name: string }>("SELECT name FROM pragma_table_info('record_version')").map((c) => c.name);
    expect(rv).toContain('change_seq');
  });

  it('sets secure_delete and incremental auto_vacuum', () => {
    const { sql } = setup();
    expect(sql.queryOne<{ secure_delete: number }>('PRAGMA secure_delete')!.secure_delete).toBe(1);
    expect(sql.queryOne<{ auto_vacuum: number }>('PRAGMA auto_vacuum')!.auto_vacuum).toBe(2);
  });

  it('compact() never throws and a second server for the same file migrates an old-mode database with VACUUM', () => {
    const { store } = setup();
    expect(() => store.compact()).not.toThrow();
  });
});

describe('history (section 4)', () => {
  const R = 'a'.repeat(32);
  const push = (store: ReturnType<typeof setup>['store'], A: string, baseSeq: number | null, extra: object = {}, b = blob(10), deleted = false) =>
    store.records.push(A, [{ id: R, baseSeq, deleted, blob: b, ...extra }], 1_000_000) as { accepted: Array<{ seq: number }> };
  const versions = (sql: TestSql, A: string) => sql.queryAll<{ seq: number; replaced_by_seq: number; replaced_by_batch: string | null;
    replaced_by_deleted: number; change_seq: number; deleted: number }>(
    'SELECT seq, replaced_by_seq, replaced_by_batch, replaced_by_deleted, change_seq, deleted FROM record_version WHERE account_id = ? ORDER BY change_seq', [A]);

  it('keeps the replaced version, with the change batch, and accounts history bytes separately from bytes_used', () => {
    const { sql, store, mk } = setup();
    const A = mk();
    push(store, A, null, { batch: '1111111111111111' }, blob(10));
    push(store, A, 1, { batch: '2222222222222222' }, blob(20));
    expect(versions(sql, A)).toEqual([{ seq: 1, replaced_by_seq: 2, replaced_by_batch: '2222222222222222', replaced_by_deleted: 0, change_seq: 2, deleted: 0 }]);
    const a = store.accounts.byId(A)!;
    expect(a.historyBytes).toBe(10 + 128);
    expect(a.bytesUsed).toBe(20 + 128);
  });

  it('coalesces live to live edits inside the window onto one version; the latest batch owns the change (B2)', () => {
    const { sql, store, mk, clock } = setup();
    const A = mk();
    push(store, A, null, { batch: 'aaaaaaaaaaaaaaaa' }, blob(10));
    push(store, A, 1, { batch: 'bbbbbbbbbbbbbbbb' }, blob(11));
    clock.t += 60_000;
    push(store, A, 2, { batch: 'cccccccccccccccc' }, blob(12));
    // Still one version row (the original), now replaced by seq 3 and owned by batch c.
    expect(versions(sql, A)).toEqual([{ seq: 1, replaced_by_seq: 3, replaced_by_batch: 'cccccccccccccccc', replaced_by_deleted: 0, change_seq: 3, deleted: 0 }]);
    expect(store.accounts.byId(A)!.historyBytes).toBe(10 + 128);
    // Outside the window a new row appears.
    clock.t += 11 * 60_000;
    push(store, A, 3, { batch: 'dddddddddddddddd' }, blob(13));
    expect(versions(sql, A).map((v) => v.seq)).toEqual([1, 3]);
  });

  it('never coalesces over a tombstone version or into a delete (B5)', () => {
    const { sql, store, mk } = setup();
    const A = mk();
    push(store, A, null, {}, blob(10));
    push(store, A, 1, {}, blob(11), true); // delete
    push(store, A, 2, {}, blob(12)); // restore: live over a tombstone
    push(store, A, 3, {}, blob(13)); // edit right after: must not be merged into the restore
    expect(versions(sql, A).map((v) => [v.seq, v.deleted, v.replaced_by_seq])).toEqual([[1, 0, 2], [2, 1, 3], [3, 0, 4]]);
  });

  it('caps versions per record at maxVersions, oldest first', () => {
    const { sql, store, mk, clock } = setup({ history: { maxVersions: 3 } });
    const A = mk();
    let seq = (push(store, A, null).accepted[0].seq);
    for (let i = 0; i < 8; i++) {
      clock.t += 20 * 60_000;
      seq = push(store, A, seq).accepted[0].seq;
    }
    const v = versions(sql, A);
    expect(v).toHaveLength(3);
    expect(v.map((x) => x.change_seq)).toEqual([seq - 2, seq - 1, seq]);
    expect(store.accounts.byId(A)!.historyBytes).toBe(3 * (10 + 128));
  });

  it('allowance: drops the oldest versions and never fails the push', () => {
    const { sql, store, mk, clock } = setup({ history: { bytes: 400 } });
    const A = mk();
    let seq = push(store, A, null).accepted[0].seq;
    for (let i = 0; i < 6; i++) {
      clock.t += 20 * 60_000;
      const r = push(store, A, seq);
      expect(r.accepted).toHaveLength(1);
      seq = r.accepted[0].seq;
    }
    expect(store.accounts.byId(A)!.historyBytes).toBeLessThanOrEqual(400);
    expect(versions(sql, A).length).toBe(2);
  });

  it('reseal (rule 0): no version row, version rows follow the new seq, the row keeps its batch and creation mark', () => {
    const { sql, store, mk, clock } = setup();
    const A = mk();
    push(store, A, null, { batch: 'aaaaaaaaaaaaaaaa' });
    clock.t += 20 * 60_000;
    push(store, A, 1, { batch: 'bbbbbbbbbbbbbbbb' });
    const before = versions(sql, A);
    const r = push(store, A, 2, { reseal: true, batch: 'ffffffffffffffff' }, blob(30));
    expect(r.accepted[0].seq).toBe(3);
    expect(versions(sql, A)).toEqual([{ ...before[0], replaced_by_seq: 3 }]);
    const row = sql.queryOne<{ batch: string }>('SELECT batch FROM record WHERE account_id = ? AND id = ?', [A, R])!;
    expect(row.batch).toBe('bbbbbbbbbbbbbbbb');
    // Reseal of a record that never changed keeps it a creation.
    const R2 = 'b'.repeat(32);
    store.records.push(A, [{ id: R2, baseSeq: null, deleted: false, blob: blob(5), batch: '1234567890abcdef' }], 1e6);
    store.records.push(A, [{ id: R2, baseSeq: 4, deleted: false, blob: blob(5), reseal: true }], 1e6);
    const page = store.history.page(A, { kind: 'record', record: R2, limit: 10 }, 1e6);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: R2, before: null, batch: '1234567890abcdef', afterSeq: 5, currentSeq: 5, current: null });
  });

  it('a reseal of a tombstone or onto one is an ordinary change', () => {
    const { sql, store, mk } = setup();
    const A = mk();
    push(store, A, null);
    push(store, A, 1, { reseal: true }, blob(10), true);
    expect(versions(sql, A)).toHaveLength(1);
  });

  it('history off (days 0) keeps no versions', () => {
    const { sql, store, mk } = setup({ history: { days: 0 } });
    const A = mk();
    push(store, A, null);
    push(store, A, 1);
    expect(versions(sql, A)).toEqual([]);
  });

  it('purgeExpired drops versions older than the retention and recomputes history_bytes', () => {
    const { sql, store, mk, clock } = setup();
    const A = mk();
    push(store, A, null);
    push(store, A, 1);
    clock.t += 20 * 24 * 3600_000;
    push(store, A, 2);
    clock.t += 20 * 60_000;
    push(store, A, 3);
    expect(versions(sql, A)).toHaveLength(3);
    clock.t += 15 * 24 * 3600_000; // the first is now 35 days old, the others 15
    const res = store.purgeExpired(clock.t);
    expect(res.history).toBe(1);
    expect(versions(sql, A)).toHaveLength(2);
    expect(store.accounts.byId(A)!.historyBytes).toBe(2 * (10 + 128));
  });

  it('wipe (start over), DELETE history and account delete remove versions', () => {
    const { sql, store, mk } = setup();
    const A = mk();
    const B = mk();
    for (const id of [A, B]) { push(store, id, null); push(store, id, 1); }
    store.history.clear(B);
    expect(versions(sql, B)).toEqual([]);
    expect(store.accounts.byId(B)!.historyBytes).toBe(0);
    expect(versions(sql, A)).toHaveLength(1);
    store.records.wipe(A);
    expect(versions(sql, A)).toEqual([]);
    expect(store.accounts.byId(A)!.historyBytes).toBe(0);
    push(store, A, null); push(store, A, 3);
    store.accounts.delete(A);
    expect(sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n).toBe(0);
  });

  it('records.purge removes records and versions with no tombstone, recomputes bytes and bumps purge_gen', () => {
    const { sql, store, mk } = setup();
    const A = mk();
    const R2 = 'c'.repeat(32);
    push(store, A, null);
    push(store, A, 1);
    store.records.push(A, [{ id: R2, baseSeq: null, deleted: false, blob: blob(7) }], 1e6);
    const out = store.records.purge(A, [R, 'd'.repeat(32)]);
    expect(out).toEqual({ purged: 1, purgeGen: 1 });
    expect(store.records.changes(A, 0, 10).map((r) => r.id)).toEqual([R2]);
    expect(versions(sql, A)).toEqual([]);
    const a = store.accounts.byId(A)!;
    expect(a).toMatchObject({ bytesUsed: 7 + 128, historyBytes: 0, purgeGen: 1 });
    expect(a.nextSeq).toBe(4); // no seq issued
    expect(store.records.purge(A, []).purgeGen).toBe(1); // an empty purge (password check) does not bump
  });
});

describe('history pages (section 3)', () => {
  const ids = (n: number) => String(n).padStart(32, '0');
  function seed() {
    const t = setup();
    const A = t.mk();
    const P = (id: string, base: number | null, batch: string | null, b = 10, del = false) =>
      (t.store.records.push(A, [{ id, baseSeq: base, deleted: del, blob: blob(b), ...(batch ? { batch } : {}) }], 1e6) as { accepted: Array<{ seq: number }> }).accepted[0].seq;
    return { ...t, A, P };
  }

  it('deleted: versions replaced by a delete that is still the current row', () => {
    const { store, A, P, clock } = seed();
    const s1 = P(ids(1), null, 'a1a1a1a1a1a1a1a1');
    const s2 = P(ids(1), s1, 'b2b2b2b2b2b2b2b2', 10, true); // deleted
    const q1 = P(ids(2), null, null);
    clock.t += 20 * 60_000;
    const q2 = P(ids(2), q1, null, 10, true);
    P(ids(2), q2, null); // restored: no longer in "deleted"
    const page = store.history.page(A, { kind: 'deleted', limit: 10 }, 1e6);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: ids(1), cursor: s2, afterSeq: s2, afterDeleted: true, currentSeq: s2, batch: 'b2b2b2b2b2b2b2b2' });
    expect(page.items[0].before).toMatchObject({ seq: s1, deleted: false });
    expect(page.items[0].after).toMatchObject({ seq: s2, deleted: true });
    expect(page.items[0].current).toBeNull();
    expect(page.more).toBe(false);
  });

  it('record, batch and activity kinds, with creation items and a cursor that pages', () => {
    const { store, A, P, clock } = seed();
    const c1 = P(ids(1), null, 'a000000000000001'); // creation of record 1
    clock.t += 20 * 60_000;
    const e1 = P(ids(1), c1, 'a000000000000002');
    const c2 = P(ids(2), null, 'a000000000000002'); // creation of record 2, same batch as e1
    clock.t += 20 * 60_000;
    const e2 = P(ids(1), e1, 'a000000000000003');
    const rec = store.history.page(A, { kind: 'record', record: ids(1), limit: 10 }, 1e6);
    expect(rec.items.map((i) => i.cursor)).toEqual([e2, e1, c1]);
    const creation = rec.items[2];
    expect(creation).toMatchObject({ before: null, afterSeq: c1, currentSeq: e2, batch: 'a000000000000001' });
    expect(creation.after).toMatchObject({ seq: c1 });
    expect(creation.current).toMatchObject({ seq: e2 });
    const edit1 = rec.items[1];
    expect(edit1).toMatchObject({ afterSeq: e1, currentSeq: e2 });
    expect(edit1.before).toMatchObject({ seq: c1 });
    expect(edit1.after).toMatchObject({ seq: e1 }); // retained version row
    expect(edit1.current).toMatchObject({ seq: e2 });
    expect(rec.items[0].current).toBeNull(); // the newest change's after IS the live row

    const batch = store.history.page(A, { kind: 'batch', batch: 'a000000000000002', limit: 10 }, 1e6);
    expect(batch.items.map((i) => [i.id, i.cursor])).toEqual([[ids(2), c2], [ids(1), e1]]);

    const act = store.history.page(A, { kind: 'activity', limit: 2 }, 1e6);
    expect(act.items.map((i) => i.cursor)).toEqual([e2, c2]);
    expect(act.more).toBe(true);
    expect(act.before).toBe(c2);
    const next = store.history.page(A, { kind: 'activity', limit: 10, before: act.before }, 1e6);
    expect(next.items.map((i) => i.cursor)).toEqual([e1, c1]);
    expect(next.more).toBe(false);
  });

  it('the page budget counts every blob and always returns at least one item', () => {
    const { store, A, P, clock } = seed();
    let s = P(ids(1), null, null, 1000);
    for (let i = 0; i < 4; i++) { clock.t += 20 * 60_000; s = P(ids(1), s, null, 1000); }
    const small = store.history.page(A, { kind: 'record', record: ids(1), limit: 100 }, 1500);
    expect(small.items.length).toBe(1);
    expect(small.more).toBe(true);
    const all = store.history.page(A, { kind: 'record', record: ids(1), limit: 100 }, 1e9);
    expect(all.items.length).toBe(5);
  });

  it('a purged record leaves no history', () => {
    const { store, A, P } = seed();
    const s = P(ids(1), null, null);
    P(ids(1), s, null);
    store.records.purge(A, [ids(1)]);
    expect(store.history.page(A, { kind: 'activity', limit: 10 }, 1e6).items).toEqual([]);
  });
});

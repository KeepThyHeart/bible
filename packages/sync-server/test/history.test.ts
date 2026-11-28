/** 0235 routes: push batch/reseal validation, GET/DELETE history, POST records/purge, purgeGen, export history. */
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { Sync } from '@bible/core';
import { PREFIX, b64 } from './helpers/server';
import { account, makeMailServer, rid, sealed } from './helpers/flows';

vi.setConfig({ testTimeout: 60_000 });

const push = (t: ReturnType<typeof makeMailServer>, a: { auth: object }, recs: object[]) =>
  request(t.app).post(`${PREFIX}/push`).set(a.auth as Record<string, string>).send({ records: recs });
const hist = (t: ReturnType<typeof makeMailServer>, a: { auth: object }, q: string) =>
  request(t.app).get(`${PREFIX}/history?${q}`).set(a.auth as Record<string, string>);

describe('push: batch and reseal', () => {
  it('validates the batch tag (16 hex) and reseal (true only)', async () => {
    const t = makeMailServer();
    const a = await account(t);
    for (const batch of ['xyz', 'ABCDEF0123456789', '0123456789abcde', 7]) {
      const r = await push(t, a, [{ id: rid(), baseSeq: null, deleted: false, blob: sealed(), batch }]);
      expect(r.status, String(batch)).toBe(400);
    }
    expect((await push(t, a, [{ id: rid(), baseSeq: null, deleted: false, blob: sealed(), reseal: false }])).status).toBe(400);
    expect((await push(t, a, [{ id: rid(), baseSeq: null, deleted: false, blob: sealed(), batch: Sync.SYSTEM_BATCH }])).status).toBe(200);
    expect((await push(t, a, [{ id: rid(), baseSeq: null, deleted: false, blob: sealed(), batch: '0123456789abcdef', reseal: true }])).status).toBe(200);
  });
});

describe('GET history', () => {
  it('serves deleted / record / activity / batch with the wire shape, and a cursor', async () => {
    const t = makeMailServer();
    const a = await account(t);
    const [x, y] = [rid(), rid()];
    const b1 = 'a1a1a1a1a1a1a1a1';
    const b2 = 'b2b2b2b2b2b2b2b2';
    const r1 = await push(t, a, [{ id: x, baseSeq: null, deleted: false, blob: sealed(), batch: b1 }, { id: y, baseSeq: null, deleted: false, blob: sealed(), batch: b1 }]);
    const sx = r1.body.accepted[0].seq as number;
    t.clock.advance(20 * 60_000);
    const r2 = await push(t, a, [{ id: x, baseSeq: sx, deleted: true, blob: sealed(), batch: b2 }]);
    const d = await hist(t, a, 'kind=deleted');
    expect(d.status).toBe(200);
    expect(d.body.more).toBe(false);
    expect(d.body.items).toHaveLength(1);
    expect(d.body.items[0]).toMatchObject({ id: x, cursor: r2.body.accepted[0].seq, at: t.clock.t, batch: b2, afterSeq: r2.body.accepted[0].seq,
      afterDeleted: true, currentSeq: r2.body.accepted[0].seq, current: null });
    expect(d.body.items[0].before).toMatchObject({ seq: sx, deleted: false });
    expect(typeof d.body.items[0].before.blob).toBe('string');
    const rec = await hist(t, a, `kind=record&record=${x}`);
    expect(rec.body.items.map((i: { cursor: number }) => i.cursor)).toEqual([r2.body.accepted[0].seq, sx]);
    const bt = await hist(t, a, `kind=batch&batch=${b1}`);
    expect(bt.body.items.map((i: { id: string }) => i.id).sort()).toEqual([x, y].sort());
    const act = await hist(t, a, 'kind=activity&limit=2');
    expect(act.body).toMatchObject({ more: true });
    expect(act.body.before).toBe(act.body.items[1].cursor);
    const rest = await hist(t, a, `kind=activity&before=${act.body.before}`);
    expect(rest.body.more).toBe(false);
    // Another account sees none of it.
    const other = await account(t);
    expect((await hist(t, other, 'kind=activity')).body.items).toEqual([]);
  });

  it('rejects bad queries and unauthenticated calls', async () => {
    const t = makeMailServer();
    const a = await account(t);
    for (const q of ['', 'kind=nope', 'kind=record', 'kind=record&record=zz', 'kind=batch', 'kind=batch&batch=abc',
      'kind=activity&before=-1', 'kind=activity&limit=0', 'kind=activity&before=abc']) {
      expect((await hist(t, a, q)).status, q).toBe(400);
    }
    expect((await request(t.app).get(`${PREFIX}/history?kind=activity`)).status).toBe(401);
  });

  it('refuses recovery sessions', async () => {
    const t = makeMailServer();
    const a = await account(t);
    const rec = await request(t.app).post(`${PREFIX}/recover`).send({ login: a.c.email, recoveryAuthKey: a.c.material.recoveryAuthKey,
      device: a.c.device, wantToken: true });
    expect(rec.status).toBe(200);
    expect((await hist(t, { auth: { Authorization: `Bearer ${rec.body.token}` } }, 'kind=activity')).status).toBe(403);
  });
});

describe('DELETE history', () => {
  it('needs the current key; clears versions and history bytes', async () => {
    const t = makeMailServer();
    const a = await account(t);
    const x = rid();
    const s = (await push(t, a, [{ id: x, baseSeq: null, deleted: false, blob: sealed() }])).body.accepted[0].seq;
    await push(t, a, [{ id: x, baseSeq: s, deleted: false, blob: sealed() }]);
    expect((await request(t.app).get(`${PREFIX}/account`).set(a.auth)).body.historyBytes).toBeGreaterThan(0);
    expect((await request(t.app).delete(`${PREFIX}/history`).set(a.auth).send({ currentAuthKey: b64(32) })).status).toBe(403);
    expect((await request(t.app).delete(`${PREFIX}/history`).set(a.auth).send({})).status).toBe(403);
    expect((await request(t.app).delete(`${PREFIX}/history`).set(a.auth).send({ currentAuthKey: a.c.material.authKey })).status).toBe(204);
    expect((await request(t.app).get(`${PREFIX}/account`).set(a.auth)).body.historyBytes).toBe(0);
    expect(t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n).toBe(0);
    // The live record is untouched.
    expect((await request(t.app).get(`${PREFIX}/changes`).set(a.auth)).body.records).toHaveLength(1);
  });
});

describe('POST records/purge (section 13, A3)', () => {
  it('removes records and history with no tombstone, bumps purgeGen (returned by changes), issues no seq', async () => {
    const t = makeMailServer();
    const a = await account(t);
    const [x, y] = [rid(), rid()];
    const r = await push(t, a, [{ id: x, baseSeq: null, deleted: false, blob: sealed() }, { id: y, baseSeq: null, deleted: false, blob: sealed() }]);
    await push(t, a, [{ id: x, baseSeq: r.body.accepted[0].seq, deleted: false, blob: sealed() }]);
    expect((await request(t.app).get(`${PREFIX}/changes`).set(a.auth)).body.purgeGen).toBe(0);
    const p = await request(t.app).post(`${PREFIX}/records/purge`).set(a.auth).send({ ids: [x, rid()] });
    expect(p.status).toBe(200);
    expect(p.body).toEqual({ purged: 1, purgeGen: 1 });
    const ch = await request(t.app).get(`${PREFIX}/changes`).set(a.auth);
    expect(ch.body.purgeGen).toBe(1);
    expect(ch.body.records.map((r: { id: string }) => r.id)).toEqual([y]);
    expect(t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n).toBe(0);
    const acct = (await request(t.app).get(`${PREFIX}/account`).set(a.auth)).body;
    expect(acct).toMatchObject({ recordCount: 1, historyBytes: 0 });
    // Nothing for another account's ids.
    const other = await account(t);
    expect((await request(t.app).post(`${PREFIX}/records/purge`).set(other.auth).send({ ids: [y] })).body.purged).toBe(0);
    // A user-initiated turn-off proves the password; a wrong one is refused.
    expect((await request(t.app).post(`${PREFIX}/records/purge`).set(a.auth).send({ ids: [y], currentAuthKey: b64(32) })).status).toBe(403);
    const ok = await request(t.app).post(`${PREFIX}/records/purge`).set(a.auth).send({ ids: [y], currentAuthKey: a.c.material.authKey });
    expect(ok.body).toEqual({ purged: 1, purgeGen: 2 });
  });

  it('validates ids, caps the call at 500 and refuses recovery sessions', async () => {
    const t = makeMailServer();
    const a = await account(t);
    const post = (body: object, auth: object = a.auth) => request(t.app).post(`${PREFIX}/records/purge`).set(auth as Record<string, string>).send(body);
    expect((await post({ ids: 'x' })).status).toBe(400);
    expect((await post({ ids: ['nope'] })).status).toBe(400);
    expect((await post({ ids: Array.from({ length: 501 }, () => rid()) })).status).toBe(413);
    expect((await post({ ids: Array.from({ length: 500 }, () => rid()) })).status).toBe(200);
    expect((await request(t.app).post(`${PREFIX}/records/purge`).send({ ids: [] })).status).toBe(401);
    const rec = await request(t.app).post(`${PREFIX}/recover`).send({ login: a.c.email, recoveryAuthKey: a.c.material.recoveryAuthKey,
      device: a.c.device, wantToken: true });
    expect((await post({ ids: [] }, { Authorization: `Bearer ${rec.body.token}` })).status).toBe(403);
  });

  it('logs only a count', async () => {
    const t = makeMailServer();
    const a = await account(t);
    const x = rid();
    await push(t, a, [{ id: x, baseSeq: null, deleted: false, blob: sealed() }]);
    await request(t.app).post(`${PREFIX}/records/purge`).set(a.auth).send({ ids: [x] });
    const line = t.logs.find((l) => /purged/.test(l.msg))!;
    expect(line.meta).toEqual({ accountId: a.c.accountId, count: 1 });
  });
});

describe('export carries history', () => {
  it('lists retained versions with their replacement', async () => {
    const t = makeMailServer();
    const a = await account(t);
    const x = rid();
    const s = (await push(t, a, [{ id: x, baseSeq: null, deleted: false, blob: sealed() }])).body.accepted[0].seq;
    const s2 = (await push(t, a, [{ id: x, baseSeq: s, deleted: false, blob: sealed() }])).body.accepted[0].seq;
    const ex = await request(t.app).get(`${PREFIX}/export`).set(a.auth);
    expect(ex.body.history).toEqual([expect.objectContaining({ id: x, seq: s, deleted: false, replacedBySeq: s2 })]);
    expect(ex.body.account).not.toHaveProperty('email');
    expect(ex.body.mode).toBe('private');
    expect(ex.body.profileSealed).toBeNull();
  });
});

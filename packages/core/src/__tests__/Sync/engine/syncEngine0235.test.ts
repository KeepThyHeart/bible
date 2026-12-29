/**
 * SyncEngine 0235: change batches (D11), reseal (D11b), restore/undo (D12, section 5, 14 B6/B7), the mass-delete brake
 * (section 5, 14 B1), the backup hook, and "Sync my writing" (section 13, 14 A1-A9).
 */
import { describe, it, expect, vi } from 'vitest';
import { SYSTEM_BATCH } from '../../../Sync/api';
import { compareHlc, parseHlc } from '../../../Sync/tracking/Hlc';
import { SyncHttpError, SyncNetworkError } from '../../../Sync/engine/ISyncTransport';
import { SETTINGS_TYPE, type SyncAdapter, type SyncEngineOptions } from '../../../Sync/engine/SyncEngine';
import type { RecordCodec } from '../../../Sync/codecs/RecordCodec';
import type { RecordPlaintext } from '../../../Sync/types';
import {
  FakeServer, addNote, cloneAccount, makeDevice, notes, otherAccount, recordIdOf, reopenDevice, setChangedMs, testAccount,
  type Device,
} from './harness';

const OFF: Partial<SyncEngineOptions> = { syncWritingDefault: false };

function pair(extraA: Partial<SyncEngineOptions> = {}, extraB: Partial<SyncEngineOptions> = {}) {
  const server = new FakeServer();
  const u = testAccount();
  const a = makeDevice(server, 1, u, extraA);
  const b = makeDevice(server, 2, cloneAccount(u), extraB);
  return { server, u, a, b };
}

interface Row { dirty: number; deleted: number; server_seq: number | null; hlc: string | null; batch: string | null; reseal: number; cat: string | null; base_json: string | null }
const row = (d: Device, kind: string, key: number | string): Row | undefined =>
  d.db.queryOne<Row>('SELECT * FROM sync_record WHERE table_name = ? AND local_key = ?', [kind, String(key)]);

const addXref = (d: Device, n = 1): number => d.db.execute(
  'INSERT INTO user_cross_reference (from_verse_id_start, from_verse_id_end, to_verse_id_start, to_verse_id_end) VALUES (?, ?, 2, 2)',
  [n, n]).lastInsertRowId!;
const xrefCount = (d: Device): number => d.db.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM user_cross_reference')!.n;
const addLink = (d: Device, noteId: number, v = 1001001): number => d.db.execute(
  'INSERT INTO note_verse_link (note_id, verse_id_start, verse_id_end) VALUES (?, ?, ?)', [noteId, v, v]).lastInsertRowId!;
const linkCount = (d: Device): number => d.db.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM note_verse_link')!.n;

async function open(d: Device, id: string, blob: Uint8Array | null): Promise<RecordPlaintext> {
  return d.cipher.open(id, blob!);
}
/** The server's current version of `id`, as HistoryClient passes it: `{ seq, h }`. */
async function currentOf(server: FakeServer, d: Device, id: string): Promise<{ seq: number; h: string }> {
  const r = server.rows.get(id)!;
  return { seq: r.seq, h: (await open(d, id, r.blob)).h };
}
/** The server rows that open to a record type. */
async function serverTypes(server: FakeServer, d: Device): Promise<string[]> {
  const out: string[] = [];
  for (const [id, r] of server.rows) out.push((await open(d, id, r.blob)).t);
  return out.sort();
}

// --- D11 batches ------------------------------------------------------------------------------------------------

describe('SyncEngine 0235: change batches (D11)', () => {
  it('one batch across more than 500 rows and two runs; sealed b = PushRecord.batch', async () => {
    const server = new FakeServer();
    const a = makeDevice(server, 1);
    a.db.transaction(() => { for (let i = 0; i < 700; i++) addXref(a, i + 1); });
    let calls = 0;
    server.failPush = () => (++calls === 2 ? new SyncNetworkError() : undefined);
    await a.engine.syncNow();
    expect(server.rows.size).toBe(500);
    expect(a.status.getSnapshot().state).toBe('offline');
    await a.engine.syncNow();
    expect(server.rows.size).toBe(700);
    const pushed = server.pushCalls.flat();
    const batches = new Set(pushed.map((p) => p.batch));
    expect(batches.size).toBe(1);
    const [batch] = [...batches];
    expect(batch).toMatch(/^[0-9a-f]{16}$/);
    expect(batch).not.toBe(SYSTEM_BATCH);
    for (const [id, r] of [...server.rows].slice(0, 3)) expect((await open(a, id, r.blob)).b).toBe(batch);
    // Clean rows carry no batch any more.
    expect(a.db.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM sync_record WHERE batch IS NOT NULL')!.n).toBe(0);
  });

  it('edits far apart get different batches; a re-upload after "start over" is the SYSTEM batch', async () => {
    const server = new FakeServer();
    const a = makeDevice(server, 1);
    const x1 = addXref(a, 1);
    const x2 = addXref(a, 2);
    setChangedMs(a, 'user_cross_reference', x1, Date.now() - 60_000);
    await a.engine.syncNow();
    expect(new Set(server.pushCalls.flat().map((p) => p.batch)).size).toBe(2);
    void x2;

    const s2 = new FakeServer();
    const re = reopenDevice(s2, a, 1, otherAccount(77));
    await re.engine.syncNow();
    expect(s2.pushCalls.flat().map((p) => p.batch)).toEqual([SYSTEM_BATCH, SYSTEM_BATCH]);
  });
});

// --- D11b reseal ------------------------------------------------------------------------------------------------

describe('SyncEngine 0235: reseal (D11b, 14 B3)', () => {
  it('reencryptAll pushes reseal records with no batch and no sealed b; a later edit is a normal batched push', async () => {
    const { server, a } = pair();
    const x = addXref(a);
    await a.engine.syncNow();
    const before = server.pushCalls.length;
    await a.engine.reencryptAll();
    const resealed = server.pushCalls.slice(before).flat();
    expect(resealed).toHaveLength(1);
    expect(resealed[0]).toMatchObject({ reseal: true });
    expect(resealed[0].batch).toBeUndefined();
    const id = recordIdOf(a, 'user_cross_reference', x);
    expect((await open(a, id, server.rows.get(id)!.blob)).b).toBeUndefined();
    expect(row(a, 'user_cross_reference', x)).toMatchObject({ dirty: 0, reseal: 0, batch: null });

    a.db.execute('UPDATE user_cross_reference SET notes = ? WHERE user_xref_id = ?', ['n', x]);
    await a.engine.syncNow();
    const last = server.pushCalls[server.pushCalls.length - 1][0];
    expect(last.reseal).toBeUndefined();
    expect(last.batch).toMatch(/^[0-9a-f]{16}$/);
  });

  it('a reseal that meets a conflict is no longer a reseal (rebase clears the flag)', async () => {
    const { server, a } = pair();
    const x = addXref(a);
    await a.engine.syncNow();
    const id = recordIdOf(a, 'user_cross_reference', x);
    let once = true;
    server.beforePush = (recs) => {
      if (once && recs.some((r) => r.id === id)) { once = false; const cur = server.rows.get(id)!; cur.seq = ++server.seq; }
    };
    await a.engine.reencryptAll();
    const mine = server.pushCalls.flat().filter((p) => p.id === id);
    expect(mine[mine.length - 2]).toMatchObject({ reseal: true });
    expect(mine[mine.length - 1].reseal).toBeUndefined();
    expect(row(a, 'user_cross_reference', x)).toMatchObject({ dirty: 0, reseal: 0 });
  });
});

// --- D12 restore / undo -----------------------------------------------------------------------------------------

describe('SyncEngine 0235: restoreVersions (D12, 14 B6/B7)', () => {
  it('restores a record deleted by a device whose clock runs 2 h ahead, on a device with no tracker row; not a replay elsewhere', async () => {
    const server = new FakeServer();
    const u = testAccount();
    const ahead = 2 * 3600_000;
    const a = makeDevice(server, 1, u, { now: () => Date.now() + ahead });
    const b = makeDevice(server, 2, cloneAccount(u));
    const n = addNote(a, 'keep me');
    await a.engine.syncNow();
    await b.engine.syncNow();
    const id = recordIdOf(a, 'user_note', n);
    const liveBlob = server.rows.get(id)!.blob!;
    a.db.execute('DELETE FROM user_note WHERE note_id = ?', [n]);
    setChangedMs(a, 'user_note', n, Date.now() + ahead);
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(notes(b)).toEqual([]);
    const tomb = await currentOf(server, b, id);
    expect(parseHlc(tomb.h).ms).toBeGreaterThan(Date.now() + ahead / 2);  // the tombstone is ahead of the wall clock

    // C: a reinstalled device, no tracker row for the record.
    const c = makeDevice(server, 3, cloneAccount(u));
    await c.engine.syncNow();
    expect(c.tracker.lookupByRecordId(id)).toBeUndefined();
    const pt = await open(c, id, liveBlob);
    const rep = await c.engine.restoreVersions([{ id, type: 'user_note', pt, current: tomb }], 'abababababababab');
    expect(rep).toEqual({ restored: [id], deleted: [], skipped: [] });
    expect(row(c, 'user_note', notes(c)[0].note_id)).toMatchObject({ server_seq: tomb.seq, hlc: tomb.h, dirty: 1, batch: 'abababababababab' });
    await c.engine.syncNow();
    const pushed = server.pushCalls.flat().filter((p) => p.id === id).pop()!;
    expect(pushed).toMatchObject({ baseSeq: tomb.seq, deleted: false, batch: 'abababababababab' });
    const after = await open(c, id, server.rows.get(id)!.blob);
    expect(compareHlc(after.h, tomb.h)).toBeGreaterThan(0);
    expect(after.b).toBe('abababababababab');

    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(notes(b).map((x) => x.content)).toEqual(['keep me']);
    expect(notes(a).map((x) => x.content)).toEqual(['keep me']);
  });

  it('undo of a creation deletes the record with its cascaded children, all stamped with the undo batch', async () => {
    const { server, a, b } = pair();
    const n = addNote(a, 'created');
    addLink(a, n, 1001001);
    addLink(a, n, 1001002);
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(linkCount(b)).toBe(2);
    const id = recordIdOf(a, 'user_note', n);
    const rep = await a.engine.restoreVersions([{ id, type: 'user_note', pt: null, current: await currentOf(server, a, id) }], 'cdcdcdcdcdcdcdcd');
    expect(rep).toEqual({ restored: [], deleted: [id], skipped: [] });
    expect(linkCount(a)).toBe(0);
    await a.engine.syncNow();
    const tombs = server.pushCalls.flat().filter((p) => p.deleted);
    expect(tombs).toHaveLength(3);
    expect(new Set(tombs.map((t) => t.batch))).toEqual(new Set(['cdcdcdcdcdcdcdcd']));
    expect(a.status.getSnapshot().paused).toBeUndefined();
    await b.engine.syncNow();
    expect(notes(b)).toEqual([]);
    expect(linkCount(b)).toBe(0);
  });

  it('restores parents before children; skips unknown types and missing parents', async () => {
    const { server, a } = pair();
    const n = addNote(a, 'parent');
    addLink(a, n);
    await a.engine.syncNow();
    const nid = recordIdOf(a, 'user_note', n);
    const lid = recordIdOf(a, 'note_verse_link', a.db.queryOne<{ link_id: number }>('SELECT link_id FROM note_verse_link')!.link_id);
    const ptN = await open(a, nid, server.rows.get(nid)!.blob);
    const ptL = await open(a, lid, server.rows.get(lid)!.blob);
    a.db.execute('DELETE FROM user_note');
    await a.engine.syncNow();
    const items = [
      { id: lid, type: 'note_verse_link', pt: ptL, current: await currentOf(server, a, lid) },   // child first
      { id: nid, type: 'user_note', pt: ptN, current: await currentOf(server, a, nid) },
      { id: 'f'.repeat(32), type: 'mystery', pt: { ...ptN, t: 'mystery' }, current: { seq: 1, h: ptN.h } },
      { id: 'e'.repeat(32), type: 'note_verse_link', pt: { ...ptL, d: { ...ptL.d, note_id: 'd'.repeat(32) } }, current: { seq: 1, h: ptN.h } },
    ];
    const rep = await a.engine.restoreVersions(items, '1212121212121212');
    expect(rep.restored.sort()).toEqual([lid, nid].sort());
    expect(rep.skipped).toEqual([{ id: 'f'.repeat(32), reason: 'unknown-type' }, { id: 'e'.repeat(32), reason: 'missing-parent' }]);
    expect(linkCount(a)).toBe(1);
    await a.engine.syncNow();
    expect(server.rows.get(nid)!.deleted).toBe(false);
    expect(server.rows.get(lid)!.deleted).toBe(false);
  });

  it('runs serialised with a sync run and calls the adapter afterApply / onApplied path', async () => {
    const onApplied = vi.fn();
    const { server, a } = pair({ onApplied });
    const x = addXref(a);
    await a.engine.syncNow();
    const id = recordIdOf(a, 'user_cross_reference', x);
    const pt = await open(a, id, server.rows.get(id)!.blob);
    a.db.execute('UPDATE user_cross_reference SET notes = ? WHERE user_xref_id = ?', ['changed', x]);
    const running = a.engine.syncNow();
    const restoring = a.engine.restoreVersions([{ id, type: pt.t, pt, current: { seq: 0, h: pt.h } }], '3434343434343434');
    await running;
    const rep = await restoring;
    expect(rep.restored).toEqual([id]);
    expect(onApplied).toHaveBeenLastCalledWith([{ kind: 'user_cross_reference', localKey: String(x), deleted: false }]);
    // current.seq is the server's seq as HistoryClient read it; the restore keeps the newer one it already had.
    expect(row(a, 'user_cross_reference', x)!.server_seq).toBe(server.rows.get(id)!.seq);
  });
});

// --- brake ------------------------------------------------------------------------------------------------------

describe('SyncEngine 0235: mass-delete brake (section 5, 14 B1)', () => {
  async function synced(n: number, extraA: Partial<SyncEngineOptions> = {}, extraB: Partial<SyncEngineOptions> = {}) {
    const p = pair(extraA, extraB);
    p.a.db.transaction(() => { for (let i = 0; i < n; i++) addXref(p.a, i + 1); });
    await p.a.engine.syncNow();
    await p.b.engine.syncNow();
    return p;
  }

  it('send: cascaded children are not counted (4 notes with 40 links go through)', async () => {
    const { server, a } = pair();
    for (let i = 0; i < 4; i++) { const n = addNote(a, `n${i}`); for (let j = 0; j < 10; j++) addLink(a, n, 1001001 + j); }
    await a.engine.syncNow();
    a.db.execute('DELETE FROM user_note');
    await a.engine.syncNow();
    expect(a.status.getSnapshot().paused).toBeUndefined();
    expect([...server.rows.values()].filter((r) => r.deleted)).toHaveLength(44);
  });

  it('send: 26 deletes are held, everything else goes; confirmDeletes("send") lets them through', async () => {
    const { server, a } = await synced(30);
    a.db.execute('DELETE FROM user_cross_reference WHERE user_xref_id <= 26');
    const extra = addXref(a, 99);
    await a.engine.syncNow();
    expect(a.status.getSnapshot().paused).toEqual({ direction: 'send', deletes: 26, byKind: { user_cross_reference: 26 } });
    expect([...server.rows.values()].filter((r) => r.deleted)).toHaveLength(0);
    expect(row(a, 'user_cross_reference', extra)!.dirty).toBe(0);
    await a.engine.syncNow();                     // still held
    expect([...server.rows.values()].filter((r) => r.deleted)).toHaveLength(0);
    await a.engine.confirmDeletes('send');
    expect([...server.rows.values()].filter((r) => r.deleted)).toHaveLength(26);
    expect(a.status.getSnapshot().paused).toBeUndefined();
  });

  it('send: Continue pressed while a queued rerun is about to start still lets the held deletes through', async () => {
    const { server, a } = await synced(30);
    a.db.execute('DELETE FROM user_cross_reference WHERE user_xref_id <= 26');
    await a.engine.syncNow();
    expect(a.status.getSnapshot().paused).toMatchObject({ direction: 'send', deletes: 26 });
    // A run is in flight and a local edit queued a rerun (`again`) behind it.
    const inflight = a.engine.syncNow();
    (a.engine as unknown as { again: boolean }).again = true;
    await a.engine.confirmDeletes('send');
    await inflight;
    expect([...server.rows.values()].filter((r) => r.deleted)).toHaveLength(26);
    expect(a.status.getSnapshot().paused).toBeUndefined();
    await a.engine.syncNow();                     // a second sync does not bring the alert back
    expect(a.status.getSnapshot().paused).toBeUndefined();
  });

  it('send: >= 5 and > 10 % of a kind trips; keepDeleted rebuilds the held roots and their children, clean', async () => {
    const { server, a } = pair();
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) { const n = addNote(a, `n${i}`); ids.push(n); addLink(a, n, 1001001 + i); }
    await a.engine.syncNow();
    const pushes = server.pushCalls.length;
    a.db.execute(`DELETE FROM user_note WHERE note_id IN (${ids.slice(0, 6).join(',')})`);
    expect(linkCount(a)).toBe(4);
    await a.engine.syncNow();
    expect(a.status.getSnapshot().paused).toEqual({ direction: 'send', deletes: 6, byKind: { user_note: 6 } });
    expect(server.pushCalls.length).toBe(pushes);
    const rep = await a.engine.keepDeleted();
    expect(rep).toEqual({ restored: 12, notRestored: [] });
    expect(notes(a)).toHaveLength(10);
    expect(a.db.queryOne<{ n: number }>(
      'SELECT COUNT(*) AS n FROM note_verse_link l JOIN user_note n ON n.note_id = l.note_id')!.n).toBe(10);
    expect(a.tracker.pendingCount()).toBe(0);
    expect(a.status.getSnapshot().paused).toBeUndefined();
    await a.engine.syncNow();
    expect(server.pushCalls.length).toBe(pushes);
  });

  it('send: an allowed batch (undo / restore the user confirmed) is not braked', async () => {
    const { server, a } = await synced(30);
    const items = [];
    for (const [id, r] of server.rows) items.push({ id, type: 'user_cross_reference', pt: null, current: { seq: r.seq, h: (await open(a, id, r.blob)).h } });
    a.engine.allowBatch('5656565656565656');
    const rep = await a.engine.restoreVersions(items, '5656565656565656');
    expect(rep.deleted).toHaveLength(30);
    await a.engine.syncNow();
    expect(a.status.getSnapshot().paused).toBeUndefined();
    expect([...server.rows.values()].filter((r) => r.deleted)).toHaveLength(30);
  });

  it('receive: the run stops before the page, backs up, cursor unchanged; confirmDeletes("receive") applies it', async () => {
    const onBackup = vi.fn(async () => undefined);
    const { b, a } = await synced(30, { brake: false }, { onBackup });
    expect(onBackup).toHaveBeenCalledWith('first-sync');
    a.db.execute('DELETE FROM user_cross_reference WHERE user_xref_id <= 26');
    await a.engine.syncNow();
    const cursor = b.tracker.state.get('cursor');
    await b.engine.syncNow();
    expect(xrefCount(b)).toBe(30);
    expect(b.tracker.state.get('cursor')).toBe(cursor);
    expect(b.status.getSnapshot()).toMatchObject({ state: 'idle', paused: { direction: 'receive', deletes: 26 } });
    expect(onBackup).toHaveBeenLastCalledWith('large-change');
    await b.engine.confirmDeletes('receive');
    expect(xrefCount(b)).toBe(4);
    expect(b.status.getSnapshot().paused).toBeUndefined();
  });

  it('receive: one large-change backup per pause; automatic runs stay idle, a manual run re-checks without another backup', async () => {
    const onBackup = vi.fn(async () => undefined);
    const { b, a, server } = await synced(30, { brake: false }, { onBackup });
    a.db.execute('DELETE FROM user_cross_reference WHERE user_xref_id <= 26');
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(b.status.getSnapshot().paused?.direction).toBe('receive');
    const large = () => (onBackup.mock.calls as unknown as string[][]).filter((c) => c[0] === 'large-change').length;
    expect(large()).toBe(1);
    await b.engine.syncNow();                     // manual re-check: trips again, no new backup
    expect(b.status.getSnapshot().paused?.direction).toBe('receive');
    expect(large()).toBe(1);
    let kick: () => void = () => undefined;
    b.engine.start({ every: (_ms, fn) => { kick = fn; return () => undefined; }, onOnline: () => () => undefined });
    const pulls = server.pullCalls;
    kick();
    await new Promise((r) => setTimeout(r, 20));
    expect(server.pullCalls).toBe(pulls);         // automatic runs do not re-pull while the receive brake waits
    expect(large()).toBe(1);
    await b.engine.confirmDeletes('receive');
    expect(xrefCount(b)).toBe(4);
    expect(large()).toBe(1);
  });

  it('send: tombstones of detached (never re-uploaded) writing rows are not counted by the brake', async () => {
    const { server, a } = pair(OFF);
    for (let i = 0; i < 30; i++) addNote(a, `n${i}`);
    await a.engine.setSyncWriting(true);
    await a.engine.setSyncWriting(false);          // purge detaches the 30 rows (server_seq null, hlc kept)
    a.db.execute('DELETE FROM user_note');         // kept as local tombstones while off (A7)
    await a.engine.setSyncWriting(true);
    expect(a.status.getSnapshot().paused).toBeUndefined();
    expect(a.tracker.pendingCount()).toBe(0);      // pushed, not held
    expect([...server.rows.values()].filter((r) => r.deleted)).toHaveLength(30);
  });

  it('receive: keepMine applies the page but keeps the braked rows, which the next push resurrects everywhere', async () => {
    const { b, a } = await synced(30, { brake: false });
    a.db.execute('INSERT INTO user_cross_reference (from_verse_id_start, from_verse_id_end, to_verse_id_start, to_verse_id_end) VALUES (7, 7, 7, 7)');
    a.db.execute('DELETE FROM user_cross_reference WHERE user_xref_id <= 26');
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(b.status.getSnapshot().paused?.direction).toBe('receive');
    await b.engine.keepMine();
    expect(xrefCount(b)).toBe(31);                // the page applied (the new row), the 26 kept
    expect(b.tracker.pendingCount()).toBe(0);     // pushed back in the same run
    await a.engine.syncNow();
    expect(xrefCount(a)).toBe(31);
  });

  it('receive: cascaded children are not counted', async () => {
    const onBackup = vi.fn(async () => undefined);
    const { a, b } = pair({}, { onBackup });
    for (let i = 0; i < 4; i++) { const n = addNote(a, `n${i}`); for (let j = 0; j < 10; j++) addLink(a, n, 1001001 + j); }
    await a.engine.syncNow();
    await b.engine.syncNow();
    a.db.execute('DELETE FROM user_note');
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(b.status.getSnapshot().paused).toBeUndefined();
    expect(notes(b)).toEqual([]);
    expect(linkCount(b)).toBe(0);
    expect(onBackup).toHaveBeenCalledTimes(1); // first-sync only
  });
});

// --- backups ----------------------------------------------------------------------------------------------------

describe('SyncEngine 0235: backup hook', () => {
  it('first-sync backup before the first pull; a failure is a warning, never blocks, and is retried until it succeeds', async () => {
    const order: string[] = [];
    let fail = true;
    const server = new FakeServer();
    const onBackup = vi.fn(async (reason: string) => {
      order.push(`backup:${reason}:${server.pullCalls}`);
      if (fail) throw new Error('disk full');
    });
    const a = makeDevice(server, 1, testAccount(), { onBackup });
    addXref(a);
    await a.engine.syncNow();
    expect(order).toEqual(['backup:first-sync:0']);
    expect(server.rows.size).toBe(1);
    expect(a.status.getSnapshot()).toMatchObject({ state: 'idle', warning: { code: 'backup_failed' } });
    expect(a.tracker.state.get('first_backup_done')).toBeUndefined();
    fail = false;
    await a.engine.syncNow();
    expect(a.tracker.state.get('first_backup_done')).toBe('1');
    expect(a.status.getSnapshot().warning).toBeUndefined();
    await a.engine.syncNow();
    expect(onBackup).toHaveBeenCalledTimes(2);
  });
});

// --- sync my writing --------------------------------------------------------------------------------------------

describe('SyncEngine 0235: "Sync my writing" (section 13, 14 A1-A9)', () => {
  it('is off by default: notes stay local-only (counted), highlights and the rest sync', async () => {
    const { server, a, b } = pair(OFF, OFF);
    const n = addNote(a, 'private');
    addLink(a, n);
    addXref(a);
    await a.engine.syncNow();
    expect(a.engine.getSyncWriting()).toBe(false);
    expect(await serverTypes(server, a)).toEqual(['user_cross_reference']);
    expect(a.status.getSnapshot()).toMatchObject({ pending: 0, localOnly: 2 });   // the note and its verse link
    expect(row(a, 'user_note', n)).toMatchObject({ cat: 'w', dirty: 1 });
    await b.engine.syncNow();
    expect(notes(b)).toEqual([]);
    expect(xrefCount(b)).toBe(1);
  });

  it('a bn.file adapter row is writing', async () => {
    const files = new Map<string, string>([['A.bn', 'x']]);
    const codec: RecordCodec = {
      type: 'bn.file', kind: 'bn.file', version: 1,
      encode: (key) => (files.has(key) ? { path: key, text: files.get(key) } : null),
      decode: (d) => ({ ok: true, row: { path: String(d.path), text: String(d.text) } }),
      upsert: (r) => { files.set(String(r.path), String(r.text)); return String(r.path); },
      remove: (key) => { files.delete(key); },
    };
    const holder: { d?: Device } = {};
    const adapter: SyncAdapter = { kind: 'bn.file', codec, collect: async () => { holder.d!.tracker.touch('bn.file', 'A.bn'); } };
    const server = new FakeServer();
    const a = makeDevice(server, 1, testAccount(), { ...OFF, adapters: [adapter] });
    holder.d = a;
    await a.engine.syncNow();
    expect(server.rows.size).toBe(0);
    expect(row(a, 'bn.file', 'A.bn')!.cat).toBe('w');
    await a.engine.setSyncWriting(true);
    expect(await serverTypes(server, a)).toEqual(['acct.settings', 'bn.file']);
  });

  it('on -> off: purge removes the server copies (no tombstones), every device keeps its notes and nothing is deleted', async () => {
    const { server, a, b } = pair(OFF, OFF);
    const n1 = addNote(a, 'one');
    addXref(a);
    await a.engine.setSyncWriting(true);
    expect(await serverTypes(server, a)).toEqual(['acct.settings', 'user_cross_reference', 'user_note']);
    expect(server.pushCalls[0][0]).toMatchObject({ baseSeq: null, batch: SYSTEM_BATCH });
    await b.engine.syncNow();
    expect(b.engine.getSyncWriting()).toBe(true);
    addNote(b, 'two');
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(notes(a).map((x) => x.content)).toEqual(['one', 'two']);

    await a.engine.setSyncWriting(false, { currentAuthKey: 'proof' });
    expect(server.purgeCalls).toHaveLength(1);
    expect(server.purgeCalls[0].currentAuthKey).toBe('proof');
    expect(server.purgeCalls[0].ids.sort()).toEqual([recordIdOf(a, 'user_note', n1), recordIdOf(b, 'user_note', notes(b)[1].note_id)].sort());
    expect(await serverTypes(server, a)).toEqual(['acct.settings', 'user_cross_reference']);
    expect([...server.rows.values()].some((r) => r.deleted)).toBe(false);
    expect(row(a, 'user_note', n1)).toMatchObject({ server_seq: null, dirty: 1, batch: SYSTEM_BATCH });
    expect(row(a, 'user_note', n1)!.hlc).not.toBeNull();
    expect(row(a, 'user_note', n1)!.base_json).not.toBeNull();
    expect(a.status.getSnapshot()).toMatchObject({ pending: 0, localOnly: 2 });

    await b.engine.syncNow();                   // applies the off setting, runs its own (idempotent) pass
    expect(b.engine.getSyncWriting()).toBe(false);
    expect(server.purgeCalls).toHaveLength(2);
    expect(server.purgeCalls[1].currentAuthKey).toBeUndefined();
    expect(notes(b).map((x) => x.content)).toEqual(['one', 'two']);
    expect(notes(a).map((x) => x.content)).toEqual(['one', 'two']);
    await a.engine.syncNow();
    expect(server.purgeCalls).toHaveLength(2); // nothing left to purge

    // A note written on B after the off: B pulls first, so it never uploads it.
    addNote(b, 'three');
    await b.engine.syncNow();
    expect(await serverTypes(server, a)).toEqual(['acct.settings', 'user_cross_reference']);
  });

  it('a rejected purge password is dropped, not retried, and surfaces a fixed error (review 1 #2)', async () => {
    const { server, a } = pair(OFF);
    addNote(a, 'one');
    await a.engine.setSyncWriting(true);
    server.failPurge = () => new SyncHttpError(403, { error: 'forbidden' });
    await a.engine.setSyncWriting(false, { currentAuthKey: 'wrong' });
    expect(server.purgeCalls).toHaveLength(1);
    expect(server.purgeCalls[0].currentAuthKey).toBe('wrong');
    expect(a.status.getSnapshot()).toMatchObject({ state: 'error', error: { code: 'forbidden', message: expect.stringContaining('removed on the next sync') } });
    expect(JSON.stringify(a.status.getSnapshot())).not.toContain('wrong');
    await a.engine.syncNow();                      // the wrong key is gone: the next pass sends none
    expect(server.purgeCalls).toHaveLength(2);
    expect(server.purgeCalls[1].currentAuthKey).toBeUndefined();
  });

  it('the race: B uploads a note A never saw, just before A\'s off lands; B\'s own pass purges it', async () => {
    const { server, a, b } = pair(OFF, OFF);
    await a.engine.setSyncWriting(true);
    await b.engine.syncNow();
    let raced = false;
    server.beforePush = async (recs) => {
      if (raced || !recs.some((r) => r.batch === SYSTEM_BATCH && r.baseSeq !== null)) return; // A's settings push
      raced = true;
      addNote(b, 'raced');
      await b.engine.syncNow();                 // B still sees "on": uploads it
    };
    await a.engine.setSyncWriting(false);
    expect(raced).toBe(true);
    expect(server.purgeCalls).toHaveLength(0);  // A knew no writing record
    expect(await serverTypes(server, a)).toEqual(['acct.settings', 'user_note']);
    await b.engine.syncNow();                   // B applies "off" and purges what it uploaded
    expect(server.purgeCalls).toHaveLength(1);
    expect(await serverTypes(server, a)).toEqual(['acct.settings']);
    expect(notes(b).map((x) => x.content)).toEqual(['raced']);
    expect(notes(a)).toEqual([]);
  });

  it('off -> on after an edit while off merges with no conflict copy; deletes made while off win by HLC', async () => {
    const { server, a, b } = pair(OFF, OFF);
    addNote(a, 'one');
    addNote(a, 'gone');
    await a.engine.setSyncWriting(true);
    await b.engine.syncNow();
    await a.engine.setSyncWriting(false);
    await b.engine.syncNow();
    const [bOne, bGone] = [notes(b).find((x) => x.content === 'one')!, notes(b).find((x) => x.content === 'gone')!];
    b.db.execute('UPDATE user_note SET content = ? WHERE note_id = ?', ['one (edited while off)', bOne.note_id]);
    b.db.execute('DELETE FROM user_note WHERE note_id = ?', [bGone.note_id]);
    expect(row(b, 'user_note', bGone.note_id)).toMatchObject({ deleted: 1, dirty: 1, server_seq: null, cat: 'w' }); // A7: kept
    await b.engine.syncNow();
    expect([...server.rows.values()].some((r) => r.deleted)).toBe(false);

    await a.engine.setSyncWriting(true);        // A re-uploads both as new records
    const rb = await b.engine.syncNow();        // B merges its edit and pushes its delete (baseSeq null tombstone)
    expect(rb.conflictCopies).toBe(0);
    await a.engine.syncNow();
    expect(notes(a).map((x) => x.content)).toEqual(['one (edited while off)']);
    expect(notes(b).map((x) => x.content)).toEqual(['one (edited while off)']);
    expect(a.tracker.pendingCount() + b.tracker.pendingCount()).toBe(0);
  });

  it('a purge generation above the stored one detaches every writing row; they re-upload as new', async () => {
    const { server, a } = pair(OFF);
    const n = addNote(a, 'one');
    await a.engine.setSyncWriting(true);
    const id = recordIdOf(a, 'user_note', n);
    await server.transport().purge!([id]);      // e.g. a stolen session
    expect(server.rows.has(id)).toBe(false);
    await a.engine.syncNow();
    expect(a.tracker.state.get('purge_gen')).toBe('1');
    const again = server.pushCalls.flat().filter((p) => p.id === id).pop()!;
    expect(again).toMatchObject({ baseSeq: null, batch: SYSTEM_BATCH });
    expect(server.rows.has(id)).toBe(true);
    expect(row(a, 'user_note', n)!.dirty).toBe(0);
  });

  it('the settings record survives resetForNewAccount and is re-uploaded under the new account', async () => {
    const { a } = pair(OFF);
    addNote(a, 'one');
    await a.engine.setSyncWriting(true);
    const s2 = new FakeServer();
    const re = reopenDevice(s2, a, 1, otherAccount(99), OFF);
    expect(re.engine.getSyncWriting()).toBe(true);
    await re.engine.syncNow();
    expect(await serverTypes(s2, re)).toEqual([SETTINGS_TYPE, 'user_note']);
    expect(JSON.parse(re.tracker.state.get('settings_json')!)).toEqual({ syncWriting: true, purgeGen: 0 });
    expect(re.tracker.state.get('settings_dirty')).toBe('0');
  });

  it('settings LWW: the newer write wins on both devices', async () => {
    const { a, b } = pair(OFF, OFF);
    await a.engine.setSyncWriting(true);
    await b.engine.syncNow();
    b.engine.stop();
    await a.engine.setSyncWriting(false);
    // B (stopped, so not yet synced) writes on later than A's off.
    b.engine['stopped'] = false;
    await new Promise((r) => setTimeout(r, 5));
    await b.engine.setSyncWriting(true);
    await a.engine.syncNow();
    expect(a.engine.getSyncWriting()).toBe(true);
    expect(b.engine.getSyncWriting()).toBe(true);
  });

  it('restoreVersions skips writing types while the setting is off', async () => {
    const { server, a } = pair(OFF);
    await a.engine.setSyncWriting(true);
    const n = addNote(a, 'n');
    await a.engine.syncNow();
    const id = recordIdOf(a, 'user_note', n);
    const pt = await open(a, id, server.rows.get(id)!.blob);
    await a.engine.setSyncWriting(false);
    const rep = await a.engine.restoreVersions([{ id, type: 'user_note', pt, current: { seq: 1, h: pt.h } }], '7878787878787878');
    expect(rep.skipped).toEqual([{ id, reason: 'sync-writing-off' }]);
    expect(a.engine.recordCategory('user_note', {})).toBe('writing');
    expect(a.engine.recordCategory('verse_link', { source_type: 'user_data_item' })).toBe('general');
  });
});

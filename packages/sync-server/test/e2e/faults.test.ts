/**
 * 0235 fault-injection and scenario tests: the REAL core sync client against the REAL sync server (see world.ts).
 * Faults are injected with `Device.fetchHook` (after the server answered, or before) and per-device clocks (`now`).
 * Nothing here logs an address, a username, a token or a key.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Sync } from '@bible/core';
import { createKeyRing } from '../../src';
import { deriveEscrowKeys, openEscrow } from '../../src/auth/escrow';
import {
  CONSENT, Device, PASSWORD, PASSWORD2, PASSWORD3, count, freshEmail, historyOf, mailTo, startNet, twoDevices, type DeviceOptions,
  type Net,
} from './world';

let net: Net;
beforeEach(async () => { net = await startNet(); });
afterEach(async () => { await net.close(); });
const T = 120_000;
const HOUR = 3_600_000;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** An account with a verified email on device A (0xa1) and the same account signed in on device B (0xb2). */
async function pair(oA: DeviceOptions = {}, oB: DeviceOptions = {}): Promise<{ a: Device; b: Device; email: string }> {
  const email = freshEmail();
  const a = new Device(net, 0xa1, oA);
  const b = new Device(net, 0xb2, oB);
  await a.account.signUp(email, PASSWORD, CONSENT);
  await a.api.verifyEmail({ token: (await mailTo(net, email, /Confirm/i)).token });
  await b.account.signIn(email, PASSWORD);
  return { a, b, email };
}

/** An app restart: the same user DB and secret store in a new process; re-unlocks from the stored session or signs in. */
async function restart(d: Device, email: string, over: Partial<DeviceOptions> = {}): Promise<Device> {
  const n = Number(`0x${d.deviceId.slice(0, 2)}`);
  const d2 = new Device(net, n, { ...d.opts, ...over, sql: d.sql, secrets: d.secrets });
  if (!(await d2.account.resume())) await d2.account.signIn(email, PASSWORD);
  if (!d2.engine) throw new Error('restart did not unlock');
  return d2;
}

const contents = (d: Device): string[] => d.notes().map((n) => n.content);
const liveRecords = (): number => net.t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record WHERE deleted = 0')!.n;
const deadRecords = (): number => net.t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record WHERE deleted = 1')!.n;
const idle = (d: Device): void => { expect(d.status.getSnapshot().state).toBe('idle'); expect(d.tracker.pendingCount()).toBe(0); };

describe('crash mid-pull (1)', () => {
  it('B aborts after page 1, restarts on the same DB, converges with no duplicates', async () => {
    const { a, email } = await pair();
    const b = new Device(net, 0xb2, { pageSize: 5 });
    await b.account.signIn(email, PASSWORD);
    for (let i = 0; i < 23; i++) a.addNote(`note ${String(i).padStart(2, '0')}`);
    await a.sync();
    let pages = 0;
    b.fetchHook = async (r, next) => {
      if (r.path.endsWith('/changes') && ++pages > 1) throw new TypeError('fetch failed');
      return next();
    };
    await b.sync();
    expect(pages).toBeGreaterThan(1);
    expect(count(b, 'user_note')).toBeLessThan(23);
    expect(b.status.getSnapshot().state).not.toBe('idle');

    const b2 = await restart(b, email, { pageSize: 5 });
    await b2.sync();
    expect(b2.notes()).toHaveLength(23);
    expect(new Set(contents(b2)).size).toBe(23);
    idle(b2);
    await a.sync();
    expect(a.notes()).toHaveLength(23);
    expect(liveRecords()).toBe(23);
    expect(b2.requests.length).toBeGreaterThan(0);
  }, T);
});

describe('crash mid-push (2)', () => {
  it('the server accepted the push but the answer was lost: the next run converges with no copies or duplicates', async () => {
    const { a, b } = await pair();
    a.addNote('one');
    a.addNote('two');
    a.addNote('three');
    let lost = 0;
    a.fetchHook = async (r, next) => {
      if (r.method === 'POST' && r.path.endsWith('/push')) { await (await next()).arrayBuffer(); lost++; throw new TypeError('fetch failed'); }
      return next();
    };
    await a.sync();
    expect(lost).toBeGreaterThan(0);
    expect(liveRecords()).toBe(3);          // the server did take them
    expect(a.status.getSnapshot().state).not.toBe('idle');
    a.fetchHook = null;
    const r = await a.sync();
    expect(r.conflictCopies).toBe(0);
    expect(a.notes()).toHaveLength(3);
    expect(liveRecords()).toBe(3);
    idle(a);
    await b.sync();
    expect(contents(b)).toEqual(['one', 'three', 'two']);
    await a.sync();
    expect(a.notes()).toHaveLength(3);
    expect(count(a, 'sync_opaque')).toBe(0);
  }, T);
});

describe('clock skew +/- 2 h (3)', () => {
  it('edits converge identically on both devices; a delete from the device running ahead can be restored by the other and the restore wins', async () => {
    const real = (): number => Date.now();
    const { a, b } = await pair({ now: () => real() + 2 * HOUR }, { now: () => real() - 2 * HOUR });
    a.addNote('shared');
    a.addNote('doomed');
    await a.sync();
    await b.sync();
    expect(b.notes()).toHaveLength(2);

    // Concurrent edits of the same note, each device on its own (skewed) clock.
    const aId = a.notes().find((n) => n.content === 'shared')!.note_id;
    const bId = b.notes().find((n) => n.content === 'shared')!.note_id;
    a.setContent(aId, 'edit from A (clock ahead)');
    b.setContent(bId, 'edit from B (clock behind)');
    await a.sync(); await b.sync(); await a.sync(); await b.sync();
    expect(contents(a)).toEqual(contents(b));
    expect(a.notes().length).toBeLessThanOrEqual(3);
    expect(contents(a).join('|')).toMatch(/edit from/);
    idle(a); idle(b);

    // A (ahead) deletes; B restores from trash; the restore must win on both devices.
    const doomed = a.notes().find((n) => n.content === 'doomed')!;
    a.sql.execute('DELETE FROM user_note WHERE note_id = ?', [doomed.note_id]);
    await a.sync();
    await b.sync();
    expect(contents(b)).not.toContain('doomed');
    const trash = await historyOf(b).deleted();
    const item = trash.items.find((i) => JSON.stringify(i.pt.d).includes('doomed'));
    expect(item).toBeTruthy();
    const rep = await historyOf(b).restore([item!.id]);
    expect(rep.restored).toContain(item!.id);
    await b.sync(); await a.sync(); await b.sync(); await a.sync();
    expect(contents(a)).toContain('doomed');
    expect(contents(b)).toContain('doomed');
    expect(contents(a)).toEqual(contents(b));
    expect(deadRecords()).toBe(0);
    idle(a); idle(b);
  }, T);
});

describe('reinstalled device (4)', () => {
  it('a fresh DB with a new device id gets everything, then restores an item it never had from Recently deleted', async () => {
    const { a, email } = await pair();
    a.addNote('kept');
    a.addNote('trashed long ago');
    await a.sync();
    a.sql.execute("DELETE FROM user_note WHERE content = 'trashed long ago'");
    await a.sync();

    const c = new Device(net, 0xc3);       // reinstall: nothing local, new device id
    await c.account.signIn(email, PASSWORD);
    await c.sync();
    expect(contents(c)).toEqual(['kept']);
    const trash = await historyOf(c).deleted();
    const item = trash.items.find((i) => JSON.stringify(i.pt.d).includes('trashed long ago'));
    expect(item).toBeTruthy();
    expect((await historyOf(c).restore([item!.id])).restored).toContain(item!.id);
    await c.sync(); await a.sync();
    expect(contents(c)).toEqual(['kept', 'trashed long ago']);
    expect(contents(a)).toEqual(['kept', 'trashed long ago']);
    idle(c); idle(a);
    expect(deadRecords()).toBe(0);
  }, T);
});

describe('two devices editing offline (5)', () => {
  it('same note edited on both, plus delete vs edit: the same deterministic result on both', async () => {
    const { a, b } = await pair();
    a.addNote('N base', 'n title');
    a.addNote('M base');
    await a.sync(); await b.sync();
    const [aN, aM] = ['N base', 'M base'].map((c) => a.notes().find((n) => n.content === c)!.note_id);
    const [bN, bM] = ['N base', 'M base'].map((c) => b.notes().find((n) => n.content === c)!.note_id);
    a.offline = true; b.offline = true;
    const t = Date.now();
    a.setContent(aN, 'N edited on A');
    b.setContent(bN, 'N edited on B');
    a.sql.execute('DELETE FROM user_note WHERE note_id = ?', [aM]);
    b.setContent(bM, 'M edited on B');
    a.setChangedMs('user_note', aN, t + 1000); b.setChangedMs('user_note', bN, t + 3000);
    a.setChangedMs('user_note', aM, t + 1000); b.setChangedMs('user_note', bM, t + 3000);
    a.offline = false; b.offline = false;
    for (const d of [a, b, a, b, a]) await d.sync();
    expect(contents(a)).toEqual(contents(b));
    expect(contents(a)).toContain('M edited on B');          // the newer edit beats the older delete
    expect(contents(a)).not.toContain('M base');
    expect(contents(a)).toContain('N edited on B');          // the later change wins; a losing side may survive as a copy
    expect(a.notes().length).toBeLessThanOrEqual(3);
    idle(a); idle(b);
    // Deterministic: syncing the other way round gives the same notes.
    const again = await pair();
    again.a.addNote('N base', 'n title'); again.a.addNote('M base');
    await again.a.sync(); await again.b.sync();
    const ids = (d: Device, c: string): number => d.notes().find((n) => n.content === c)!.note_id;
    again.a.offline = true; again.b.offline = true;
    const t2 = Date.now();
    again.a.setContent(ids(again.a, 'N base'), 'N edited on A');
    again.b.setContent(ids(again.b, 'N base'), 'N edited on B');
    again.a.sql.execute('DELETE FROM user_note WHERE note_id = ?', [ids(again.a, 'M base')]);
    again.b.setContent(ids(again.b, 'M base'), 'M edited on B');
    again.a.setChangedMs('user_note', ids(again.a, 'N edited on A'), t2 + 1000);
    again.b.setChangedMs('user_note', ids(again.b, 'N edited on B'), t2 + 3000);
    again.b.setChangedMs('user_note', ids(again.b, 'M edited on B'), t2 + 3000);
    again.a.offline = false; again.b.offline = false;
    for (const d of [again.b, again.a, again.b, again.a, again.b]) await d.sync();
    expect(contents(again.a)).toEqual(contents(a));
    expect(contents(again.b)).toEqual(contents(a));
  }, T);
});

describe('key rotation mid-sync (6)', () => {
  it('A rotates while B is mid-sync; B ends locked and signs in again, then converges; old-epoch records stay readable', async () => {
    const { a, b, email } = await pair();
    for (let i = 0; i < 3; i++) a.addNote(`old ${i}`);
    await a.sync(); await b.sync();

    let entered = false;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    b.fetchHook = async (_r, next) => { entered = true; await gate; return next(); };
    b.addNote('b mid-sync');
    const running = b.sync();
    for (let i = 0; i < 100 && !entered; i++) await sleep(10);
    expect(entered).toBe(true);

    await a.account.rotateKeys(PASSWORD);         // epoch 1; records on the server are still epoch 0
    a.addNote('new epoch note');
    await a.sync();
    release();
    await running;
    b.fetchHook = null;
    if (b.status.getSnapshot().state !== 'locked') await b.sync();
    expect(b.status.getSnapshot().state).toBe('locked');
    await b.account.signIn(email, PASSWORD);
    await b.sync(); await a.sync(); await b.sync();
    expect(contents(a)).toEqual(contents(b));
    expect(contents(a)).toEqual(['b mid-sync', 'new epoch note', 'old 0', 'old 1', 'old 2']);
    expect(count(a, 'sync_opaque') + count(b, 'sync_opaque')).toBe(0);

    // A fresh device reads the old-epoch and the new-epoch records alike; then a full re-encrypt keeps everything.
    const c = new Device(net, 0xc3);
    await c.account.signIn(email, PASSWORD);
    await c.sync();
    expect(contents(c)).toEqual(contents(a));
    expect(count(c, 'sync_opaque')).toBe(0);
    expect(a.account.consumeReencrypt()).toBeDefined();
    await a.engine!.reencryptAll();
    await b.sync(); await c.sync();
    expect(contents(b)).toEqual(contents(a));
    expect(contents(c)).toEqual(contents(a));
    idle(a); idle(b); idle(c);
  }, T);
});

describe('mode switch both ways (7)', () => {
  it('Recoverable -> Only I can unlock: an escrow copy taken before opens nothing sealed after; back to Recoverable: an email restore works', async () => {
    const { a, email } = await pair();
    for (let i = 0; i < 3; i++) a.addNote(`secret ${i}`);
    await a.sync();
    expect((await a.account.mode()).mode).toBe('recoverable');

    // The operator's view before the switch: the escrow wrap, opened with the server's escrow key, plus the wraps.
    const ring = createKeyRing({ masterKey: new Uint8Array(32).fill(7) });
    const acctRow = net.t.sql.queryOne<{ id: string; wrapped_idk: string; escrow_wrap: string; current_epoch: number }>('SELECT * FROM account')!;
    const ak = await openEscrow(deriveEscrowKeys(ring.escrowSeed), ring.unseal(acctRow.escrow_wrap, 'escrow_wrap', acctRow.id), acctRow.id);
    expect(ak).not.toBeNull();
    const keysets = net.t.sql.queryAll<{ epoch: number; wrapped_data_key: string }>('SELECT epoch, wrapped_data_key FROM keyset ORDER BY epoch')
      .map((r) => ({ epoch: r.epoch, wrappedDataKey: ring.unseal(r.wrapped_data_key, 'keyset', acctRow.id, r.epoch) }));
    const stolen = await Sync.unlockWithAccountKey(acctRow.id, ak!, ring.unseal(acctRow.wrapped_idk, 'wrapped_idk', acctRow.id), keysets, acctRow.current_epoch);
    const stolenCipher = Sync.createRecordCipher(stolen);
    const before = net.t.sql.queryAll<{ id: string; blob: Uint8Array }>('SELECT id, blob FROM record');
    expect(before).toHaveLength(3);
    for (const r of before) await expect(stolenCipher.open(r.id, r.blob)).resolves.toBeTruthy();   // control: it opened pre-switch data

    // Switch to Only I can unlock (rotates keys, drops the escrow, signs the other devices out), re-encrypt, write more.
    const code = await a.account.setMode('private', PASSWORD, { purgeHistory: true });
    expect(code.recoveryCode).toBeTruthy();
    expect(a.account.consumeReencrypt()).toBe(true);
    await a.engine!.reencryptAll();
    a.addNote('written after the switch');
    await a.sync();
    expect(net.t.sql.queryOne<{ escrow_wrap: unknown }>('SELECT escrow_wrap FROM account')!.escrow_wrap).toBeNull();
    expect((await a.account.mode()).mode).toBe('private');
    const after = net.t.sql.queryAll<{ id: string; blob: Uint8Array }>('SELECT id, blob FROM record');
    expect(after).toHaveLength(4);
    for (const r of after) await expect(stolenCipher.open(r.id, r.blob)).rejects.toBeDefined();
    // The stolen account key cannot unlock the new keyset either.
    const nowKeysets = net.t.sql.queryAll<{ epoch: number; wrapped_data_key: string }>('SELECT epoch, wrapped_data_key FROM keyset ORDER BY epoch')
      .map((r) => ({ epoch: r.epoch, wrappedDataKey: ring.unseal(r.wrapped_data_key, 'keyset', acctRow.id, r.epoch) }));
    const nowRow = net.t.sql.queryOne<{ wrapped_idk: string; current_epoch: number }>('SELECT wrapped_idk, current_epoch FROM account')!;
    await expect(Sync.unlockWithAccountKey(acctRow.id, ak!, ring.unseal(nowRow.wrapped_idk, 'wrapped_idk', acctRow.id), nowKeysets, nowRow.current_epoch))
      .rejects.toBeDefined();

    // Private -> Recoverable again, then lose the password: the emailed link restores everything.
    await a.account.setMode('recoverable', PASSWORD);
    expect((await a.account.mode()).mode).toBe('recoverable');
    const mailsBefore = net.t.mail.sent.length;
    await a.api.reset({ email });
    const { token } = await mailTo(net, email, /Reset/i, mailsBefore);
    const fresh = new Device(net, 0xd4);
    expect(await fresh.account.resetMode(token)).toBe('recoverable');
    await fresh.account.restoreWithEmailLink(token, PASSWORD3, { signIn: true });
    await fresh.sync();
    expect(contents(fresh)).toEqual(['secret 0', 'secret 1', 'secret 2', 'written after the switch']);
    expect(count(fresh, 'sync_opaque')).toBe(0);
    idle(fresh);
    // The new password works; the old one does not.
    const again = new Device(net, 0xe5);
    await expect(again.account.signIn(email, PASSWORD)).rejects.toBeDefined();
    await again.account.signIn(email, PASSWORD3);
    await again.sync();
    expect(contents(again)).toEqual(contents(fresh));
  }, T);

  it('Only I can unlock account: no escrow, an email link starts over instead of restoring', async () => {
    const email = freshEmail();
    const p = new Device(net, 0xa1);
    await p.account.signUp({ email, password: PASSWORD, consent: CONSENT, private: true });
    await p.api.verifyEmail({ token: (await mailTo(net, email, /Confirm/i)).token });
    expect((await p.account.mode()).mode).toBe('private');
    const m = net.t.mail.sent.length;
    await p.api.reset({ email });
    const { token } = await mailTo(net, email, /Reset/i, m);
    expect(await new Device(net, 0xb2).account.resetMode(token)).toBe('private');
  }, T);
});

describe('mass-delete brake on both sides (8)', () => {
  const seed = async (backups: string[]) => {
    const { a, b } = await pair({}, { onBackup: async (reason) => { backups.push(reason); } });
    a.sql.transaction(() => { for (let i = 0; i < 40; i++) a.addNote(`n${String(i).padStart(2, '0')}`); });
    await a.sync(); await b.sync();
    expect(b.notes()).toHaveLength(40);
    return { a, b };
  };
  const del30 = (a: Device): void => {
    a.sql.execute('DELETE FROM user_note WHERE note_id IN (SELECT note_id FROM user_note ORDER BY content LIMIT 30)');
  };

  it('A: 30 deletes pause the push until confirmDeletes; B: receiving 30 pauses with a backup and keepMine keeps them', async () => {
    const backups: string[] = [];
    const { a, b } = await seed(backups);
    backups.length = 0;
    del30(a);
    await a.sync();
    expect(a.status.getSnapshot().paused).toMatchObject({ direction: 'send', deletes: 30 });
    expect(deadRecords()).toBe(0);
    expect(liveRecords()).toBe(40);
    await a.engine!.confirmDeletes('send');
    expect(a.status.getSnapshot().paused).toBeUndefined();
    expect(deadRecords()).toBe(30);

    await b.sync();
    expect(b.status.getSnapshot().paused).toMatchObject({ direction: 'receive', deletes: 30 });
    expect(backups).toContain('large-change');
    expect(b.notes()).toHaveLength(40);          // nothing applied yet
    await b.engine!.keepMine();
    expect(b.status.getSnapshot().paused).toBeUndefined();
    expect(b.notes()).toHaveLength(40);
    await b.sync(); await a.sync(); await b.sync();
    expect(b.notes()).toHaveLength(40);
    expect(a.notes()).toHaveLength(40);          // B's kept copies come back to A
    expect(deadRecords()).toBe(0);
    idle(a); idle(b);
  }, T);

  it('B can also confirm: the 30 deletes are applied', async () => {
    const { a, b } = await seed([]);
    del30(a);
    await a.sync();
    await a.engine!.confirmDeletes('send');
    await b.sync();
    expect(b.status.getSnapshot().paused?.direction).toBe('receive');
    await b.engine!.confirmDeletes('receive');
    expect(b.notes()).toHaveLength(10);
    expect(b.status.getSnapshot().paused).toBeUndefined();
  }, T);

  it('A: keepDeleted rebuilds the held notes and nothing is deleted on the server', async () => {
    const { a } = await seed([]);
    del30(a);
    await a.sync();
    expect(a.status.getSnapshot().paused?.direction).toBe('send');
    const rep = await a.engine!.keepDeleted();
    expect(rep.restored).toBe(30);
    expect(a.notes()).toHaveLength(40);
    await a.sync();
    expect(deadRecords()).toBe(0);
    expect(a.status.getSnapshot().paused).toBeUndefined();
  }, T);
});

describe('history: restore with links (9)', () => {
  it('a deleted note with links shows up in the other device\'s trash; restore withLinks brings the links back, without them it does not', async () => {
    const { a, b } = await pair();
    const link = (d: Device, id: number, v: number): void => { d.sql.execute('INSERT INTO note_verse_link (note_id, verse_id_start, verse_id_end) VALUES (?, ?, ?)', [id, v, v]); };
    const n1 = a.addNote('linked note');
    link(a, n1, 1001001); link(a, n1, 1001002);
    const n2 = a.addNote('second linked note');
    link(a, n2, 1001003);
    await a.sync(); await b.sync();
    expect(count(b, 'note_verse_link')).toBe(3);
    b.sql.execute("DELETE FROM user_note WHERE content IN ('linked note', 'second linked note')");
    expect(count(b, 'note_verse_link')).toBe(0);
    await b.sync(); await a.sync();
    expect(a.notes()).toHaveLength(0);
    expect(count(a, 'note_verse_link')).toBe(0);

    const h = historyOf(a);
    const trash = await h.deleted();
    const note1 = trash.items.find((i) => JSON.stringify(i.pt.d).includes('"linked note"') || i.pt.d.content === 'linked note')!;
    const note2 = trash.items.find((i) => i.pt.d.content === 'second linked note')!;
    expect(note1 && note2).toBeTruthy();
    const r1 = await h.restore([note1.id], { withLinks: true });
    expect(r1.restored.length).toBe(3);          // the note and its two links
    expect(count(a, 'note_verse_link')).toBe(2);
    const r2 = await historyOf(a).restore([note2.id], { withLinks: false });
    expect(r2.restored).toEqual([note2.id]);
    expect(count(a, 'note_verse_link')).toBe(2);
    await a.sync(); await b.sync();
    expect(contents(b)).toEqual(['linked note', 'second linked note']);
    expect(count(b, 'note_verse_link')).toBe(2);
    idle(a); idle(b);
  }, T);

  it('without HistoryClient: the server history of a note decrypts with the device cipher', async () => {
    const { a } = await pair();
    const id = a.addNote('v1');
    await a.sync();
    a.setContent(id, 'v2');
    await a.sync();
    const res = await a.api.history({ kind: 'activity' });
    expect(res.items.length).toBeGreaterThan(0);
    const cipher = Sync.createRecordCipher(a.account.unlocked!);
    const item = res.items.find((i) => i.before)!;
    const pt = await cipher.open(item.id, Buffer.from(item.before!.blob, 'base64url'));
    expect(JSON.stringify(pt.d)).toContain('v1');
  }, T);
});

describe('sync my writing (10)', () => {
  const W: DeviceOptions = { syncWritingDefault: false, extKvSyncs: () => true };
  const settingsOf = (d: Device): boolean => d.engine!.getSyncWriting();
  /** 64-byte windows of a ciphertext, for a byte scan of the server database. */
  const windows = (blob: Uint8Array): Buffer[] => [0, 1, 2, 3].map((i) => Buffer.from(blob).subarray(100 + i * 150, 164 + i * 150));
  const dbHas = (ws: Buffer[]): boolean => { const bytes = net.t.sql.db.serialize(); return ws.some((w) => bytes.includes(w)); };

  it('is off by default: no writing record reaches the server, general data still syncs', async () => {
    const { a, b } = await pair(W, W);
    a.setExt('x', 'k', 'v');
    await a.sync();
    const base = liveRecords();
    a.addNote('private diary');
    a.addNote('another');
    await a.sync();
    expect(liveRecords()).toBe(base);
    expect(a.status.getSnapshot().localOnly).toBe(2);
    expect(a.status.getSnapshot().pending).toBe(0);
    await b.sync();
    expect(b.notes()).toHaveLength(0);
    expect(b.ext()).toEqual([{ extension_id: 'x', key: 'k', value: 'v' }]);
    expect(a.notes()).toHaveLength(2);
    expect(settingsOf(a)).toBe(false);
  }, T);

  it('on -> off purges the server copies and history; both devices keep their notes; a new device follows and uploads nothing; off -> on merges without copies', async () => {
    const { a, b, email } = await pair(W, W);
    a.setExt('x', 'k', 'v');
    await a.sync();
    const base = liveRecords();
    await a.engine!.setSyncWriting(true);
    await b.sync();
    expect(settingsOf(b)).toBe(true);
    const general = new Set(net.t.sql.queryAll<{ id: string }>('SELECT id FROM record').map((r) => r.id));   // ext + settings
    a.addNote('writing one');
    const two = a.addNote('writing two');
    await a.sync();
    a.setContent(two, 'writing two, edited');      // creates a history version on the server
    await a.sync(); await b.sync();
    expect(b.notes()).toHaveLength(2);
    const noteIds = net.t.sql.queryAll<{ id: string; blob: Uint8Array }>('SELECT id, blob FROM record').filter((r) => !general.has(r.id));
    expect(noteIds).toHaveLength(2);
    expect(liveRecords()).toBe(base + 3);              // the ext record, the settings record and the two notes
    const versionRows = (): number => net.t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record_version')!.n;
    expect(versionRows()).toBeGreaterThan(0);
    const ids = new Set(noteIds.map((r) => r.id));
    const histIds = (): number => net.t.sql.queryAll<{ record_id: string }>('SELECT record_id FROM record_version').filter((r) => ids.has(r.record_id)).length;
    expect(histIds()).toBeGreaterThan(0);
    const noteBlobs = noteIds.map((r) => windows(r.blob));
    expect(noteBlobs.some((w) => dbHas(w))).toBe(true);   // control: the scan can see ciphertext in the file

    // Turn off (the UI asks for the password): the purge pass removes the notes and their history.
    await a.engine!.setSyncWriting(false, { currentAuthKey: await a.account.currentAuthKeyFor(PASSWORD) });
    await b.sync(); await a.sync(); await b.sync();
    expect(settingsOf(a)).toBe(false);
    expect(settingsOf(b)).toBe(false);
    // The ext record and the settings record are still on the server; the two notes are not.
    expect(net.t.sql.queryAll<{ id: string }>('SELECT id FROM record').filter((r) => ids.has(r.id))).toHaveLength(0);
    expect(liveRecords()).toBe(base + 1);
    expect(histIds()).toBe(0);
    expect(deadRecords()).toBe(0);                        // no tombstones: nothing is propagated as a delete
    // Ciphertext of the purged notes is gone from the database bytes .
    expect(noteBlobs.filter((w) => dbHas(w))).toHaveLength(0);
    // Both devices keep their notes.
    expect(contents(a)).toEqual(['writing one', 'writing two, edited']);
    expect(contents(b)).toEqual(['writing one', 'writing two, edited']);
    expect(a.status.getSnapshot().localOnly).toBe(2);

    // A second device signs in: it follows the account setting (off) and uploads nothing.
    const recBefore = net.t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record')!.n;
    const c = new Device(net, 0xc3, W);
    await c.account.signIn(email, PASSWORD);
    c.addNote('c written before first sync');
    await c.sync();
    expect(settingsOf(c)).toBe(false);
    expect(net.t.sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM record')!.n).toBe(recBefore);
    expect(c.notes()).toHaveLength(1);
    expect(c.status.getSnapshot().localOnly).toBe(1);

    // An edit made while off, then off -> on: everything re-uploads and merges with no conflict copies.
    const edited = a.notes().find((n) => n.content === 'writing one')!;
    a.setContent(edited.note_id, 'writing one, edited while off');
    await a.engine!.setSyncWriting(true);
    await a.sync(); await b.sync(); await c.sync();
    let copies = 0;
    for (const d of [b, a, c, b, a, c]) copies += (await d.sync()).conflictCopies;
    expect(copies).toBe(0);
    const want = ['c written before first sync', 'writing one, edited while off', 'writing two, edited'];
    for (const d of [a, b, c]) { expect(contents(d)).toEqual(want); expect(settingsOf(d)).toBe(true); idle(d); }
    expect(deadRecords()).toBe(0);
  }, T);
});

describe('unverified email (11)', () => {
  it('cannot reset or restore a username account', async () => {
    const user = new Device(net, 0xa1);
    await user.account.signUp({ username: 'quiet-reader', password: PASSWORD, consent: CONSENT });
    user.addNote('mine');
    await user.sync();
    const email = freshEmail();
    await user.account.addOrChangeEmail(email, PASSWORD);        // pending until the verification link is used
    const verifyMail = await mailTo(net, email, /Confirm/i);
    const sentBefore = net.t.mail.sent.length;

    await user.api.reset({ email });
    await sleep(300);
    expect(net.t.mail.sent.slice(sentBefore).filter((m) => m.to === email && /Reset/i.test(m.subject))).toHaveLength(0);

    // A verification token is not a reset token.
    const other = new Device(net, 0xb2);
    await expect(other.api.resetCheck(verifyMail.token)).rejects.toBeDefined();
    await expect(other.account.restoreWithEmailLink(verifyMail.token, PASSWORD2, { signIn: true })).rejects.toBeDefined();
    await expect(other.account.startOver(verifyMail.token, PASSWORD2, email)).rejects.toBeDefined();
    // The account is untouched: the old password still signs in and the data is intact.
    const again = new Device(net, 0xc3);
    await again.account.signIn('quiet-reader', PASSWORD);
    await again.sync();
    expect(contents(again)).toEqual(['mine']);
  }, T);
});

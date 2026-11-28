/** ChangeTracker 0235 additions: batches (D11), reseal (D11b), categories and "Sync my writing" (section 13, 14 A1-A7). */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TestSqliteProvider } from '../../helpers/TestSqliteProvider';
import { createUserSchema } from '../../../Data/UserSchema';
import { createChangeTracker, coreTrackedTables, type ChangeTracker } from '../../../Sync/tracking/ChangeTracker';
import { SYSTEM_BATCH } from '../../../Sync/api';

const RID = (n: number): string => n.toString(16).padStart(32, '0');

let db: TestSqliteProvider;
let tracker: ChangeTracker;

interface Rec {
  table_name: string; local_key: string; dirty: number; deleted: number; server_seq: number | null; hlc: string | null;
  record_id: string | null; batch: string | null; reseal: number; cat: string | null; rev: number; base_json: string | null;
}
const rec = (kind: string, key: number | string): Rec | undefined =>
  db.queryOne<Rec>('SELECT * FROM sync_record WHERE table_name = ? AND local_key = ?', [kind, String(key)]);
const addNote = (content = 'n'): number => db.execute('INSERT INTO user_note (content) VALUES (?)', [content]).lastInsertRowId!;
const addXref = (): number => db.execute(
  'INSERT INTO user_cross_reference (from_verse_id_start, from_verse_id_end, to_verse_id_start, to_verse_id_end) VALUES (1, 1, 2, 2)',
).lastInsertRowId!;
const synced = (kind: string, key: number, seq: number): void =>
  tracker.markSynced(kind, String(key), { recordId: RID(seq), serverSeq: seq, hlc: `h${seq}`, baseJson: '{}', deleted: false });
const setMs = (kind: string, key: number, ms: number): void => {
  db.execute('UPDATE sync_record SET changed_ms = ? WHERE table_name = ? AND local_key = ?', [ms, kind, String(key)]);
};

beforeEach(() => {
  db = new TestSqliteProvider(':memory:');
  createUserSchema(db);
  tracker = createChangeTracker(db);
});
afterEach(() => db.close());

describe('install (0235 columns)', () => {
  it('adds batch, reseal and cat to a sync_record created before 0235, keeping its rows', () => {
    db.exec(`CREATE TABLE sync_record (table_name TEXT NOT NULL, local_key TEXT NOT NULL, record_id TEXT UNIQUE,
      changed_ms INTEGER NOT NULL, rev INTEGER NOT NULL DEFAULT 1, hlc TEXT, server_seq INTEGER,
      dirty INTEGER NOT NULL DEFAULT 1, deleted INTEGER NOT NULL DEFAULT 0, base_json TEXT, PRIMARY KEY (table_name, local_key));
      INSERT INTO sync_record (table_name, local_key, changed_ms, dirty) VALUES ('user_note', '7', 1, 0);`);
    tracker.install(coreTrackedTables());
    const cols = db.queryAll<{ name: string }>('PRAGMA table_info(sync_record)').map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['batch', 'reseal', 'cat']));
    expect(rec('user_note', 7)).toMatchObject({ batch: null, reseal: 0, cat: null, dirty: 0 });
    tracker.install(coreTrackedTables()); // idempotent
  });

  it('enrols existing rows with the SYSTEM batch; later changes reset the batch', () => {
    const a = addNote('before');
    tracker.install(coreTrackedTables());
    expect(rec('user_note', a)!.batch).toBe(SYSTEM_BATCH);
    const b = addNote('after');
    expect(rec('user_note', b)!.batch).toBeNull();
    db.execute("UPDATE user_note SET content = 'x' WHERE note_id = ?", [a]);
    expect(rec('user_note', a)!.batch).toBeNull();
  });
});

describe('triggers and touch (0235)', () => {
  beforeEach(() => tracker.install(coreTrackedTables()));

  it('every change resets batch and reseal; insert/update reset cat, delete keeps it', () => {
    const a = addNote();
    synced('user_note', a, 1);
    db.execute("UPDATE sync_record SET batch = 'aaaaaaaaaaaaaaaa', reseal = 1, cat = 'w', dirty = 1");
    db.execute("UPDATE user_note SET content = 'y' WHERE note_id = ?", [a]);
    expect(rec('user_note', a)).toMatchObject({ batch: null, reseal: 0, cat: null });
    db.execute("UPDATE sync_record SET batch = 'aaaaaaaaaaaaaaaa', reseal = 1, cat = 'w'");
    db.execute('DELETE FROM user_note WHERE note_id = ?', [a]);
    expect(rec('user_note', a)).toMatchObject({ deleted: 1, dirty: 1, batch: null, reseal: 0, cat: 'w' });

    tracker.touch('bn.file', 'f1');
    db.execute("UPDATE sync_record SET batch = 'aaaaaaaaaaaaaaaa', reseal = 1, cat = 'w' WHERE table_name = 'bn.file'");
    tracker.touch('bn.file', 'f1');
    expect(rec('bn.file', 'f1')).toMatchObject({ batch: null, reseal: 0, cat: null });
  });

  it('A7: a delete forgets a row only when it has neither a server seq nor an HLC', () => {
    const never = addNote('never');
    const detached = addNote('detached');
    const onServer = addNote('server');
    db.execute("UPDATE sync_record SET hlc = 'h1', record_id = ? WHERE local_key = ?", [RID(5), String(detached)]);
    synced('user_note', onServer, 2);
    db.execute('DELETE FROM user_note');
    expect(rec('user_note', never)).toBeUndefined();
    expect(rec('user_note', detached)).toMatchObject({ deleted: 1, dirty: 1, hlc: 'h1', server_seq: null });
    expect(rec('user_note', onServer)).toMatchObject({ deleted: 1, dirty: 1 });

    tracker.touch('bn.file', 'a');
    tracker.touch('bn.file', 'b');
    db.execute("UPDATE sync_record SET hlc = 'h' WHERE table_name = 'bn.file' AND local_key = 'b'");
    tracker.touch('bn.file', 'a', { deleted: true });
    tracker.touch('bn.file', 'b', { deleted: true });
    expect(rec('bn.file', 'a')).toBeUndefined();
    expect(rec('bn.file', 'b')).toMatchObject({ deleted: 1, dirty: 1 });
  });
});

describe('markSynced (0235)', () => {
  beforeEach(() => tracker.install(coreTrackedTables()));

  it('clears batch and reseal on its clean path; the expectRev mismatch path keeps the batch and clears reseal', () => {
    const a = addNote();
    const b = addNote();
    db.execute("UPDATE sync_record SET batch = 'bbbbbbbbbbbbbbbb', reseal = 1");
    const [ra, rb] = tracker.dirty(10);
    tracker.markSynced('user_note', String(a), { recordId: RID(1), serverSeq: 1, hlc: 'h', baseJson: '{}', deleted: false, expectRev: ra.rev });
    expect(rec('user_note', a)).toMatchObject({ dirty: 0, batch: null, reseal: 0 });
    tracker.markSynced('user_note', String(b), { recordId: RID(2), serverSeq: 2, hlc: 'h', baseJson: '{}', deleted: false, expectRev: rb.rev + 7 });
    expect(rec('user_note', b)).toMatchObject({ dirty: 1, batch: 'bbbbbbbbbbbbbbbb', reseal: 0, server_seq: 2 });
  });

  it('a live clean write re-categorises the row; a tombstone keeps its category', () => {
    const a = addNote();
    synced('user_note', a, 1);
    db.execute("UPDATE sync_record SET cat = 'w'");
    tracker.markSynced('user_note', String(a), { recordId: RID(1), serverSeq: 3, hlc: 'h', baseJson: null, deleted: true });
    expect(rec('user_note', a)!.cat).toBe('w');
    tracker.markSynced('user_note', String(a), { recordId: RID(1), serverSeq: 4, hlc: 'h', baseJson: '{}', deleted: false });
    expect(rec('user_note', a)!.cat).toBeNull();
  });
});

describe('assignBatches / stampBatch (D11)', () => {
  beforeEach(() => tracker.install(coreTrackedTables()));

  it('groups rows within the gap, caps a batch at the span, persists ids and skips reseal / already batched rows', () => {
    const keys = Array.from({ length: 8 }, () => addNote());
    // 0, 1500, 3000 (gaps ok) | 6000 (gap 3000) | 7500 is a reseal (skipped), so 9000 is 3000 after 6000 | 10500 | 17000
    const ms = [0, 1500, 3000, 6000, 7500, 9000, 10500, 17000];
    keys.forEach((k, i) => setMs('user_note', k, ms[i] + 100_000));
    db.execute("UPDATE sync_record SET reseal = 1 WHERE local_key = ?", [String(keys[4])]);
    let n = 0;
    const ids = ['1111111111111111', '2222222222222222', '3333333333333333', '4444444444444444'];
    expect(tracker.assignBatches(2000, 10_000, () => ids[n++])).toBe(7);
    const batchOf = (k: number): string | null => rec('user_note', k)!.batch;
    expect(keys.map(batchOf)).toEqual([ids[0], ids[0], ids[0], ids[1], null, ids[2], ids[2], ids[3]]);
    // Stable: a second pass assigns nothing new.
    expect(tracker.assignBatches(2000, 10_000, () => 'ffffffffffffffff')).toBe(0);
    tracker.stampBatch([{ kind: 'user_note', localKey: String(keys[4]) }], '9999999999999999');
    expect(batchOf(keys[4])).toBe('9999999999999999');
  });

  it('the span cap splits a long chain of close edits', () => {
    const keys = Array.from({ length: 13 }, () => addNote());
    keys.forEach((k, i) => setMs('user_note', k, 50_000 + i * 1000));
    let n = 0;
    tracker.assignBatches(2000, 10_000, () => String(++n).padStart(16, '0'));
    const batches = keys.map((k) => rec('user_note', k)!.batch);
    expect(new Set(batches.slice(0, 11)).size).toBe(1);   // 0..10 s
    expect(batches[11]).not.toBe(batches[0]);
    expect(batches[12]).toBe(batches[11]);
  });
});

describe('"Sync my writing" bookkeeping (section 13, 14 A1-A7)', () => {
  beforeEach(() => tracker.install(coreTrackedTables()));

  it('dirty / pendingCount leave writing rows out while writing_off is set; localOnlyCount counts them', () => {
    const n = addNote();
    const x = addXref();
    tracker.categorise(({ kind }) => (kind === 'user_note' ? 'w' : 'g'));
    expect(rec('user_note', n)!.cat).toBe('w');
    expect(rec('user_cross_reference', x)!.cat).toBe('g');
    expect(tracker.pendingCount()).toBe(2);
    expect(tracker.localOnlyCount()).toBe(0);
    tracker.state.set('writing_off', '1');
    expect(tracker.dirty(10).map((d) => d.kind)).toEqual(['user_cross_reference']);
    expect(tracker.pendingCount()).toBe(1);
    expect(tracker.localOnlyCount()).toBe(1);
    // An uncategorised row is not held back (the engine categorises before every push).
    addNote();
    expect(tracker.pendingCount()).toBe(2);
  });

  it('writingRecordIds / detachWriting keep base_json and hlc, set SYSTEM, bump rev; stampWriting', () => {
    const a = addNote();
    const b = addNote();
    const x = addXref();
    synced('user_note', a, 1);
    synced('user_note', b, 2);
    synced('user_cross_reference', x, 3);
    db.execute('DELETE FROM user_note WHERE note_id = ?', [b]);     // a synced writing tombstone
    tracker.categorise(({ kind }) => (kind === 'user_note' ? 'w' : 'g'));
    expect(tracker.writingRecordIds()).toEqual([RID(1), RID(2)]);
    const revA = rec('user_note', a)!.rev;
    expect(tracker.detachWriting([RID(1)])).toBe(1);
    expect(rec('user_note', a)).toMatchObject({ server_seq: null, dirty: 1, batch: SYSTEM_BATCH, hlc: 'h1', base_json: '{}', rev: revA + 1 });
    expect(tracker.detachWriting()).toBe(1);
    expect(rec('user_note', b)).toMatchObject({ server_seq: null, dirty: 1, deleted: 1, hlc: 'h2' });
    expect(rec('user_cross_reference', x)).toMatchObject({ server_seq: 3, dirty: 0 });
    expect(tracker.writingRecordIds()).toEqual([]);
    db.execute('UPDATE sync_record SET batch = NULL');
    tracker.stampWriting(SYSTEM_BATCH);
    expect(rec('user_note', a)!.batch).toBe(SYSTEM_BATCH);
    expect(rec('user_cross_reference', x)!.batch).toBeNull();
  });

  it('resetForNewAccount: SYSTEM batch, first_backup_done and purge_gen cleared, settings kept and dirty without a seq', () => {
    const a = addNote();
    synced('user_note', a, 1);
    tracker.state.set('first_backup_done', '1');
    tracker.state.set('purge_gen', '4');
    tracker.state.set('settings_json', '{"syncWriting":true,"purgeGen":4}');
    tracker.state.set('settings_seq', '9');
    tracker.state.set('settings_dirty', '0');
    tracker.resetForNewAccount([]);
    expect(rec('user_note', a)).toMatchObject({ batch: SYSTEM_BATCH, dirty: 1, server_seq: null });
    expect(tracker.state.get('first_backup_done')).toBeUndefined();
    expect(tracker.state.get('purge_gen')).toBeUndefined();
    expect(tracker.state.get('settings_seq')).toBeUndefined();
    expect(tracker.state.get('settings_json')).toBe('{"syncWriting":true,"purgeGen":4}');
    expect(tracker.state.get('settings_dirty')).toBe('1');
  });
});

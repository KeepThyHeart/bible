// @vitest-environment node
/**
 * 0235 web host: history actions, engine actions (Sync my writing, brake), username accounts, automatic backups.
 * Same harness as `syncHost.test.ts`: real in-process sync server, real workers over in-memory sqlite-wasm.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@bible/sync-server', async () => await import('../../../../../packages/sync-server/src/index'));
vi.mock('@bible/core', async () => {
  const b = await import('@bible/core/browser');
  return { Crypto: b.Crypto, Sync: b.Sync };
});

import type { Sync } from '@bible/core/browser';
import {
  CONSENT, PASSWORD, WRONG_PASSWORD, WireFailure, createBrowser, findSecrets, freshEmail, loadSqlite, serverRecordCount,
  signUpVerified, startWorker, startWorld, until, type Sqlite3, type World,
} from './__testing__/syncWorld';

let sqlite3: Sqlite3;
beforeAll(async () => { sqlite3 = await loadSqlite(); }, 60_000);
let world: World | null = null;
afterEach(async () => { await world?.close(); world = null; });
const setup = async (): Promise<World> => (world = await startWorld(sqlite3));
const T = 60_000;

async function code(p: Promise<unknown>): Promise<string | undefined> {
  const r = await p.then(() => null, (e: unknown) => e);
  return r instanceof WireFailure ? r.code : `no failure: ${String(r)}`;
}
const engine = (w: ReturnType<typeof startWorker>, method: string, ...args: unknown[]) =>
  w.request({ op: 'sync', action: 'engine', method: method as never, args });
const hist = (w: ReturnType<typeof startWorker>, method: string, ...args: unknown[]) =>
  w.request({ op: 'sync', action: 'history', method: method as never, args });
function addNote(sql: Sync.ISql, content: string): number {
  return sql.execute('INSERT INTO user_note (title, content) VALUES (?, ?)', ['t', content]).lastInsertRowId!;
}
const noteCount = (sql: Sync.ISql) => sql.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM user_note')!.n;

describe('0235 protocol allow-lists', () => {
  it('rejects unknown account, history and engine methods; an auth key can never be asked for', async () => {
    const w = await setup();
    const a = startWorker(sqlite3, createBrowser(w, 'A'));
    await signUpVerified(w, a, freshEmail());
    expect(await code(a.account('currentAuthKeyFor', PASSWORD))).toBe('unknown_method');
    expect(await code(hist(a, 'constructor'))).toBe('unknown_method');
    expect(await code(engine(a, 'stop'))).toBe('unknown_method');
  }, T);

  it('history and engine calls need a signed-in session', async () => {
    const w = await setup();
    const a = startWorker(sqlite3, createBrowser(w, 'A'));
    await a.configure();
    expect(await code(hist(a, 'deleted'))).toBe('not_signed_in');
    expect(await code(engine(a, 'getSyncWriting'))).toBe('not_signed_in');
  }, T);
});

describe('0235 username accounts', () => {
  it('signs up with a username only, signs in by username on another browser, and shows no email', async () => {
    const w = await setup();
    const a = startWorker(sqlite3, createBrowser(w, 'A'));
    const b = startWorker(sqlite3, createBrowser(w, 'B'));
    await a.configure();
    const res = (await a.account('signUp', { username: 'Alice_1', password: PASSWORD }, CONSENT)) as { recoveryCode: string };
    expect(res.recoveryCode).toBeTruthy();
    const status = (await a.sync('status')) as Sync.SyncStatus;
    expect(status.accountEmail).toBeUndefined();
    expect(await a.request({ op: 'sync', action: 'login' })).toBe('Alice_1');
    expect(await a.account('profile')).toEqual({ username: 'alice_1' });
    expect(await a.account('mode')).toMatchObject({ mode: 'private' });

    await b.configure();
    expect(await b.account('signIn', 'alice_1', PASSWORD)).toBeNull();
    expect(await b.account('profile')).toEqual({ username: 'alice_1' });
    // no email verification gating for a username account: the engine runs
    expect(['idle', 'syncing']).toContain(((await b.sync('status')) as Sync.SyncStatus).state);
    await a.account('signOut', { wipeLocal: false });
    expect(await code(a.account('signIn', 'alice_1', WRONG_PASSWORD))).toBe('invalid_credentials');
  }, T);

  it('resendEmailVerification is allowed and does nothing without a pending email (review 1 #8)', async () => {
    const w = await setup();
    const a = startWorker(sqlite3, createBrowser(w, 'A'));
    await a.configure();
    await a.account('signUp', { username: 'resend_name', password: PASSWORD }, CONSENT);
    expect(await a.account('resendEmailVerification')).toBeNull();
  }, T);

  it('a taken username answers conflict_username', async () => {
    const w = await setup();
    const a = startWorker(sqlite3, createBrowser(w, 'A'));
    const b = startWorker(sqlite3, createBrowser(w, 'B'));
    await a.configure();
    await a.account('signUp', { username: 'taken_name', password: PASSWORD }, CONSENT);
    await b.configure();
    expect(await code(b.account('signUp', { username: 'taken_name', password: PASSWORD }, CONSENT))).toBe('conflict_username');
  }, T);
});

describe('0235 "Sync my writing"', () => {
  it('is off after sign-up by default; on uploads notes; off needs the password, purges the server and keeps local notes', async () => {
    const w = await setup();
    const a = startWorker(sqlite3, createBrowser(w, 'A'));
    await signUpVerified(w, a, freshEmail(), true, false);
    expect(await engine(a, 'getSyncWriting')).toBe(false);
    addNote(await a.sql(), 'private words');
    await a.sync('syncNow');
    const base = serverRecordCount(w);

    expect(await engine(a, 'setSyncWriting', true)).toBeNull();
    expect(await engine(a, 'getSyncWriting')).toBe(true);
    await a.sync('syncNow');
    expect(serverRecordCount(w)).toBeGreaterThan(base);

    // off: a wrong password refuses and changes nothing; the right one purges
    const withWriting = serverRecordCount(w);
    expect(await code(engine(a, 'setSyncWriting', false, WRONG_PASSWORD))).toBe('invalid_credentials');
    expect(await engine(a, 'getSyncWriting')).toBe(true);
    expect(serverRecordCount(w)).toBe(withWriting);
    expect(await code(engine(a, 'setSyncWriting', false))).toBe('bad_request');
    expect(await engine(a, 'setSyncWriting', false, PASSWORD)).toBeNull();
    expect(await engine(a, 'getSyncWriting')).toBe(false);
    await until(() => serverRecordCount(w) <= base, 'server copies purged');
    expect(noteCount(await a.sql())).toBe(1);
  }, T);

  it('no auth key or password appears in anything the worker answered or emitted', async () => {
    const w = await setup();
    const browser = createBrowser(w, 'A');
    const a = startWorker(sqlite3, browser);
    await signUpVerified(w, a, freshEmail());
    await engine(a, 'setSyncWriting', false, PASSWORD);
    expect(findSecrets(browser.seen, { password: PASSWORD })).toEqual([]);
  }, T);
});

describe('0235 history actions', () => {
  it('lists a deleted note without its plaintext, restores it by id, and shows the batch in Activity', async () => {
    const w = await setup();
    const a = startWorker(sqlite3, createBrowser(w, 'A'));
    await signUpVerified(w, a, freshEmail());
    const sql = await a.sql();
    addNote(sql, 'a verse reflection');
    await a.sync('syncNow');
    sql.execute('DELETE FROM user_note');
    await a.sync('syncNow');
    await until(async () => ((await hist(a, 'deleted')) as { items: unknown[] }).items.length > 0, 'deleted list');

    const page = (await hist(a, 'deleted')) as { items: Array<Record<string, unknown>> };
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).not.toHaveProperty('pt');
    const id = page.items[0].id as string;

    const report = (await hist(a, 'restore', [id], { withLinks: true })) as { restored: string[]; skipped: unknown[] };
    expect(report.restored).toContain(id);
    expect(noteCount(sql)).toBe(1);

    const act = (await hist(a, 'activity')) as { batches: Array<{ id: string; items: unknown[] }> };
    expect(act.batches.length).toBeGreaterThan(0);
    const versions = (await hist(a, 'versions', id)) as Array<Record<string, unknown>>;
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) expect(v).not.toHaveProperty('pt');
  }, T);
});

describe('0235 note -> record id', () => {
  it('maps a local note to its sync record id; unknown notes and kinds answer null / bad_request', async () => {
    const w = await setup();
    const a = startWorker(sqlite3, createBrowser(w, 'A'));
    await signUpVerified(w, a, freshEmail());
    const sql = await a.sql();
    const noteId = addNote(sql, 'a verse reflection');
    await a.sync('syncNow');
    await until(async () => typeof (await hist(a, 'recordFor', 'user_note', String(noteId))) === 'string', 'record id');
    expect(await hist(a, 'recordFor', 'user_note', '99999')).toBeNull();
    expect(await code(hist(a, 'recordFor', 'not_a_kind', '1'))).toBe('bad_request');
    expect(await code(hist(a, 'recordFor', 'user_note'))).toBe('bad_request');
  }, T);
});

describe('0235 automatic backups', () => {
  it('writes an event backup before the first sync, never an unsanitised name, and clears it on wipe', async () => {
    const w = await setup();
    const browser = createBrowser(w, 'A');
    const a = startWorker(sqlite3, browser);
    const email = freshEmail();
    await signUpVerified(w, a, email);
    await until(() => browser.opfs.files().size > 0, 'first backup');
    const names = [...browser.opfs.files().keys()];
    expect(names.every((n) => /^kth-(daily|event)-\d{13}\.zip$/.test(n))).toBe(true);
    expect(names.some((n) => n.startsWith('kth-event-'))).toBe(true);
    expect(names.join()).not.toContain(email);

    await a.account('signOut', { wipeLocal: true });
    expect(browser.opfs.hasDir()).toBe(false);
  }, T);

  it('lists the backups (names only) and hands over bytes only for a listed name (review 2 #2)', async () => {
    const w = await setup();
    const browser = createBrowser(w, 'A');
    const a = startWorker(sqlite3, browser);
    await signUpVerified(w, a, freshEmail());
    await until(() => browser.opfs.files().size > 0, 'first backup');
    const list = (await a.request({ op: 'sync', action: 'backups', method: 'list' })) as Array<{ name: string; kind: string; at: number; size: number }>;
    expect(list.length).toBeGreaterThan(0);
    expect(Object.keys(list[0]).sort()).toEqual(['at', 'kind', 'name', 'size']);
    const bytes = (await a.request({ op: 'sync', action: 'backups', method: 'read', args: [list[0].name] })) as Uint8Array;
    expect(bytes.length).toBe(list[0].size);
    expect(bytes[0]).toBe(0x50);   // a zip ("PK")
    const read = (...args: unknown[]) => a.request({ op: 'sync', action: 'backups', method: 'read', args });
    expect(await code(read('../etc/passwd'))).toBe('bad_request');
    expect(await code(read('kth-event-0000000000001.zip'))).toBe('not_found');
    expect(await code(read(42))).toBe('bad_request');
    expect(await code(a.request({ op: 'sync', action: 'backups', method: 'delete' as never }))).toBe('unknown_method');
  }, T);

  it('a failed backup sets the backup_failed warning and does not stop sync', async () => {
    const w = await setup();
    const browser = createBrowser(w, 'A');
    browser.opfs.failWrites = true;
    const a = startWorker(sqlite3, browser);
    await signUpVerified(w, a, freshEmail());
    await a.sync('syncNow');
    await until(async () => ((await a.sync('status')) as Sync.SyncStatus).warning?.code === 'backup_failed', 'warning');
    const status = (await a.sync('status')) as Sync.SyncStatus;
    expect(status.warning?.message).not.toMatch(/@/);
    expect(['idle', 'syncing']).toContain(status.state);
  }, T);
});

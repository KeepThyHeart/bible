// @vitest-environment node
/**
 * Task 0235: the real desktop sync service (DesktopSyncService, plain better-sqlite3 user DBs) against the REAL web
 * host server process (apps/web, `tsx server/index.ts`, accounts flag on, console mail, loopback http publicUrl).
 *
 * SLOW and spawns a server, so it is skipped unless KTH_INTEROP=1:
 *   cd apps/desktop && KTH_INTEROP=1 npx vitest run electron/services/sync/__tests__/webInterop.e2e.test.ts
 * It needs apps/web's dependencies and the data/main.db (KTH_DATA_DIR overrides). The server runs on a free loopback port
 * from a scratch BIBLE_DATA_DIR (removed afterwards); it needs no built client. Nothing is written to apps/*\/data.
 * Only fake credentials and made-up notes are used; the server's console mail (verify link) is read from its stdout.
 */
import { spawn, type ChildProcess } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { createServer } from 'net';
import { randomBytes } from 'crypto';
import { join, resolve } from 'path';
import { homedir, tmpdir } from 'os';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUserSchema, UserDataRepository, ReadingPlans, type ISql, type SqlParameter, type SqlResult } from '@bible/core';
import { DesktopSyncService } from '../DesktopSyncService';
import { createSyncSettingsStore } from '../syncSettings';

const REPO = resolve(__dirname, '..', '..', '..', '..', '..', '..');
const WEB = join(REPO, 'apps', 'web');
// The data folder holding main.db: KTH_DATA_DIR, else this checkout's `data/`, else the registered checkout's.
const DATA_DIR = [process.env.KTH_DATA_DIR, join(REPO, 'data'), join(homedir(), 'Git', 'KeepThyHeart', 'bible', 'data')]
  .find((d): d is string => !!d && existsSync(join(d, 'main.db'))) ?? join(REPO, 'data');
const SCRATCH_ROOT = process.env.KTH_INTEROP_SCRATCH ?? join(tmpdir(), 'kth-interop');
const PASSWORD = 'violet-Lantern-quietly-7291';
const CONSENT = { terms: true, ageConfirmed: true } as const;
const FLOOR = { m: 19456, t: 2, p: 1 };
const noopScheduler = { every: () => () => undefined, onOnline: () => () => undefined };

type Params = SqlParameter[] | { [key: string]: SqlParameter } | undefined;
const bind = (p: Params): unknown[] => (p === undefined ? [] : Array.isArray(p) ? p : [p]);
class TestSql implements ISql {
  readonly db = new Database(':memory:');
  constructor() { this.db.pragma('foreign_keys = ON'); }
  queryOne<T>(sql: string, params?: Params): T | undefined { return this.db.prepare(sql).get(...(bind(params) as never[])) as T | undefined; }
  queryAll<T>(sql: string, params?: Params): T[] { return this.db.prepare(sql).all(...(bind(params) as never[])) as T[]; }
  execute(sql: string, params?: Params): SqlResult {
    const stmt = this.db.prepare(sql);
    if (!stmt.reader) { const i = stmt.run(...(bind(params) as never[])); return { changes: i.changes, lastInsertRowId: Number(i.lastInsertRowid) }; }
    stmt.all(...(bind(params) as never[]));
    return { changes: 0, lastInsertRowId: 0 };
  }
  transaction<T>(cb: () => T): T { return this.db.transaction(cb)(); }
  close(): void { this.db.close(); }
  isOpen(): boolean { return this.db.open; }
  getDatabasePath(): string { return ':memory:'; }
}
function newDb(): TestSql {
  const db = new TestSql();
  createUserSchema(db);
  // The FTS triggers of the production schema need the fts5 table helpers; the sync tests replace them like this.
  db.db.exec(`
    DROP TRIGGER IF EXISTS user_note_fts_update;
    DROP TRIGGER IF EXISTS user_note_fts_delete;
    CREATE TRIGGER user_note_fts_update AFTER UPDATE ON user_note BEGIN
      INSERT INTO user_note_fts(user_note_fts, rowid, note_id, title, content, tags) VALUES ('delete', old.note_id, old.note_id, old.title, old.content, old.tags);
      INSERT INTO user_note_fts(rowid, note_id, title, content, tags) VALUES (new.note_id, new.note_id, new.title, new.content, new.tags);
    END;
    CREATE TRIGGER user_note_fts_delete AFTER DELETE ON user_note BEGIN
      INSERT INTO user_note_fts(user_note_fts, rowid, note_id, title, content, tags) VALUES ('delete', old.note_id, old.note_id, old.title, old.content, old.tags);
    END;`);
  return db;
}

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.on('error', rej);
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
  });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let scratch = '';
let proc: ChildProcess | null = null;
let log = '';
let base = '';
const dirs: string[] = [];
const dbs: TestSql[] = [];
const svcs: DesktopSyncService[] = [];

async function startServer(): Promise<void> {
  mkdirSync(SCRATCH_ROOT, { recursive: true });
  scratch = mkdtempSync(join(SCRATCH_ROOT, 'run-'));
  const dataDir = join(scratch, 'data');
  mkdirSync(dataDir, { recursive: true });
  copyFileSync(join(DATA_DIR, 'main.db'), join(dataDir, 'main.db'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const cfg = JSON.parse(readFileSync(join(WEB, 'e2e', 'fixtures', 'site-config.json'), 'utf8'));
  cfg.features = { ...cfg.features, localUserDb: true, accounts: true };
  cfg.server = { trustProxy: 1 };
  cfg.accounts = {
    publicUrl: base, signupOpen: true, recoverable: true, allowUsernameOnly: true, historyDays: 30,
    email: { kind: 'console', allowConsoleOnPublicHost: true },
  };
  writeFileSync(join(dataDir, 'site-config.json'), JSON.stringify(cfg, null, 2));
  const tsx = [join(WEB, 'node_modules', '.bin', 'tsx'), join(REPO, 'node_modules', '.bin', 'tsx')].find(existsSync);
  if (!tsx) throw new Error('no tsx found');
  proc = spawn(tsx, ['server/index.ts'], {
    cwd: WEB, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, PORT: String(port), NO_AUTH: '1', DISABLE_RATE_LIMIT: '1', BIBLE_DATA_DIR: dataDir,
      BIBLE_MODULES_DIR: DATA_DIR, BIBLE_APP_STATE_DIR: dataDir,
      KTH_ACCOUNTS_MASTER_KEY: randomBytes(32).toString('base64'),
    },
  });
  const onData = (d: Buffer) => { log += d.toString(); };
  proc.stdout!.on('data', onData); proc.stderr!.on('data', onData);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`web server exited early:\n${log.slice(-3000)}`);
    try { const r = await fetch(`${base}/api/sync/v1/info`); if (r.status === 200) return; } catch { /* not up */ }
    await sleep(500);
  }
  throw new Error(`web server did not come up:\n${log.slice(-3000)}`);
}

async function stopServer(): Promise<void> {
  if (proc?.pid) {
    try { process.kill(-proc.pid, 'SIGTERM'); } catch { /* gone */ }
    await sleep(500);
    try { process.kill(-proc.pid, 'SIGKILL'); } catch { /* gone */ }
  }
  proc = null;
}

function device(name: string): { svc: DesktopSyncService; db: TestSql } {
  const dir = mkdtempSync(join(scratch, `dev-${name}-`));
  dirs.push(dir);
  mkdirSync(join(dir, 'notes'), { recursive: true });
  const db = newDb();
  dbs.push(db);
  const svc = new DesktopSyncService({
    getUserDb: async () => db,
    secretDir: join(dir, 'secrets'),
    safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(`enc:${s}`), decryptString: (b: Buffer) => b.toString().slice(4), getSelectedStorageBackend: () => 'gnome_libsecret' },
    fetch: fetch as typeof fetch,
    moduleResolver: { toPortable: (id) => `mod-${id}`, toLocal: () => 1 },
    notesDir: () => join(dir, 'notes'),
    bnStateFile: join(dir, 'sync', 'bn-state.json'),
    settings: createSyncSettingsStore(join(dir, 'sync', 'accounts.json')),
    networkAllowed: () => true,
    scheduler: noopScheduler,
    saveTextFile: async () => null,
    deviceName: () => `Desktop ${name}`,
    log: { info() {}, warn() {}, error() {} },
    kdfCost: FLOOR, minStrength: 0, debounceMs: 60_000, pauseTimeoutMs: 5000,
  });
  svcs.push(svc);
  return { svc, db };
}

const addNote = (db: TestSql, title: string, content: string): number =>
  db.execute('INSERT INTO user_note (title, content, verse_id_start, verse_id_end) VALUES (?, ?, 43003016, 43003016)', [title, content]).lastInsertRowId as number;
const titles = (db: TestSql): string[] => db.queryAll<{ title: string }>('SELECT title FROM user_note ORDER BY title').map((r) => r.title);
const noteCount = (db: TestSql): number => db.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM user_note')!.n;
const markupCount = (db: TestSql): number => db.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM user_text_markup')!.n;
const rnd = () => randomBytes(4).toString('hex');

describe.skipIf(process.env.KTH_INTEROP !== '1')('desktop sync service against the real web server (0235)', () => {
  beforeAll(async () => { await startServer(); }, 120_000);
  afterAll(async () => {
    for (const s of svcs) { try { s.close(); } catch { /* ignore */ } }
    for (const d of dbs) { try { d.close(); } catch { /* ignore */ } }
    await stopServer();
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });

  const user = `kth${rnd()}`;
  let A!: { svc: DesktopSyncService; db: TestSql };
  let B!: { svc: DesktopSyncService; db: TestSql };

  it('the server advertises username-only sign-up and escrow', async () => {
    A = device('A');
    await A.svc.setServerUrl(base);
    const info = await A.svc.info();
    expect(info.server).not.toBeNull();
    expect(info.server?.allowUsernameOnly).toBe(true);
  });

  it('A signs up username-only with Sync my writing on, writes notes and a highlight, and syncs', async () => {
    const { recoveryCode } = await A.svc.signUp({ username: user, password: PASSWORD, consent: CONSENT, syncWriting: true });
    expect(recoveryCode.length).toBeGreaterThan(8);
    expect(await A.svc.getSyncWriting()).toEqual({ enabled: true });
    // A username-only account has no email: it must not be gated on verification.
    addNote(A.db, 'alpha', 'first note');
    addNote(A.db, 'beta', 'second note');
    A.db.execute("INSERT INTO user_text_markup (module_id, verse_id_start, verse_id_end, color) VALUES (1, 43003016, 43003016, '#ffee00')");
    await A.svc.syncNow();
    expect(noteCount(A.db)).toBe(2);
  }, 60_000);

  it('B signs in with the username and converges (notes and highlight)', async () => {
    B = device('B');
    await B.svc.setServerUrl(base);
    await B.svc.signIn({ login: user, password: PASSWORD, remember: true });
    await B.svc.syncNow();
    expect(titles(B.db)).toEqual(['alpha', 'beta']);
    expect(markupCount(B.db)).toBe(1);
  }, 60_000);

  it('B deletes a note; A sees it in Recently deleted, restores it, and B gets it back', async () => {
    B.db.execute("DELETE FROM user_note WHERE title = 'beta'");
    await B.svc.syncNow();
    await A.svc.syncNow();
    expect(titles(A.db)).toEqual(['alpha']);
    const trash = await A.svc.historyDeleted();
    const item = trash.items.find((i) => i.type === 'user_note');
    expect(item).toBeTruthy();
    const rep = await A.svc.historyRestore({ ids: [item!.id], withLinks: true });
    expect(rep.restored).toBe(1);
    await A.svc.syncNow();
    expect(titles(A.db)).toEqual(['alpha', 'beta']);
    await B.svc.syncNow();
    expect(titles(B.db)).toEqual(['alpha', 'beta']);
    const activity = await B.svc.historyActivity();
    expect(activity.batches.length).toBeGreaterThan(0);
  }, 60_000);

  it('the send brake pauses a 30-note delete; keepDeleted restores them; confirmDeletes lets a real bulk delete through', async () => {
    for (let i = 0; i < 40; i++) addNote(B.db, `bulk-${String(i).padStart(2, '0')}`, `body ${i}`);
    await B.svc.syncNow();
    await A.svc.syncNow();
    expect(noteCount(A.db)).toBe(42);
    B.db.execute("DELETE FROM user_note WHERE title LIKE 'bulk-%' AND title < 'bulk-30'");
    await B.svc.syncNow();
    const st = await B.svc.getStatus();
    expect(st.paused?.direction).toBe('send');
    expect(st.paused?.deletes).toBeGreaterThanOrEqual(30);
    // Nothing reached the server: A still has everything.
    await A.svc.syncNow();
    expect(noteCount(A.db)).toBe(42);
    await B.svc.keepDeleted();
    await B.svc.syncNow();
    expect((await B.svc.getStatus()).paused).toBeUndefined();
    expect(noteCount(B.db)).toBe(42);
    await A.svc.syncNow();
    expect(noteCount(A.db)).toBe(42);
    // Now delete 30 for real: confirm on B (send), then A's receive brake trips and A confirms too.
    B.db.execute("DELETE FROM user_note WHERE title LIKE 'bulk-%' AND title < 'bulk-30'");
    await B.svc.syncNow();
    expect((await B.svc.getStatus()).paused?.direction).toBe('send');
    await B.svc.confirmDeletes({ direction: 'send' });
    expect((await B.svc.getStatus()).paused).toBeUndefined();
    expect(noteCount(B.db)).toBe(12);
    await A.svc.syncNow();
    expect((await A.svc.getStatus()).paused?.direction).toBe('receive');
    await A.svc.confirmDeletes({ direction: 'receive' });
    expect((await A.svc.getStatus()).paused).toBeUndefined();
    expect(noteCount(A.db)).toBe(12);
  }, 120_000);

  it('turning Sync my writing off purges the server copies while both devices keep their notes', async () => {
    await expect(A.svc.setSyncWriting({ enabled: false })).rejects.toMatchObject({ failure: 'password_required' });
    expect(await A.svc.setSyncWriting({ enabled: false, password: PASSWORD })).toEqual({ enabled: false });
    await B.svc.syncNow();
    await A.svc.syncNow();
    expect(noteCount(A.db)).toBe(12);
    expect(noteCount(B.db)).toBe(12);
    // A fresh device sees none of the writing on the server.
    const C = device('C');
    await C.svc.setServerUrl(base);
    await C.svc.signIn({ login: user, password: PASSWORD, remember: true });
    await C.svc.syncNow();
    expect(noteCount(C.db)).toBe(0);
    expect(markupCount(C.db)).toBe(1); // highlights are not "writing": they stay synced
  }, 120_000);

  it('an email account signs up, verifies from the console mail link, and syncs', async () => {
    const email = `kth-${rnd()}@example.com`;
    const E1 = device('E1');
    await E1.svc.setServerUrl(base);
    const mark = log.length;
    await E1.svc.signUp({ email, password: PASSWORD, consent: CONSENT, syncWriting: true });
    addNote(E1.db, 'pre-verify', 'written before the link was used');
    await E1.svc.syncNow(); // unverified: the upload is held and the status says why (no throw)
    const held = await E1.svc.getStatus();
    expect(held.state).toBe('error');
    expect(held.error?.code).toBe('email_unverified');
    let token: string | undefined;
    for (let i = 0; i < 40 && !token; i++) {
      token = /\/account\/verify-email#token=([A-Za-z0-9_-]+)/.exec(log.slice(mark))?.[1];
      if (!token) await sleep(250);
    }
    expect(token, 'verify link in the server console mail').toBeTruthy();
    const res = await fetch(`${base}/api/sync/v1/verify-email`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ token }),
    });
    expect(res.status).toBeLessThan(300);
    addNote(E1.db, 'email-note', 'from the email account');
    await E1.svc.syncNow();
    const E2 = device('E2');
    await E2.svc.setServerUrl(base);
    await E2.svc.signIn({ login: email, password: PASSWORD, remember: true });
    await E2.svc.syncNow();
    expect(titles(E2.db)).toEqual(['email-note', 'pre-verify']);
    expect((await E2.svc.profile()).email).toBe(email);
  }, 120_000);

  it('reading plans: a day ticked by audio on A (the web app does the same) shows on B, and a tick on B shows on A, in both directions', async () => {
    const plans = (d: { db: TestSql }) => new ReadingPlans.ReadingPlanService(new ReadingPlans.UserDataReadingPlanStore(new UserDataRepository(d.db)));
    const pa = plans(A);
    const pb = plans(B);
    const e = await pa.startPlan('stock:psalms-proverbs-31');
    await pa.setReadingsDone(e.id, 1, [0, 1], 'audio');
    await A.svc.syncNow();
    await B.svc.syncNow();
    const onB = (await pb.enrollments()).find((x) => x.id === e.id);
    expect(onB).toBeTruthy();
    expect((await pb.todayViews()).find((v) => v.enrollmentId === e.id)).toMatchObject({ day: 1, dayDone: true });
    // B unticks one reading and syncs; A sees it.
    await pb.setReadingDone(e.id, 1, 0, false);
    await B.svc.syncNow();
    await A.svc.syncNow();
    expect((await pa.todayViews()).find((v) => v.enrollmentId === e.id)!.readings.map((r) => r.done)).toEqual([false, true]);
    // A ticks it again while B has not synced; B catches up afterwards.
    await pa.setReadingDone(e.id, 1, 0, true);
    await A.svc.syncNow();
    await B.svc.syncNow();
    expect((await pb.todayViews()).find((v) => v.enrollmentId === e.id)!.readings.map((r) => r.done)).toEqual([true, true]);
  }, 60_000);

  it('the server log never holds a username, password or email', () => {
    expect(log).not.toContain(user);
    expect(log).not.toContain(PASSWORD);
    expect(log).not.toMatch(/@example\.com/);
  });
});

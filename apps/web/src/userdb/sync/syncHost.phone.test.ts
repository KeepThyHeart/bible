// @vitest-environment node
/**
 * A2 (design P3.4): the phone build of the sync host. Bearer auth over a fake native HTTP host (real sync server behind
 * it, NO cookie jar), secrets in a fake Keystore host, offline work, and the foreground resume trigger.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@bible/sync-server', async () => await import('../../../../../packages/sync-server/src/index'));
vi.mock('@bible/core', async () => {
  const b = await import('@bible/core/browser');
  return { Crypto: b.Crypto, Sync: b.Sync };
});

import type { Sync } from '@bible/core/browser';
import { createAutoBackupStore } from '../autoBackups';
import { createFakeOpfs } from '../__testing__/fakeOpfs';
import { createUserDbHandler } from '../handler';
import { finishOpen } from '../openUserDb';
import type { UserDbRequest } from '../protocol';
import { base64ToBytes, bytesToBase64 } from '../nativeHost';
import { installForegroundSync } from '../../phone/foregroundSync';
import { createSyncHost } from './syncHost';
import {
  CONSENT, FIREFOX_UA, FLOOR_KDF, PASSWORD, loadSqlite, manualTimers, mailToken, serverRecordCount, startWorld, freshEmail,
  type Sqlite3, type World,
} from './__testing__/syncWorld';

let sqlite3: Sqlite3;
beforeAll(async () => { sqlite3 = await loadSqlite(); }, 60_000);
let world: World | null = null;
afterEach(async () => { await world?.close(); world = null; });
const T = 60_000;

/** The phone's native side: Keystore-like secrets and an HTTP host that never keeps cookies (CapacitorHttp stand-in). */
function nativeSide(w: World) {
  const secrets = new Map<string, string>();
  const state = { offline: false, seenAuth: [] as Array<string | null>, seenCookies: 0, requests: 0 };
  const http = async (req: { url: string; method: string; headers: Record<string, string>; bodyB64?: string }) => {
    if (state.offline) throw new TypeError('network down');
    state.requests++;
    const headers = new Headers(req.headers);
    state.seenAuth.push(headers.get('authorization'));
    if (headers.get('cookie')) state.seenCookies++;
    const res = await fetch(req.url, {
      method: req.method, headers, ...(req.bodyB64 !== undefined ? { body: base64ToBytes(req.bodyB64) as unknown as BodyInit } : {}),
    });
    const out: Record<string, string> = {};
    res.headers.forEach((v, k) => { out[k] = v; });
    return { status: res.status, headers: out, bodyB64: bytesToBase64(new Uint8Array(await res.arrayBuffer())), url: req.url };
  };
  const nativeCall = async (api: string, method: string, args: unknown[]): Promise<unknown> => {
    if (api === 'native.http') return http(args[0] as never);
    if (api === 'native.secrets') {
      const [name, value] = args as [string, string?];
      if (method === 'get') return secrets.get(name) ?? null;
      if (method === 'set') { secrets.set(name, value!); return null; }
      if (method === 'delete') { secrets.delete(name); return null; }
      if (method === 'deleteAll') { secrets.clear(); return null; }
    }
    throw new Error(`unexpected host call ${api}.${method}`);
  };
  void w;
  return { secrets, state, nativeCall };
}

/** A phone worker: the real handler + phone sync host over an in-memory user DB; host calls go to `nativeCall`. */
function startPhoneWorker(native: ReturnType<typeof nativeSide>, db: { handle: unknown | null }) {
  const timers = manualTimers();
  const events: Sync.SyncStatus[] = [];
  let current: Sync.ISql | null = null;
  const host = createSyncHost({
    // The page-worker fetch must NOT be used on the phone: any call through it fails the test.
    fetch: (() => { throw new Error('web fetch used on the phone'); }) as never,
    indexedDB: undefined as never, // never touched on the phone
    origin: 'https://localhost', timers, online: new EventTarget(), userAgent: FIREFOX_UA, phone: true,
    account: { kdfCost: FLOOR_KDF }, backups: createAutoBackupStore({ root: async () => createFakeOpfs() }),
    engine: { debounceMs: 1000 },
  });
  let handler!: ReturnType<typeof createUserDbHandler>;
  handler = createUserDbHandler({
    open: async () => {
      const h = db.handle as { isOpen(): boolean } | null;
      if (!h || !h.isOpen()) db.handle = new sqlite3.oo1.DB(':memory:');
      const opened = finishOpen(db.handle, ':memory:', async () => undefined);
      current = opened.sql;
      return opened;
    },
    emit: (e) => {
      if (e.event === 'syncStatus') events.push(structuredClone(e.status));
      if (e.event === 'hostCall') {
        void native.nativeCall(e.api, e.method, e.args).then(
          (value) => handler.handle({ op: 'hostReply', callId: e.callId, ok: true, value }),
          (err: Error) => handler.handle({ op: 'hostReply', callId: e.callId, ok: false, error: { name: err.name, message: err.message } } as UserDbRequest),
        );
      }
    },
    extensions: { sync: (req, ctx) => host.handle(req, ctx) },
    onLocalWrite: (t) => host.notifyLocalChange(t),
  });
  const req = (r: UserDbRequest) => handler.handle(structuredClone(r));
  return {
    events,
    sql: async () => { await req({ op: 'open' }); return current!; },
    configure: (baseUrl: string) => req({ op: 'sync', action: 'configure', baseUrl, remember: false, modules: [{ id: 1, abbr: 'KJV' }] }) as Promise<Sync.SyncStatus>,
    account: (method: string, ...args: unknown[]) => req({ op: 'sync', action: 'account', method: method as never, args }),
    api: (method: string, ...args: unknown[]) => req({ op: 'sync', action: 'api', method: method as never, args }),
    syncNow: () => req({ op: 'sync', action: 'syncNow' }),
    status: () => req({ op: 'sync', action: 'status' }) as Promise<Sync.SyncStatus>,
    timers,
  };
}

const addNote = (sql: Sync.ISql, content: string) => sql.execute('INSERT INTO user_note (title, content) VALUES (?, ?)', ['t', content]);

describe('phone sync host (A2)', () => {
  it('signs in with a bearer token over native HTTP, syncs, works offline, and syncs again on resume', async () => {
    world = await startWorld(sqlite3);
    const native = nativeSide(world);
    const db = { handle: null as unknown };
    const phone = startPhoneWorker(native, db);
    const email = freshEmail();

    // https-only server URLs besides a local dev server
    await expect(phone.configure('http://example.com')).rejects.toThrow();
    expect((await phone.configure(world.origin)).state).toBe('signed-out');
    await phone.account('signUp', { email, password: PASSWORD, syncWriting: true }, CONSENT);
    await phone.api('verifyEmail', await mailToken(world, email, /Confirm/i));

    // bearer, never a cookie; the token and the account key live in the Keystore host only
    expect(native.state.seenAuth.filter(Boolean).length).toBeGreaterThan(0);
    expect(native.state.seenCookies).toBe(0);
    expect([...native.secrets.keys()].sort()).toEqual(['sync.token', 'sync.unlocked']);

    addNote(await phone.sql(), 'online note');
    await phone.syncNow();
    const afterFirst = serverRecordCount(world);
    expect(afterFirst).toBeGreaterThan(0);

    // offline: the app keeps working; the sync fails softly and the note stays local
    native.state.offline = true;
    addNote(await phone.sql(), 'offline note');
    await phone.syncNow().catch(() => undefined);
    expect(serverRecordCount(world)).toBe(afterFirst);
    const local = (await phone.sql()).queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM user_note')!.n;
    expect(local).toBe(2);

    // no timer-driven sync: advancing the clock a day does not touch the network
    native.state.offline = false;
    const before = native.state.requests;
    phone.timers.advance(24 * 3600 * 1000);
    expect(native.state.requests).toBe(before);

    // resume triggers a sync
    const appListeners: Array<(s: { isActive: boolean }) => void> = [];
    let t = 100_000;
    const off = installForegroundSync({
      syncNow: async () => { await phone.syncNow(); },
      app: { addListener: (_e, cb) => { appListeners.push(cb); return { remove: () => undefined }; } },
      doc: { addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' },
      now: () => t,
    });
    appListeners[0]!({ isActive: false }); // going to the background never syncs
    await new Promise((r) => setTimeout(r, 50));
    expect(serverRecordCount(world)).toBe(afterFirst);
    appListeners[0]!({ isActive: true });
    await vi.waitFor(() => expect(serverRecordCount(world!)).toBeGreaterThan(afterFirst), { timeout: 20_000 });
    off();
  }, T);

  it('a restarted app resumes the session from the Keystore without signing in again', async () => {
    world = await startWorld(sqlite3);
    const native = nativeSide(world);
    const db = { handle: null as unknown };
    const first = startPhoneWorker(native, db);
    const email = freshEmail();
    await first.configure(world.origin);
    await first.account('signUp', { email, password: PASSWORD, syncWriting: true }, CONSENT);
    await first.api('verifyEmail', await mailToken(world, email, /Confirm/i));
    addNote(await first.sql(), 'kept');
    await first.syncNow();

    const second = startPhoneWorker(native, db); // new worker over the same DB and the same Keystore
    const st = await second.configure(world.origin);
    expect(['idle', 'syncing']).toContain(st.state);
    expect(await second.account('resume')).toEqual({ resumed: true });
  }, T);

  it('sign-out clears the Keystore', async () => {
    world = await startWorld(sqlite3);
    const native = nativeSide(world);
    const p = startPhoneWorker(native, { handle: null });
    const email = freshEmail();
    await p.configure(world.origin);
    await p.account('signUp', { email, password: PASSWORD }, CONSENT);
    await p.api('verifyEmail', await mailToken(world, email, /Confirm/i));
    await p.account('signOut', { wipeLocal: false });
    expect(native.secrets.size).toBe(0);
  }, T);
});

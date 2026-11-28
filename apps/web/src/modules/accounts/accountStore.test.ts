import { describe, expect, it, vi } from 'vitest';
import type { UserDbEvent, UserDbRequest } from '../../userdb/protocol';
import { AccountStore, defaultBaseUrl, REMEMBER_KEY, SYNC_THROTTLE_MS } from './accountStore';
import type { AccountsTransport } from './accountStore';
import { failureToken } from './errors';

const SIGNED_OUT = { state: 'signed-out', pending: 0, opaque: 0 } as const;

function fakeTransport(handler: (req: UserDbRequest) => unknown) {
  const listeners = new Set<(e: UserDbEvent) => void>();
  const requests: UserDbRequest[] = [];
  const transport: AccountsTransport = {
    async request(req) {
      requests.push(req);
      const out = handler(req);
      if (out instanceof Error) throw out;
      return out;
    },
    onEvent(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
  return { transport, requests, emit: (e: UserDbEvent) => listeners.forEach((l) => l(e)) };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } };
}

function codeError(code: string): Error {
  return Object.assign(new Error('raw server text that must never show'), { code });
}

function setup(over: Partial<ConstructorParameters<typeof AccountStore>[0]> = {}, handler?: (req: UserDbRequest) => unknown) {
  const fake = fakeTransport(handler ?? ((req) => {
    if (req.op !== 'sync') return null;
    if (req.action === 'configure' || req.action === 'status') return SIGNED_OUT;
    if (req.action === 'account') {
      if (req.method === 'signUp' || req.method === 'signInWithRecoveryCode' || req.method === 'regenerateRecoveryCode' || req.method === 'startOver') {
        return { recoveryCode: 'AAAA-BBBB' };
      }
      return null;
    }
    if (req.action === 'api') {
      if (req.method === 'info') return { apiVersion: 1, signupOpen: true, quotaBytes: 1000, minKdf: { m: 1, t: 1 }, minAge: 13 };
      if (req.method === 'account') return { email: 'a@b.c', emailVerified: false, bytesUsed: 5, quotaBytes: 1000, createdAt: '', recordCount: 0 };
      if (req.method === 'devices') return { devices: [{ id: 'd1', name: 'Chrome', createdAt: '', lastSeenAt: '2026-01-01T00:00:00Z', userAgent: null, current: true }] };
      if (req.method === 'exportAll') return { format: 'kth-sync-export', version: 1 };
      return null;
    }
    return null;
  }));
  const storage = memoryStorage();
  const saved: Array<{ name: string; text: string }> = [];
  const store = new AccountStore({
    connect: async () => fake.transport,
    baseUrl: 'http://localhost:3000',
    storage,
    saveFile: (name, _mime, text) => { saved.push({ name, text }); },
    backup: vi.fn(async () => undefined),
    ...over,
  });
  return { store, storage, saved, ...fake };
}

describe('start', () => {
  it('sends configure with the origin, remember default off and the catalog, then reflects status events', async () => {
    const modules = { list: () => [{ id: 7, abbr: 'KJV' }], subscribe: vi.fn(() => () => undefined) };
    const { store, requests, emit } = setup({ modules });
    await store.start();
    const configure = requests.find((r) => r.op === 'sync' && r.action === 'configure');
    expect(configure).toEqual({ op: 'sync', action: 'configure', baseUrl: 'http://localhost:3000', remember: false, modules: [{ id: 7, abbr: 'KJV' }] });
    emit({ event: 'syncStatus', status: { state: 'idle', accountEmail: 'a@b.c', pending: 2, opaque: 0 } });
    expect(store.getSnapshot().status.state).toBe('idle');
  });

  it('re-sends configure when the catalog loads', async () => {
    let cb: () => void = () => undefined;
    let list: Array<{ id: number; abbr: string }> = [];
    const modules = { list: () => list, subscribe: (f: () => void) => { cb = f; return () => undefined; } };
    const { store, requests } = setup({ modules });
    await store.start();
    list = [{ id: 1, abbr: 'ESV' }];
    cb();
    await vi.waitFor(() => expect(requests.filter((r) => r.op === 'sync' && r.action === 'configure')).toHaveLength(2));
    expect((requests[requests.length - 1] as { modules: unknown }).modules).toEqual([{ id: 1, abbr: 'ESV' }]);
  });

  it('reads the remembered choice from localStorage', async () => {
    const { store, requests } = setup({ storage: memoryStorage({ [REMEMBER_KEY]: 'true' }) });
    await store.start();
    expect((requests[0] as { remember: boolean }).remember).toBe(true);
  });

  it('reports unavailable when the worker cannot open', async () => {
    const store = new AccountStore({ connect: async () => { throw codeError('unsupported'); }, storage: memoryStorage() });
    await store.start();
    expect(store.getSnapshot().available).toBe(false);
  });
});

describe('sign-up flow', () => {
  it('sign-up shows the recovery step; confirming moves to the account and keeps no code', async () => {
    const { store, requests } = setup();
    store.openDialog('signUp');
    expect(await store.signUp({ email: 'a@b.c', password: 'correct horse battery' })).toBe(true);
    expect(store.getSnapshot().dialog).toBe('recovery');
    expect(store.getSnapshot().recoveryCode).toBe('AAAA-BBBB');
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'signUp', args: [{ email: 'a@b.c', username: undefined, password: 'correct horse battery', private: false, syncWriting: false }, { terms: true, ageConfirmed: true }] });
    store.close(); // refused while the code is unconfirmed
    expect(store.getSnapshot().dialog).toBe('recovery');
    store.confirmRecoveryCode();
    expect(store.getSnapshot().recoveryCode).toBeUndefined();
    expect(store.getSnapshot().dialog).toBe('account');
  });

  it('a failure sets a scoped error token, never the raw message', async () => {
    const { store } = setup({}, (req) => (req.op === 'sync' && req.action === 'account' ? codeError('conflict_email') : SIGNED_OUT));
    expect(await store.signUp({ email: 'a@b.c', password: 'x' })).toBe(false);
    expect(store.getSnapshot().error).toEqual({ scope: 'signUp', token: 'conflict_email' });
    expect(JSON.stringify(store.getSnapshot())).not.toContain('raw server text');
    expect(store.getSnapshot().busy).toBe(false);
  });

  it('saves the recovery code as a text file on request', async () => {
    const { store, saved } = setup();
    await store.signUp({ email: 'a@b.c', password: 'pw' });
    store.saveRecoveryCode();
    expect(saved[0].name).toBe('kth-recovery-code.txt');
    expect(saved[0].text).toContain('AAAA-BBBB');
  });
});

describe('sign-in', () => {
  it('persists a changed remember choice and sends setRemember (not configure) before signing in', async () => {
    const { store, storage, requests } = setup();
    await store.start();
    await store.signIn({ login: 'a@b.c', password: 'pw', remember: true });
    expect(storage.data[REMEMBER_KEY]).toBe('true');
    const order = requests.filter((r) => r.op === 'sync').map((r) => (r as { action: string }).action);
    expect(order.slice(0, 3)).toEqual(['configure', 'setRemember', 'account']);
    expect(requests).toContainEqual({ op: 'sync', action: 'setRemember', remember: true });
    expect(store.getSnapshot().dialog).toBe('account');
  });

  it('a catalog change re-sends configure without changing remember (stale tab cannot override the choice)', async () => {
    // This tab was loaded with remember=true; another tab since chose false. The worker decides: configure is sent
    // for the catalog only and no setRemember goes out.
    const { store, requests } = setup({}, undefined);
    (store as unknown as { remember: boolean }).remember = true;
    await store.start();
    await (store as unknown as { configure(): Promise<unknown> }).configure();
    expect(requests.filter((r) => r.op === 'sync' && r.action === 'setRemember')).toHaveLength(0);
  });

  it('follows the remember choice another tab stores (storage event)', async () => {
    const { store, storage } = setup();
    await store.start();
    expect(store.rememberChoice).toBe(false);
    storage.data[REMEMBER_KEY] = 'true';
    window.dispatchEvent(Object.assign(new Event('storage'), { key: REMEMBER_KEY }));
    expect(store.rememberChoice).toBe(true);
    store.dispose();
  });

  it('defaultBaseUrl keeps the deployment base path', () => {
    expect(defaultBaseUrl('/bible/')).toBe(location.origin + '/bible');
    expect(defaultBaseUrl('/')).toBe(location.origin);
  });

  it('unlock is a sign-in with the remembered e-mail', async () => {
    const { store, requests, emit } = setup();
    await store.start();
    emit({ event: 'syncStatus', status: { state: 'locked', accountEmail: 'me@x.org', pending: 0, opaque: 0 } });
    store.open();
    expect(store.getSnapshot().dialog).toBe('unlock');
    await store.unlock('pw');
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'signIn', args: ['me@x.org', 'pw'] });
  });

  it('open() routes by state', async () => {
    const { store, emit } = setup();
    await store.start();
    store.open();
    expect(store.getSnapshot().dialog).toBe('signIn');
    store.close();
    emit({ event: 'syncStatus', status: { state: 'idle', accountEmail: 'a@b.c', pending: 0, opaque: 0 } });
    store.open();
    expect(store.getSnapshot().dialog).toBe('account');
  });
});

describe('recovery, reset and handoffs', () => {
  it('recover with a code leads to a fresh recovery code', async () => {
    const { store, requests } = setup();
    await store.recover({ login: 'a@b.c', code: 'CODE', newPassword: 'new' });
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'signInWithRecoveryCode', args: ['a@b.c', 'CODE', 'new'] });
    expect(store.getSnapshot().dialog).toBe('recovery');
  });

  it('start over by e-mail calls api reset', async () => {
    const { store, requests } = setup();
    await store.requestStartOver('a@b.c');
    expect(requests).toContainEqual({ op: 'sync', action: 'api', method: 'reset', args: ['a@b.c'] });
  });

  it('a reset link opens the new-password screen; submitting calls startOver(token, password)', async () => {
    const { store, requests } = setup();
    store.beginReset('tok');
    expect(store.getSnapshot().dialog).toBe('resetPassword');
    await store.resetPassword({ newPassword: 'new-pass' });
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'startOver', args: ['tok', 'new-pass', undefined] });
    expect(store.getSnapshot().dialog).toBe('recovery');
  });

  it('a verify link calls api verifyEmail and sets a notice; a bad token sets a failure notice', async () => {
    const ok = setup();
    expect(await ok.store.verifyEmail('t1')).toBe(true);
    expect(ok.requests).toContainEqual({ op: 'sync', action: 'api', method: 'verifyEmail', args: ['t1'] });
    expect(ok.store.getSnapshot().notice).toEqual({ id: 'verified' });
    const bad = setup({}, (req) => (req.op === 'sync' && req.action === 'api' ? codeError('bad_request') : SIGNED_OUT));
    expect(await bad.store.verifyEmail('t2')).toBe(false);
    expect(bad.store.getSnapshot().notice).toEqual({ id: 'verifyFailed', token: 'bad_request' });
  });
});

describe('signed-in actions', () => {
  it('sign-out with wipe sends signOut {wipeLocal:true}', async () => {
    const { store, requests } = setup();
    await store.signOut(true);
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'signOut', args: [{ wipeLocal: true }] });
    expect(store.getSnapshot().dialog).toBeNull();
  });

  it('sign-out and keep sends wipeLocal false', async () => {
    const { store, requests } = setup();
    await store.signOut(false);
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'signOut', args: [{ wipeLocal: false }] });
  });

  it('change password, new recovery code, revoke and delete go to the host', async () => {
    const { store, requests } = setup();
    await store.changePassword({ current: 'a', next: 'b', signOutOthers: true });
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'changePassword', args: ['a', 'b', true] });
    expect(store.getSnapshot().dialog).toBe('account');
    await store.newRecoveryCode('pw');
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'regenerateRecoveryCode', args: ['pw'] });
    await store.revokeDevice('d1');
    expect(requests).toContainEqual({ op: 'sync', action: 'api', method: 'revokeDevice', args: ['d1'] });
    await store.deleteAccount('pw');
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'deleteAccount', args: ['pw'] });
  });

  it('loads devices and usage when the account dialog opens while signed in', async () => {
    const { store, emit } = setup();
    await store.start();
    emit({ event: 'syncStatus', status: { state: 'idle', accountEmail: 'a@b.c', pending: 0, opaque: 0 } });
    store.openDialog('account');
    await vi.waitFor(() => expect(store.getSnapshot().devices).toHaveLength(1));
    expect(store.getSnapshot().account?.emailVerified).toBe(false);
    expect(store.getSnapshot().devices[0]).toEqual({ id: 'd1', name: 'Chrome', lastSeenAt: '2026-01-01T00:00:00Z', current: true });
  });

  it('resend verification calls api resendVerification', async () => {
    const { store, requests } = setup();
    await store.resendVerification();
    expect(requests).toContainEqual({ op: 'sync', action: 'api', method: 'resendVerification', args: [] });
    expect(store.getSnapshot().notice?.id).toBe('resent');
  });
});

describe('exports', () => {
  it('server export downloads the exportAll JSON', async () => {
    const { store, saved } = setup({ now: () => Date.UTC(2026, 9, 12) });
    expect(await store.exportServerData()).toBe(true);
    expect(saved[0].name).toBe('kth-sync-export-2026-10-12.json');
    expect(JSON.parse(saved[0].text)).toEqual({ format: 'kth-sync-export', version: 1 });
  });

  it('plain and encrypted exports go through the backup dependency', async () => {
    const backup = vi.fn(async () => undefined);
    const { store } = setup({ backup });
    await store.exportPlain();
    expect(backup).toHaveBeenLastCalledWith();
    await store.exportEncrypted('secret');
    expect(backup).toHaveBeenLastCalledWith('secret');
  });
});

describe('visibility sync', () => {
  it('syncs when visible, at most once per minute, only while signed in', async () => {
    let now = 1_000_000;
    const { store, requests, emit } = setup({ now: () => now });
    await store.start();
    store.onVisible();
    expect(requests.some((r) => r.op === 'sync' && r.action === 'syncNow')).toBe(false);
    emit({ event: 'syncStatus', status: { state: 'idle', accountEmail: 'a@b.c', pending: 0, opaque: 0 } });
    const count = () => requests.filter((r) => r.op === 'sync' && r.action === 'syncNow').length;
    store.onVisible();
    await vi.waitFor(() => expect(count()).toBe(1));
    now += SYNC_THROTTLE_MS - 1;
    store.onVisible();
    expect(count()).toBe(1);
    now += 2;
    store.onVisible();
    await vi.waitFor(() => expect(count()).toBe(2));
  });
});

describe('failureToken', () => {
  it('maps worker codes, aliases and unknowns', () => {
    expect(failureToken(codeError('invalid_credentials'))).toBe('invalid_credentials');
    expect(failureToken(codeError('not_configured'))).toBe('unavailable');
    expect(failureToken(codeError('open_timeout'))).toBe('unavailable');
    expect(failureToken(codeError('weird'))).toBe('internal');
    expect(failureToken(new Error('x'))).toBe('internal');
    expect(failureToken('rate_limited')).toBe('rate_limited');
  });
});


describe('0235: usernames, mode, sync writing, history', () => {
  const answer = (over: Record<string, unknown> = {}) => (req: UserDbRequest): unknown => {
    if (req.op !== 'sync') return null;
    if (req.action === 'configure' || req.action === 'status') return SIGNED_OUT;
    const key = req.action === 'account' || req.action === 'engine' || req.action === 'history' || req.action === 'api'
      ? `${req.action}.${req.method}` : req.action;
    if (key in over) { const v = over[key]; return typeof v === 'function' ? (v as (r: UserDbRequest) => unknown)(req) : v; }
    if (key === 'account.signUp') return { recoveryCode: 'AAAA-BBBB' };
    return null;
  };

  it('signs in by username: the login goes to the worker unchanged', async () => {
    const { store, requests } = setup({}, answer());
    await store.signIn({ login: 'alice_1', password: 'pw', remember: false });
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'signIn', args: ['alice_1', 'pw'] });
  });

  it('unlock uses the remembered login (a username when there is no email)', async () => {
    const { store, requests } = setup({}, answer({ login: 'alice_1' }));
    await store.start();
    await store.loadLogin();
    await store.unlock('pw');
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'signIn', args: ['alice_1', 'pw'] });
  });

  it('flags a taken username on conflict_username', async () => {
    const { store } = setup({}, answer({ 'account.signUp': () => codeError('conflict_username') }));
    expect(await store.signUp({ username: 'alice_1', password: 'pw' })).toBe(false);
    expect(store.getSnapshot().usernameTaken).toBe(true);
    expect(store.getSnapshot().error).toEqual({ scope: 'signUp', token: 'conflict_username' });
  });

  it('the sync-writing switch: on sends no password; off sends the password to the worker only', async () => {
    const { store, requests } = setup({}, answer({ 'engine.getSyncWriting': false }));
    expect(await store.setSyncWriting({ enabled: true })).toBe(true);
    expect(await store.setSyncWriting({ enabled: false, password: 'pw' })).toBe(true);
    const calls = requests.filter((r) => r.op === 'sync' && r.action === 'engine' && (r as { method: string }).method === 'setSyncWriting');
    expect(calls).toEqual([
      { op: 'sync', action: 'engine', method: 'setSyncWriting', args: [true, undefined] },
      { op: 'sync', action: 'engine', method: 'setSyncWriting', args: [false, 'pw'] },
    ]);
    expect(JSON.stringify(requests)).not.toContain('currentAuthKey');
  });

  it('going private shows the new recovery code', async () => {
    const { store } = setup({}, answer({ 'account.setMode': { recoveryCode: 'NEW-CODE' } }));
    expect(await store.setMode({ mode: 'private', password: 'pw', clearHistory: true })).toBe(true);
    expect(store.getSnapshot().recoveryCode).toBe('NEW-CODE');
    expect(store.getSnapshot().dialog).toBe('recovery');
  });

  it('a reset link asks resetMode and offers restore by email when recoverable', async () => {
    const { store, requests } = setup({}, answer({ 'account.resetMode': { mode: 'recoverable' }, 'account.restoreWithEmailLink': { recoveryCode: 'R-1' } }));
    store.beginReset('tok');
    await vi.waitFor(() => expect(store.getSnapshot().resetMode).toBe('recoverable'));
    await store.restoreWithEmailLink({ newPassword: 'np', signIn: true });
    expect(requests).toContainEqual({ op: 'sync', action: 'account', method: 'restoreWithEmailLink', args: ['tok', 'np', { signIn: true }] });
    expect(store.getSnapshot().recoveryCode).toBe('R-1');
  });

  it('restore asks first when the HistoryClient wants a confirmation, then repeats with confirm', async () => {
    let n = 0;
    const { store, requests } = setup({}, answer({
      'history.restore': () => (n++ === 0 ? { restored: [], deleted: [], skipped: [], needsConfirm: 9 } : { restored: ['a'], deleted: [], skipped: [] }),
      'history.deleted': { items: [], more: false },
    }));
    await store.restoreDeleted(['a']);
    expect(store.getSnapshot().confirm).toEqual({ kind: 'restore', ids: ['a'], count: 9 });
    await store.acceptConfirm();
    const restores = requests.filter((r) => r.op === 'sync' && r.action === 'history' && (r as { method: string }).method === 'restore');
    expect((restores[1] as { args: unknown[] }).args[1]).toMatchObject({ confirm: true });
  });

  it('undo confirms with confirm:true and names skipped items from the list it holds', async () => {
    const { store } = setup({}, answer({
      'history.activity': { batches: [{ id: 'b1', at: 1, system: false, undoDeletes: 0, items: [{ id: 'x', typeLabel: 'Notes', summary: 'My note', op: 'edit' }] }], more: false },
      'history.undo': { skipped: [{ id: 'x', reason: 'changed-later' }] },
    }));
    await store.loadActivity();
    expect(await store.undo('b1')).toEqual({ skipped: [{ id: 'x', summary: 'My note', reason: 'changed-later' }] });
  });

  it('the brake: Continue asks first, then confirmDeletes(direction)', async () => {
    const { store, requests } = setup({}, answer());
    store.askContinueDeletes('receive', 30);
    expect(store.getSnapshot().confirm).toEqual({ kind: 'brake', direction: 'receive', count: 30 });
    await store.acceptConfirm();
    expect(requests).toContainEqual({ op: 'sync', action: 'engine', method: 'confirmDeletes', args: ['receive'] });
  });
});

describe('0235: openNoteHistory', () => {
  const mk = (status: unknown, recordFor: unknown) => {
    const requests: UserDbRequest[] = [];
    const store = new AccountStore({
      connect: async () => ({
        async request(req: UserDbRequest) {
          requests.push(req);
          if (req.op === 'sync' && (req.action === 'configure' || req.action === 'status')) return status;
          if (req.op === 'sync' && req.action === 'history' && req.method === 'recordFor') return recordFor;
          if (req.op === 'sync' && req.action === 'history' && req.method === 'versions') return [];
          return null;
        },
        onEvent: () => () => {},
      }) as never,
    });
    return { store, requests };
  };

  it('resolves the note to its record and opens the history dialog', async () => {
    const { store, requests } = mk({ state: 'idle', pending: 0, opaque: 0 }, 'rec1');
    await store.start();
    await store.openNoteHistory(7);
    expect(requests).toContainEqual({ op: 'sync', action: 'history', method: 'recordFor', args: ['user_note', '7'] });
    expect(store.getSnapshot().dialog).toBe('history');
    expect(store.getSnapshot().historyId).toBe('rec1');
  });

  it('shows the empty state without a record id', async () => {
    const { store } = mk({ state: 'idle', pending: 0, opaque: 0 }, null);
    await store.start();
    await store.openNoteHistory(7);
    expect(store.getSnapshot().dialog).toBe('history');
    expect(store.getSnapshot().versions).toEqual([]);
  });

  it('does not ask the worker when signed out', async () => {
    const { store, requests } = mk({ state: 'signed-out', pending: 0, opaque: 0 }, 'x');
    await store.start();
    await store.openNoteHistory(7);
    expect(requests.some((r) => r.op === 'sync' && r.action === 'history')).toBe(false);
    expect(store.getSnapshot().versions).toEqual([]);
  });
});

describe('review 1 fixes', () => {
  it('the recovery notice dismissal is stored per lastRecoveryAt on this device (#7)', () => {
    const { store, storage } = setup();
    expect(store.recoveryNoticeDismissed('2026-01-01T00:00:00Z')).toBe(false);
    expect(store.recoveryNoticeDismissed(null)).toBe(true);
    store.dismissRecoveryNotice('2026-01-01T00:00:00Z');
    expect(store.recoveryNoticeDismissed('2026-01-01T00:00:00Z')).toBe(true);
    expect(store.recoveryNoticeDismissed('2026-02-02T00:00:00Z')).toBe(false);   // a newer recovery shows again
    const again = setup({ storage }).store;                                       // "next launch"
    expect(again.recoveryNoticeDismissed('2026-01-01T00:00:00Z')).toBe(true);
    const broken = setup({ storage: { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } } }).store;
    expect(broken.recoveryNoticeDismissed('2026-01-01T00:00:00Z')).toBe(false);
    expect(() => broken.dismissRecoveryNotice('2026-01-01T00:00:00Z')).not.toThrow();
  });

  it('resendEmail calls the worker method with no address (#8)', async () => {
    const { store, requests } = setup();
    await store.start();
    expect(await store.resendEmail()).toBe(true);
    expect(requests).toContainEqual(expect.objectContaining({ op: 'sync', action: 'account', method: 'resendEmailVerification' }));
    expect(store.getSnapshot().notice?.id).toBe('resent');
  });
});

describe('review 2: automatic backups on this device', () => {
  const rows = [{ name: 'kth-daily-1700000000000.zip', kind: 'daily', at: 1700000000000, size: 2048 }];
  const handler = (req: UserDbRequest): unknown => {
    if (req.op !== 'sync') return null;
    if (req.action === 'configure' || req.action === 'status') return { state: 'idle', pending: 0, opaque: 0 };
    if (req.action === 'backups') return req.method === 'list' ? rows : new Uint8Array([1, 2, 3]);
    if (req.action === 'api' && req.method === 'info') return { apiVersion: 1, signupOpen: true, quotaBytes: 1, minKdf: { m: 1, t: 1 }, minAge: 13, historyDays: 0 };
    return null;
  };

  it('lists them, and a Download reads the bytes by listed name only and saves them', async () => {
    const savedBytes: Array<{ name: string; bytes: Uint8Array }> = [];
    const { store, requests } = setup({ saveBytes: (name, _m, bytes) => { savedBytes.push({ name, bytes }); } }, handler);
    await store.start();
    await store.loadBackups();
    expect(store.getSnapshot().backups).toEqual(rows);
    expect(await store.downloadBackup(rows[0].name)).toBe(true);
    expect(savedBytes).toEqual([{ name: rows[0].name, bytes: new Uint8Array([1, 2, 3]) }]);
    expect(requests.filter((r) => r.op === 'sync' && r.action === 'backups' && r.method === 'read')).toHaveLength(1);
    // a name that was not in the list never reaches the worker
    expect(await store.downloadBackup('../x.zip')).toBe(false);
    expect(requests.filter((r) => r.op === 'sync' && r.action === 'backups' && r.method === 'read')).toHaveLength(1);
    expect(store.getSnapshot().error?.scope).toBe('account');
  });

  it('reads the retention (historyDays) once signed in, without opening a dialog', async () => {
    const { store, emit } = setup({}, handler);
    await store.start();
    emit({ event: 'syncStatus', status: { state: 'idle', pending: 0, opaque: 0 } });
    await vi.waitFor(() => expect(store.getSnapshot().info?.historyDays).toBe(0));
  });

  it('refreshes the backups when the sync brake pauses (a backup was just written)', async () => {
    let listed = 0;
    const h = (req: UserDbRequest): unknown => {
      if (req.op !== 'sync') return null;
      if (req.action === 'configure' || req.action === 'status') return { state: 'idle', pending: 0, opaque: 0 };
      if (req.action === 'backups') { listed++; return rows; }
      if (req.action === 'api' && req.method === 'info') return { apiVersion: 1, signupOpen: true, quotaBytes: 1, minKdf: { m: 1, t: 1 }, minAge: 13, historyDays: 0 };
      return null;
    };
    const { store, emit } = setup({}, h);
    await store.start();
    emit({ event: 'syncStatus', status: { state: 'idle', pending: 0, opaque: 0 } });
    emit({ event: 'syncStatus', status: { state: 'paused', pending: 0, opaque: 0, paused: { direction: 'send', deletes: 9, byKind: {} } } as never });
    await vi.waitFor(() => expect(listed).toBe(1));
    expect(store.getSnapshot().backups).toEqual(rows);
  });

  it('asks for the info once at a time and backs off for a minute after a failure', async () => {
    let infoCalls = 0;
    let now = 1_000_000;
    const h = (req: UserDbRequest): unknown => {
      if (req.op !== 'sync') return null;
      if (req.action === 'configure' || req.action === 'status') return { state: 'idle', pending: 0, opaque: 0 };
      if (req.action === 'api' && req.method === 'info') { infoCalls++; throw new Error('offline'); }
      return null;
    };
    const { store, emit } = setup({ now: () => now }, h);
    await store.start();
    for (let i = 0; i < 5; i++) emit({ event: 'syncStatus', status: { state: 'idle', pending: i, opaque: 0 } });
    await vi.waitFor(() => expect(infoCalls).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    emit({ event: 'syncStatus', status: { state: 'idle', pending: 9, opaque: 0 } });
    await Promise.resolve();
    expect(infoCalls).toBe(1);
    now += 61_000;
    emit({ event: 'syncStatus', status: { state: 'idle', pending: 10, opaque: 0 } });
    await vi.waitFor(() => expect(infoCalls).toBe(2));
  });
});

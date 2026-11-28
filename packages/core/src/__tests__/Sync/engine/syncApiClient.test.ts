/** SyncApiClient (contracts 0063 §7/§8, task 0150 W3-A) against a fake fetch. */
import { describe, it, expect, vi } from 'vitest';
import { b64urlEncode } from '../../../Crypto';
import type { KdfParamsJson } from '../../../Crypto';
import { SyncApiClient } from '../../../Sync/engine/SyncApiClient';
import { SyncHttpError, SyncNetworkError, SyncResponseError } from '../../../Sync/engine/ISyncTransport';

const ID = 'ab'.repeat(16);
const KDF: KdfParamsJson = { id: 'argon2id', v: 19, m: 19456, t: 2, p: 1, salt: 'c2FsdA' };
const SESSION = { accountId: ID, emailVerified: true, wrappedAk: 'w1', wrappedRecordIdKey: 'w2', keysets: [{ epoch: 1, wrappedDataKey: 'w3' }], currentEpoch: 1 };
const ACCOUNT = { email: 'a@b.c', emailVerified: true, bytesUsed: 10, quotaBytes: 100, createdAt: '2026-01-01', recordCount: 1 };
const DEVICE = { id: '0123456789abcdef', nameSealed: 'n', createdAt: 'c', lastSeenAt: 'l', userAgent: null, current: true };

interface Call { url: string; init: RequestInit }

function fakeFetch(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return respond(url, init ?? {});
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const empty = (): Response => new Response(null, { status: 204 });

function client(respond: Parameters<typeof fakeFetch>[0], auth: 'cookie' | 'bearer' = 'cookie', onUnauthorized?: () => void) {
  const f = fakeFetch(respond);
  const c = new SyncApiClient({
    baseUrl: 'https://sync.example/',
    auth: auth === 'cookie' ? { kind: 'cookie' } : { kind: 'bearer', token: async () => 'tok123' },
    fetch: f.fetch, onUnauthorized,
  });
  return { c, calls: f.calls };
}

describe('SyncApiClient routes', () => {
  it('uses the right method, path and body for every route', async () => {
    const routes: Record<string, unknown> = {
      'GET /info': { apiVersion: 1, signupOpen: true, quotaBytes: 1, minKdf: { m: 1, t: 1 }, minAge: 13 },
      'POST /prelogin': { kdf: KDF },
      'POST /signup': SESSION, 'POST /login': SESSION, 'POST /recover': SESSION, 'POST /reset/confirm': SESSION,
      'GET /account': ACCOUNT,
      'GET /devices': { devices: [DEVICE] },
      'GET /export': { format: 'kth-sync-export', version: 1, account: { ...ACCOUNT, accountId: ID, kdf: KDF }, devices: [DEVICE], keysets: [], records: [] },
    };
    const { c, calls } = client((url, init) => {
      const key = `${init.method} ${url.replace('https://sync.example/api/sync/v1', '').replace(/\?.*$/, '')}`;
      return key in routes ? json(routes[key]) : empty();
    });
    const dev = { id: '0123456789abcdef', nameSealed: 'x' };
    await c.info();
    await c.prelogin({ email: 'a@b.c' });
    await c.signup({ email: 'a@b.c', accountId: ID, material: {} as never, device: dev, consent: { terms: true, ageConfirmed: true } });
    await c.login({ email: 'a@b.c', authKey: 'k', device: dev });
    await c.recover({ email: 'a@b.c', recoveryAuthKey: 'k', device: dev });
    await c.logout();
    await c.verifyEmail({ token: 't' });
    await c.resendVerification({ email: 'a@b.c' });
    await c.reset({ email: 'a@b.c' });
    await c.resetConfirm({ token: 't', accountId: ID, material: {} as never, device: dev });
    await c.account();
    await c.keys({ kind: 'recovery', currentAuthKey: 'a', recoveryAuthKey: 'b', wrappedAkRecovery: 'c' });
    await c.devices();
    await c.setDeviceName({ nameSealed: 'sealed' });
    await c.revokeDevice('0123456789abcdef');
    await c.exportAll();
    await c.deleteAccount({ authKey: 'k' });
    expect(calls.map((x) => `${x.init.method} ${x.url}`)).toEqual([
      'GET /info', 'POST /prelogin', 'POST /signup', 'POST /login', 'POST /recover', 'POST /logout', 'POST /verify-email',
      'POST /resend-verification', 'POST /reset', 'POST /reset/confirm', 'GET /account', 'PUT /keys', 'GET /devices',
      'PUT /devices/current', 'DELETE /devices/0123456789abcdef', 'GET /export', 'DELETE /account',
    ].map((s) => s.replace(' /', ' https://sync.example/api/sync/v1/')));
    const body = (i: number) => JSON.parse(String(calls[i].init.body));
    expect(body(1)).toEqual({ login: 'a@b.c' });
    expect(body(13)).toEqual({ nameSealed: 'sealed' });
    expect(calls[0].init.body).toBeUndefined();
    expect((calls[1].init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    // R1 L8: no request follows a redirect (a 307/308 would re-post auth keys or key material elsewhere).
    for (const call of calls) expect(call.init.redirect).toBe('error');
  });

  it('info keeps a valid maxRecordBytes and drops an invalid one', async () => {
    const base = { apiVersion: 1, signupOpen: true, quotaBytes: 1, minKdf: { m: 1, t: 1 }, minAge: 13 };
    const ask = async (extra: Record<string, unknown>) => client(() => json({ ...base, ...extra })).c.info();
    expect((await ask({ maxRecordBytes: 2 * 1024 * 1024 + 64 })).maxRecordBytes).toBe(2 * 1024 * 1024 + 64);
    expect((await ask({})).maxRecordBytes).toBeUndefined();
    for (const bad of [0, -5, 1.5, 100, 17 * 1024 * 1024 + 64, '1048640', null]) {
      expect((await ask({ maxRecordBytes: bad })).maxRecordBytes, String(bad)).toBeUndefined();
    }
  });

  it('cookie auth sends credentials: include and no Authorization; bearer sends the token and omits cookies', async () => {
    const cookie = client(() => json({ kdf: KDF }));
    await cookie.c.prelogin({ email: 'x' });
    expect(cookie.calls[0].init.credentials).toBe('include');
    expect((cookie.calls[0].init.headers as Record<string, string>).Authorization).toBeUndefined();

    const bearer = client(() => json({ kdf: KDF }), 'bearer');
    await bearer.c.prelogin({ email: 'x' });
    expect(bearer.calls[0].init.credentials).toBe('omit');
    expect((bearer.calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok123');
  });

  it('rejects a malformed device id before any request', async () => {
    const { c, calls } = client(() => empty());
    await expect(c.revokeDevice('../account')).rejects.toThrow(TypeError);
    expect(calls).toEqual([]);
  });
});

describe('SyncApiClient errors', () => {
  it('maps non-2xx to SyncHttpError with the parsed ApiError; 401 calls onUnauthorized', async () => {
    const onUnauthorized = vi.fn();
    const { c } = client(() => json({ error: 'unauthorized', message: 'Sign in again' }, 401), 'cookie', onUnauthorized);
    const e = await c.account().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(SyncHttpError);
    expect(e).toMatchObject({ status: 401, body: { error: 'unauthorized', message: 'Sign in again' } });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    const q = client(() => json({ error: 'quota_exceeded', retryAfterSec: 5, extra: 'x' }, 413));
    await expect(q.c.transport().push([])).rejects.toMatchObject({ status: 413, body: { error: 'quota_exceeded', retryAfterSec: 5 } });
  });

  it('a non-ApiError body gives body null; messages never contain the request body', async () => {
    const { c } = client(() => new Response('<html>oops</html>', { status: 500 }));
    const e = await c.login({ email: 'me@x', authKey: 'SECRET-AUTH-KEY', device: { id: '0123456789abcdef', nameSealed: 'n' } })
      .catch((x: unknown) => x) as SyncHttpError;
    expect(e).toBeInstanceOf(SyncHttpError);
    expect(e.body).toBeNull();
    expect(e.message).toBe('HTTP 500');
    expect(String(e.message) + String(e.stack)).not.toContain('SECRET-AUTH-KEY');

    const unknownCode = client(() => json({ error: 'teapot' }, 418));
    await expect(unknownCode.c.info()).rejects.toMatchObject({ status: 418, body: null });
  });

  it('a request without an answer is a SyncNetworkError; an abort rethrows the abort reason', async () => {
    const { c } = client(() => { throw new TypeError('fetch failed: secret.example'); });
    const e = await c.info().catch((x: unknown) => x) as Error;
    expect(e).toBeInstanceOf(SyncNetworkError);
    expect(e.message).not.toContain('secret');

    const ctl = new AbortController();
    const reason = new Error('stopped');
    const aborting = client(() => { ctl.abort(reason); throw new DOMException('aborted', 'AbortError'); });
    await expect(aborting.c.transport().pull(0, 10, ctl.signal)).rejects.toBe(reason);
  });

  it('rejects malformed 2xx responses with SyncResponseError', async () => {
    const cases: Array<[string, unknown]> = [
      ['not json', '{'],
      ['records not an array', { records: 'x', next: 0, more: false }],
      ['bad record id', { records: [{ id: 'nope', seq: 1, deleted: false, blob: 'AA' }], next: 1, more: false }],
      ['live record without blob', { records: [{ id: ID, seq: 1, deleted: false, blob: null }], next: 1, more: false }],
      ['tombstone with a non-string blob', { records: [{ id: ID, seq: 1, deleted: true, blob: 5 }], next: 1, more: false }],
      ['tombstone with bad b64url', { records: [{ id: ID, seq: 1, deleted: true, blob: '***' }], next: 1, more: false }],
      ['negative seq', { records: [{ id: ID, seq: -1, deleted: true, blob: null }], next: 1, more: false }],
      ['bad b64url', { records: [{ id: ID, seq: 1, deleted: false, blob: '***' }], next: 1, more: false }],
      ['missing more', { records: [], next: 0 }],
    ];
    for (const [what, body] of cases) {
      const { c } = client(() => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 }));
      await expect(c.transport().pull(0, 10), what).rejects.toBeInstanceOf(SyncResponseError);
    }
    const s = client(() => json({ ...SESSION, accountId: 'XYZ' }));
    await expect(s.c.login({ email: 'a', authKey: 'k', device: { id: '0123456789abcdef', nameSealed: 'n' } })).rejects.toBeInstanceOf(SyncResponseError);
    const p = client(() => json({ accepted: [], conflicts: [{ id: ID, current: { id: 'cd'.repeat(16), seq: 1, deleted: true, blob: null } }] }));
    await expect(p.c.transport().push([])).rejects.toBeInstanceOf(SyncResponseError);
  });
});

describe('SyncApiClient transport', () => {
  it('pull sends since/limit and converts b64url blobs to bytes', async () => {
    const blob = Uint8Array.from([1, 2, 3, 250, 251]);
    const { c, calls } = client(() => json({
      records: [{ id: ID, seq: 4, deleted: false, blob: b64urlEncode(blob) }, { id: 'cd'.repeat(16), seq: 5, deleted: true, blob: null },
        { id: 'ef'.repeat(16), seq: 6, deleted: true, blob: b64urlEncode(blob) }],
      next: 6, more: true,
    }));
    const r = await c.transport().pull(3, 500);
    expect(calls[0].url).toBe('https://sync.example/api/sync/v1/changes?since=3&limit=500');
    expect(calls[0].init.method).toBe('GET');
    expect(r.next).toBe(6);
    expect(r.more).toBe(true);
    expect(r.records[0].blob).toEqual(blob);
    expect(r.records[1]).toEqual({ id: 'cd'.repeat(16), seq: 5, deleted: true, blob: null });
    // A sealed tombstone (0150 R1) keeps its blob.
    expect(r.records[2]).toEqual({ id: 'ef'.repeat(16), seq: 6, deleted: true, blob });
  });

  it('push posts the records and converts conflict blobs', async () => {
    const cur = Uint8Array.from([9, 8, 7]);
    const { c, calls } = client(() => json({
      accepted: [{ id: ID, seq: 7 }], conflicts: [{ id: 'cd'.repeat(16), current: { id: 'cd'.repeat(16), seq: 6, deleted: false, blob: b64urlEncode(cur) } }],
    }));
    const recs = [{ id: ID, baseSeq: null, deleted: false, blob: 'AQID' }];
    const r = await c.transport().push(recs);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].url).toBe('https://sync.example/api/sync/v1/push');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ records: recs });
    expect(r.accepted).toEqual([{ id: ID, seq: 7 }]);
    expect(r.conflicts[0].current.blob).toEqual(cur);
  });
});

const dev = { id: '0123456789abcdef', nameSealed: 'x' };
const B32 = b64urlEncode(new Uint8Array(32).fill(7));
const wire = (seq: number, blob = 'AQID') => ({ seq, deleted: false, blob });
const item = (extra: Record<string, unknown> = {}) => ({
  id: ID, cursor: 5, at: 1700000000000, batch: '0123456789abcdef', afterSeq: 5, afterDeleted: false, currentSeq: 6,
  before: wire(4), after: wire(5), current: wire(6), ...extra,
});

describe('SyncApiClient 0235 accounts', () => {
  it('prelogin/login/recover send login and map a legacy email onto it; login wins', async () => {
    const { c, calls } = client(() => json({ kdf: KDF, auth: { v: 1 } }));
    const r = await c.prelogin({ login: 'bob' });
    expect(r.auth).toEqual({ v: 1 });
    await c.prelogin({ email: 'a@b.c' });
    const s = client(() => json(SESSION));
    await s.c.login({ email: 'a@b.c', authKey: 'k', device: dev });
    await s.c.login({ login: 'bob', email: 'x@y.z', authKey: 'k', device: dev });
    await s.c.recover({ login: 'bob', recoveryAuthKey: 'k', device: dev });
    const b = (cs: typeof calls, i: number) => JSON.parse(String(cs[i].init.body));
    expect(b(calls, 0)).toEqual({ login: 'bob' });
    expect(b(calls, 1)).toEqual({ login: 'a@b.c' });
    expect(b(s.calls, 0)).toEqual({ login: 'a@b.c', authKey: 'k', device: dev });
    expect(b(s.calls, 1).login).toBe('bob');
    expect(b(s.calls, 1).email).toBeUndefined();
    expect(b(s.calls, 2).login).toBe('bob');
  });

  it('prelogin rejects a malformed auth', async () => {
    for (const auth of [5, { v: 'x' }, { v: -1 }, null]) {
      await expect(client(() => json({ kdf: KDF, auth })).c.prelogin({ login: 'a' })).rejects.toBeInstanceOf(SyncResponseError);
    }
  });

  it('signup sends the optional fields through', async () => {
    const { c, calls } = client(() => json(SESSION));
    await c.signup({ username: 'bob', accountId: ID, material: { escrowWrap: 'EW' } as never, device: dev,
      consent: { terms: true, ageConfirmed: true }, profileSealed: 'PS' });
    const b = JSON.parse(String(calls[0].init.body));
    expect(b).toMatchObject({ username: 'bob', profileSealed: 'PS', material: { escrowWrap: 'EW' } });
    expect(b.email).toBeUndefined();
  });

  it('info validates escrow, historyDays and allowUsernameOnly and drops invalid values', async () => {
    const base = { apiVersion: 1, signupOpen: true, quotaBytes: 1, minKdf: { m: 1, t: 1 }, minAge: 13 };
    const ask = async (extra: Record<string, unknown>) => client(() => json({ ...base, ...extra })).c.info();
    const ok = await ask({ escrow: { key: 'K', keyId: 'abcd', extra: 1 }, historyDays: 30, allowUsernameOnly: true });
    expect(ok).toMatchObject({ escrow: { key: 'K', keyId: 'abcd' }, historyDays: 30, allowUsernameOnly: true });
    expect((ok.escrow as object)).not.toHaveProperty('extra');
    expect((await ask({ escrow: null })).escrow).toBeNull();
    const none = await ask({});
    expect(none.escrow).toBeUndefined();
    for (const e of ['x', 5, { key: 1, keyId: 'a' }, { key: 'k' }, []]) expect((await ask({ escrow: e })).escrow, String(e)).toBeUndefined();
    for (const d of [-1, 1.5, '30', null]) expect((await ask({ historyDays: d })).historyDays, String(d)).toBeUndefined();
    expect((await ask({ historyDays: 0 })).historyDays).toBe(0);
    expect((await ask({ allowUsernameOnly: 'yes' })).allowUsernameOnly).toBeUndefined();
  });

  it('account parses the new fields defensively and email is optional', async () => {
    const { email: _e, ...noEmail } = ACCOUNT;
    const full = await client(() => json({ ...noEmail, hasEmail: true, hasUsername: false, emailRev: 2, mode: 'recoverable', escrowStale: false,
      profileSealed: 'PS', kdf: KDF, lastRecoveryAt: null, historyBytes: 9 })).c.account();
    expect(full).toMatchObject({ hasEmail: true, hasUsername: false, emailRev: 2, mode: 'recoverable', escrowStale: false,
      profileSealed: 'PS', lastRecoveryAt: null, historyBytes: 9 });
    expect(full.email).toBeUndefined();
    const junk = await client(() => json({ ...ACCOUNT, hasEmail: 'y', hasUsername: 1, emailRev: -1, mode: 'weird', escrowStale: 'n',
      profileSealed: 5, kdf: { m: 1 }, lastRecoveryAt: 7, historyBytes: 1.5 })).c.account();
    for (const k of ['hasEmail', 'hasUsername', 'emailRev', 'mode', 'escrowStale', 'profileSealed', 'kdf', 'lastRecoveryAt', 'historyBytes']) {
      expect(junk, k).not.toHaveProperty(k);
    }
    expect(junk.email).toBe('a@b.c');
    await expect(client(() => json({ ...ACCOUNT, bytesUsed: 'x' })).c.account()).rejects.toBeInstanceOf(SyncResponseError);
  });

  it('account parses escrowStored (boolean only) and resendEmailVerification POSTs the empty route', async () => {
    expect((await client(() => json({ ...ACCOUNT, escrowStored: true })).c.account()).escrowStored).toBe(true);
    expect(await client(() => json({ ...ACCOUNT, escrowStored: 'x' })).c.account()).not.toHaveProperty('escrowStored');
    const a = client(() => new Response(null, { status: 204 }));
    await a.c.resendEmailVerification('p@x.co');
    expect(a.calls[0].url).toBe('https://sync.example/api/sync/v1/account/email/resend');
    expect(a.calls[0].init.method).toBe('POST');
    expect(JSON.parse(String(a.calls[0].init.body))).toEqual({ email: 'p@x.co' });
  });

  it('resetCheck and resetRestore', async () => {
    const a = client(() => json({ mode: 'private' }));
    expect(await a.c.resetCheck('tok')).toEqual({ mode: 'private' });
    expect(a.calls[0].url).toBe('https://sync.example/api/sync/v1/reset/check');
    expect(a.calls[0].init.method).toBe('POST');
    expect(JSON.parse(String(a.calls[0].init.body))).toEqual({ token: 'tok' });
    await expect(client(() => json({ mode: 'other' })).c.resetCheck('t')).rejects.toBeInstanceOf(SyncResponseError);

    const r = client(() => json({ ...SESSION, accountKey: B32 }));
    const out = await r.c.resetRestore({ token: 't', device: dev, wantToken: true });
    expect(out.accountKey).toBe(B32);
    expect(r.calls[0].url).toBe('https://sync.example/api/sync/v1/reset/restore');
    expect(JSON.parse(String(r.calls[0].init.body))).toEqual({ token: 't', device: dev, wantToken: true });
    for (const k of [undefined, 5, '***', b64urlEncode(new Uint8Array(31)), b64urlEncode(new Uint8Array(33))]) {
      await expect(client(() => json({ ...SESSION, accountKey: k })).c.resetRestore({ token: 't', device: dev }), String(k))
        .rejects.toBeInstanceOf(SyncResponseError);
    }
  });

  it('keys returns the session for a recovery password change with a device, else undefined', async () => {
    const pw = { kind: 'password' as const, currentAuthKey: 'a', kdf: KDF, authKey: 'n', wrappedAkPassword: 'w', signOutOthers: true };
    const withDev = client(() => json(SESSION));
    expect(await withDev.c.keys({ ...pw, device: dev, wantToken: true })).toMatchObject({ accountId: ID });
    expect(JSON.parse(String(withDev.calls[0].init.body)).device).toEqual(dev);
    await expect(client(() => json({ nope: 1 })).c.keys({ ...pw, device: dev })).rejects.toBeInstanceOf(SyncResponseError);
    const plain = client(() => empty());
    expect(await plain.c.keys(pw)).toBeUndefined();
    expect(await plain.c.keys({ kind: 'escrow', currentAuthKey: 'a', escrowWrap: 'EW' })).toBeUndefined();
    expect(await plain.c.keys({ kind: 'rotate', currentAuthKey: 'a', material: {} as never, escrowWrap: null, purgeHistory: true })).toBeUndefined();
    expect(JSON.parse(String(plain.calls[2].init.body))).toMatchObject({ kind: 'rotate', escrowWrap: null, purgeHistory: true });
    expect(plain.calls.every((x) => x.init.method === 'PUT' && x.url.endsWith('/keys'))).toBe(true);
  });

  it('email, username, profile and history-delete routes', async () => {
    const { c, calls } = client(() => empty());
    await c.addEmail({ email: 'a@b.c', currentAuthKey: 'k' });
    await c.removeEmail({ currentAuthKey: 'k' });
    await c.setUsername({ username: 'bob', currentAuthKey: 'k' });
    await c.setProfile({ profileSealed: 'PS' });
    await c.deleteHistory({ currentAuthKey: 'k' });
    const root = 'https://sync.example/api/sync/v1';
    expect(calls.map((x) => `${x.init.method} ${x.url}`)).toEqual([
      `POST ${root}/account/email`, `DELETE ${root}/account/email`, `PUT ${root}/account/username`,
      `PUT ${root}/account/profile`, `DELETE ${root}/history`]);
    expect(calls.map((x) => JSON.parse(String(x.init.body)))).toEqual([
      { email: 'a@b.c', currentAuthKey: 'k' }, { currentAuthKey: 'k' }, { username: 'bob', currentAuthKey: 'k' },
      { profileSealed: 'PS' }, { currentAuthKey: 'k' }]);
    const conflict = client(() => json({ error: 'conflict_username' }, 409));
    await expect(conflict.c.setUsername({ username: 'bob', currentAuthKey: 'k' })).rejects.toMatchObject({ status: 409, body: { error: 'conflict_username' } });
    const unsupported = client(() => json({ error: 'unsupported_auth' }, 400));
    await expect(unsupported.c.info()).rejects.toMatchObject({ body: { error: 'unsupported_auth' } });
  });

  it('history builds the query and validates every item', async () => {
    const good = { items: [item(), item({ before: null, after: null, current: null, batch: null })], more: true, before: 5 };
    const { c, calls } = client(() => json(good));
    const r = await c.history({ kind: 'batch', batch: '0123456789abcdef', before: 9, limit: 50 });
    expect(calls[0].url).toBe('https://sync.example/api/sync/v1/history?kind=batch&batch=0123456789abcdef&before=9&limit=50');
    expect(calls[0].init.method).toBe('GET');
    expect(r.more).toBe(true);
    expect(r.before).toBe(5);
    expect(r.items[0].after).toEqual({ seq: 5, deleted: false, blob: 'AQID' });
    expect(r.items[1]).toMatchObject({ before: null, after: null, current: null, batch: null });
    await c.history({ kind: 'record', record: ID });
    expect(calls[1].url).toBe(`https://sync.example/api/sync/v1/history?kind=record&record=${ID}`);
    await expect(c.history({ kind: 'record', record: '../x' })).rejects.toBeInstanceOf(TypeError);
    await expect(c.history({ kind: 'batch', batch: 'zz' })).rejects.toBeInstanceOf(TypeError);
    expect(calls.length).toBe(2);

    const cases: Array<[string, unknown]> = [
      ['items missing', { more: false }],
      ['more missing', { items: [] }],
      ['bad before', { items: [], more: false, before: -2 }],
      ['bad id', { items: [item({ id: 'nope' })], more: false }],
      ['float cursor', { items: [item({ cursor: 1.5 })], more: false }],
      ['string at', { items: [item({ at: '1' })], more: false }],
      ['bad batch', { items: [item({ batch: 'XYZ' })], more: false }],
      ['batch undefined', { items: [item({ batch: undefined })], more: false }],
      ['afterDeleted not bool', { items: [item({ afterDeleted: 1 })], more: false }],
      ['negative currentSeq', { items: [item({ currentSeq: -1 })], more: false }],
      ['wire not object', { items: [item({ before: 'x' })], more: false }],
      ['wire blob null', { items: [item({ after: { seq: 1, deleted: false, blob: null } })], more: false }],
      ['wire blob bad b64url', { items: [item({ current: wire(3, '***') })], more: false }],
      ['wire seq bad', { items: [item({ before: { seq: 'a', deleted: false, blob: 'AA' } })], more: false }],
      ['wire deleted bad', { items: [item({ before: { seq: 1, deleted: 'n', blob: 'AA' } })], more: false }],
    ];
    for (const [what, body] of cases) {
      await expect(client(() => json(body)).c.history({ kind: 'activity' }), what).rejects.toBeInstanceOf(SyncResponseError);
    }
  });

  it('purgeRecords and transport.purge post to records/purge and validate the answer', async () => {
    const { c, calls } = client(() => json({ purged: 2, purgeGen: 7 }));
    expect(await c.purgeRecords({ ids: [ID], currentAuthKey: 'k' })).toEqual({ purged: 2, purgeGen: 7 });
    expect(calls[0].url).toBe('https://sync.example/api/sync/v1/records/purge');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ ids: [ID], currentAuthKey: 'k' });

    const t = c.transport();
    expect(await t.purge!([ID])).toEqual({ purged: 2, purgeGen: 7 });
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ ids: [ID] });
    await t.purge!([ID], { currentAuthKey: 'k2' });
    expect(JSON.parse(String(calls[2].init.body))).toEqual({ ids: [ID], currentAuthKey: 'k2' });

    for (const body of [{ purged: 1 }, { purged: -1, purgeGen: 1 }, { purged: 1, purgeGen: 'x' }, []]) {
      await expect(client(() => json(body)).c.transport().purge!([ID])).rejects.toBeInstanceOf(SyncResponseError);
    }
    const ctl = new AbortController();
    const seen: Array<AbortSignal | null | undefined> = [];
    await client((_u, init) => { seen.push(init.signal); return json({ purged: 0, purgeGen: 0 }); }).c.transport().purge!([ID], { signal: ctl.signal });
    expect(seen[0]).toBe(ctl.signal);
  });

  it('pull passes purgeGen through when valid; push sends batch and reseal', async () => {
    const page = (extra: Record<string, unknown>) => client(() => json({ records: [], next: 3, more: false, ...extra })).c.transport().pull(3, 10);
    expect((await page({ purgeGen: 4 })).purgeGen).toBe(4);
    expect((await page({ purgeGen: 0 })).purgeGen).toBe(0);
    expect(await page({})).not.toHaveProperty('purgeGen');
    for (const g of [-1, 1.5, '2', null]) expect((await page({ purgeGen: g })).purgeGen, String(g)).toBeUndefined();

    const { c, calls } = client(() => json({ accepted: [], conflicts: [] }));
    const recs = [{ id: ID, baseSeq: 3, deleted: false, blob: 'AQID', batch: '0123456789abcdef', reseal: true as const }];
    await c.transport().push(recs);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ records: recs });
  });
});

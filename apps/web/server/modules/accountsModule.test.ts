import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createRequire } from 'module';
import { serverModules } from './serverModules';
import { accountsManifest } from './accounts/manifest';
import { clearRouteRegistry } from '../routes/routeRegistry';
import { validateBuiltinManifest } from '../core';
import { authCookieValue, createPasswordGate, hashPassword } from '../middleware/passwordGate';
import type { AccountsSettings } from '../SiteConfig';
import { syncStateDir } from './accounts/serverSecret';
import { allowedOriginsFor, buildEmailSender, consoleMailAllowed, cookieSecureFor, parsePublicUrl, AccountsConfigError } from './accounts/syncOptions';

// Generous: CI and shared dev machines can be heavily loaded.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SETTINGS: AccountsSettings = {
  publicUrl: 'https://bible.example.org',
  signupOpen: true,
  allowedOrigins: [],
  email: { kind: 'smtp', host: 'mail.example.org', from: 'Bible <noreply@example.org>' },
};

const TEST_MASTER = Buffer.alloc(32, 5).toString('base64');
let stateDir: string;
let savedKey: string | undefined;
beforeEach(() => {
  savedKey = process.env.KTH_ACCOUNTS_MASTER_KEY;
  process.env.KTH_ACCOUNTS_MASTER_KEY = TEST_MASTER;
  clearRouteRegistry();
  vi.resetModules();
  stateDir = mkdtempSync(join(tmpdir(), 'accounts-module-'));
});
afterEach(async () => {
  if (savedKey === undefined) delete process.env.KTH_ACCOUNTS_MASTER_KEY;
  else process.env.KTH_ACCOUNTS_MASTER_KEY = savedKey;
  try {
    (await import('./accounts/routes')).resetAccountsInstance();
  } catch {
    /* never imported */
  }
  rmSync(stateDir, { recursive: true, force: true });
});

async function freshLoad(enabled: boolean) {
  const loader = await import('./loadServerModules');
  const registry = await import('../routes/routeRegistry');
  registry.clearRouteRegistry();
  const modules = serverModules.filter((m) => m.manifest.id === 'accounts');
  const handle = await loader.loadServerModules({
    flags: { isEnabled: (f: string) => (f === 'accounts' ? enabled : false) },
    overrides: () => ({}),
    modules,
  });
  return { loader, registry, handle };
}

/** The pieces of server/index.ts that matter here, in its order: parsers, global parser, gate, routes, unavailable. */
async function buildApp(enabled: boolean, opts: { gate?: boolean; settings?: AccountsSettings; trustProxy?: boolean | number | string } = {}) {
  const { registry } = await freshLoad(enabled);
  const unavailable = await import('./unavailableRoutes');
  const app = express();
  for (const bp of registry.getRegisteredBodyParsers()) app.use(bp.path, express.json({ limit: bp.limit }));
  const selfParsed = new Set(registry.getSelfParsedPaths());
  const globalJson = express.json({ limit: '100kb' });
  app.use((req, res, next) => (selfParsed.has(req.path) ? next() : globalJson(req, res, next)));
  const hash = hashPassword('site-secret');
  if (opts.gate) app.use(createPasswordGate({ passwordHash: hash }));
  const deps = { db: {} as never, siteSettings: null, extra: { appStateDir: stateDir, accountsSettings: opts.settings ?? SETTINGS, trustProxy: 'trustProxy' in opts ? opts.trustProxy : 1 } };
  for (const reg of registry.getRegisteredRoutes()) app.use(reg.path, reg.createRoutes(deps));
  app.use(unavailable.createUnavailableRoutes());
  app.post('/api/other', (_req, res) => res.json({ ok: true }));
  app.get('*', (_req, res) => res.status(200).send('spa'));
  return { app, cookie: `bible_auth=${authCookieValue(hash)}`, registry };
}

describe('accounts server module', () => {
  it('manifest validates, is flagged and is in the table', () => {
    expect(validateBuiltinManifest(accountsManifest)).toEqual([]);
    expect(accountsManifest.flag).toBe('accounts');
    expect(serverModules.map((m) => m.manifest.id)).toContain('accounts');
    expect(accountsManifest.contributes.serverRoutes).toEqual([{ id: 'sync-api', path: '/api/sync' }]);
  });

  it('mounts at the core SYNC_API_PREFIX', async () => {
    const { SYNC_PREFIX, PUSH_PATH } = await import('./accounts/routes');
    const core = createRequire(import.meta.url)('@bible/core') as { Sync: { SYNC_API_PREFIX: string } };
    expect(SYNC_PREFIX).toBe(core.Sync.SYNC_API_PREFIX);
    expect(PUSH_PATH).toBe(`${core.Sync.SYNC_API_PREFIX}/push`);
  });

  it('disabled: the route file is never imported and /api/sync answers the standard 404', async () => {
    const imported = vi.fn();
    vi.doMock('./accounts/routes', () => { imported(); return {}; });
    const { app } = await buildApp(false);
    expect(imported).not.toHaveBeenCalled();
    const json = await request(app).get('/api/sync/v1/info').set('Accept', 'application/json');
    expect(json.status).toBe(404);
    expect(json.body.error).toMatchObject({ code: 'FEATURE_UNAVAILABLE', feature: 'accounts' });
    const html = await request(app).get('/api/sync/v1/info').set('Accept', 'text/html');
    expect(html.status).toBe(404);
    expect(html.text).toContain('not available');
    expect(existsSync(syncStateDir(stateDir))).toBe(false);
    vi.doUnmock('./accounts/routes');
  });

  it('enabled: info works behind the password gate, and not without the site cookie', async () => {
    const { app, cookie, registry } = await buildApp(true, { gate: true });
    expect(registry.listRoutes('accounts').map((r) => r.path)).toEqual(['/api/sync/v1']);

    const blocked = await request(app).get('/api/sync/v1/info').set('Accept', 'application/json');
    expect(blocked.status).toBe(401);

    const res = await request(app).get('/api/sync/v1/info').set('Cookie', cookie).set('Accept', 'application/json');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ apiVersion: 1, signupOpen: true });
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('enabled over http://localhost: no HSTS', async () => {
    const { app } = await buildApp(true, { settings: { ...SETTINGS, publicUrl: 'http://localhost:3100' } });
    const res = await request(app).get('/api/sync/v1/info');
    expect(res.status).toBe(200);
    expect(res.headers['strict-transport-security']).toBeUndefined();
  });

  it('enabled: reaches the sync server for the allowed origin only (cookie CSRF check)', async () => {
    const { app } = await buildApp(true);
    const bad = await request(app).post('/api/sync/v1/prelogin').set('Origin', 'https://evil.example').send({ email: 'a@b.co' });
    expect(bad.status).toBe(403);
    const ok = await request(app).post('/api/sync/v1/prelogin').set('Origin', 'https://bible.example.org').send({ email: 'a@b.co' });
    expect(ok.status).toBe(200);
  });

  it('enabled but misconfigured: the site stays up and the API answers 503', async () => {
    const { app } = await buildApp(true, { settings: { ...SETTINGS, publicUrl: '' } });
    const res = await request(app).get('/api/sync/v1/info');
    expect(res.status).toBe(503);
    expect(res.body.message).toContain('accounts.publicUrl');
    expect(res.text).not.toContain(stateDir);
  });

  it('accepts an 8 MB push body while other routes keep the 100 kB limit', async () => {
    const { app } = await buildApp(true);
    // 7.5 MB of JSON: far above 100 kB, below the 8 MiB push limit. No session, so the sync API answers 401
    // *after* parsing; a 413 would mean the body was refused by a size limit.
    const body = JSON.stringify({ records: [], pad: 'a'.repeat(7_500_000) });
    const push = await request(app).post('/api/sync/v1/push').set('Content-Type', 'application/json').send(body);
    expect(push.status).toBe(401);

    const other = await request(app).post('/api/other').set('Content-Type', 'application/json').send(JSON.stringify({ pad: 'a'.repeat(200_000) }));
    expect(other.status).toBe(413);
    // Other sync routes keep a small limit too.
    const small = await request(app).post('/api/sync/v1/prelogin').set('Content-Type', 'application/json').send(JSON.stringify({ pad: 'a'.repeat(200_000) }));
    expect(small.status).toBe(413);
  });

  it('registers no host-level body parser for the push; the path is self-parsed (L9)', async () => {
    const { registry } = await buildApp(true);
    expect(registry.getRegisteredBodyParsers()).toEqual([]);
    expect(registry.getSelfParsedPaths()).toEqual(['/api/sync/v1/push']);
  });

  it('a push from a disallowed origin is refused before its body is read (L9)', async () => {
    const { app } = await buildApp(true);
    const body = JSON.stringify({ records: [], pad: 'a'.repeat(7_500_000) });
    const res = await request(app).post('/api/sync/v1/push').set('Origin', 'https://evil.example').set('Content-Type', 'application/json').send(body);
    expect(res.status).toBe(403);
  });

  it('refuses trustProxy true or unset with a 503 (M2)', async () => {
    for (const tp of [true, undefined]) {
      vi.resetModules();
      const { app } = await buildApp(true, { trustProxy: tp });
      const res = await request(app).get('/api/sync/v1/info');
      expect(res.status).toBe(503);
      expect(res.body.message).toContain('server.trustProxy');
    }
    for (const tp of [false, 1, 'loopback']) {
      vi.resetModules();
      const { app } = await buildApp(true, { trustProxy: tp });
      expect((await request(app).get('/api/sync/v1/info')).status).toBe(200);
      (await import('./accounts/routes')).resetAccountsInstance();
    }
  });

  it('console mail with an https publicUrl is refused with a 503 (M6)', async () => {
    const { app } = await buildApp(true, { settings: { ...SETTINGS, email: { kind: 'console' } } });
    const res = await request(app).get('/api/sync/v1/info');
    expect(res.status).toBe(503);
    expect(res.body.message).toContain('console');
  });

  it('keeps the sync database under plugin-data/sync and does not create server-secret.key; stable across restarts', async () => {
    const first = await buildApp(true);
    await request(first.app).get('/api/sync/v1/info');
    const dir = syncStateDir(stateDir);
    expect(dir).toBe(join(stateDir, 'plugin-data', 'sync'));
    expect(existsSync(join(dir, 'sync.db'))).toBe(true);
    expect(existsSync(join(dir, 'server-secret.key'))).toBe(false);

    // Restart: a fresh module graph and a new app over the same state directory.
    (await import('./accounts/routes')).resetAccountsInstance();
    vi.resetModules();
    clearRouteRegistry();
    const second = await buildApp(true);
    const res = await request(second.app).get('/api/sync/v1/info');
    expect(res.status).toBe(200);
  });

  it('without a master key the API answers 503 naming the setting, never a key', async () => {
    delete process.env.KTH_ACCOUNTS_MASTER_KEY;
    const { app } = await buildApp(true);
    const res = await request(app).get('/api/sync/v1/info');
    expect(res.status).toBe(503);
    expect(res.body.message).toContain('KTH_ACCOUNTS_MASTER_KEY');
  });

  it('a wrong-length master key answers 503', async () => {
    process.env.KTH_ACCOUNTS_MASTER_KEY = Buffer.alloc(16, 1).toString('base64');
    const { app } = await buildApp(true);
    const res = await request(app).get('/api/sync/v1/info');
    expect(res.status).toBe(503);
    expect(res.body.message).toContain('32 bytes');
  });

  it('a test-era v1 database with accounts answers 503 and logs how to move it aside', async () => {
    const dir = syncStateDir(stateDir);
    mkdirSync(dir, { recursive: true });
    const { default: Database } = await import('better-sqlite3');
    const db = new Database(join(dir, 'sync.db'));
    db.exec("CREATE TABLE account (id TEXT PRIMARY KEY); INSERT INTO account (id) VALUES ('a'); PRAGMA user_version = 1;");
    db.close();
    const { createAccounts } = await import('./accounts/createAccounts');
    const lines: string[] = [];
    expect(() => createAccounts({ settings: SETTINGS, appStateDir: stateDir, trustProxy: 1, log: (_l, m) => lines.push(m) })).toThrow(/older test-era/);
    expect(lines.join('\n')).toMatch(/move sync\.db/);
    const { app } = await buildApp(true);
    const res = await request(app).get('/api/sync/v1/info');
    expect(res.status).toBe(503);
  });

  it('console mail on a public host needs allowConsoleOnPublicHost and then warns once at start', async () => {
    const { createAccounts } = await import('./accounts/createAccounts');
    const lines: string[] = [];
    const log = (_l: string, m: string) => lines.push(m);
    const consoleSettings = { ...SETTINGS, email: { kind: 'console' as const } };
    expect(() => createAccounts({ settings: consoleSettings, appStateDir: stateDir, trustProxy: 1, log })).toThrow(/console/);
    const inst = createAccounts({ settings: { ...consoleSettings, email: { kind: 'console', allowConsoleOnPublicHost: true } }, appStateDir: stateDir, trustProxy: 1, log });
    inst.close();
    expect(lines.filter((l) => l.includes('allowConsoleOnPublicHost'))).toHaveLength(1);
    expect(lines.some((l) => l.startsWith('keys:'))).toBe(true);
  });
});

describe('purge timer', () => {
  it('purges on the interval and stops on close', async () => {
    const { createAccounts } = await import('./accounts/createAccounts');
    const inst = createAccounts({ settings: SETTINGS, appStateDir: stateDir, trustProxy: 1, purgeIntervalMs: 20 });
    const spy = vi.spyOn(inst.server, 'purgeExpired');
    await new Promise((r) => setTimeout(r, 90));
    expect(spy.mock.calls.length).toBeGreaterThan(0);
    inst.close();
    const n = spy.mock.calls.length;
    await new Promise((r) => setTimeout(r, 60));
    expect(spy.mock.calls.length).toBe(n);
    inst.close(); // idempotent
  });
});

describe('option building', () => {
  it('cookies are Secure except on plain-http loopback', () => {
    expect(cookieSecureFor(new URL('https://bible.example.org'))).toBe(true);
    expect(cookieSecureFor(new URL('http://bible.example.org'))).toBe(true);
    expect(cookieSecureFor(new URL('http://localhost:3100'))).toBe(false);
    expect(cookieSecureFor(new URL('http://127.0.0.1:3100'))).toBe(false);
    expect(cookieSecureFor(new URL('http://dev.localhost'))).toBe(false);
    expect(cookieSecureFor(new URL('https://localhost'))).toBe(true);
  });

  it('allowed origins derive from publicUrl plus explicit extras only', () => {
    const url = parsePublicUrl('https://bible.example.org/app/');
    expect(allowedOriginsFor({ allowedOrigins: [] }, url)).toEqual(['https://bible.example.org']);
    expect(allowedOriginsFor({ allowedOrigins: ['https://www.example.org/x'] }, url)).toEqual(['https://bible.example.org', 'https://www.example.org']);
    expect(() => allowedOriginsFor({ allowedOrigins: ['nope'] }, url)).toThrow(AccountsConfigError);
  });

  it('rejects a missing or non-http publicUrl', () => {
    expect(() => parsePublicUrl('')).toThrow(/not set/);
    expect(() => parsePublicUrl('ftp://x')).toThrow(/http/);
    expect(() => parsePublicUrl('not a url')).toThrow(/valid/);
  });

  it('builds the email sender from the settings', () => {
    const console_ = vi.fn(() => ({ send: async () => {} }));
    const smtp = vi.fn(() => ({ send: async () => {} }));
    expect(() => buildEmailSender({ kind: 'console' }, { console: console_, smtp })).toThrow(AccountsConfigError);
    expect(console_).not.toHaveBeenCalled();
    buildEmailSender({ kind: 'console' }, { console: console_, smtp }, consoleMailAllowed(new URL('http://localhost:3100')));
    expect(consoleMailAllowed(new URL('https://bible.example.org'))).toBe(false);
    expect(consoleMailAllowed(new URL('http://example.org'))).toBe(false);
    expect(console_).toHaveBeenCalled();
    buildEmailSender({ kind: 'smtp', host: 'mail.example.org', secure: true, user: 'u', pass: 'p', from: 'Bible <n@example.org>' }, { console: console_, smtp });
    expect(smtp).toHaveBeenCalledWith({ host: 'mail.example.org', port: 465, secure: true, user: 'u', pass: 'p', from: 'Bible <n@example.org>' });
    expect(() => buildEmailSender({ kind: 'smtp', from: 'x' }, { console: console_, smtp })).toThrow(/host/);
    expect(() => buildEmailSender({ kind: 'smtp', host: 'h' }, { console: console_, smtp })).toThrow(/from/);
  });
});

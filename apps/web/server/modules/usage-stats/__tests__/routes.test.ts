/**
 * Integration tests for the usage-stats routes (task 0236): flag off, the beacon
 * drop rules, small-town protection through the HTTP path, the operator dashboard
 * and the "grep test" that proves no IP, user agent, query text or IP hash reaches
 * the database or the log.
 */
import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseUsageStatsConfig, type UsageStatsConfig } from '../config.js';
import { DayAggregator, foldDay } from '../aggregator.js';
import { openStatsStore } from '../store.js';
import { writeMmdb } from './fixtures/writeMmdb.js';

const TOKEN = 'operator-token-0123456789abcdef';
const roots: string[] = [];
const stops: Array<() => void> = [];
const consoleLines: string[] = [];

function tmp(prefix: string): string {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(d);
  return d;
}

const place = (iso: string, region?: string, city?: string, lat = 30.27, lon = -97.74) => ({
  country: { iso_code: iso },
  ...(region ? { subdivisions: [{ names: { en: region } }] } : {}),
  ...(city ? { city: { names: { en: city } }, location: { latitude: lat, longitude: lon } } : {}),
});

function writeGeoFile(dir: string): string {
  const file = path.join(dir, 'geo.mmdb');
  writeFileSync(file, writeMmdb([
    { cidr: '203.0.113.0/24', data: place('US', 'Texas', 'Austin') },
    { cidr: '198.51.100.0/24', data: place('US', 'Kansas', 'Smallville', 38.5, -98.7) },
    { cidr: '192.0.2.0/24', data: place('CN', 'Beijing', 'Beijing', 39.9, 116.4) },
  ]));
  return file;
}

interface Built {
  app: express.Express;
  config: UsageStatsConfig;
  dbFile: string;
  logRoot: string;
  /** Flush and close the runtime (writes today's rows), so the files can be read. */
  stop: () => void;
}

async function build(opts: { raw?: Record<string, unknown>; clientDir?: string } = {}): Promise<Built> {
  const dir = tmp('usage-routes-');
  const logRoot = path.join(dir, 'state');
  mkdirSync(logRoot, { recursive: true });
  const { config } = parseUsageStatsConfig(
    {
      operatorToken: TOKEN,
      allowIps: ['10.9.0.0/16'],
      geoipFile: writeGeoFile(dir),
      ...opts.raw,
    },
    { dataDir: dir, appStateDir: logRoot },
  );
  vi.resetModules();
  const registry = await import('../../../routes/routeRegistry.js');
  const loader = await import('../../loadServerModules.js');
  const { serverModules } = await import('../../serverModules.js');
  const { logger } = await import('../../../utils/logger.js');
  const runtime = await import('../runtime.js');
  logger.init(logRoot);
  registry.clearRouteRegistry();
  const entry = serverModules.filter((m) => m.manifest.id === 'usage-stats');
  await loader.loadServerModules({ flags: { isEnabled: () => true }, overrides: () => ({}), modules: entry });

  const app = express();
  app.set('trust proxy', true);
  for (const bp of registry.getRegisteredBodyParsers()) app.use(bp.path, express.json({ limit: bp.limit }));
  app.use(express.json({ limit: '100kb' }));
  for (const reg of registry.getRegisteredRoutes()) {
    app.use(reg.path, reg.createRoutes({
      db: { getModuleMetadataRepo: () => ({ getByType: () => [{ abbreviation: 'KJV' }] }) } as never,
      siteSettings: null,
      extra: { usageStats: config, clientDir: opts.clientDir },
    }));
  }
  const stop = () => runtime.stopUsageStats();
  stops.push(stop);
  return { app, config, dbFile: config.dbFile, logRoot, stop };
}

beforeAll(() => {
  for (const m of ['log', 'error', 'warn', 'info'] as const) {
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { consoleLines.push(a.map(String).join(' ')); });
  }
});
afterEach(() => { while (stops.length) stops.pop()!(); });
afterAll(() => {
  vi.restoreAllMocks();
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

const UA = (i: number) => `Mozilla/5.0 (X11; Linux x86_64) TestAgent${i} Gecko/20100101 Firefox/120.0`;
const GOOD = JSON.stringify({ v: 1, lang: 'en', events: [{ t: 'view' }, { t: 'chapter', b: 43, c: 3, tr: 'KJV' }] });

function beacon(app: express.Express, ip: string, ua = UA(1), body: string = GOOD) {
  return request(app).post('/api/usage')
    .set('X-Forwarded-For', ip)
    .set('User-Agent', ua)
    .set('Content-Type', 'text/plain;charset=UTF-8')
    .send(body);
}

function rows(b: Built, sql: string): any[] {
  b.stop();
  const s = openStatsStore(b.dbFile);
  try { return s.db.prepare(sql).all() as any[]; } finally { s.close(); }
}

function allBytes(b: Built): string {
  b.stop();
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = path.join(d, n);
      if (statSync(p).isDirectory()) walk(p); else files.push(p);
    }
  };
  walk(b.logRoot);
  return files.map((f) => readFileSync(f).toString('latin1')).join('\n');
}

describe('usage-stats module off', () => {
  it('never imports the route file; /api/usage and /stats answer not available', async () => {
    vi.resetModules();
    const imported = vi.fn();
    vi.doMock('../routes.js', () => { imported(); return {}; });
    const registry = await import('../../../routes/routeRegistry.js');
    const loader = await import('../../loadServerModules.js');
    const { serverModules } = await import('../../serverModules.js');
    const { createUnavailableRoutes } = await import('../../unavailableRoutes.js');
    registry.clearRouteRegistry();
    const entry = serverModules.filter((m) => m.manifest.id === 'usage-stats');
    expect(entry).toHaveLength(1);
    await loader.loadServerModules({ flags: { isEnabled: (f: string) => f !== 'usageStats' }, overrides: () => ({}), modules: entry });
    expect(imported).not.toHaveBeenCalled();
    expect(registry.listRoutes('usage-stats')).toEqual([]);

    const app = express();
    app.use(createUnavailableRoutes());
    const a = await request(app).post('/api/usage').set('Accept', 'application/json').send('x');
    expect(a.status).toBe(404);
    expect(a.body.error).toMatchObject({ code: 'FEATURE_UNAVAILABLE', feature: 'usage-stats' });
    expect((await request(app).get('/stats').set('Accept', 'text/html')).status).toBe(404);
    expect((await request(app).get('/stats/api/session')).status).toBe(404);
    vi.doUnmock('../routes.js');
  });
});

describe('beacon', () => {
  it('accepted beacons are counted after a flush', async () => {
    const b = await build();
    for (let i = 0; i < 12; i++) {
      const r = await beacon(b.app, `203.0.113.${i + 1}`, UA(i));
      expect(r.status).toBe(204);
      expect(r.text).toBe('');
    }
    const c = rows(b, "SELECT count FROM counts WHERE scope='' AND metric='visitors'");
    expect(c).toEqual([{ count: 12 }]);
    expect(rows(b, "SELECT count FROM counts WHERE metric='chapter' AND key='43.3' AND scope=''")).toEqual([{ count: 12 }]);
    expect(rows(b, "SELECT count FROM counts WHERE metric='translation' AND key='KJV' AND scope=''")).toEqual([{ count: 12 }]);
  });

  it('answers 204 and counts nothing for GPC, DNT, cross-site, bots, junk and oversize bodies', async () => {
    const b = await build();
    const ip = '203.0.113.50';
    const cases: Array<[string, request.Test]> = [
      ['gpc', beacon(b.app, ip).set('Sec-GPC', '1')],
      ['dnt', beacon(b.app, ip).set('DNT', '1')],
      ['cross-site', beacon(b.app, ip).set('Sec-Fetch-Site', 'cross-site')],
      ['same-site', beacon(b.app, ip).set('Sec-Fetch-Site', 'same-site')],
      ['bot', beacon(b.app, ip, 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')],
      ['no ua', beacon(b.app, ip, '')],
      ['malformed', beacon(b.app, ip, UA(2), 'not json at all')],
      ['wrong version', beacon(b.app, ip, UA(2), JSON.stringify({ v: 2, events: [{ t: 'view' }] }))],
      ['oversize', beacon(b.app, ip, UA(2), JSON.stringify({ v: 1, events: [{ t: 'view' }], pad: 'x'.repeat(6000) }))],
      ['oversize json type', request(b.app).post('/api/usage').set('X-Forwarded-For', ip).set('User-Agent', UA(2))
        .set('Content-Type', 'application/json').send(JSON.stringify({ v: 1, events: [{ t: 'view' }], pad: 'x'.repeat(6000) }))],
    ];
    for (const [name, req] of cases) {
      const r = await req;
      expect(r.status, name).toBe(204);
      expect(r.text, name).toBe('');
    }
    // a Sec-Fetch-Site of same-origin is fine
    expect((await beacon(b.app, '203.0.113.60', UA(9)).set('Sec-Fetch-Site', 'same-origin')).status).toBe(204);
    expect(rows(b, "SELECT count FROM counts WHERE scope='' AND metric='visitors'")).toEqual([{ count: 1 }]);
    expect(rows(b, "SELECT count FROM counts WHERE scope='' AND metric='views'")).toEqual([{ count: 1 }]);
  });

  it('limits one client to 30 beacons a minute', async () => {
    const b = await build();
    for (let i = 0; i < 40; i++) expect((await beacon(b.app, '203.0.113.70', UA(3))).status).toBe(204);
    expect(rows(b, "SELECT count FROM counts WHERE scope='' AND metric='views'")).toEqual([{ count: 30 }]);
  });

  it('small towns and restricted countries never reach the database', async () => {
    const b = await build();
    for (let i = 1; i <= 12; i++) await beacon(b.app, `203.0.113.${i}`, UA(i));
    for (let i = 1; i <= 3; i++) await beacon(b.app, `198.51.100.${i}`, UA(100 + i));
    for (let i = 1; i <= 2; i++) await beacon(b.app, `192.0.2.${i}`, UA(200 + i));
    expect(rows(b, "SELECT * FROM geo WHERE region <> '' AND count < 10")).toEqual([]);
    expect(rows(b, "SELECT * FROM geo WHERE region = 'Kansas' OR city = 'Smallville'")).toEqual([]);
    expect(rows(b, "SELECT count FROM geo WHERE country='US' AND region='' AND metric='visitors'")).toEqual([{ count: 15 }]);
    expect(rows(b, "SELECT count FROM geo WHERE country='US' AND region='Texas' AND city='' AND metric='visitors'")).toEqual([{ count: 12 }]);
    expect(rows(b, "SELECT region, city, count FROM geo WHERE country='CN' AND metric='visitors'")).toEqual([{ region: '', city: '', count: 2 }]);
    const bytes = allBytes(b);
    expect(bytes).not.toContain('Smallville');
    expect(bytes).not.toContain('Kansas');
    expect(bytes).not.toContain('Beijing');
  });

  it('GREP TEST: no IP, user agent, IP hash or query text on disk', async () => {
    const b = await build();
    const ips: string[] = [];
    const uas: string[] = [];
    for (let i = 1; i <= 40; i++) {
      const ip = `${i % 2 ? '203.0.113' : '198.51.100'}.${i}`;
      ips.push(ip);
      uas.push(UA(1000 + i));
      const body = JSON.stringify({
        v: 1, lang: 'en', q: 'secret words', query: 'secret words', ref: 'example.org',
        events: [{ t: 'view' }, { t: 'search', k: 'keyword', q: 'secret words', text: 'secret words' }],
      });
      expect((await beacon(b.app, ip, uas[i - 1], body)).status).toBe(204);
    }
    for (let i = 1; i <= 25; i++) {
      const ip = `2001:db8:${i.toString(16)}:${i.toString(16)}::${i + 1}`;
      ips.push(ip);
      uas.push(UA(2000 + i));
      expect((await beacon(b.app, ip, uas[uas.length - 1])).status).toBe(204);
    }
    ips.push('::ffff:203.0.113.77');
    uas.push(UA(3000));
    await beacon(b.app, '::ffff:203.0.113.77', UA(3000));

    const bytes = allBytes(b);
    // sanity: the data is there
    expect(rows(b, "SELECT count FROM counts WHERE metric='search' AND key='keyword' AND scope=''")[0].count).toBe(40);
    const buf = Buffer.from(bytes, 'latin1');
    for (const ip of ips) {
      expect(bytes, ip).not.toContain(ip);
      expect(bytes, ip).not.toContain(ip.replace(/^::ffff:/, ''));
      expect(bytes).not.toContain(createHash('sha256').update(ip).digest('hex'));
      expect(buf.includes(createHash('sha256').update(ip).digest())).toBe(false);
      expect(bytes).not.toContain(createHmac('sha256', 'web').update(ip).digest('hex'));
    }
    for (const ua of uas) {
      expect(bytes).not.toContain(ua);
      expect(bytes).not.toContain(createHash('sha256').update(ua).digest('hex'));
    }
    expect(bytes).not.toContain('secret words');
    expect(bytes).not.toMatch(/[0-9a-f]{32,}/i);
    // the console copy of the log, too
    const out = consoleLines.join('\n');
    for (const ip of ips) expect(out).not.toContain(ip);
    for (const ua of uas) expect(out).not.toContain(ua);
    expect(out).not.toContain('secret words');
  });
});

describe('beacon allow-lists', () => {
  it('keeps only known features, installed translations and real chapters', async () => {
    const b = await build();
    const body = JSON.stringify({ v: 1, events: [
      { t: 'view' }, { t: 'chapter', b: 43, c: 3, tr: 'NotInstalled' }, { t: 'chapter', b: 31, c: 2, tr: 'KJV' },
      { t: 'feature', k: 'quiz' }, { t: 'feature', k: 'invented-thing' },
    ] });
    for (let i = 0; i < 12; i++) expect((await beacon(b.app, `203.0.113.${i + 5}`, UA(i + 5), body)).status).toBe(204);
    expect(rows(b, "SELECT metric, key FROM counts WHERE scope='' AND metric IN ('chapter','translation','feature') ORDER BY metric, key"))
      .toEqual([{ metric: 'chapter', key: '43.3' }, { metric: 'feature', key: 'quiz' }]);
  });

  it('purges stored region/city rows of restricted countries at startup', async () => {
    const dir = tmp('usage-purge-');
    const logRoot = path.join(dir, 'state');
    mkdirSync(logRoot, { recursive: true });
    const dbFile = path.join(logRoot, 'purge.db');
    const pre = openStatsStore(dbFile);
    pre.writeDay('2026-01-01', {
      geo: [{ country: 'CN', region: '', city: '', metric: 'visitors', count: 30 },
            { country: 'CN', region: 'Beijing', city: '', metric: 'visitors', count: 30 }],
      counts: [{ scope: 'CN', metric: 'chapter', key: '1.1', count: 5 }],
      places: [{ country: 'CN', region: 'Beijing', city: 'Beijing', lat: 39.9, lon: 116.4 }],
    });
    pre.close();
    const b = await build({ raw: { dbFile } });
    expect(rows(b, "SELECT region FROM geo WHERE country='CN'")).toEqual([{ region: '' }]);
    expect(rows(b, "SELECT * FROM counts WHERE scope='CN'")).toEqual([]);
    expect(rows(b, 'SELECT * FROM places')).toEqual([]);
  });
});

describe('dashboard', () => {
  const OK_IP = '10.9.1.1';
  const BAD_IP = '203.0.113.9';
  const get = (b: Built, p: string, ip = OK_IP) => request(b.app).get(p).set('X-Forwarded-For', ip);
  const login = (b: Built, ip: string, token: unknown = TOKEN) =>
    request(b.app).post('/stats/api/login').set('X-Forwarded-For', ip).send({ token });
  const cookieOf = (r: request.Response): string => {
    const raw = ([] as string[]).concat(r.headers['set-cookie'] ?? [])[0] ?? '';
    return raw.split(';')[0];
  };

  const yesterday = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

  /** The dashboard only shows closed days, so the data it reads is written for yesterday. */
  function seedYesterday(b: Built, extra?: (agg: DayAggregator) => void): void {
    const agg = new DayAggregator();
    const austin = { country: 'US', region: 'Texas', city: 'Austin', lat: 30.27, lon: -97.74 };
    for (let i = 1; i <= 12; i++) {
      agg.record(`v${i}`, austin, false, 'phone', 1,
        [{ metric: 'chapter', key: '43.3' }, { metric: 'translation', key: 'KJV' }], 'en');
    }
    extra?.(agg);
    const s = openStatsStore(b.dbFile);
    try { s.writeDay(yesterday(), foldDay(agg, { k: 10 })); } finally { s.close(); }
  }

  async function seeded(clientDir?: string): Promise<Built> {
    const b = await build({ clientDir });
    seedYesterday(b);
    return b;
  }

  it('serves a 403 to a disallowed network for every dashboard path, even with the right token', async () => {
    const b = await seeded();
    for (const p of ['/stats', '/stats/', '/stats/api/session', '/stats/api/summary']) {
      const r = await get(b, p, BAD_IP);
      expect(r.status, p).toBe(403);
      expect(r.text).toContain('Not available from this network');
      expect(r.text).not.toContain(BAD_IP);
    }
    const l = await login(b, BAD_IP);
    expect(l.status).toBe(403);
    expect(l.headers['set-cookie']).toBeUndefined();
    const bearer = await get(b, '/stats/api/session', BAD_IP).set('Authorization', `Bearer ${TOKEN}`);
    expect(bearer.status).toBe(403);
  });

  it('is 404 "not configured" for an allowed network without a token', async () => {
    const b = await build({ raw: { operatorToken: undefined } });
    const r = await get(b, '/stats');
    expect(r.status).toBe(404);
    expect(r.text).toContain('Usage stats dashboard is not configured');
    expect((await get(b, '/stats/api/session')).status).toBe(404);
    b.stop();
  });

  it('checks the allow-list before revealing "not configured"; with no allow-list everyone gets a bare 404', async () => {
    const noToken = await build({ raw: { operatorToken: undefined } });
    const denied = await get(noToken, '/stats', BAD_IP);
    expect(denied.status).toBe(403);
    expect(denied.text).not.toContain('not configured');
    noToken.stop();
    const noList = await build({ raw: { allowIps: [] } });
    for (const ip of [OK_IP, BAD_IP]) {
      const r = await get(noList, '/stats', ip);
      expect(r.status).toBe(404);
      expect(r.text).toBe('Not found');
      expect((await get(noList, '/stats/api/session', ip)).text).toBe('Not found');
    }
  });

  it('401 without a session or with a wrong token; the right token gives a cookie', async () => {
    const b = await seeded();
    expect((await get(b, '/stats/api/session')).status).toBe(401);
    expect((await get(b, '/stats/api/summary')).status).toBe(401);
    const wrong = await login(b, '10.9.2.1', 'definitely-not-the-token-000000');
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual({ error: 'Sign-in failed' });
    expect((await login(b, '10.9.2.1', 42)).status).toBe(401);
    const ok = await login(b, '10.9.2.1');
    expect(ok.status).toBe(200);
    const set = ([] as string[]).concat(ok.headers['set-cookie'])[0];
    expect(set).toMatch(/^kth_stats=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=3600$/);
  });

  it('with a cookie the query API answers with the expected shapes', async () => {
    const b = await seeded();
    const cookie = cookieOf(await login(b, '10.9.2.2'));
    const auth = (p: string) => get(b, p).set('Cookie', cookie);

    const session = await auth('/stats/api/session');
    expect(session.status).toBe(200);
    expect(session.headers['cache-control']).toContain('no-store');
    expect(session.body).toMatchObject({ ok: true, site: 'web', k: 10 });
    expect(session.body.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(session.body.latest).toBe(yesterday());

    const summary = await auth('/stats/api/summary');
    expect(summary.status).toBe(200);
    expect(summary.body.kpis).toMatchObject({ visitors: 12, views: 12 });
    expect(summary.body.range.to).toBe(yesterday());
    expect(summary.body.series.at(-1).date).toBe(yesterday());
    expect(Array.isArray(summary.body.series)).toBe(true);

    const cmp = await auth('/stats/api/summary?compare=1');
    expect(cmp.body.prevRange).toBeTruthy();

    const geo = await auth('/stats/api/geo');
    expect(geo.status).toBe(200);
    expect(geo.body.level).toBe('world');
    expect(geo.body.rows.find((r: any) => r.code === 'US')).toMatchObject({ visitors: 12 });

    const region = await auth('/stats/api/geo?country=US&region=Texas');
    expect(region.status).toBe(200);
    expect(region.body.level).toBe('region');

    const bd = await auth('/stats/api/breakdown');
    expect(bd.status).toBe(200);
    expect(bd.body.chapters.byBook).toHaveLength(66);
    expect(bd.body.chapters.top[0]).toMatchObject({ book: 43, chapter: 3, reads: 12 });
    expect(bd.body.translations).toEqual([expect.objectContaining({ key: 'KJV', count: 12 })]);

    // today is never shown: a to of today or later is clamped, a from in the future is refused
    const clamped = await auth('/stats/api/summary?to=' + session.body.today);
    expect(clamped.body.range.to).toBe(yesterday());
    expect((await auth('/stats/api/summary?from=' + session.body.today)).status).toBe(400);

    // bad input
    expect((await auth('/stats/api/summary?from=nope')).status).toBe(400);
    expect((await auth('/stats/api/geo?country=usa')).status).toBe(400);
    expect((await auth('/stats/api/geo?country=US&region=' + 'x'.repeat(101))).status).toBe(400);
    expect((await auth('/stats/api/breakdown?country=CN')).status).toBe(400);
    expect((await auth('/stats/api/breakdown?country=xx1')).status).toBe(400);
    expect((await auth('/stats/api/nothing')).status).toBe(404);
  });

  it('closes the finished day on read: the first summary after midnight is the final fold', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-05-01T23:59:00Z'));
      const b = await build();
      for (let i = 0; i < 12; i++) await beacon(b.app, `203.0.113.${i + 1}`, UA(i));
      vi.setSystemTime(new Date('2026-05-02T00:00:20Z'));
      const cookie = cookieOf(await login(b, '10.9.2.2'));
      const r = await get(b, '/stats/api/summary?from=2026-05-01&to=2026-05-01').set('Cookie', cookie);
      expect(r.status).toBe(200);
      expect(r.body.kpis).toMatchObject({ visitors: 12 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('Bearer token works without a cookie', async () => {
    const b = await seeded();
    expect((await get(b, '/stats/api/session').set('Authorization', `Bearer ${TOKEN}`)).status).toBe(200);
    expect((await get(b, '/stats/api/session').set('Authorization', 'Bearer wrong-wrong-wrong-wrong-wrong')).status).toBe(401);
  });

  it('failed Bearer attempts are charged to the login limiter', async () => {
    const b = await seeded();
    const bad = () => get(b, '/stats/api/session', '10.9.4.4').set('Authorization', 'Bearer wrong-wrong-wrong-wrong-wrong');
    for (let i = 0; i < 5; i++) expect((await bad()).status).toBe(401);
    const limited = await bad();
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
    expect((await get(b, '/stats/api/session', '10.9.4.4').set('Authorization', `Bearer ${TOKEN}`)).status).toBe(429);
    // another address is unaffected
    expect((await get(b, '/stats/api/session', '10.9.4.5').set('Authorization', `Bearer ${TOKEN}`)).status).toBe(200);
  });

  it('logout invalidates the session', async () => {
    const b = await seeded();
    const cookie = cookieOf(await login(b, '10.9.2.3'));
    expect((await get(b, '/stats/api/session').set('Cookie', cookie)).status).toBe(200);
    const out = await request(b.app).post('/stats/api/logout').set('X-Forwarded-For', OK_IP).set('Cookie', cookie);
    expect(out.status).toBe(204);
    expect(([] as string[]).concat(out.headers['set-cookie']).join(';')).toContain('Path=/;');
    expect(([] as string[]).concat(out.headers['set-cookie']).join(';')).toContain('Max-Age=0');
    expect((await get(b, '/stats/api/session').set('Cookie', cookie)).status).toBe(401);
  });

  it('limits login attempts per client with 429 and Retry-After', async () => {
    const b = await seeded();
    for (let i = 0; i < 5; i++) expect((await login(b, '10.9.2.9', 'wrong-wrong-wrong-wrong-wrong')).status).toBe(401);
    const limited = await login(b, '10.9.2.9', 'wrong-wrong-wrong-wrong-wrong');
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
    expect(limited.body).toEqual({ error: 'Too many attempts' });
    // even the right token is refused until the window passes
    expect((await login(b, '10.9.2.9')).status).toBe(429);
  });

  it('a valid cookie from a disallowed network is still 403', async () => {
    const b = await seeded();
    const cookie = cookieOf(await login(b, '10.9.3.3'));
    expect((await get(b, '/stats/api/session', BAD_IP).set('Cookie', cookie)).status).toBe(403);
    expect((await get(b, '/stats', BAD_IP).set('Cookie', cookie)).status).toBe(403);
  });

  it('serves the built page with no-store and noindex, or 404 when not built', async () => {
    const client = tmp('usage-client-');
    mkdirSync(path.join(client, 'stats'));
    writeFileSync(path.join(client, 'stats', 'index.html'), '<p>stats page</p>');
    const b = await build({ clientDir: client });
    for (const p of ['/stats', '/stats/']) {
      const r = await get(b, p);
      expect(r.status, p).toBe(200);
      expect(r.text).toContain('stats page');
      expect(r.headers['cache-control']).toContain('no-store');
      expect(r.headers['x-robots-tag']).toBe('noindex');
    }
    b.stop();
    const nb = await build();
    const r = await get(nb, '/stats');
    expect(r.status).toBe(404);
    expect(r.body).toHaveProperty('error');
    expect(existsSync(client)).toBe(true);
  });
});

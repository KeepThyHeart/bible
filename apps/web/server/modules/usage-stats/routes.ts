/**
 * Usage stats routes (task 0236): the beacon at `/api/usage` and the operator
 * dashboard at `/stats`. Owns one runtime per process: GeoIP lookup, the stats
 * store, the collector, the operator auth and the read queries.
 *
 * Privacy: the visitor's IP and user agent are read in the beacon handler only
 * to look up a place and to feed the in-memory daily HMAC; nothing here logs,
 * stores or keeps them, and no request data is ever passed to the logger.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express, { Router } from 'express';
import type { Request, Response } from 'express';
import { registerRoute } from '../../routes/routeRegistry.js';
import { createClientQuota } from '../../utils/clientQuota.js';
import { logger } from '../../utils/logger.js';
import { createOperatorAuth } from './auth.js';
import { parseBeacon } from './beacon.js';
import { deviceOf, isBot } from './botFilter.js';
import { UsageCollector } from './collector.js';
import type { UsageStatsConfig } from './config.js';
import { openGeoLookup } from './geo.js';
import { createStatsQueries, parseRange } from './queries.js';
import { setUsageStatsStopper, stopUsageStats } from './runtime.js';
import { openStatsStore } from './store.js';
import type { Place } from './types.js';

export { stopUsageStats } from './runtime.js';

const BEACON_PATH = '/api/usage';
const COUNTRY_RE = /^[A-Z]{2}$/;

const todayUtc = (): string => new Date().toISOString().slice(0, 10);

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return typeof v === 'string' ? v : undefined;
}

function noStore(res: Response): void {
  res.set('Cache-Control', 'no-store');
}

function createBeaconRouter(config: UsageStatsConfig, collector: UsageCollector, lookup: ReturnType<typeof openGeoLookup>): Router {
  const router = Router();
  const limiter = createClientQuota({ limit: 30, windowMs: 60_000 });

  router.post(
    '/',
    express.text({ type: () => true, limit: '4kb' }),
    (req, res) => {
      res.status(204);
      try {
        if (header(req, 'sec-gpc') === '1' || header(req, 'dnt') === '1') return void res.end();
        const site = header(req, 'sec-fetch-site');
        if (site !== undefined && site !== 'same-origin') return void res.end();
        const ua = header(req, 'user-agent') ?? '';
        if (isBot(ua)) return void res.end();
        if (limiter.take(req) !== null) return void res.end();
        // sendBeacon sends text/plain, parsed above with a 4 KB cap. A JSON content type is parsed by the
        // global parser first, so the size is checked here too.
        if (Number(req.headers['content-length'] ?? 0) > 4096) return void res.end();
        const beacon = parseBeacon(req.body);
        if (!beacon) return void res.end();
        const ip = req.ip;
        if (!ip) return void res.end();

        const geo = lookup.lookup(ip);
        const restricted = geo.country !== null && config.restrictedCountries.has(geo.country);
        const place: Place = restricted ? { country: geo.country, region: null, city: null } : geo;
        collector.record({
          ip, ua, place, restricted, device: deviceOf(ua),
          views: beacon.views, events: beacon.events, lang: beacon.lang, referrer: beacon.referrer,
        });
      } catch {
        // Never answer anything but 204, and never log request data.
      }
      res.end();
    },
  );
  // Oversize or unreadable bodies: same silent 204.
  router.use((_err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    res.status(204).end();
  });
  return router;
}

const NOT_ALLOWED_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not available</title></head>' +
  '<body style="font-family:sans-serif;margin:2rem"><p>Not available from this network</p></body></html>';
const NOT_CONFIGURED_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not available</title></head>' +
  '<body style="font-family:sans-serif;margin:2rem"><p>Usage stats dashboard is not configured</p></body></html>';

function createDashboardRouter(
  config: UsageStatsConfig,
  collector: UsageCollector,
  auth: ReturnType<typeof createOperatorAuth>,
  queries: ReturnType<typeof createStatsQueries>,
  clientDir: string | undefined,
): Router {
  const router = Router();
  router.use((req, res, next) => {
    noStore(res);
    res.set('X-Robots-Tag', 'noindex');
    if (!auth.enabled) return void res.status(404).type('html').send(NOT_CONFIGURED_HTML);
    if (!auth.ipAllowed(req.ip)) return void res.status(403).type('html').send(NOT_ALLOWED_HTML);
    next();
  });

  const page = (_req: Request, res: Response): void => {
    const file = clientDir ? join(clientDir, 'stats', 'index.html') : undefined;
    if (!file || !existsSync(file)) return void res.status(404).json({ error: 'Dashboard is not built' });
    res.sendFile(file);
  };
  router.get('/', page);

  const api = Router();
  api.post('/login', express.json({ limit: '2kb' }), (req, res) => {
    const token = (req.body as { token?: unknown } | undefined)?.token;
    const r = auth.login(req.ip ?? '', token);
    if (r.ok) {
      const secure = req.secure ? '; Secure' : '';
      res.set('Set-Cookie', `${auth.cookieName}=${r.sessionId}; Path=/stats; HttpOnly; SameSite=Strict; Max-Age=${r.maxAgeSec}${secure}`);
      return void res.status(200).json({ ok: true });
    }
    if (r.reason === 'limited') {
      res.set('Retry-After', '60');
      return void res.status(429).json({ error: 'Too many attempts' });
    }
    res.status(401).json({ error: 'Sign-in failed' });
  });
  api.post('/logout', (req, res) => {
    auth.logout(req.headers.cookie);
    res.set('Set-Cookie', `${auth.cookieName}=; Path=/stats; HttpOnly; SameSite=Strict; Max-Age=0${req.secure ? '; Secure' : ''}`);
    res.status(204).end();
  });
  api.use((req, res, next) => {
    if (!auth.checkRequest({ cookie: req.headers.cookie, authorization: req.headers.authorization })) {
      return void res.status(401).json({ error: 'Sign in required' });
    }
    next();
  });
  api.get('/session', (_req, res) => {
    res.json({ ok: true, site: config.site, k: config.k, today: todayUtc() });
  });
  api.get('/summary', (req, res) => {
    const parsed = parseRange(req.query, todayUtc());
    if ('error' in parsed) return void res.status(400).json({ error: parsed.error });
    collector.flush();
    res.json(queries.summary(parsed.range, parsed.prev));
  });
  api.get('/geo', (req, res) => {
    const parsed = parseRange(req.query, todayUtc());
    if ('error' in parsed) return void res.status(400).json({ error: parsed.error });
    const { country, region } = req.query;
    if (country !== undefined && (typeof country !== 'string' || !COUNTRY_RE.test(country))) {
      return void res.status(400).json({ error: 'bad-country' });
    }
    if (region !== undefined && (typeof region !== 'string' || region.length > 100)) {
      return void res.status(400).json({ error: 'bad-region' });
    }
    collector.flush();
    res.json(queries.geo(parsed.range, { country: country as string | undefined, region: region as string | undefined }));
  });
  api.get('/breakdown', (req, res) => {
    const parsed = parseRange(req.query, todayUtc());
    if ('error' in parsed) return void res.status(400).json({ error: parsed.error });
    const { country } = req.query;
    if (country !== undefined && (typeof country !== 'string' || !COUNTRY_RE.test(country))) {
      return void res.status(400).json({ error: 'bad-country' });
    }
    collector.flush();
    const out = queries.breakdown(parsed.range, parsed.prev, { country: country as string | undefined });
    if ('error' in out) return void res.status(400).json({ error: out.error });
    res.json(out);
  });
  api.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  router.use('/api', api);
  return router;
}

function unavailable(status: number, message: string): Router {
  const router = Router();
  router.use((_req, res) => { noStore(res); res.status(status).json({ error: message }); });
  return router;
}

// One router mounted at `/` would shadow everything; two mounts share one runtime, so the
// runtime is created by whichever factory runs first and reused by the other.
interface Runtime { beacon: Router; dashboard: Router }
let runtime: { config: UsageStatsConfig; clientDir: string | undefined; value: Runtime } | undefined;

function getRuntime(config: UsageStatsConfig, clientDir: string | undefined): Runtime {
  if (runtime && runtime.config === config && runtime.clientDir === clientDir) return runtime.value;
  stopUsageStats();
  let value: Runtime;
  try {
    const lookup = openGeoLookup(config.geoipFile, (m) => logger.warn(`[usage-stats] ${m}`));
    const store = openStatsStore(config.dbFile);
    const collector = new UsageCollector({ store, k: config.k, site: config.site, retentionDays: config.retentionDays });
    collector.start(config.flushSeconds * 1000);
    const auth = createOperatorAuth({ token: config.operatorToken, allowIps: config.allowIps });
    const queries = createStatsQueries(store.db, { k: config.k, restricted: config.restrictedCountries });
    setUsageStatsStopper(() => {
      collector.stop();
      store.close();
      runtime = undefined;
    });
    value = {
      beacon: createBeaconRouter(config, collector, lookup),
      dashboard: createDashboardRouter(config, collector, auth, queries, clientDir),
    };
    logger.info(`[usage-stats] on (GeoIP ${lookup.loaded ? 'loaded' : 'missing'}, dashboard ${auth.enabled ? 'enabled' : 'disabled'})`);
  } catch {
    logger.error('[usage-stats] disabled: could not start');
    value = { beacon: unavailable(204, ''), dashboard: unavailable(503, 'Usage stats could not start') };
  }
  runtime = { config, clientDir, value };
  return value;
}

function depsOf(extra: Record<string, unknown>): { config: UsageStatsConfig; clientDir: string | undefined } | undefined {
  const config = extra.usageStats as UsageStatsConfig | undefined;
  if (!config) return undefined;
  return { config, clientDir: extra.clientDir as string | undefined };
}

registerRoute({
  path: BEACON_PATH,
  createRoutes: (deps) => {
    const d = depsOf(deps.extra);
    return d ? getRuntime(d.config, d.clientDir).beacon : unavailable(404, 'Not available');
  },
});

registerRoute({
  path: '/stats',
  createRoutes: (deps) => {
    const d = depsOf(deps.extra);
    return d ? getRuntime(d.config, d.clientDir).dashboard : unavailable(404, 'Not available');
  },
});

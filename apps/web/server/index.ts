import express from 'express';
import { resolve, join } from 'path';
import { existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import helmet from 'helmet';
import timeout from 'connect-timeout';
import { DatabaseManager } from './DatabaseManager.js';
import { createPasswordGate, hashPassword } from './middleware/passwordGate.js';
import { createServiceWorkerRoutes, pwaShell, readShell } from './middleware/serviceWorker.js';
import { createCompression } from './middleware/compression.js';
import { createVerseHoverMount, resolveVerseHoverDist } from './middleware/verseHoverMount.js';
import { apiNotFound } from './middleware/apiNotFound.js';
import { createRateLimiter, tierForApiPath, isGloballyRateLimitExempt, isSyncPath } from './middleware/rateLimiter.js';
import { contentSecurityPolicyDirectives, speechModelOrigins, inlineScriptHashes } from './cspDirectives.js';
import { RemoteSemanticService } from './search/RemoteSemanticService.js';
import { RemoteSemantic } from '@bible/core';
import { createAssetRouter } from './routes/assetRoutes.js';
// Side-effect imports: each route file self-registers with the route registry
import './routes/moduleRoutes.js';
import './routes/offlineRoutes.js';
import './routes/bibleRoutes.js';
import './routes/commentaryRoutes.js';
import './routes/interlinearRoutes.js';
import './routes/searchRoutes.js';
import './routes/strongsRoutes.js';
import './routes/crossRefRoutes.js';
import './routes/topicalRoutes.js';
import './routes/tagGraphRoutes.js';
import './routes/dictionaryRoutes.js';
import './routes/studyOverviewRoutes.js';
import { dataAllowlist } from './utils/dataAllowlist.js';
import './routes/feedbackRoutes.js';
import './routes/desktopReportRoutes.js';
import { getRegisteredRoutes, getRegisteredBodyParsers, getSelfParsedPaths } from './routes/routeRegistry.js';
import { loadServerModules, listServerModules, disabledModuleIds } from './modules/loadServerModules.js';
import { resolveWebReleaseProfile } from './releaseProfiles.js';
import { createUnavailableRoutes } from './modules/unavailableRoutes.js';
import { stopUsageStats } from './modules/usage-stats/runtime.js';
import type { ISearchPipeline, IVectorSearch } from '@bible/core';
import { createSearchPipelineWithComponents } from './search/SearchPipelineFactory.js';
import type { SqliteVectorSearch } from './search/SqliteVectorSearch.js';
import { logger } from './utils/logger.js';
import { isServiceBusyError, sendServiceBusy } from './utils/apiErrors.js';
import { sanitizeQuery, clientErrorStatus } from './utils/requestHygiene.js';
import { ServerPluginManager } from './plugins/pluginManager.js';
import { SiteConfig } from './SiteConfig.js';
import { applyTrustProxy } from './trustProxy.js';

const PORT = parseInt(process.env.PORT || '3100', 10);

const currentDir = typeof import.meta.dirname === 'string'
  ? import.meta.dirname
  : resolve(fileURLToPath(import.meta.url), '..');

// Determine package root: in dev (server/) go up 1, in prod (dist/server/) go up 2
const packageRoot = existsSync(resolve(currentDir, '../package.json'))
  ? resolve(currentDir, '..')
  : resolve(currentDir, '../..');

/**
 * Content lives in the shared store; state this instance owns lives beside it.
 *
 * `dataDir` holds what an install *reads*: the module registry, the site
 * config, the semantic indexes, the study cache.  It defaults to the repo-root
 * `data/` -- the same directory `modulesDir` already pointed at, and the one
 * the core and server test helpers resolve.  It used to default to
 * `apps/web/data`, which meant a checkout could have a registry the tests could
 * read or one the server could read, but not one directory holding both: `npm
 * test` passed against modules the running app could not see.
 *
 * `appStateDir` holds what this instance *writes* and no one else should share:
 * its log files and its server-side plugins.  Those stay under `apps/web/`,
 * because two installs pointed at one content store must not overwrite each
 * other's logs or inherit each other's plugins.
 *
 * `BIBLE_DATA_DIR` overrides the first, as before, and `BIBLE_APP_STATE_DIR` the
 * second (the e2e suite gives each of its servers a fresh one, so presenter
 * sessions and logs from earlier runs never pile up in the checkout).
 */
const dataDir = process.env.BIBLE_DATA_DIR || resolve(packageRoot, '../../data');
const modulesDir = process.env.BIBLE_MODULES_DIR || resolve(packageRoot, '../../data');
const appStateDir = process.env.BIBLE_APP_STATE_DIR || resolve(packageRoot, 'data');

/**
 * Where the public-domain hymn library is read from, in order of preference.
 *
 * The layout matches what a standalone hymn repository would have, so pointing
 * `BIBLE_HYMNS_DIR` at a checkout of one is the whole integration -- no
 * submodule, no build step, no compiled index. The repo-root `hymns/` is the
 * seed library, and `dataDir/hymns` lets an install add its own without
 * touching the checkout. Both are read; ids must not collide.
 */
const hymnDirs = [
  process.env.BIBLE_HYMNS_DIR || resolve(packageRoot, '../../hymns'),
  resolve(dataDir, 'hymns'),
];

// Initialize file logging before any other output
logger.init(appStateDir);
logger.info(`Data directory: ${dataDir}`);
logger.info(`Modules directory: ${modulesDir}`);
logger.info(`App state directory: ${appStateDir}`);

const clientDirPath = resolve(packageRoot, 'dist/client');

const db = new DatabaseManager(dataDir, modulesDir);

const app = express();

// Trust the reverse proxy (Apache, nginx, Caddy) for correct req.ip, req.protocol, etc.
// Without this, Express misidentifies protocol/IP when behind SSL-terminating proxies.
//
// Only a proxy on this machine is trusted by default, never `true` (see trustProxy.ts): with
// `true`, req.ip is the client-written leftmost X-Forwarded-For entry and every per-client limit
// could be walked past. Applied below, once the site config is read: `server.trustProxy`, else
// TRUST_PROXY, else 'loopback'.

// Compress text responses (API JSON, the SPA shell, and the hashed assets).
// See `middleware/compression.ts` for what it declines and why.
app.use(createCompression());

/**
 * Reference content that is keyed entirely by module + book + chapter. No user
 * identity goes into these responses and they never change between requests, so
 * the browser's own HTTP cache can hold them.
 *
 * This is the plain-HTTP replacement for the service worker's `commentary-text`
 * and `study-overview` runtime caches. With the PWA off (the default — see
 * ENABLE_PWA in vite.config.ts) there is no worker to hold them, and these are
 * the bulk of repeat traffic while reading a chapter.
 *
 * Paths are relative to the `/api` mount point.
 */
const CACHEABLE_API_PATHS = [
  /^\/commentary\/[^/]+\/\d+\/\d+$/,          // /api/commentary/:module/:book/:chapter
  /^\/commentary\/all\/\d+\/\d+$/,            // /api/commentary/all/:book/:chapter
  /^\/commentary\/chapter-overview\/\d+\/\d+$/, // word counts; drives the prefetch budget
  /^\/study\/overview\/\d+\/\d+$/,            // /api/study/overview/:book/:chapter
  // Interlinear is chapter-keyed and immutable, but was being refetched on
  // every chapter navigation at ~155 KB and ~290 ms a time because no-store
  // made its ETag useless.
  /^\/interlinear\/\d+\/\d+$/,                // /api/interlinear/:book/:chapter
  // Immutable for the life of a deploy, previously refetched on every boot
  // and on every Strong's popup.
  /^\/books$/,
  /^\/strongs\/[^/]+$/,
  // Per-verse study data. These are the fallback path taken whenever the
  // pre-generated study cache (`data/cache/study-cache.db`) is absent, which is
  // the default — the generator ships separately. Left as no-store they were
  // re-fetched for every verse the reader clicked, including on the way back to
  // a verse visited a moment earlier.
  /^\/xref\/[^/]+\/\d+\/(groups|count)$/,     // /api/xref/:module/:verseId/…
  /^\/topical\/verse\/\d+$/,                  // /api/topical/verse/:verseId
  /^\/taggraph\/verse\/\d+$/,                 // /api/taggraph/verse/:verseId
  // Chapter-keyed commentary metadata, on the same footing as the endpoints
  // above it that were already listed.
  /^\/commentary\/home\/\d+\/\d+$/,           // /api/commentary/home/:book/:chapter
  /^\/commentary\/[^/]+\/verse\/\d+$/,        // /api/commentary/:module/verse/:verseId
];

// `private` keeps these out of shared proxies — the response still travelled
// through the password gate, even though its body is not user-specific.
const CACHEABLE_API_HEADER = 'private, max-age=3600, stale-while-revalidate=86400';

const NO_STORE = 'no-cache, no-store, must-revalidate';

// Everything under /api is no-store by default: responses are auth-gated and
// user-specific, and a cached 200 outlives a logout.
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', NO_STORE);
  if (req.method !== 'GET' || !CACHEABLE_API_PATHS.some(re => re.test(req.path))) return next();

  // Upgrade to a cacheable header at write time rather than here, so only a 2xx
  // gets it. Pinning a 404 or a 503 for an hour would outlive the fix for
  // whatever produced it — and a missing module answers 404 on a valid-looking
  // path, so this is the common case, not the edge case.
  const writeHead = res.writeHead.bind(res);
  res.writeHead = function patchedWriteHead(this: express.Response, ...args: unknown[]) {
    // Only upgrade the default. A route that set its own Cache-Control meant
    // it — overwriting unconditionally silently discarded route-level policy
    // (several routes ask for `public, max-age=86400` and were being quietly
    // downgraded to `private, max-age=3600`).
    const current = res.getHeader('Cache-Control');
    if (res.statusCode >= 200 && res.statusCode < 300 && current === NO_STORE) {
      res.setHeader('Cache-Control', CACHEABLE_API_HEADER);
    }
    return (writeHead as (...a: unknown[]) => express.Response)(...args);
  } as typeof res.writeHead;
  next();
});

// Unified configuration (site-config.json or legacy fallback)
const siteConfig = new SiteConfig(dataDir, appStateDir);

// `server.trustProxy` in site-config.json, else TRUST_PROXY, else 'loopback' (see trustProxy.ts).
// Nothing mounted above this line reads req.ip or req.protocol.
applyTrustProxy(app, siteConfig.trustProxy);

// Apply privacy mode to the logger as early as possible, so any subsequent
// startup logging honors the configured posture.
const privacyMode = siteConfig.privacy.mode;
logger.setPrivacyMode(privacyMode);
logger.info(`Privacy mode: ${privacyMode}`);

const authConfig = siteConfig.auth;
const NO_AUTH = !authConfig.enabled || process.env.NO_AUTH === '1';

// Resolve the password hash: prefer pre-hashed, otherwise hash the plain-text
// password and persist the hash back so the plain-text doesn't stay in config.
//
// There is deliberately no fallback password. A built-in default is a password
// every deployment shares until someone remembers to change it, so an enabled
// gate with nothing configured is a startup error rather than a warning. Run
// with "auth.enabled": false if you genuinely want no gate.
let sitePasswordHash = '';
if (authConfig.passwordHash) {
  sitePasswordHash = authConfig.passwordHash;
} else if (!NO_AUTH) {
  const plainPassword = authConfig.password || process.env.SITE_PASSWORD || '';
  if (!plainPassword) {
    console.error(
      '[Server] FATAL: the password gate is enabled but no password is set. Set "auth.password" ' +
        'in site-config.json, set the SITE_PASSWORD environment variable, or set "auth.enabled": false.'
    );
    process.exit(1);
  }
  sitePasswordHash = hashPassword(plainPassword);
  siteConfig.persistAuth(sitePasswordHash);
}

// Security headers via Helmet. The directives live in cspDirectives.ts; they
// are unchanged unless the Audio Bible is enabled (see the comment there).
app.use(helmet({
  contentSecurityPolicy: {
    directives: contentSecurityPolicyDirectives({
      enabled: siteConfig.audio.enabled,
      externalOrigins: siteConfig.audio.externalOrigins,
    }, {
      // On-device speech (recite): model download origins, only while the flag is on.
      enabled: siteConfig.isEnabled('recite'),
      externalOrigins: speechModelOrigins(process.env.BIBLE_SPEECH_MODEL_BASE_URL ?? ''),
    }, siteConfig.remoteSearchBrowserOrigin, inlineScriptHashes(existsSync(clientDirPath) ? clientDirPath : undefined)),
  },
  // Helmet would send HSTS on every response, including local/test servers on
  // plain HTTP, where it would make browsers upgrade later requests to HTTPS and
  // break page loads. It is sent below only on requests that arrived over HTTPS.
  hsts: false,
  crossOriginEmbedderPolicy: false,  // keep false — enabling it can break WASM
}));

// HSTS on HTTPS requests only. Behind a TLS-terminating proxy `req.secure`
// comes from its X-Forwarded-Proto header (trusted per `trust proxy` above), so
// the proxy must set it: Apache needs `RequestHeader set X-Forwarded-Proto https`
// in the :443 vhost. Not `includeSubDomains`: that would bind every subdomain of
// the site's domain, which this app does not control.
app.use((req, res, next) => {
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});

// Feature modules (task 0113): enabled modules' route files import and self-register here
// (mounting stays below). Loaded this early so a module's body parsers, registered
// through `registerBodyParser`, go ahead of the global parser.
// The release profile's allowlist (releaseProfiles.ts): unlisted modules are off here and in the browser.
const releaseProfile = resolveWebReleaseProfile();
logger.info(`Release profile: ${releaseProfile.name}`);
await loadServerModules({ flags: siteConfig.flags, featureModules: siteConfig.featureModules, enabledModules: releaseProfile.enabledModules });

// Body size limits (item #5)
// A route that carries more than 100 KB (the presenter notes document) gets its own
// parser, registered by its module, ahead of the general 100 KB one.
for (const bp of getRegisteredBodyParsers()) {
  app.use(bp.path, express.json({ limit: bp.limit }));
}
// Paths that parse their own body (the sync push) skip the general parser.
const selfParsed = new Set(getSelfParsedPaths());
const globalJson = express.json({ limit: '100kb' });
app.use((req, res, next) => (selfParsed.has(req.path) ? next() : globalJson(req, res, next)));
app.use(express.urlencoded({ extended: true, limit: '50kb' }));
app.use('/api', sanitizeQuery);

// Request timeouts on expensive endpoints (item #1).
//
// connect-timeout only marks the request and sends a 503 — it cannot stop work
// that is already running, and by itself it lets a handler carry on and then
// write to an already-finished response. haltOnTimedout stops a timed-out
// request from entering the handler at all; the route handlers additionally
// re-check `req.timedout` after their own async boundaries.
function haltOnTimedout(req: express.Request, _res: express.Response, next: express.NextFunction): void {
  if (!req.timedout) next();
}

app.use('/api/search', timeout('15s'), haltOnTimedout);
app.use('/api/commentary/all', timeout('20s'), haltOnTimedout);

// Rate limiter — in-memory counters (IPs never persisted). Global ceiling
// runs first so a flood can't exhaust downstream handlers before per-tier
// limits kick in. Tier-specific middleware is mounted below on the API
// route prefixes.
if (process.env.DISABLE_RATE_LIMIT === '1') {
  logger.warn('[security] DISABLE_RATE_LIMIT is set — all rate limiting is OFF');
  logger.info('Rate limiting disabled (DISABLE_RATE_LIMIT=1)');
} else {
  const rateLimiter = createRateLimiter();

  // Scoped to /api so static assets, /data, the SPA shell and the login page
  // don't consume the ceiling — a reader loading the page should not be able
  // to 429 someone else's API calls.
  // The games' own tier covers /api/games: a room's phones share one address and chatter
  // (intents, clock sync), and counting them here would let a few rooms starve the reader.
  const globalLimit = rateLimiter.global();
  // /api/sync has its own per-IP and per-account limits (packages/sync-server) and is exempt here too.
  app.use('/api', (req, res, next) => (isGloballyRateLimitExempt(req.path) ? next() : globalLimit(req, res, next)));

  // ONE tier per request. Mounting `app.use('/api', default)` alongside the
  // prefix mounts did not replace them, it ran in addition to them: Express
  // runs every matching `app.use`, so each request incremented its own tier
  // *and* `default`. `default` was the lower cap, so it always tripped first
  // and `content` was unreachable — the whole API was effectively capped at
  // the default tier. Selecting the tier here keeps that impossible.
  app.use('/api', (req, res, next) =>
    (isSyncPath(req.path) ? next() : rateLimiter.middleware(tierForApiPath(req.path))(req, res, next)));
}

// verse-hover drop-in (/vh): other sites load it with a plain <script src>. It sits
// ahead of the gate only when site config says verseHover.public; otherwise it is
// mounted after the gate like any other path.
const verseHoverConfig = siteConfig.verseHover;
const verseHoverMount = createVerseHoverMount({
  distDir: resolveVerseHoverDist(packageRoot),
  dataDir: verseHoverConfig.dataDir
    ? resolve(verseHoverConfig.dataDir)
    : resolve(dataDir, 'vh-data'),
});
if (!verseHoverMount) {
  logger.info('verse-hover not built (packages/verse-hover/dist missing); /vh not mounted');
} else if (verseHoverConfig.public) {
  app.use('/vh', verseHoverMount);
}

if (!NO_AUTH) {
  app.use(createPasswordGate({ passwordHash: sitePasswordHash, privacyMode }));
} else {
  logger.info(authConfig.enabled
    ? 'Auth disabled (NO_AUTH=1)'
    : 'Auth disabled (auth.enabled is false in site-config.json)');
}

if (verseHoverMount && !verseHoverConfig.public) app.use('/vh', verseHoverMount);

// Load search pipeline config if available
let searchPipeline: ISearchPipeline | undefined;
let searchVectorSearch: IVectorSearch | undefined;
const searchHybridDefault = siteConfig.search.hybrid;
const searchMinScore = siteConfig.search.minScore;
let searchScoringConfig: import('@bible/core').ScoringConfig | undefined;

const pipelineConfig = siteConfig.getSearchPipelineConfig();
if (pipelineConfig) {
  searchScoringConfig = pipelineConfig.scoring;
  createSearchPipelineWithComponents(pipelineConfig)
    .then(({ pipeline, vectorSearch }) => {
      searchPipeline = pipeline;
      searchVectorSearch = vectorSearch;
      return searchPipeline.initialize();
    })
    .then(() => logger.info('Search pipeline initialized.'))
    .catch(err => logger.error('Search pipeline init failed:', err.message));
}

// Remote semantic search through the server (`search.mode: 'remote'`, `via: 'server'`).
// One client for the whole process, so its blockedUntil pause is shared by all users.
// bibsearch sees only this server's IP, so its per-IP daily quota (and a quota_exceeded 429)
// is genuinely shared by every user of the site. The pause is therefore capped at 5 minutes:
// a transient 429/403/503 must not lock everyone out for the whole quota window (B-097);
// the per-client daily limit in searchRoutes.ts keeps one user from spending the shared quota.
const remoteSearchSettings = siteConfig.searchRemote;
const remoteSemanticService = remoteSearchSettings?.via === 'server'
  ? new RemoteSemanticService(new RemoteSemantic.RemoteSemanticClient({
      baseUrl: remoteSearchSettings.url,
      apiKey: remoteSearchSettings.apiKey,
      maxBlockSec: 300,
    }))
  : undefined;
if (remoteSemanticService) logger.info('Semantic search: remote (bibsearch) via the server.');

// Read package version once at startup
const packageVersion = JSON.parse(
  readFileSync(resolve(packageRoot, 'package.json'), 'utf-8')
).version as string;

/**
 * Build identifier for the client bundle currently on disk.
 *
 * Written by vite.config.ts during the client build, so this value and the one
 * compiled into the bundle always come from the same build. The client compares
 * the two on boot and updates itself when they differ, which is what stops a
 * stale cached client from talking to a newer server.
 *
 * Read per request rather than cached at startup. A server outlives a client
 * rebuild in every dev and test workflow, and a cached id then answers with a
 * build that is no longer on disk: the browser is served the new bundle, told
 * the server is on the old one, and reloads to fix a mismatch that reloading
 * cannot fix. The file is a few bytes and this endpoint is hit once per boot.
 */
const buildIdPath = resolve(packageRoot, 'dist/client/build-id.json');

function readBuildId(): string | undefined {
  if (!existsSync(buildIdPath)) return undefined;
  try {
    return JSON.parse(readFileSync(buildIdPath, 'utf-8')).buildId as string;
  } catch (err) {
    logger.warn('[Server] Could not read build-id.json:', err);
    return undefined;
  }
}

const startupBuildId = readBuildId();
if (startupBuildId) logger.info(`Client build: ${startupBuildId}`);

// Health and version endpoints
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/version', (_req, res) => {
  // Never cached anywhere: this is the answer the client uses to decide whether
  // everything else it holds is stale.
  res.set('Cache-Control', 'no-store');
  res.json({ version: packageVersion, buildId: readBuildId() });
});

app.get('/api/config', (_req, res) => {
  // `modules.disabled`: server feature modules that are off, so the client can treat them as off too.
  // `modules.enabledOnly`: the release allowlist, so the browser switches off every client module not on it.
  const disabled = disabledModuleIds(siteConfig.featureModules);
  const enabledOnly = releaseProfile.enabledModules === '*' ? {} : { enabledOnly: releaseProfile.enabledModules };
  res.json({ ...siteConfig.getClientConfig(), modules: { disabled, ...enabledOnly } });
});

// Plugin system — discover and activate server-side plugins
const pluginsDir = resolve(appStateDir, 'plugins');
const pluginsDataDir = resolve(appStateDir, 'plugin-data');
const pluginManager = new ServerPluginManager(db, pluginsDir, pluginsDataDir);
pluginManager.discover();
await pluginManager.activate();

// Plugin API — list active plugins for client-side loading
app.get('/api/plugins', (_req, res) => {
  res.json({ plugins: pluginManager.getActivePlugins() });
});

// Mount plugin middleware (runs before core routes)
pluginManager.mountRoutes(app);

// API routes — mounted via route registry (each route file self-registers)
const searchRouteOptions = {
  get topicEntries() {
    return (searchVectorSearch as SqliteVectorSearch)?.topicEntries;
  },
  get pipeline() {
    return searchPipeline;
  },
  remote: remoteSemanticService,
  get scoringConfig() {
    return searchScoringConfig;
  },
};
const usageStatsParsed = siteConfig.isEnabled('usageStats') ? siteConfig.usageStats : undefined;
const usageStatsConfig = usageStatsParsed?.config;
for (const w of usageStatsParsed?.warnings ?? []) logger.warn(`[usage-stats] ${w}`); // warnings never contain secrets
const routeDeps = {
  db,
  siteSettings: siteConfig.modules,
  extra: {
    searchRouteOptions,
    hybridDefault: searchHybridDefault,
    minScoreDefault: searchMinScore,
    showTagGraph: siteConfig.features.tagGraph,
    exploreTestingKey: siteConfig.explore.testingKey,
    showTimeline: siteConfig.isEnabled('timeline'),
    // /api/offline (pack builder manifest and files): on with either offline feature flag.
    // The Presenter's own HTML pages drop their manifest link when the PWA is off, like the app shell.
    pwaEnabled: () => siteConfig.features.pwa,
    offlineEnabled: () => siteConfig.features.offlineDownloads || siteConfig.features.offlineAutoDownload,
    // The configured default Bible, for routes answering a request that names none.
    defaultModule: siteConfig.ui.defaultModule,
    hooks: pluginManager.hooks,
    // Route factories that need to write to disk (feedback) take the data
    // directory from here rather than reaching into DatabaseManager's private
    // field, and the privacy posture so they can honor 'strict'.
    dataDir,
    // The directory the `audio` module serves at `/audio`.
    audioDir: siteConfig.audio.dir,
    // Presentation sessions are state this instance owns and must not share:
    // two installs pointed at one content store must not see each other's live
    // sessions. See the dataDir/appStateDir note at the top of this file.
    appStateDir,
    // Settings for the `accounts` module (sync server); "enabled" is the feature flag.
    accountsSettings: siteConfig.accounts,
    // The configured `server.trustProxy` (undefined when unset); the accounts module refuses `true`/unset.
    trustProxy: siteConfig.trustProxy,
    hymnDirs,
    // The client build directory (when built), for modules serving its HTML entry points.
    clientDir: existsSync(clientDirPath) ? clientDirPath : undefined,
    privacyMode,
    // Shared token the desktop uploader must present. Empty accepts any build.
    desktopReportToken: siteConfig.desktopReports.token,
    // Parsed `usageStats` block (holds the operator token): server-side only, and only when the flag is on.
    usageStats: usageStatsConfig,
  } as Record<string, unknown>,
};
for (const reg of getRegisteredRoutes()) {
  app.use(reg.path, reg.createRoutes(routeDeps));
}
// Paths of switched-off feature modules answer "not available" (after the password gate).
app.use(createUnavailableRoutes());
// Unknown /api paths: JSON 404 in the API's error shape (B-176), never the SPA fallback.
app.use('/api', apiNotFound);

// Audio Bible files (recordings, TTS engine files) are the `audio` server module's `/audio` route
// (`modules/audio/routes.ts`), mounted above only while the module is on, so as private as the rest
// of the app (after the password gate) and outside `/api`: the API rate limiter does not count bulk media.

/**
 * Downloadable assets (speech models, data files) at `/assets/v1`. Same position as
 * `/audio`: after the password gate, outside `/api`. Always mounted (an empty directory
 * just 404s). Only `/assets/v1/...` is claimed; other `/assets/*` paths are the client
 * build's hashed bundles and fall through to the static handler below.
 */
app.use('/assets', createAssetRouter(siteConfig.assets.dir));

/**
 * Serve the browser-side search assets -- and nothing else in the data directory.
 *
 * A bare `express.static(dataDir)` here publishes every file in that directory
 * to anonymous callers.  That includes `site-config.json`, where the admin
 * password hash is written when auth is enabled, and `main.db` — both
 * downloadable at `/data/...` with no authentication.
 *
 * The mount exists for exactly three things, all of which the client requests
 * by name (see `main.tsx` and `searchWorker.ts`): the quantised embedding
 * vectors, their metadata sidecar, and the self-hosted model directory.  So the
 * allowlist below names them, and everything else is a 404 -- which matters far
 * more now that `dataDir` is the shared store and a fallthrough would offer up
 * every module database in `modules/`.
 */
app.use('/data', dataAllowlist);

// These are large binary files — set long cache headers since they're versioned by filename
app.use('/data', express.static(dataDir, {
  // fallthrough:false → a missing /data file returns a real 404 instead of falling
  // through to the SPA catch-all below (which would return index.html and make the
  // search worker choke trying to JSON.parse HTML).
  fallthrough: false,
  maxAge: '7d',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.bin')) {
      res.set('Content-Type', 'application/octet-stream');
    }
  },
}));

/**
 * A missing `/data` file is a 404, not a 500.
 *
 * `fallthrough: false` above stops a miss from reaching the SPA catch-all --
 * which is right, because the search worker would then try to JSON.parse the
 * app shell.  But it forwards the ENOENT to the error handler instead, which
 * answers 500.  A 500 body chokes that worker exactly as badly as HTML does,
 * and it misreports a plainly absent optional asset (the semantic index is not
 * always built) as a server fault.
 */
app.use('/data', (
  err: NodeJS.ErrnoException & { statusCode?: number },
  _req: express.Request,
  res: express.Response,
  next: express.NextFunction,
) => {
  if (err && (err.code === 'ENOENT' || err.statusCode === 404)) {
    res.status(404).end();
    return;
  }
  next(err);
});

// Serve static client files in production
const clientDir = clientDirPath;
if (existsSync(clientDir)) {
  // Before static: `/sw.js` is the real worker or the kill switch depending on
  // `features.pwa`, and the manifest is withheld when it is off.
  app.use(createServiceWorkerRoutes({ clientDir, isPwaEnabled: () => siteConfig.features.pwa }));
  app.use(express.static(clientDir, {
    // Let the catch-all below own the SPA shell so it can set no-store on it.
    // With the default (`index: 'index.html'`) a request for `/` is answered
    // here instead, and the shell picks up ordinary revalidation headers.
    index: false,
    setHeaders(res, filePath) {
      // The shell, the build stamp, and the worker script must never be served
      // stale. `sw.js` matters even with the PWA off: in a non-PWA build it is
      // the self-destroying worker whose whole job is to reach browsers that
      // still have an old one installed.
      if (filePath.endsWith('index.html') || filePath.endsWith('build-id.json')
          || filePath.endsWith('sw.js') || filePath.endsWith('sw-kill.js')) {
        res.set('Cache-Control', 'no-store');
        return;
      }
      // Vite content-hashes everything under assets/, so a given URL's bytes can
      // never change. Pinning them is what makes repeat visits cheap now that no
      // service worker precaches the bundle.
      if (/[\\/]assets[\\/]/.test(filePath)) {
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }));
  app.get('*', (req, res) => {
    // The SPA shell is ONLY a valid answer for genuine browser navigations.
    // Anything else — /api/*, /data/*, or any fetch/XHR that expects JSON/binary —
    // must 404 loudly instead of silently receiving index.html. Serving HTML where
    // JSON is expected is how a routing/auth bug masquerades as "working" while the
    // client chokes on JSON.parse(<!DOCTYPE html>...).
    const isApiOrData = req.path.startsWith('/api/') || req.path.startsWith('/data/') || req.path.startsWith('/audio/') || req.path.startsWith('/assets/v1/');
    const wantsHtml = req.accepts(['html', 'json']) === 'html';
    if (isApiOrData || !wantsHtml) {
      res.status(404).json({ error: 'Not found', path: req.path });
      return;
    }
    // no-store on the shell: it names the hashed asset files, so a stale copy
    // pins the browser to a stale build. The assets it points at are immutable
    // and stay cacheable.
    res.set('Cache-Control', 'no-store');
    // Without the PWA the manifest link is stripped, so browsers offer no install.
    res.type('html').send(pwaShell(readShell(join(clientDir, 'index.html')), siteConfig.features.pwa));
  });
}

// Global error handler — catches unhandled errors in route handlers.
// Logs full details to the server log file; returns a generic message to the client.
app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // A malformed %-escape, bad JSON or oversize body is the caller's mistake:
  // answer with the status Express chose and skip the stack-trace log.
  const clientStatus = clientErrorStatus(err);
  if (clientStatus !== null) {
    if (!res.headersSent) res.status(clientStatus).json({ error: { code: 'INVALID_PARAM', message: 'Bad request' } });
    return;
  }
  // W-009: connect-timeout's 503 is overload, not a fault: no stack, a 503 with Retry-After.
  if (isServiceBusyError(err)) { sendServiceBusy(res); return; }
  logger.error(`${req.method} ${req.path}:`, err);
  if (res.headersSent) return;
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal server error occurred' } });
});

// Loopback only by default: Apache proxies to 127.0.0.1, and nothing else
// should reach the app directly. Set LISTEN_HOST (e.g. 0.0.0.0) to widen it.
const LISTEN_HOST = process.env.LISTEN_HOST || '127.0.0.1';

// Keyword search over v0.2 modules reads a sidecar index per module. Build any
// that are missing before taking requests, so a search never quietly answers
// "no results" for a module whose index simply was not there yet.
{
  const keywordIndexes = await db.prepareKeywordIndexes((message) => logger.info(message));
  logger.info(
    `Keyword indexes: ${keywordIndexes.current.length} current, ${keywordIndexes.built.length} built` +
      (keywordIndexes.failed.length ? `, ${keywordIndexes.failed.length} failed` : '')
  );
  for (const failure of keywordIndexes.failed) {
    logger.warn(`No keyword index for ${failure.path}: ${failure.reason}`);
  }
}

const server = app.listen(PORT, LISTEN_HOST, () => {
  logger.info(`Bible web app running on http://${LISTEN_HOST}:${PORT}`);
});

// HTTP server timeouts (item #1)
server.headersTimeout = 10_000;   // 10s to receive full request headers
server.requestTimeout = 30_000;   // 30s total per request

// Graceful shutdown
function shutdown() {
  logger.info('Shutting down...');
  pluginManager.shutdown().catch(err => logger.error('Plugin shutdown error:', err));
  searchPipeline?.dispose().catch(() => {});
  stopUsageStats();
  db.closeAll();
  server.close();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', () => {
  shutdown();
  process.exit(0);
});

export { app, db };

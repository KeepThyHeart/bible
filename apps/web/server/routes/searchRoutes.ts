import { Router } from 'express';
import type { DatabaseManager } from '../DatabaseManager.js';
import type { ISearchPipeline, ScoringConfig } from '@bible/core';
import { sendError, ErrorCodes } from '../utils/errorResponse.js';
import { StrongsNumberHelper, EnrichmentRepository, SearchOrchestrationService } from '../core.js';
import type { TopicEntry } from '../search/SqliteVectorSearch.js';
import { isQuerySyntaxError, clampInt } from '../utils/requestHygiene.js';
import { registerRoute } from './routeRegistry.js';
import type { ServerHookRegistry } from '../plugins/ServerHooks.js';
import { validateSearchQuery, MAX_SEARCH_QUERY_LENGTH, validateModuleName } from '../utils/validation.js';
import { createSemaphore, QueueFullError } from '../utils/semaphore.js';
import { createClientQuota } from '../utils/clientQuota.js';
import { isNamedModuleVisible } from '../utils/moduleVisibility.js';
import type { SiteSettings } from '../siteSettings.js';
import { RemoteSemantic } from '@bible/core';
import { RemoteSemanticService, hasRemoteConsent, CONSENT_HEADER } from '../search/RemoteSemanticService.js';
import type { RemoteSemanticResponse } from '../search/RemoteSemanticService.js';
import type { SearchHost } from '@bible/core';
// Keyword and Strong's shaping lives in core (shared with the phone worker).
import { SearchApiService } from '../core.js';

/**
 * Concurrency gate for semantic search.
 *
 * Embedding and cross-encoder reranking are CPU-bound, and onnxruntime already
 * uses every core for a single request — measured, 8 concurrent embeds take the
 * same wall-clock as 8 sequential ones. Letting requests run unbounded would
 * only multiply peak RSS. A short queue absorbs bursts; past that we shed load
 * with a 503 rather than let callers wait out the 15s request timeout.
 */
const SEMANTIC_CONCURRENCY = 2;
const SEMANTIC_MAX_QUEUE = 10;

/**
 * Concurrency gate for keyword search. Each search scans out to
 * MAX_KEYWORD_RESULTS with fuzzy matching across every requested module, so
 * unbounded parallel requests could tie the server up; past the queue we shed
 * load with a 503, as semantic search does.
 */
const KEYWORD_CONCURRENCY = 4;
const KEYWORD_MAX_QUEUE = 32;

/**
 * Most Bibles one search request may name. The client sends the translations
 * the reader has open; more than this are dropped rather than refused, so a
 * reader with many tabs still gets results.
 */
const MAX_SEARCH_MODULES = 6;

/**
 * Online meaning search (`search.mode: 'remote'`) costs a paid embedding call
 * per query. Each client may run this many a day; repeats of a recent query
 * are answered from `REMOTE_CACHE_*` below and cost nothing.
 */
const REMOTE_SEMANTIC_PER_CLIENT_PER_DAY = 200;
const REMOTE_CACHE_MAX_ENTRIES = 1000;
const REMOTE_CACHE_TTL_MS = 60 * 60_000;

/**
 * Keyword result caps.
 *
 * The list opens with one small page, but the distribution chart above it counts
 * the *whole* match set, so the route always searches out to the ceiling and
 * reports per-book counts over everything it found -- only the rows are paged.
 * The ceiling bounds both, and is what "load all" asks for; it matches the
 * Strong's ceiling below for the same reason, that a busy term has to be
 * reachable to its end.
 */
const DEFAULT_KEYWORD_PAGE_SIZE = 50;
const MAX_KEYWORD_RESULTS = 5000;

/**
 * Strong's result caps.
 *
 * The first page stays small so the panel opens fast, but the ceiling has to
 * clear the busiest numbers (H3068 "LORD" runs to ~6.5k occurrences) or "Load
 * All" could never reach the end of the list. Each result is a single indexed
 * verse fetch, so the cost is linear and bounded by the ceiling.
 */
const DEFAULT_STRONGS_PAGE_SIZE = 100;
const MAX_STRONGS_RESULTS = 5000;

/** Semantic result count: default and ceiling (W-010). */
const DEFAULT_SEMANTIC_RESULTS = 20;
const MAX_SEMANTIC_RESULTS = 500;
/**
 * Most hits the web server ever asks the online meanings (Go) server for. One call per
 * query fetches this many; every "Show more" page is a slice of that cached answer.
 * Local vector search keeps MAX_SEMANTIC_RESULTS.
 */
const REMOTE_FETCH_K = 100;

/** Error code core's `SearchQueryRejectedError` carries (W-001). */
const SEARCH_QUERY_REJECTED = 'SEARCH_QUERY_REJECTED';
const PATTERN_SEARCH_UNAVAILABLE = 'Pattern (regular expression) search is not available here';

/** A core `ServiceError` ('invalid_input' / 'unavailable'), recognised by shape so a second module copy still matches. */
function asServiceError(err: unknown): { code: string; message: string } | null {
  const e = err as { name?: unknown; code?: unknown; message?: unknown } | null;
  return e && e.name === 'ServiceError' && typeof e.code === 'string' ? { code: e.code, message: String(e.message) } : null;
}

export interface SearchRouteOptions {
  topicEntries?: Map<string, TopicEntry>;
  pipeline?: ISearchPipeline;
  /** Set in `search.mode: 'remote'` with `via: 'server'`: semantic search goes to bibsearch instead of `pipeline`. */
  remote?: RemoteSemanticService;
  scoringConfig?: ScoringConfig;
  /** Module visibility from settings.json: Bibles switched off are never searched or shown. Omitted = all visible. */
  siteSettings?: SiteSettings | null;
}

/**
 * The `modules=` list, reduced to well-formed names of Bibles the site shows,
 * de-duplicated and capped. `undefined` when the caller named none; an empty
 * array when every name it gave was dropped.
 */
function requestedModules(
  raw: unknown,
  siteSettings: SiteSettings | null | undefined,
  canonical: (name: string) => string = (name) => name,
): string[] | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const valid = validateModuleName(part.trim());
    // W-002: the installed spelling ("kjv" -> "KJV"). The search service keys
    // its modules by name, so a second casing used to register the same Bible
    // again and break searches under the first one until a restart.
    const name = valid ? canonical(valid) : null;
    if (!name || seen.has(name.toLowerCase())) continue;
    if (!isNamedModuleVisible(siteSettings, 'bibles', name)) continue;
    seen.add(name.toLowerCase());
    out.push(name);
    if (out.length === MAX_SEARCH_MODULES) break;
  }
  return out;
}

export function createSearchRoutes(db: DatabaseManager, routeOptions: SearchRouteOptions = {}, hybridDefault = false, minScoreDefault = 0.15, hooks?: ServerHookRegistry): Router {
  const router = Router();
  const canonicalModule = (name: string): string => db.resolveAbbreviation(name);

  const searchApi = new SearchApiService({
    searchService: (modules) => {
      const service = db.getSearchService();
      if (service && modules) {
        for (const mod of modules) {
          const repo = db.getBibleRepo(mod);
          if (repo) service.addBibleModule(mod, repo);
        }
      }
      return service ?? null;
    },
    wordFamily: () => db.getWordFamilyService() ?? null,
    countingBible: () => db.getDefaultInterlinearBibleAbbreviation('KJV') ?? null,
    bibleRepo: (abbr) => db.getBibleRepo(abbr) ?? null,
  } as SearchHost, { maxKeyword: MAX_KEYWORD_RESULTS, maxStrongs: MAX_STRONGS_RESULTS });

  // Gates the expensive semantic path only; keyword/Strong's search is SQLite work.
  const semanticGate = createSemaphore({
    concurrency: SEMANTIC_CONCURRENCY,
    maxQueue: SEMANTIC_MAX_QUEUE,
  });
  const keywordGate = createSemaphore({
    concurrency: KEYWORD_CONCURRENCY,
    maxQueue: KEYWORD_MAX_QUEUE,
  });
  const remoteQuota = createClientQuota({ limit: REMOTE_SEMANTIC_PER_CLIENT_PER_DAY, windowMs: 24 * 60 * 60_000 });
  // Recent remote answers, oldest first (a Map keeps insertion order). Results
  // carry no user data, so one reader's answer can serve the next.
  const remoteCache = new Map<string, { at: number; result: unknown }>();
  /** Remote calls in flight by cache key, so concurrent misses share one call and one quota charge. */
  const remoteInflight = new Map<string, Promise<RemoteSemanticResponse | null>>();

  // Cache book names for reference resolution (loaded once on first use)
  let bookNames: Map<number, string> | null = null;
  function getBookNames(): Map<number, string> {
    if (!bookNames) {
      bookNames = new Map();
      try {
        const books = db.getBookRepo().getAll();
        for (const b of books) bookNames.set(b.bookNumber, b.bookName);
      } catch { /* fallback to empty */ }
    }
    return bookNames;
  }

  // Lazy-initialized search orchestration service
  let orchestrationService: InstanceType<typeof SearchOrchestrationService> | null = null;
  function getOrchestrationService(): InstanceType<typeof SearchOrchestrationService> {
    if (!orchestrationService) {
      let enrichDb;
      try { enrichDb = db.getEnrichmentsDb(); } catch { /* ignore */ }
      const enrichRepo = enrichDb ? new EnrichmentRepository(enrichDb) : null;
      orchestrationService = new SearchOrchestrationService(enrichRepo, {
        scoringConfig: routeOptions.scoringConfig,
        minScore: minScoreDefault,
        hybridDefault,
      });
    }
    return orchestrationService;
  }

  // Warm up semantic search pipeline
  router.post('/semantic/warmup', async (_req, res): Promise<void> => {
    try {
      // Remote mode: nothing to warm, and nothing may be sent to bibsearch before consent.
      if (routeOptions.remote) {
        res.json({ status: 'ready' });
        return;
      }
      if (!routeOptions.pipeline) {
        res.json({ status: 'unavailable' });
        return;
      }
      res.json({ status: 'ready' });
    } catch {
      res.json({ status: 'error' });
    }
  });

  router.get('/keyword', async (req, res): Promise<void> => {
    try {
      const query = validateSearchQuery(req.query.q);
      if (!query) {
        sendError(res, 400, ErrorCodes.INVALID_PARAM, `Query parameter "q" is required and must be ${MAX_SEARCH_QUERY_LENGTH} characters or fewer`);
        return;
      }

      const modules = requestedModules(req.query.modules, routeOptions.siteSettings, canonicalModule);
      if (modules && modules.length === 0) {
        // Every Bible named is hidden or malformed: nothing to search, and the
        // default Bible is not what the caller asked for.
        res.json({ results: [], total: 0, totalAvailable: 0, bookCounts: {} });
        return;
      }
      // The service clamps the page: garbage or negative input falls back to the first-page default.
      const pageSize = Number(req.query.pageSize ?? DEFAULT_KEYWORD_PAGE_SIZE);

      // Searched to the ceiling regardless of the page asked for: `bookCounts` has to describe every match,
      // not the handful the caller wants to render.
      // A query that will be refused (a regex, an over-wide proximity) answers 400 now, without queueing behind running searches.
      const rejected = searchApi.rejectedReason(query);
      if (rejected) {
        sendError(res, 400, ErrorCodes.INVALID_PARAM, rejected);
        return;
      }
      let result;
      try {
        result = await keywordGate.run(async () => {
          if (req.timedout) return null;
          return searchApi.keywordSearch(query, modules ?? [], {
            pageSize,
            filter: async (rows) => {
              if (!hooks?.hasFilters('search:results')) return rows;
              const filtered = await hooks.applyFilters('search:results', { results: rows, query });
              return filtered.results as typeof rows;
            },
          });
        });
      } catch (err) {
        if (err instanceof QueueFullError) {
          res.setHeader('Retry-After', '5');
          res.status(503).json({ error: { code: 'SERVICE_BUSY', message: 'Search is busy, please retry shortly' } });
          return;
        }
        throw err;
      }
      if (result === null || req.timedout) return;

      res.json({
        results: result.results,
        // `total` stays the length of the page, as it always has. The size of the match set is `totalAvailable`.
        total: result.total,
        totalAvailable: result.totalAvailable,
        bookCounts: result.bookCounts,
      });

      hooks?.fireActions('search:performed', { query, resultCount: result.totalAvailable ?? result.total });
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === SEARCH_QUERY_REJECTED) {
        if (!res.headersSent) sendError(res, 400, ErrorCodes.INVALID_PARAM, PATTERN_SEARCH_UNAVAILABLE);
        return;
      }
      const serviceError = asServiceError(error);
      if (serviceError?.code === 'invalid_input') {
        if (!res.headersSent) sendError(res, 400, ErrorCodes.INVALID_PARAM, serviceError.message);
        return;
      }
      if (serviceError?.code === 'unavailable') {
        if (!res.headersSent) sendError(res, 500, ErrorCodes.INTERNAL_ERROR, serviceError.message);
        return;
      }
      if (isQuerySyntaxError(error)) {
        if (!res.headersSent) sendError(res, 400, ErrorCodes.INVALID_PARAM, (error as Error).message);
        return;
      }
      console.error('Error performing search:', error);
      if (!res.headersSent) sendError(res, 500, ErrorCodes.INTERNAL_ERROR, 'Search failed');
    }
  });

  router.get('/semantic', async (req, res): Promise<void> => {
    try {
      const query = validateSearchQuery(req.query.q);
      if (!query) {
        sendError(res, 400, ErrorCodes.INVALID_PARAM, `Query parameter "q" is required and must be ${MAX_SEARCH_QUERY_LENGTH} characters or fewer`);
        return;
      }

      // Item #4: Cap semantic search maxResults to prevent resource exhaustion.
      // W-010: an integer 1..50; garbage (NaN), 0 and negatives used to pass
      // straight through and reach bibsearch as k=NaN.
      const maxResults = clampInt(req.query.maxResults, DEFAULT_SEMANTIC_RESULTS, 1, MAX_SEMANTIC_RESULTS);
      const hybrid = req.query.hybrid !== undefined
        ? (req.query.hybrid === '1' || req.query.hybrid === 'true')
        : hybridDefault;
      // Hidden Bibles are dropped; an empty list then means "none named" here,
      // since `modules` only picks the translation hits are shown in.
      const named = requestedModules(req.query.modules, routeOptions.siteSettings, canonicalModule);
      const modules = named && named.length > 0 ? named : undefined;

      const remote = routeOptions.remote;
      const pipeline = routeOptions.pipeline;
      if (!remote && !pipeline) {
        res.status(503).json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Semantic search not available' }, results: [], total: 0 });
        return;
      }

      // Ensure requested modules are loaded for hybrid search
      const searchService = db.getSearchService();
      if (hybrid && searchService && modules) {
        for (const mod of modules) {
          const repo = db.getBibleRepo(mod);
          if (repo) searchService.addBibleModule(mod, repo);
        }
      }

      // Which translation the matched verses are *shown* in. The embeddings are
      // KJV-derived and stay that way, so matching is unaffected — but the text
      // rendered for a hit should be the translation the reader is actually in.
      // A result labelled KJV while the reader is reading WEBBE is simply wrong.
      // With no translation named, KJV is preferred because the embeddings were
      // built from it; failing that any installed Bible, since showing a match
      // in another translation beats showing it with no text at all.
      const requestedModule = modules?.[0];
      const requestedRepo = requestedModule ? db.getBibleRepo(requestedModule) : null;
      const hydrationModule = requestedRepo && requestedModule
        ? db.resolveAbbreviation(requestedModule)
        : (db.getDefaultBibleAbbreviation('KJV') ?? 'KJV');
      const hydrationRepo = requestedRepo ?? db.getBibleRepo(hydrationModule);

      if (remote) {
        // Nothing leaves the server until the user has agreed to the current notice.
        if (!hasRemoteConsent(req.headers[CONSENT_HEADER])) {
          res.status(403).json({
            error: { code: 'CONSENT_REQUIRED', message: 'Online meaning search needs the user to agree to the notice first' },
            results: [],
            total: 0,
          });
          return;
        }
        // Keyed by query and translation only (not maxResults): one remote call serves every page size.
        const cacheKey = `${query.trim().toLowerCase()}\u0000${hydrationModule}`;
        const sliceFor = (full: RemoteSemanticResponse): RemoteSemanticResponse => {
          if (full.results.length <= maxResults) return full;
          return { ...full, results: full.results.slice(0, maxResults), total: maxResults };
        };
        const cached = remoteCache.get(cacheKey);
        if (cached && Date.now() - cached.at < REMOTE_CACHE_TTL_MS) {
          // Served from cache: no remote call, so no quota is charged.
          res.json(sliceFor(cached.result as RemoteSemanticResponse));
          return;
        }
        // Charged only for a query that will actually reach bibsearch.
        // A concurrent miss for the same query joins the call already in flight: one
        // remote call and one quota charge serve them all.
        let pending = remoteInflight.get(cacheKey);
        const retryAfter = pending ? null : remoteQuota.take(req);
        if (retryAfter !== null) {
          res.setHeader('Retry-After', String(retryAfter));
          res.status(429).json({
            error: { code: 'RATE_LIMITED', message: 'Daily limit for online meaning search reached on this connection' },
            results: [],
            total: 0,
          });
          return;
        }
        let remoteResult;
        try {
          if (!pending) {
            // No req.timedout short-circuit here: other requests may join this call, and
            // its result is cached either way, so a caller that timed out wastes nothing.
            const started = semanticGate.run(async () => {
              return remote.search(query, REMOTE_FETCH_K, {
                repo: hydrationRepo ?? undefined,
                module: hydrationModule,
                bookNames: getBookNames(),
              });
            }).then(result => {
              if (result !== null) {
                remoteCache.delete(cacheKey);
                remoteCache.set(cacheKey, { at: Date.now(), result });
                if (remoteCache.size > REMOTE_CACHE_MAX_ENTRIES) {
                  remoteCache.delete(remoteCache.keys().next().value as string);
                }
              }
              return result;
            }).finally(() => { remoteInflight.delete(cacheKey); });
            remoteInflight.set(cacheKey, started);
            pending = started;
          }
          remoteResult = await pending;
        } catch (err) {
          if (err instanceof QueueFullError) {
            res.setHeader('Retry-After', '5');
            res.status(503).json({
              error: { code: 'SERVICE_BUSY', message: 'Search is busy, please retry shortly' },
              results: [],
              total: 0,
            });
            return;
          }
          if (err instanceof RemoteSemantic.RemoteSemanticError) {
            // Generic body on purpose: no bibsearch URL, key or raw error text leaves the server.
            console.warn(`[SemanticSearch] remote search failed: ${err.kind}${err.details?.requestId ? ` (request ${err.details.requestId})` : ""}`);
            if (req.timedout) return;
            res.status(503).json({
              error: { code: 'REMOTE_UNAVAILABLE', message: 'Online meaning search is unavailable' },
              results: [],
              total: 0,
              semantic: { source: 'remote', notice: RemoteSemantic.noteForRemoteError(err) },
            });
            return;
          }
          throw err;
        }
        if (req.timedout) return;
        if (remoteResult === null) {
          // Defensive: the shared call produced no result.
          res.setHeader('Retry-After', '5');
          res.status(503).json({
            error: { code: 'SERVICE_BUSY', message: 'Search is busy, please retry shortly' },
            results: [],
            total: 0,
          });
          return;
        }
        const page = sliceFor(remoteResult);
        res.json(page);
        hooks?.fireActions('search:performed', { query, resultCount: page.total });
        return;
      }

      let result;
      try {
        result = await semanticGate.run(async () => {
          // Shed work for requests that timed out while queued — connect-timeout
          // has already responded, so there is nobody left to answer.
          if (req.timedout) return null;

          return getOrchestrationService().semanticSearch({
            query,
            maxResults,
            hybrid,
            modules,
            pipeline: pipeline!,
            topicEntries: routeOptions.topicEntries,
            bibleRepo: hydrationRepo ?? undefined,
            bibleModule: hydrationModule,
            bookNames: getBookNames(),
            searchService: hybrid ? searchService ?? undefined : undefined,
            topicalRepoProvider: db,
          });
        });
      } catch (err) {
        if (err instanceof QueueFullError) {
          res.setHeader('Retry-After', '5');
          res.status(503).json({
            error: { code: 'SERVICE_BUSY', message: 'Search is busy, please retry shortly' },
            results: [],
            total: 0,
          });
          return;
        }
        throw err;
      }

      if (result === null || req.timedout) return;

      // Log detailed breakdown
      const t = result.timings;
      console.log(`[SemanticSearch] "${query}" — Pipeline: ${t.pipeline}ms (embed: ${t.embed}ms, vecSearch: ${t.vectorSearch}ms, rerank: ${t.rerank ?? 0}ms) | ScoreFusion: ${t.scoreFusion}ms | Consolidation: ${t.consolidation}ms | TagRerank: ${t.tagRerank ?? 0}ms | TopicExpand: ${t.topicExpand ?? 0}ms | Enrichment: ${t.enrichment}ms | KeywordSearch: ${t.keywordSearch ?? 0}ms | Route total: ${t.routeTotal}ms | Results: ${result.total}`);

      res.json(result);

      hooks?.fireActions('search:performed', { query, resultCount: result.total });
    } catch (error: any) {
      console.error('Error performing semantic search:', error?.message || error, error?.stack);
      // The detail stays in the server log above; callers get no internals.
      if (!res.headersSent) sendError(res, 500, ErrorCodes.INTERNAL_ERROR, 'Semantic search failed');
    }
  });

  // ========================================================================
  // Strong's Number Search
  // ========================================================================

  router.get('/strongs', async (req, res): Promise<void> => {
    try {
      const number = req.query.number as string;
      if (!number) {
        sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Query parameter "number" is required (e.g., G25, H7225)');
        return;
      }

      const parsed = StrongsNumberHelper.parse(number);
      if (!parsed) {
        sendError(res, 400, ErrorCodes.INVALID_PARAM, `Invalid Strong's number: ${number}`);
        return;
      }

      const includeRelated = req.query.includeRelated === 'true' || req.query.includeRelated === '1';
      // Hidden Bibles dropped, as for keyword search; none left means the default Bible.
      const named = requestedModules(req.query.modules, routeOptions.siteSettings, canonicalModule);
      const modules = named && named.length > 0 ? named : undefined;
      // W-014: a book number, 1..66 and whole; `scope=1.5` used to pass.
      const scope = req.query.scope ? Number(req.query.scope) : undefined;
      if (scope !== undefined && !(Number.isInteger(scope) && scope >= 1 && scope <= 66)) {
        sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Query parameter "scope" must be a book number from 1 to 66');
        return;
      }

      // The service clamps maxResults: garbage or negative input falls back to the first-page default.
      const result = await searchApi.strongsSearch(number, {
        includeRelated,
        modules,
        scope,
        maxResults: Number(req.query.maxResults ?? DEFAULT_STRONGS_PAGE_SIZE),
      });

      if (req.timedout) return;

      res.json({
        entry: result.entry,
        wordFamily: result.wordFamily,
        // Same as /keyword: the real MatchType, not a constant 'bible'.
        results: result.results,
        total: result.total,
        totalAvailable: result.totalAvailable,
        groupedCounts: result.groupedCounts,
      });
    } catch (error: any) {
      const serviceError = asServiceError(error);
      if (serviceError?.code === 'invalid_input') {
        if (!res.headersSent) sendError(res, 400, ErrorCodes.INVALID_PARAM, serviceError.message);
        return;
      }
      if (serviceError?.code === 'unavailable') {
        if (!res.headersSent) sendError(res, 500, ErrorCodes.INTERNAL_ERROR, serviceError.message);
        return;
      }
      console.error('Error performing Strong\'s search:', error?.message || error);
      if (!res.headersSent) sendError(res, 500, ErrorCodes.INTERNAL_ERROR, 'Strong\'s search failed');
    }
  });

  return router;
}

registerRoute({
  path: '/api/search',
  createRoutes: (deps) => createSearchRoutes(
    deps.db,
    { ...(deps.extra.searchRouteOptions as SearchRouteOptions | undefined), siteSettings: deps.siteSettings },
    deps.extra.hybridDefault as boolean ?? false,
    deps.extra.minScoreDefault as number ?? 0.15,
    deps.extra.hooks as ServerHookRegistry,
  ),
});

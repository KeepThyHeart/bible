import { Router } from 'express';
import { createRequire } from 'module';
import type { TopicalService as TopicalServiceType } from '@bible/core/Services/Api/topical/TopicalService';
import type { DatabaseManager } from '../DatabaseManager.js';
import { validateVerseId, validateModuleName, MAX_PAGE_SIZE, MAX_LOAD_MORE_SIZE } from '../utils/validation.js';
import { sendError, ErrorCodes } from '../utils/errorResponse.js';
import type { SiteSettings } from '../siteSettings.js';
import { clampInt } from '../utils/requestHygiene.js';
import { webServiceContext } from '../services.js';
import { serve } from './serve.js';
import { registerRoute } from './routeRegistry.js';

// TODO(coordinator): once core.ts re-exports TopicalService, import it from '../core.js' instead.
const { TopicalService } = createRequire(import.meta.url)('@bible/core/Services/Api/topical/TopicalService') as {
  TopicalService: typeof TopicalServiceType;
};

/** `?exclude=A,B` as a list of abbreviations. */
function parseExclude(value: unknown): string[] {
  return ((value as string) || '').split(',').map(s => s.trim()).filter(Boolean);
}

export function createTopicalRoutes(db: DatabaseManager, siteSettings: SiteSettings | null): Router {
  const router = Router();
  const svc = new TopicalService(webServiceContext(db, siteSettings));

  // W-005: the module name used to reach the loader raw (up to ~16 KB), and a
  // failed lookup is remembered by that key. Reject malformed names up front.
  router.param('module', (_req, res, next, value) => {
    if (typeof value !== 'string' || !validateModuleName(value)) {
      sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid module name');
      return;
    }
    next();
  });

  router.get('/modules', (_req, res): void => {
    void serve(res, () => svc.getModules(), { log: 'Error listing topical modules:', failMessage: 'Failed to list topical modules' });
  });

  // Topics for a verse from ALL topical index modules (merged)
  router.get('/verse/:verseId', (req, res): void => {
    const verseId = validateVerseId(req.params.verseId);
    if (verseId === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid verse ID'); return; }
    void serve(res, () => svc.getTopicsForVerse(verseId, parseExclude(req.query.exclude)),
      { log: 'Error getting topics for verse:', failMessage: 'Failed to get topics for verse' });
  });

  // A single topic with children, parent chain, and verse count
  router.get('/:module/topic/:topicId', (req, res): void => {
    if (!svc.hasModule(req.params.module)) {
      sendError(res, 404, ErrorCodes.NOT_FOUND, 'Topical index module not found');
      return;
    }
    void serve(res, () => svc.getTopic(req.params.module, Number(req.params.topicId)), {
      notFound: ErrorCodes.NOT_FOUND, notFoundMessage: 'Topic not found',
      log: 'Error getting topic:', failMessage: 'Failed to get topic',
    });
  });

  router.get('/:module/topic/:topicId/children', (req, res): void => {
    void serve(res, () => svc.getChildren(req.params.module, Number(req.params.topicId)),
      { log: 'Error getting topic children:', failMessage: 'Failed to get topic children' });
  });

  // Verses for a topic (with pagination)
  router.get('/:module/topic/:topicId/verses', (req, res): void => {
    // Item #7: Cap pagination with MAX_PAGE_SIZE
    const limit = req.query.limit ? clampInt(req.query.limit, MAX_PAGE_SIZE, 1, MAX_LOAD_MORE_SIZE) : undefined;
    const offset = req.query.offset ? clampInt(req.query.offset, 0, 0, 10_000_000) : undefined;
    void serve(res, () => svc.getVersesForTopic(req.params.module, Number(req.params.topicId), limit, offset),
      { log: 'Error getting verses for topic:', failMessage: 'Failed to get verses for topic' });
  });

  // Search topics across all topical modules
  router.get('/search', (req, res): void => {
    void serve(res, () => svc.searchTopics((req.query.q as string) || '', parseExclude(req.query.exclude)),
      { log: 'Error searching topics:', failMessage: 'Failed to search topics' });
  });

  return router;
}

registerRoute({
  path: '/api/topical',
  createRoutes: (deps) => createTopicalRoutes(deps.db, deps.siteSettings),
});

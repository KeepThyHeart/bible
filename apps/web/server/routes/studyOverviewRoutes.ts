import { Router } from 'express';
import { createRequire } from 'module';
import type { StudyOverviewService as StudyOverviewServiceType } from '@bible/core/Services/Api/study/StudyOverviewService';
import type { DatabaseManager } from '../DatabaseManager.js';
import { webServiceContext } from '../services.js';
import { registerRoute } from './routeRegistry.js';
import { serve } from './serve.js';

// Not in the `core.js` bridge yet (barrel lines pending): load the built module directly.
const nodeRequire = createRequire(import.meta.url);
const { StudyOverviewService } = nodeRequire('@bible/core/Services/Api/study/StudyOverviewService') as {
  StudyOverviewService: typeof StudyOverviewServiceType;
};

/**
 * Study overview routes — serves pre-generated study cache data.
 *
 * The cache is built by `generate-study-cache.js` (not in this repo) and contains
 * commentary overviews, topics, cross-references, and tag graph entities
 * for every chapter of the Bible. This eliminates expensive per-verse SQL
 * queries at runtime.
 *
 * Endpoint:
 *   GET /api/study/overview/:book/:chapter
 *
 * Returns a single JSON object with all study data for the chapter:
 *   {
 *     commentary: [...],   // Commentary entry metadata (module, level, wordCount, range)
 *     topics: { ... },     // Topics per verse ID
 *     crossrefs: { ... },  // Cross-ref groups per verse ID
 *     entities: { ... },   // Tag graph entities per verse ID
 *     cached: true         // Indicates data came from static cache
 *   }
 *
 * Falls back to empty data if the cache has not been generated.
 */

export function createStudyOverviewRoutes(db: DatabaseManager): Router {
  const router = Router();
  const svc = new StudyOverviewService(webServiceContext(db));

  router.get('/:book/:chapter', (req, res): void => {
    void serve(res, () => {
      const book = Number(req.params.book);
      const chapter = Number(req.params.chapter);
      svc.validateChapter(book, chapter);

      const cacheDb = db.getStudyCacheDb();
      if (!cacheDb) return StudyOverviewService.empty(false); // no cache: empty structure

      const overview = svc.readCached(cacheDb, book, chapter);
      if (!overview) return StudyOverviewService.empty(true);

      // Study overview is pre-generated and only changes when modules change.
      // Cache aggressively in the browser.
      res.set('Cache-Control', 'public, max-age=86400');
      return overview;
    }, {
      log: 'Error getting study overview:',
      failMessage: 'Failed to get study overview',
    });
  });

  return router;
}

registerRoute({
  path: '/api/study/overview',
  createRoutes: (deps) => createStudyOverviewRoutes(deps.db),
});

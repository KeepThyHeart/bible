import { Router } from 'express';
import { createRequire } from 'module';
import type { TimelineService as TimelineServiceType } from '@bible/core/Services/Api/timeline/TimelineService';
import type { DatabaseManager } from '../../DatabaseManager.js';
import { sendError, ErrorCodes } from '../../utils/errorResponse.js';
import { registerRoute } from '../../routes/routeRegistry.js';
import { serve } from '../../routes/serve.js';
import { webServiceContext } from '../../services.js';

// TODO(coordinator): once core.ts re-exports TimelineService, import it from '../../core.js' instead.
const { TimelineService } = createRequire(import.meta.url)('@bible/core/Services/Api/timeline/TimelineService') as {
  TimelineService: typeof TimelineServiceType;
};

/**
 * The dataset is static for the life of an installed module version, so one
 * response is cached in memory (inside the core service) and served with an ETag
 * (Express derives it from the body, so `If-None-Match` yields a 304) and a
 * long-ish max-age.
 */
const CACHE_CONTROL = 'private, max-age=3600, stale-while-revalidate=86400';

export function createTimelineRoutes(db: DatabaseManager, options?: { enabled?: boolean }): Router {
  const router = Router();
  const enabled = options?.enabled ?? true;
  const service = new TimelineService(webServiceContext(db));

  // The whole timeline module as one JSON document.
  router.get('/', (_req, res): void => {
    if (!enabled) {
      sendError(res, 404, ErrorCodes.NOT_FOUND, 'Timeline is disabled');
      return;
    }
    void serve(res, () => service.getDataset(), {
      cache: CACHE_CONTROL,
      notFound: ErrorCodes.NOT_FOUND,
      notFoundMessage: 'No timeline module installed',
      log: 'Error getting timeline dataset:',
      failMessage: 'Failed to get timeline',
    });
  });

  return router;
}

registerRoute({
  path: '/api/timeline',
  createRoutes: (deps) => createTimelineRoutes(deps.db, { enabled: (deps.extra.showTimeline as boolean | undefined) ?? false }),
});

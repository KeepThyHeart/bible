import { Router } from 'express';
import { createRequire } from 'module';
import type { CrossRefService as CrossRefServiceType } from '@bible/core/Services/Api/xref/CrossRefService';
import type { DatabaseManager } from '../DatabaseManager.js';
import { validateModuleName, validateVerseId } from '../utils/validation.js';
import { sendError, ErrorCodes } from '../utils/errorResponse.js';
import { webServiceContext } from '../services.js';
import { serve } from './serve.js';
import { registerRoute } from './routeRegistry.js';

// TODO(coordinator): once core.ts re-exports CrossRefService, import it from '../core.js' instead.
const { CrossRefService } = createRequire(import.meta.url)('@bible/core/Services/Api/xref/CrossRefService') as {
  CrossRefService: typeof CrossRefServiceType;
};

export function createCrossRefRoutes(db: DatabaseManager): Router {
  const router = Router();
  const svc = new CrossRefService(webServiceContext(db));

  /** Validated `:module` and `:verseId`, or null after answering 400. */
  const parse = (req: { params: Record<string, string> }, res: Parameters<typeof sendError>[0]) => {
    const moduleName = validateModuleName(req.params.module);
    if (!moduleName) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid module name'); return null; }
    const verseId = validateVerseId(req.params.verseId);
    if (verseId === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid verse ID'); return null; }
    return { moduleName, verseId };
  };

  // Phrase-grouped cross-references with entries for a verse
  router.get('/:module/:verseId/groups', (req, res): void => {
    const p = parse(req, res);
    if (p) void serve(res, () => svc.getGroupsForVerse(p.moduleName, p.verseId),
      { log: 'Error getting cross-references:', failMessage: 'Failed to get cross-references' });
  });

  // Entry count for a verse (for badge display)
  router.get('/:module/:verseId/count', (req, res): void => {
    const p = parse(req, res);
    if (p) void serve(res, () => svc.getEntryCount(p.moduleName, p.verseId),
      { log: 'Error getting cross-reference count:', failMessage: 'Failed to get cross-reference count' });
  });

  return router;
}

registerRoute({
  path: '/api/xref',
  createRoutes: (deps) => createCrossRefRoutes(deps.db),
});

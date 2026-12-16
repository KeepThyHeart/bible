import { Router } from 'express';
import { createRequire } from 'module';
import type { QuizCatalog, QuizFilter } from '@bible/core/browser';
import type { QuizContentService as QuizContentServiceT } from '@bible/core/Services/Api/quiz/QuizContentService';
import type * as QuizParams from '@bible/core/Services/Api/quiz/params';
import type { DatabaseManager } from '../../DatabaseManager.js';
import { sendError, ErrorCodes } from '../../utils/errorResponse.js';
import { registerRoute } from '../../routes/routeRegistry.js';
import { serve } from '../../routes/serve.js';

// TODO(coordinator): once core.ts re-exports the quiz service files, import them from '../../core.js'.
const quizRequire = createRequire(import.meta.url);
const { QuizContentService } = quizRequire('@bible/core/Services/Api/quiz/QuizContentService') as {
  QuizContentService: typeof QuizContentServiceT;
};
const { parseRanges, listParam, MAX_QUIZ_RANGES } = quizRequire('@bible/core/Services/Api/quiz/params') as typeof QuizParams;

/** The catalog is static for the installed module versions: cached in memory, ETag, long-ish max-age. */
const CATALOG_CACHE_CONTROL = 'private, max-age=3600, stale-while-revalidate=86400';
const QUESTIONS_CACHE_CONTROL = 'private, max-age=3600';
const MAX_RANGES = MAX_QUIZ_RANGES;

export function createQuizRoutes(db: DatabaseManager): Router {
  const router = Router();
  const svc = new QuizContentService(() => db.getQuizRepos());
  let cachedCatalog: QuizCatalog | null = null;

  // The merged catalog: installed quiz modules and per-chapter question counts.
  router.get('/', (_req, res): void => {
    void serve(res, () => {
      cachedCatalog ??= svc.getCatalog(); // not cached while no module is installed (it throws)
      return cachedCatalog;
    }, { cache: CATALOG_CACHE_CONTROL, log: 'Error getting quiz catalog:', failMessage: 'Failed to get quiz catalog' });
  });

  // Questions overlapping the given verse-id ranges, merged over every module.
  router.get('/questions', (req, res): void => {
    const passages = parseRanges(req.query.range, MAX_RANGES);
    if (!passages) {
      sendError(res, 400, ErrorCodes.INVALID_PARAM, `range must be 1 to ${MAX_RANGES} verse-id ranges within one book, like 41001001-41001999`);
      return;
    }
    const filter: QuizFilter = {};
    const kinds = listParam(req.query.kind);
    const modes = listParam(req.query.mode);
    if (kinds.length) filter.kinds = kinds;
    if (modes.length) filter.modes = modes;
    void serve(res, () => ({ questions: svc.getQuestions(passages, filter) }), {
      cache: QUESTIONS_CACHE_CONTROL,
      log: 'Error getting quiz questions:',
      failMessage: 'Failed to get quiz questions',
    });
  });

  return router;
}

registerRoute({
  path: '/api/quiz',
  createRoutes: (deps) => createQuizRoutes(deps.db),
});

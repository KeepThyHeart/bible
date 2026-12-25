import { Router } from 'express';
import type { QuizCatalog, QuizFilter, QuizPractice } from '@bible/core/browser';
import { QuizContentService, parseRanges, listParam, MAX_QUIZ_RANGES } from '../../core.js';

type PackDef = QuizPractice.PackDef;
import type { DatabaseManager } from '../../DatabaseManager.js';
import { sendError, ErrorCodes } from '../../utils/errorResponse.js';
import { registerRoute } from '../../routes/routeRegistry.js';
import { serve } from '../../routes/serve.js';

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

  // Practice packs of every installed quiz module, strings in `lang`. No module: an empty list.
  const packCache = new Map<string, PackDef[]>();
  router.get('/practice-packs', (req, res): void => {
    try {
      const raw = req.query.lang;
      const lang = typeof raw === 'string' && raw.length > 0 && raw.length <= 20 && /^[A-Za-z0-9-]+$/.test(raw) ? raw : 'en';
      let packs = packCache.get(lang);
      if (!packs) {
        packs = [];
        for (const repo of db.getQuizRepos()) packs.push(...(repo.getPracticePacks?.(lang) ?? []));
        if (packs.length > 0) packCache.set(lang, packs);
      }
      res.set('Cache-Control', CATALOG_CACHE_CONTROL);
      res.json({ packs });
    } catch (error) {
      console.error('Error getting practice packs:', error);
      sendError(res, 500, ErrorCodes.INTERNAL_ERROR, 'Failed to get practice packs');
    }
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

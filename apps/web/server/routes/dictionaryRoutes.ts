import { Router } from 'express';
import type { DatabaseManager } from '../DatabaseManager.js';
import { validateModuleName, MAX_LOAD_MORE_SIZE } from '../utils/validation.js';
import { sendError, ErrorCodes } from '../utils/errorResponse.js';
import type { SiteSettings } from '../siteSettings.js';
import { clampInt } from '../utils/requestHygiene.js';
import { DictionaryService } from '../apiServices.js';
import { webServiceContext } from '../services.js';
import { serve } from './serve.js';
import { registerRoute } from './routeRegistry.js';
import type { ServerHookRegistry } from '../plugins/ServerHooks.js';

export function createDictionaryRoutes(db: DatabaseManager, siteSettings: SiteSettings | null, hooks?: ServerHookRegistry): Router {
  const router = Router();
  // A dictionary the site has switched off answers exactly as one that is not installed (an empty result).
  const dictionaries = new DictionaryService(webServiceContext(db, siteSettings));

  const q = (req: { query: Record<string, unknown> }): string => (req.query.q as string) || '';

  /** The validated `:module`, or a 400 already sent. */
  const moduleOf = (req: { params: Record<string, string> }, res: Parameters<typeof sendError>[0]): string | null => {
    const name = validateModuleName(req.params.module);
    if (!name) sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid module name');
    return name;
  };

  router.get('/available', (_req, res): void => {
    void serve(res, () => dictionaries.getAvailable(), { log: 'Error listing dictionaries:', failMessage: 'Failed to list dictionaries' });
  });

  // Search across ALL dictionaries by entry title
  router.get('/search', (req, res): void => {
    void serve(res, () => dictionaries.searchAll(q(req), (req.query.prefer as string) || '', clampInt(req.query.limit, 40, 1, 100)), {
      log: 'Error searching dictionaries:',
      failMessage: 'Failed to search dictionaries',
    });
  });

  router.get('/:module/search', (req, res): void => {
    if (!q(req)) { res.json([]); return; }
    const name = moduleOf(req, res);
    if (!name) return;
    void serve(res, () => dictionaries.search(name, q(req)), { log: 'Error searching dictionary:', failMessage: 'Failed to search dictionary' });
  });

  router.get('/:module/letters', (req, res): void => {
    const name = moduleOf(req, res);
    if (!name) return;
    void serve(res, () => dictionaries.getLetters(name), { log: 'Error getting dictionary letters:', failMessage: 'Failed to get letters' });
  });

  router.get('/:module/browse', (req, res): void => {
    const name = moduleOf(req, res);
    if (!name) return;
    const limit = clampInt(req.query.limit, 50, 1, MAX_LOAD_MORE_SIZE);
    const offset = clampInt(req.query.offset, 0, 0, 10_000_000);
    void serve(res, () => dictionaries.browse(name, (req.query.letter as string) || '', limit, offset), {
      log: 'Error browsing dictionary:',
      failMessage: 'Failed to browse dictionary',
    });
  });

  router.get('/:module/adjacent/:key', (req, res): void => {
    const name = moduleOf(req, res);
    if (!name) return;
    void serve(res, () => dictionaries.getAdjacent(name, req.params.key), {
      log: 'Error getting adjacent entries:',
      failMessage: 'Failed to get adjacent entries',
    });
  });

  router.get('/:module/count', (req, res): void => {
    const name = moduleOf(req, res);
    if (!name) return;
    void serve(res, () => dictionaries.getCount(name), { log: 'Error getting dictionary count:', failMessage: 'Failed to get count' });
  });

  router.get('/:module/entry/:key', (req, res): void => {
    const name = moduleOf(req, res);
    if (!name) return;
    void serve(res, async () => {
      const entry = dictionaries.getEntry(name, req.params.key);
      if (!hooks?.hasFilters('dictionary:loaded')) return entry;
      const filtered = await hooks.applyFilters('dictionary:loaded', { entries: [entry], module: name, key: req.params.key });
      return (filtered.entries as typeof entry[])[0];
    }, { log: 'Error getting dictionary entry:', failMessage: 'Failed to get entry' });
  });

  return router;
}

registerRoute({
  path: '/api/dictionary',
  createRoutes: (deps) => createDictionaryRoutes(deps.db, deps.siteSettings, deps.extra.hooks as ServerHookRegistry),
});

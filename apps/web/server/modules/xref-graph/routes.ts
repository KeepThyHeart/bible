import { Router } from 'express';
import type { DatabaseManager } from '../../DatabaseManager.js';
import { validateVerseId } from '../../utils/validation.js';
import { sendError, ErrorCodes } from '../../utils/errorResponse.js';
import { registerRoute } from '../../routes/routeRegistry.js';
import { createXrefGraphFacade } from './xrefGraphHost.js';
import { serve } from '../../routes/serve.js';
import { encodeChapterArcs } from '../../core.js';

/**
 * Cross-reference graph routes (task 0068).
 *
 *   GET /api/xref-graph/sources              installed cross-reference modules
 *   GET /api/xref-graph/ego/:verseId         ?depth=1|2|3 &maxNodes= &minWeight= &sources=a,b
 *   GET /api/xref-graph/neighbours/:verseId  ?limit=
 *   GET /api/xref-graph/books                book matrix (66 x 66) + fingerprint
 *   GET /api/xref-graph/chapters             chapter-pair index as little-endian uint32 bytes; header X-Xref-Fingerprint
 */
export function createXrefGraphRoutes(db: Pick<DatabaseManager, 'getModuleMetadataRepo' | 'getCrossRefRepo'>): Router {
  const router = Router();
  const facade = createXrefGraphFacade(db);

  const fail = (res: Parameters<typeof sendError>[0], error: unknown, what: string): void => {
    console.error(`Error getting ${what}:`, error);
    sendError(res, 500, ErrorCodes.INTERNAL_ERROR, `Failed to get ${what}`);
  };
  const failure = (what: string) => ({ log: `Error getting ${what}:`, failMessage: `Failed to get ${what}` });

  router.get('/sources', (_req, res) => serve(res, () => facade.sources(), failure('cross-reference sources')));

  router.get('/ego/:verseId', (req, res) => {
    const verseId = validateVerseId(req.params.verseId);
    if (verseId === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid verse ID'); return; }
    return serve(res, () => {
      const depth = Number(req.query.depth ?? 2);
      const maxNodes = req.query.maxNodes === undefined ? undefined : Number(req.query.maxNodes);
      const minWeight = req.query.minWeight === undefined ? undefined : Number(req.query.minWeight);
      const sources = typeof req.query.sources === 'string' && req.query.sources ? req.query.sources.split(',') : undefined;
      return facade.getEgoGraph(verseId, { depth: depth as 1 | 2 | 3, maxNodes, minWeight, sources });
    }, { cache: 'public, max-age=3600', ...failure('cross-reference graph') });
  });

  router.get('/neighbours/:verseId', (req, res) => {
    const verseId = validateVerseId(req.params.verseId);
    if (verseId === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid verse ID'); return; }
    return serve(res, () => {
      const limit = req.query.limit === undefined ? undefined : Number(req.query.limit);
      return facade.getNeighbours(verseId, limit);
    }, { cache: 'public, max-age=3600', ...failure('cross-reference neighbours') });
  });

  router.get('/books', (_req, res) => serve(res, () => {
    const index = facade.index();
    return { fingerprint: index.fingerprint, books: index.books };
  }, { cache: 'public, max-age=3600', ...failure('the book matrix') }));

  router.get('/chapters', (req, res): void => {
    try {
      const index = facade.index();
      const etag = `"${index.fingerprint}"`;
      res.set('ETag', etag);
      res.set('X-Xref-Fingerprint', index.fingerprint);
      res.set('Cache-Control', 'public, max-age=3600');
      if (req.headers['if-none-match'] === etag) { res.status(304).end(); return; }
      res.type('application/octet-stream');
      // Octet-stream is normally skipped by the compression middleware, but this is
      // 2.2 MB of repetitive arc records that gzip to under a third (B-175).
      res.locals.compressible = true;
      res.send(Buffer.from(encodeChapterArcs(index.arcs)));
    } catch (error) { fail(res, error, 'the chapter index'); }
  });

  return router;
}

registerRoute({
  path: '/api/xref-graph',
  createRoutes: (deps) => createXrefGraphRoutes(deps.db),
});

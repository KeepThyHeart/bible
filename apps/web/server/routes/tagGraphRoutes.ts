import { Router } from 'express';
import { createRequire } from 'module';
import type { TagGraphService as TagGraphServiceType } from '@bible/core/Services/Api/taggraph/TagGraphService';
import type { parseEntityCategories as parseEntityCategoriesType } from '@bible/core/Services/Api/taggraph/categories';
import type { DatabaseManager } from '../DatabaseManager.js';
import { webServiceContext } from '../services.js';
import { validateVerseId } from '../utils/validation.js';
import { sendError, ErrorCodes } from '../utils/errorResponse.js';
import { registerRoute } from './routeRegistry.js';
import { serve } from './serve.js';

// The tag graph service and its category parser are not in the `core.js` bridge yet
// (barrel lines pending), so load them from their built modules directly.
const nodeRequire = createRequire(import.meta.url);
const { TagGraphService } = nodeRequire('@bible/core/Services/Api/taggraph/TagGraphService') as {
  TagGraphService: typeof TagGraphServiceType;
};
const { parseEntityCategories } = nodeRequire('@bible/core/Services/Api/taggraph/categories') as {
  parseEntityCategories: typeof parseEntityCategoriesType;
};

const EMPTY_GENEALOGY = { module: '', persons: [], edges: [], lineages: [], sources: [] };

export function createTagGraphRoutes(db: DatabaseManager, options?: { enabled?: boolean }): Router {
  const router = Router();
  const enabled = options?.enabled ?? false;
  const svc = new TagGraphService(webServiceContext(db));

  // Genealogy explorer dataset (task 0067): one whole JSON, fetched once by the client.
  // Registered before the disabled-middleware so a disabled tag graph answers with a
  // DTO-shaped empty dataset instead of `[]`. Express adds a weak ETag to res.json().
  router.get('/genealogy', (_req, res): void => {
    if (!enabled) { res.json(EMPTY_GENEALOGY); return; }
    void serve(res, () => svc.getDataset() ?? EMPTY_GENEALOGY, {
      cache: svc.isAvailable() ? 'public, max-age=3600' : undefined,
      log: 'Error getting genealogy dataset:',
      failMessage: 'Failed to get genealogy dataset',
    });
  });

  // When tag graph is disabled via server config, all endpoints return empty results
  router.use((_req, res, next) => {
    if (!enabled) {
      res.json([]);
      return;
    }
    next();
  });

  // Get entities associated with a verse (reverse lookup: verse -> entities)
  router.get('/verse/:verseId', (req, res): void => {
    const verseId = validateVerseId(req.params.verseId);
    if (verseId === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid verse ID'); return; }
    void serve(res, () => svc.getEntitiesForVerse(verseId), {
      log: 'Error getting entities for verse:',
      failMessage: 'Failed to get entities for verse',
    });
  });

  // Get a single entity with full details
  router.get('/entity/:category/:entityId', (req, res): void => {
    const { category, entityId } = req.params;
    void serve(res, () => {
      if (!svc.isAvailable()) {
        sendError(res, 404, ErrorCodes.NOT_FOUND, 'Tag graph not available');
        return undefined;
      }
      return svc.getEntity(category, entityId);
    }, {
      notFound: ErrorCodes.NOT_FOUND,
      notFoundMessage: 'Entity not found',
      log: 'Error getting entity:',
      failMessage: 'Failed to get entity',
    });
  });

  // Get associations for an entity
  router.get('/entity/:category/:entityId/associations', (req, res): void => {
    const { category, entityId } = req.params;
    void serve(res, () => svc.getAssociations(category, entityId), {
      log: 'Error getting entity associations:',
      failMessage: 'Failed to get entity associations',
    });
  });

  // Get verses for an entity (capped to MAX_PAGE_SIZE by the service limits)
  router.get('/entity/:category/:entityId/verses', (req, res): void => {
    const { category, entityId } = req.params;
    void serve(res, () => svc.getVersesForEntity(category, entityId), {
      log: 'Error getting entity verses:',
      failMessage: 'Failed to get entity verses',
    });
  });

  // Get facets for an entity
  router.get('/entity/:category/:entityId/facets', (req, res): void => {
    const { category, entityId } = req.params;
    void serve(res, () => svc.getFacets(category, entityId), {
      log: 'Error getting entity facets:',
      failMessage: 'Failed to get entity facets',
    });
  });

  // Get topic links for an entity (bridges to Nave's/Torrey's)
  router.get('/entity/:category/:entityId/topic-links', (req, res): void => {
    const { category, entityId } = req.params;
    void serve(res, () => svc.getTopicLinksForEntity(category, entityId), {
      log: 'Error getting topic links for entity:',
      failMessage: 'Failed to get topic links',
    });
  });

  // Search entities (typeahead). The categories are checked against the allowlist
  // first, before any DB access (they become SQLite table names in the repository).
  router.get('/search', (req, res): void => {
    void serve(res, () => {
      const categories = parseEntityCategories(req.query.categories);
      return svc.searchEntities((req.query.q as string) || '', categories);
    }, {
      log: 'Error searching entities:',
      failMessage: 'Failed to search entities',
    });
  });

  // Reverse lookup: topic_id -> entity
  router.get('/topic-link/:sourceModule/:topicId', (req, res): void => {
    void serve(res, () => (svc.isAvailable()
      ? svc.entityForTopic(req.params.sourceModule, Number(req.params.topicId))
      : null), {
      log: 'Error getting entity for topic:',
      failMessage: 'Failed to get entity for topic',
    });
  });

  return router;
}

registerRoute({
  path: '/api/taggraph',
  createRoutes: (deps) => createTagGraphRoutes(deps.db, { enabled: deps.extra.showTagGraph as boolean ?? false }),
});

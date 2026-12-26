import { createHash } from 'crypto';
import { Router } from 'express';
import type { Request } from 'express';
import type { Explore } from '@bible/core/browser';
import { ExploreContentService } from '../../core.js';
import type { DatabaseManager } from '../../DatabaseManager.js';
import { sendError, ErrorCodes } from '../../utils/errorResponse.js';
import { registerRoute } from '../../routes/routeRegistry.js';
import { serve } from '../../routes/serve.js';

type ExploreBadge = Explore.ExploreBadge;

/** Badges are static for the installed module versions: cached in memory, ETag, long-ish max-age. */
const CATALOG_CACHE_CONTROL = 'private, max-age=3600, stale-while-revalidate=86400';
const ART_CACHE_CONTROL = 'public, max-age=86400';
const ART_KEY = /^[A-Za-z0-9._-]{1,64}$/;

function langParam(raw: unknown): string {
  return typeof raw === 'string' && raw.length > 0 && raw.length <= 20 && /^[A-Za-z0-9-]+$/.test(raw) ? raw : 'en';
}

function etagMatches(req: Request, etag: string): boolean {
  const header = req.headers['if-none-match'];
  if (!header) return false;
  return header.split(',').some((t) => {
    const v = t.trim();
    return v === '*' || v === etag || v === `W/${etag}`;
  });
}

export function createExploreRoutes(db: DatabaseManager): Router {
  const router = Router();
  const svc = new ExploreContentService(() => db.getExploreRepos());
  const badgeCache = new Map<string, ExploreBadge[]>();

  const badgesFor = (lang: string): ExploreBadge[] => {
    let badges = badgeCache.get(lang);
    if (!badges) {
      badges = svc.getBadges(lang);
      if (badges.length > 0) badgeCache.set(lang, badges); // an empty install is not cached: a module may be added
    }
    return badges;
  };

  router.get('/badges', (req, res): void => {
    const lang = langParam(req.query.lang);
    void serve(res, () => ({ badges: badgesFor(lang) }), {
      cache: CATALOG_CACHE_CONTROL,
      log: 'Error getting explore badges:',
      failMessage: 'Failed to get explore badges',
    });
  });

  router.get('/badges/:key', (req, res): void => {
    const key = String(req.params.key);
    if (!ART_KEY.test(key)) {
      sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid badge key');
      return;
    }
    const lang = langParam(req.query.lang);
    void serve(res, () => {
      const badge = badgesFor(lang).find((b) => b.def.key === key) ?? svc.getBadge(key, lang);
      return badge ? { badge } : null;
    }, {
      cache: CATALOG_CACHE_CONTROL,
      notFound: ErrorCodes.NOT_FOUND,
      notFoundMessage: 'Badge not found',
      log: 'Error getting explore badge:',
      failMessage: 'Failed to get explore badge',
    });
  });

  router.get('/art/:key/:size', (req, res): void => {
    const key = String(req.params.key);
    const sizeText = String(req.params.size);
    const size = /^[0-9]{1,5}$/.test(sizeText) ? Number(sizeText) : 0;
    if (!ART_KEY.test(key) || size < 1) {
      sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid art key or size');
      return;
    }
    try {
      const art = svc.getArt(key, size);
      if (!art) {
        sendError(res, 404, ErrorCodes.NOT_FOUND, 'Art not found');
        return;
      }
      const etag = `"${createHash('sha256').update(art.data).digest('hex').slice(0, 32)}"`;
      res.set('ETag', etag);
      res.set('Cache-Control', ART_CACHE_CONTROL);
      if (etagMatches(req, etag)) {
        res.status(304).end();
        return;
      }
      res.type(art.mime).send(Buffer.from(art.data));
    } catch (error) {
      console.error('Error getting explore art:', error);
      sendError(res, 500, ErrorCodes.INTERNAL_ERROR, 'Failed to get explore art');
    }
  });

  return router;
}

registerRoute({
  path: '/api/explore',
  createRoutes: (deps) => createExploreRoutes(deps.db),
});

import { createHash, timingSafeEqual } from 'crypto';
import express, { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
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
const SECTION_KEY = /^[a-z0-9-]{1,64}$/;
const BADGE_VERSION = /^[0-9]{1,9}$/;
const BIBLE_UUID = /^[A-Za-z0-9-]{8,64}$/;
/** Sections are static for a badge version; the cache holds the most recently asked ones. */
const SECTION_CACHE_MAX = 200;
/** A badge's catalog is loaded once with the first step of a badge (Genesis 107 KB before compression); the most recent few are kept. */
const CATALOG_CACHE_MAX = 20;
/** After this many wrong keys in a minute the testing route stops comparing and answers "not found" to all. */
const TESTING_FAILURES_PER_MINUTE = 20;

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

export interface ExploreRouteOptions {
  /** The configured `explore.testingKey` (empty or absent = the testing switch is off), or a function giving it. */
  testingKey?: string | (() => string);
}

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

export function createExploreRoutes(db: DatabaseManager, options: ExploreRouteOptions = {}): Router {
  const router = Router();
  const svc = new ExploreContentService(() => db.getExploreRepos());
  const badgeCache = new Map<string, ExploreBadge[]>();
  const sectionCache = new Map<string, { section: Explore.SectionContent }>();
  const catalogCache = new Map<string, { catalog: Explore.BadgeCatalog }>();
  const wrongKeys: number[] = [];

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

  router.get('/badges/:key/sections/:section', (req, res): void => {
    const key = String(req.params.key);
    const section = String(req.params.section);
    const version = req.query.v === undefined ? '' : String(req.query.v);
    if (!ART_KEY.test(key) || !SECTION_KEY.test(section) || (version !== '' && !BADGE_VERSION.test(version))) {
      sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid badge, section or version');
      return;
    }
    const lang = langParam(req.query.lang);
    void serve(res, () => {
      const id = `${key}\n${section}\n${lang}\n${version}`;
      let hit = sectionCache.get(id);
      if (!hit) {
        const content = svc.getSection(key, section, lang);
        if (!content) return null;
        hit = { section: content };
        if (sectionCache.size >= SECTION_CACHE_MAX) sectionCache.delete(sectionCache.keys().next().value as string);
        sectionCache.set(id, hit);
      }
      return hit;
    }, {
      cache: CATALOG_CACHE_CONTROL,
      notFound: ErrorCodes.NOT_FOUND,
      notFoundMessage: 'Section not found',
      log: 'Error getting explore section:',
      failMessage: 'Failed to get explore section',
    });
  });

  // The catalog of a badge: entries with their forms in every Bible, names in `lang`, and the spoken words. `v` is the badge version
  // (another URL for another version, so the long cache and the service worker never serve an old catalog). `bible` (a module
  // uuid) keeps only that Bible's forms and quote words, about a third smaller than the whole.
  router.get('/badges/:key/catalog', (req, res): void => {
    const key = String(req.params.key);
    const version = req.query.v === undefined ? '' : String(req.query.v);
    const bible = req.query.bible === undefined ? undefined : String(req.query.bible);
    if (!ART_KEY.test(key) || (version !== '' && !BADGE_VERSION.test(version)) || (bible !== undefined && !BIBLE_UUID.test(bible))) {
      sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid badge, version or Bible');
      return;
    }
    const lang = langParam(req.query.lang);
    void serve(res, () => {
      const id = `${key}\n${lang}\n${version}\n${bible ?? ''}`;
      let hit = catalogCache.get(id);
      if (!hit) {
        const catalog = svc.getCatalog(key, lang, bible);
        if (!catalog) return null;
        hit = { catalog };
        if (catalogCache.size >= CATALOG_CACHE_MAX) catalogCache.delete(catalogCache.keys().next().value as string);
        catalogCache.set(id, hit);
      }
      return hit;
    }, {
      cache: CATALOG_CACHE_CONTROL,
      notFound: ErrorCodes.NOT_FOUND,
      notFoundMessage: 'Badge not found',
      log: 'Error getting explore catalog:',
      failMessage: 'Failed to get explore catalog',
    });
  });

  // The testing switch: a browser that knows the configured key may skip waits. Wrong, empty and "off" all answer the same
  // 404 as an unknown page, and the key is never logged.
  const notFound = (res: Response): void => sendError(res, 404, ErrorCodes.NOT_FOUND, 'Not found');
  const jsonBody = express.json({ limit: '1kb' });
  router.post('/testing', (req: Request, res: Response, next: NextFunction): void => {
    jsonBody(req, res, (err?: unknown) => {
      if (err) req.body = {};
      next();
    });
  }, (req: Request, res: Response): void => {
    const configured = typeof options.testingKey === 'function' ? options.testingKey() : options.testingKey ?? '';
    const given = (req.body as { key?: unknown } | undefined)?.key;
    const now = Date.now();
    while (wrongKeys.length && now - wrongKeys[0]! > 60_000) wrongKeys.shift();
    if (!configured || typeof given !== 'string' || given.length === 0 || given.length > 200 || wrongKeys.length >= TESTING_FAILURES_PER_MINUTE) {
      if (configured) wrongKeys.push(now);
      notFound(res);
      return;
    }
    if (!timingSafeEqual(digest(given), digest(configured))) {
      wrongKeys.push(now);
      notFound(res);
      return;
    }
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true });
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
  createRoutes: (deps) => createExploreRoutes(deps.db, { testingKey: () => String(deps.extra.exploreTestingKey ?? '') }),
});

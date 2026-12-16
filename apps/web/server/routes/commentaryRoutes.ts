import { Router, type Request, type Response } from 'express';
import { CommentaryService } from '@bible/core/Services/Api/commentary/CommentaryService';
import type { DatabaseManager } from '../DatabaseManager.js';
import { validateBookNumber, validateChapter, validateVerse, validateModuleName } from '../utils/validation.js';
import { sendError, ErrorCodes } from '../utils/errorResponse.js';
import type { SiteSettings } from '../siteSettings.js';
import { moduleVisibilityParam } from '../utils/moduleVisibility.js';
import { registerRoute } from './routeRegistry.js';
import type { ServerHookRegistry } from '../plugins/ServerHooks.js';
import { serve } from './serve.js';
import { webServiceContext } from '../services.js';

const DAY = 'public, max-age=86400';

type Entries = Array<{ entry_id: number; verse_id_start: number; verse_id_end: number; entry_level: string; content: string; word_count: number }>;
type Loaded = { entries: Entries; content_format?: string };

/** Parse `:book/:chapter`; answers 400 and returns null when either is invalid. */
function bookChapter(req: Request, res: Response): { book: number; chapter: number } | null {
  const book = validateBookNumber(req.params.book as string);
  if (book === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid book number (1-66)'); return null; }
  const chapter = validateChapter(req.params.chapter as string);
  if (chapter === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid chapter number'); return null; }
  return { book, chapter };
}

function moduleParam(req: Request, res: Response): string | null {
  const name = validateModuleName(req.params.module as string);
  if (!name) sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid module name');
  return name;
}

function serverTiming(req: Request, res: Response, t0: number, tDone: number): void {
  if (req.query.debug === 'timing') {
    res.setHeader('Server-Timing', `db;dur=${(tDone - t0).toFixed(1)}, total;dur=${(performance.now() - t0).toFixed(1)}`);
  }
}

export function createCommentaryRoutes(db: DatabaseManager, siteSettings: SiteSettings | null, hooks?: ServerHookRegistry): Router {
  const router = Router();
  const svc = new CommentaryService(webServiceContext(db, siteSettings));

  // A commentary the site has switched off is "not found" by name too (`/:module/...`, `/info/:module`).
  router.param('module', moduleVisibilityParam(siteSettings, 'commentaries'));

  /** Plugin `commentary:loaded` filter over one module's entries. */
  async function filtered(data: Loaded, module: string, book: number, chapter: number): Promise<Loaded> {
    if (!hooks?.hasFilters('commentary:loaded')) return data;
    const out = await hooks.applyFilters('commentary:loaded', { entries: data.entries, module, book, chapter });
    return { ...data, entries: out.entries as Entries };
  }

  router.get('/availability/:book/:chapter', (req, res) => {
    const p = bookChapter(req, res); if (!p) return;
    const verse = req.query.verse ? validateVerse(req.query.verse as string) : null;
    void serve(res, () => svc.getAvailability(p.book, p.chapter, verse ?? undefined),
      { log: 'Error checking commentary availability:', failMessage: 'Failed to check commentary availability' });
  });

  router.get('/home/:book/:chapter', (req, res) => {
    const p = bookChapter(req, res); if (!p) return;
    const verse = req.query.verse ? validateVerse(req.query.verse as string) : null;
    void serve(res, () => svc.getHomeData(p.book, p.chapter, verse ?? undefined),
      { log: 'Error getting commentary home data:', failMessage: 'Failed to get commentary home data' });
  });

  router.get('/chapter-overview/:book/:chapter', (req, res) => {
    const p = bookChapter(req, res); if (!p) return;
    void serve(res, () => svc.chapterOverviewCompact(p.book, p.chapter),
      { cache: DAY, log: 'Error getting commentary chapter overview:', failMessage: 'Failed to get commentary chapter overview' });
  });

  router.get('/:module/chapter-verses/:book/:chapter', (req, res) => {
    const name = moduleParam(req, res); if (!name) return;
    const p = bookChapter(req, res); if (!p) return;
    void serve(res, () => ({ verses: svc.chapterVerses(name, p.book, p.chapter) }),
      { log: 'Error getting chapter verses:', failMessage: 'Failed to get chapter verses' });
  });

  router.get('/info/:module', (req, res) => {
    const name = moduleParam(req, res); if (!name) return;
    void serve(res, () => svc.requireModuleInfo(name),
      { log: 'Error getting commentary info:', failMessage: 'Failed to get commentary info' });
  });

  // Per-verse fast path for the mobile detail view, before the chapter prefetch completes.
  router.get('/:module/verse/:verseId', (req, res) => {
    const name = moduleParam(req, res); if (!name) return;
    const verseId = Number(req.params.verseId);
    if (!Number.isInteger(verseId) || verseId <= 0) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid verseId'); return; }
    const t0 = performance.now();
    void serve(res, async () => {
      const data = svc.getVerseEntries(name, verseId);
      const tDone = performance.now();
      const out = await filtered(data, name, Math.floor(verseId / 1000000), Math.floor((verseId % 1000000) / 1000));
      serverTiming(req, res, t0, tDone);
      return out;
    }, { cache: DAY, log: 'Error getting commentary for verse:', failMessage: 'Failed to get commentary for verse' });
  });

  // Bulk prefetch: every active module for a chapter, optionally narrowed with `?modules=a,b,c`.
  router.get('/all/:book/:chapter', (req, res) => {
    const p = bookChapter(req, res); if (!p) return;
    const requested = typeof req.query.modules === 'string' ? req.query.modules : null;
    const wanted = requested === null ? undefined
      : requested.split(',').map(m => validateModuleName(m.trim())).filter((m): m is string => Boolean(m));
    const t0 = performance.now();
    void serve(res, async () => {
      const { modules } = svc.getAllCommentary(p.book, p.chapter, wanted);
      const tDone = performance.now();
      for (const [abbr, data] of Object.entries(modules)) modules[abbr] = await filtered(data as Loaded, abbr, p.book, p.chapter) as typeof data;
      serverTiming(req, res, t0, tDone);
      return { modules };
    }, { cache: DAY, log: 'Error getting all commentary:', failMessage: 'Failed to get all commentary' });
  });

  router.get('/:module/:book/:chapter', (req, res) => {
    const name = moduleParam(req, res); if (!name) return;
    const p = bookChapter(req, res); if (!p) return;
    void serve(res, async () => filtered(svc.getCommentary(name, p.book, p.chapter), name, p.book, p.chapter),
      { cache: DAY, log: 'Error getting commentary:', failMessage: 'Failed to get commentary' });
  });

  return router;
}

registerRoute({
  path: '/api/commentary',
  createRoutes: (deps) => createCommentaryRoutes(deps.db, deps.siteSettings, deps.extra.hooks as ServerHookRegistry),
});

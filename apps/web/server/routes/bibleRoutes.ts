import { Router } from 'express';
import type { DatabaseManager } from '../DatabaseManager.js';
import { validateBookNumber, validateChapter, validateVerseId, validateModuleName } from '../utils/validation.js';
import { sendError, ErrorCodes } from '../utils/errorResponse.js';
import { registerRoute } from './routeRegistry.js';
import type { ServerHookRegistry } from '../plugins/ServerHooks.js';
import { isModuleActive, type SiteSettings } from '../siteSettings.js';
import { moduleVisibilityParam, isNamedModuleVisible } from '../utils/moduleVisibility.js';
import { BibleService, fail } from '../apiServices.js';
import { webServiceContext } from '../services.js';
import { serve } from './serve.js';

export interface BibleRouteOptions {
  /** `ui.defaultModule` from site-config.json: the Bible a request that names none is answered in. */
  defaultModule?: string;
  /**
   * Module visibility from site-config.json. When the configured default is not
   * installed, the fallback is chosen from the Bibles visitors can actually see.
   */
  siteSettings?: SiteSettings | null;
}

export function createBibleRoutes(db: DatabaseManager, hooks?: ServerHookRegistry, options: BibleRouteOptions = {}): Router {
  const router = Router();

  // Decided per request rather than once at startup: it is cheap once the repo
  // is open, and it stays right if modules are installed or removed while the
  // server runs. Without settings every Bible counts as visible, which is what
  // a route constructed directly (as the tests do) has always assumed.
  const isVisibleBible = (abbreviation: string): boolean =>
    !options.siteSettings || isModuleActive(options.siteSettings.bibles, abbreviation);
  const defaultBible = (): string | null =>
    db.getDefaultBibleAbbreviation(options.defaultModule, isVisibleBible);

  // A Bible the site has switched off is "not found" here too, not only absent from the list.
  router.param('module', moduleVisibilityParam(options.siteSettings, 'bibles'));

  // VOTD: a user-data `verse-of-the-day.json` override first, else the bundled default (see `loadWebVotd`).
  const bible = new BibleService(webServiceContext(db, options.siteSettings));

  // Get section topics/titles for a book from the enrichments database
  router.get('/topics/:book', (req, res) => {
    const book = validateBookNumber(req.params.book);
    if (book === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid book number (1-66)'); return; }
    void serve(res, () => bible.getBookTopics(book), { log: 'Error getting book topics:', failMessage: 'Failed to get book topics' });
  });

  // Verse of the Day
  router.get('/votd', (req, res) => {
    // Only an unnamed module falls back. A caller asking for a particular one is told when it is
    // missing, not quietly handed another translation. W-005/W-006: `?module=` bypasses router.param,
    // so validate it and apply the same visibility rule here (task 0244).
    const requested = typeof req.query.module === 'string' ? req.query.module : '';
    if (requested) {
      if (!validateModuleName(requested)) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid module name'); return; }
      if (!isNamedModuleVisible(options.siteSettings, 'bibles', requested)) {
        sendError(res, 404, ErrorCodes.MODULE_NOT_FOUND, `Module not found: ${requested}`);
        return;
      }
    }
    void serve(res, () => {
      const moduleAbbr = requested || defaultBible();
      if (!moduleAbbr) fail('module_not_found', 'No Bible module is installed');
      return bible.getVerseOfTheDay(moduleAbbr);
    }, { log: 'Error getting verse of the day:', failMessage: 'Failed to get verse of the day' });
  });

  // Batch verse texts - several verses in one request (text fields only, no interlinear).
  router.post('/:module/verses', (req, res): void => {
    const moduleName = validateModuleName(req.params.module);
    if (!moduleName) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid module name'); return; }

    const { verseIds } = req.body as { verseIds?: unknown };
    if (!Array.isArray(verseIds) || verseIds.length === 0) {
      sendError(res, 400, ErrorCodes.INVALID_PARAM, 'verseIds must be a non-empty array'); return;
    }
    if (verseIds.length > 500) {
      sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Maximum 500 verse IDs per request'); return;
    }
    const ids: number[] = [];
    for (const id of verseIds) {
      const validated = validateVerseId(String(id));
      if (validated === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, `Invalid verse ID: ${id}`); return; }
      ids.push(validated);
    }
    void serve(res, () => bible.getVerseTexts(moduleName, ids), { log: 'Error getting batch verses:', failMessage: 'Failed to get verses' });
  });

  // Verse route must come before chapter route to avoid /:module/verse/:verseId
  // being matched as /:module/:book/:chapter
  router.get('/:module/verse/:verseId', (req, res): void => {
    const moduleName = validateModuleName(req.params.module);
    if (!moduleName) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid module name'); return; }
    const verseId = validateVerseId(req.params.verseId);
    if (verseId === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid verse ID'); return; }
    void serve(res, () => bible.getVerse(moduleName, verseId), {
      cache: 'public, max-age=604800', // 7 days
      log: 'Error getting verse:',
      failMessage: 'Failed to get verse',
    });
  });

  router.get('/:module/:book/:chapter', async (req, res): Promise<void> => {
    const moduleName = validateModuleName(req.params.module);
    if (!moduleName) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid module name'); return; }
    const book = validateBookNumber(req.params.book);
    if (book === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid book number (1-66)'); return; }
    const chapter = validateChapter(req.params.chapter);
    if (chapter === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid chapter number'); return; }

    let served = false;
    await serve(res, async () => {
      const response = bible.getChapter(moduleName, book, chapter);
      // Apply plugin filter hooks (verse:loaded) if any are registered
      if (hooks?.hasFilters('verse:loaded')) {
        const filtered = await hooks.applyFilters('verse:loaded', { verses: response.verses, module: moduleName, book, chapter });
        response.verses = filtered.verses as typeof response.verses;
        // A filter may have emptied (or refilled) the chapter: the coverage hint follows the final list.
        if (response.verses.length === 0) response.coveredBooks ??= bible.getCoveredBooks(moduleName);
        else delete response.coveredBooks;
      }
      served = true;
      return response;
    }, {
      // Bible text is immutable: cache aggressively in the browser's HTTP disk cache. This overrides the
      // blanket no-cache on /api/*. An hour (not five minutes) so paging back through a chapter does not
      // re-fetch it; stale-while-revalidate lets the service worker serve repeat visits instantly.
      cache: 'public, max-age=3600, stale-while-revalidate=604800',
      log: 'Error getting chapter:',
      failMessage: 'Failed to get chapter',
    });
    // Fire action hook (non-blocking), only for a chapter that was served
    if (served) hooks?.fireActions('chapter:viewed', { module: moduleName, book, chapter });
  });

  return router;
}

registerRoute({
  path: '/api/bible',
  createRoutes: (deps) => createBibleRoutes(deps.db, deps.extra.hooks as ServerHookRegistry, {
    defaultModule: deps.extra.defaultModule as string | undefined,
    siteSettings: deps.siteSettings,
  }),
});

import { Router } from 'express';
import type { DatabaseManager } from '../DatabaseManager.js';
import { validateModuleName, validateBookNumber, validateChapter } from '../utils/validation.js';
import { sendError, ErrorCodes } from '../utils/errorResponse.js';
import { registerRoute } from './routeRegistry.js';
import type { SiteSettings } from '../siteSettings.js';
import { isNamedModuleVisible } from '../utils/moduleVisibility.js';
import { logger } from '../utils/logger.js';
import { InterlinearReadService } from '../apiServices.js';
import { webServiceContext } from '../services.js';
import { serve } from './serve.js';

const EMPTY = { words: [], strongsEntries: {} };

export function createInterlinearRoutes(db: DatabaseManager, siteSettings: SiteSettings | null = null): Router {
  const router = Router();
  const interlinear = new InterlinearReadService(webServiceContext(db, siteSettings));

  router.get('/:book/:chapter', (req, res): void => {
    const book = validateBookNumber(req.params.book);
    if (book === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid book number (1-66)'); return; }
    const chapter = validateChapter(req.params.chapter);
    if (chapter === null) { sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid chapter number'); return; }

    void serve(res, () => {
      // With no module named, a Strong's-tagged Bible: KJV when installed, otherwise whichever tagged
      // Bible is. A Bible the site has switched off is treated as unknown when named; the default is the
      // server's own choice of tagged Bible and is not filtered.
      const rawNamed = typeof req.query.module === 'string' && req.query.module ? req.query.module : null;
      // W-013: a malformed name is never looked up nor echoed (it can be ~16 KB with newlines).
      const named = rawNamed !== null ? validateModuleName(rawNamed) : null;
      const malformed = rawNamed !== null && named === null;
      const moduleName = malformed ? null : (named ?? db.getDefaultInterlinearBibleAbbreviation('KJV'));
      const hidden = named !== null && !isNamedModuleVisible(siteSettings, 'bibles', named);
      const repo = moduleName && !hidden ? db.getBibleRepo(moduleName) : null;

      // An unresolvable module answers with no words rather than another module's. Logged because an
      // empty response is otherwise indistinguishable from "this translation has no interlinear data".
      if (!repo || !moduleName) {
        logger.warn(malformed
          ? 'Interlinear requested with a malformed module name; returning no words'
          : moduleName
          ? `Interlinear requested for unknown Bible module "${moduleName}"; returning no words`
          : 'Interlinear requested with no module named and no Strong\'s-tagged Bible installed; returning no words');
        return EMPTY;
      }
      return interlinear.getInterlinear(book, chapter, moduleName);
    }, { log: 'Error getting interlinear data:', failMessage: 'Failed to get interlinear data' });
  });

  return router;
}

registerRoute({
  path: '/api/interlinear',
  createRoutes: (deps) => createInterlinearRoutes(deps.db, deps.siteSettings),
});

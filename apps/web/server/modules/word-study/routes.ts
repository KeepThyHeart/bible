import { Router } from 'express';
import { createRequire } from 'module';
import type { IBibleRepository, WordStudyService as WordStudyServiceT } from '@bible/core';
import type { WordStudyFacade as WordStudyFacadeT } from '@bible/core/Services/Api/wordstudy/WordStudyFacade';
import type * as ServiceErrorNS from '@bible/core/Services/Api/ServiceError';
import type * as WordStudyValidate from '@bible/core/Services/Api/wordstudy/validate';
import type { DatabaseManager } from '../../DatabaseManager.js';
import { WordStudyService } from '../../core.js';
import { validateSearchQuery } from '../../utils/validation.js';
import { serve } from '../../routes/serve.js';
import { getSettingsKey, isModuleActive, type SiteSettings } from '../../siteSettings.js';
import { registerRoute } from '../../routes/routeRegistry.js';

// TODO(coordinator): once core.ts re-exports the wordstudy files, import them from '../../core.js'.
const wsRequire = createRequire(import.meta.url);
const { WordStudyFacade } = wsRequire('@bible/core/Services/Api/wordstudy/WordStudyFacade') as {
  WordStudyFacade: typeof WordStudyFacadeT;
};
const { ServiceError } = wsRequire('@bible/core/Services/Api/ServiceError') as typeof ServiceErrorNS;
const {
  parseSubject: coreParseSubject,
  parseOverviewOptions,
  parseOccurrenceQuery,
  WEB_WORD_STUDY_LIMITS,
} = wsRequire('@bible/core/Services/Api/wordstudy/validate') as typeof WordStudyValidate;

export const MAX_TERMS = WEB_WORD_STUDY_LIMITS.maxTerms;
export const MAX_TERM_LENGTH = WEB_WORD_STUDY_LIMITS.maxTermLength;
export const MAX_OCCURRENCE_LIMIT = WEB_WORD_STUDY_LIMITS.maxOccurrenceLimit;

/** Strictly validate a request's `subject` (see core `wordstudy/validate`). */
export const parseSubject = coreParseSubject;

export function createWordStudyRoutes(db: DatabaseManager, siteSettings: SiteSettings | null = null): Router {
  const router = Router();
  let service: WordStudyServiceT | null = null;

  /** Installed, site-active Bible modules the server actually serves (full repos). */
  const servedBibles = (): Map<string, IBibleRepository> => {
    const out = new Map<string, IBibleRepository>();
    // Fail-safe like /api/modules: no settings means no modules visible.
    if (!siteSettings) return out;
    const key = getSettingsKey('bible');
    for (const m of db.getModuleMetadataRepo().getByType('bible')) {
      const abbr = m.abbreviation || m.getAbbreviation();
      if (!abbr || (key && !isModuleActive(siteSettings[key], abbr))) continue;
      const repo = db.getBibleRepo(abbr);
      if (repo) out.set(abbr, repo);
    }
    return out;
  };

  let facade: WordStudyFacadeT | null = null;
  const getFacade = (): WordStudyFacadeT => {
    if (!facade) {
      const service: WordStudyServiceT = new WordStudyService({
        bibles: servedBibles,
        greek: db.getDictionaryRepo('strongsgreek'),
        hebrew: db.getDictionaryRepo('strongshebrew'),
        family: db.getWordFamilyService(),
      });
      // Module gating happens during query parsing (it must precede the other field checks).
      facade = new WordStudyFacade(service, servedBibles, { checkModule: false });
    }
    return facade;
  };

  router.get('/resolve', (req, res): void => {
    void serve(res, () => {
      const q = validateSearchQuery(req.query.q);
      if (!q) throw new ServiceError('invalid_input', 'Query parameter q is required');
      return getFacade().resolve(q);
    }, { log: 'Word study resolve failed:', failMessage: 'Failed to resolve word' });
  });

  router.post('/overview', (req, res): void => {
    void serve(res, () => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const subject = parseSubject(body.subject);
      const options = parseOverviewOptions(body.options);
      return getFacade().getOverview(subject, options);
    }, { log: 'Word study overview failed:', failMessage: 'Failed to build word study' });
  });

  router.post('/occurrences', (req, res): void => {
    void serve(res, () => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const subject = parseSubject(body.subject);
      const query = parseOccurrenceQuery(body.query, WEB_WORD_STUDY_LIMITS, m => servedBibles().has(m));
      return getFacade().getOccurrences(subject, query);
    }, { log: 'Word study occurrences failed:', failMessage: 'Failed to list occurrences' });
  });

  return router;
}

registerRoute({
  path: '/api/word-study',
  createRoutes: (deps) => createWordStudyRoutes(deps.db, deps.siteSettings),
});

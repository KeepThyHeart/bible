/**
 * Word study reads shared by the web routes, the desktop IPC module and the phone worker.
 *
 * The facade wraps a `WordStudyService` and adds the one rule hosts differ on: whether an
 * occurrences query for a module that is not served is an error (web, phone: `not_found`) or an
 * empty page (desktop: the service's own answer). Validation lives in `./validate`.
 */
import type { ServiceContext } from '../ServiceContext';
import { fail } from '../ServiceError';
import type { SyncOf } from '../types';
import { WordStudyService } from '../../WordStudyService';
import { WordFamilyService } from '../../WordFamilyService';
import type { IBibleRepository } from '../../../Data/Repositories/IBibleRepository';
import type {
  IWordStudyProvider,
  WordKeyCandidate,
  WordOccurrencePage,
  WordOccurrenceQuery,
  WordStudyOptions,
  WordStudyOverview,
  WordStudySubject,
} from '../../../WordStudy/types';

/** The three service calls the facade needs (a `WordStudyService`, or a test double). */
export interface WordStudyServiceLike {
  resolve(query: string): WordKeyCandidate[];
  getOverview(subject: WordStudySubject, options?: WordStudyOptions): WordStudyOverview;
  getOccurrences(subject: WordStudySubject, query: WordOccurrenceQuery): WordOccurrencePage;
}

export interface WordStudyFacadeOptions {
  /** Default true: an occurrences query for a module not in `bibles()` throws `not_found`. Desktop passes false. */
  checkModule?: boolean;
}

export class WordStudyFacade implements SyncOf<IWordStudyProvider> {
  private readonly checkModule: boolean;

  constructor(
    private readonly service: WordStudyServiceLike,
    /** The Bible repositories this host serves (web: site-visible ones). */
    private readonly bibles: () => Map<string, IBibleRepository>,
    options: WordStudyFacadeOptions = {},
  ) {
    this.checkModule = options.checkModule ?? true;
  }

  /** Builds the service from a host context: served Bibles plus the Strong's dictionaries. */
  static fromContext(ctx: ServiceContext, options?: WordStudyFacadeOptions): WordStudyFacade {
    const bibles = (): Map<string, IBibleRepository> => {
      const out = new Map<string, IBibleRepository>();
      for (const m of ctx.modules.list('bible')) {
        const abbr = m.abbreviation || m.getAbbreviation();
        if (!abbr || !(ctx.visibility?.isVisible('bible', abbr) ?? true)) continue;
        const repo = ctx.modules.repo('bible', abbr);
        if (repo) out.set(abbr, repo);
      }
      return out;
    };
    const greek = ctx.modules.dictionary('strongsgreek');
    const hebrew = ctx.modules.dictionary('strongshebrew');
    const family = greek || hebrew ? new WordFamilyService(greek, hebrew) : null;
    return new WordStudyFacade(new WordStudyService({ bibles, greek, hebrew, family }), bibles, options);
  }

  resolve(query: string): WordKeyCandidate[] {
    return this.service.resolve(query);
  }

  getOverview(subject: WordStudySubject, options?: WordStudyOptions): WordStudyOverview {
    return this.service.getOverview(subject, options ?? {});
  }

  getOccurrences(subject: WordStudySubject, query: WordOccurrenceQuery): WordOccurrencePage {
    if (this.checkModule && !this.bibles().has(query.module)) fail('not_found', `Module not available: ${query.module}`);
    return this.service.getOccurrences(subject, query);
  }
}

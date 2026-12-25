/**
 * Quiz question and catalog reads shared by the web routes, the desktop IPC module and the phone worker.
 *
 * Merges every installed quiz module: the first module wins a duplicate question key. Hosts differ on
 * two points, both options: with no quiz module installed web and phone answer `not_found` while desktop
 * answers an empty catalog / no questions; and web caps a result at 2000 questions while desktop does not.
 * The service does not cache: hosts cache the catalog themselves (web forever, desktop until the module set changes).
 */
import { fail } from '../ServiceError';
import type { SyncOf } from '../types';
import type { IQuizCatalogSource } from '../../../Quiz/ports';
import { mergeCatalogs } from '../../../Quiz/scope';
import type { QuizCatalog, QuizFilter, QuizPassage, QuizQuestion } from '../../../Quiz/types';
import type { IQuizRepository } from '../../../Data/Repositories/IQuizRepository';

export const WEB_MAX_QUIZ_QUESTIONS = 2000;

export interface QuizContentOptions {
  /** Cap on questions returned. Default {@link WEB_MAX_QUIZ_QUESTIONS}; desktop passes Infinity. */
  maxQuestions?: number;
  /** Default false: no installed quiz module throws `not_found`. Desktop passes true (empty answers). */
  emptyOk?: boolean;
}

export class QuizContentService implements SyncOf<IQuizCatalogSource> {
  private readonly maxQuestions: number;
  private readonly emptyOk: boolean;

  /** `repos` is called on every request, so installs and removals show up. */
  constructor(
    private readonly repos: () => IQuizRepository[],
    options: QuizContentOptions = {},
  ) {
    this.maxQuestions = options.maxQuestions ?? WEB_MAX_QUIZ_QUESTIONS;
    this.emptyOk = options.emptyOk ?? false;
  }

  getCatalog(): QuizCatalog {
    const repos = this.repos();
    if (repos.length === 0) {
      if (this.emptyOk) return { modules: [], coverage: [] };
      fail('not_found', 'No quiz module installed');
    }
    return mergeCatalogs(repos.map(r => ({ modules: [r.getInfo()], coverage: r.getCoverage() })));
  }

  getQuestions(passages: QuizPassage[], filter?: QuizFilter): QuizQuestion[] {
    const repos = this.repos();
    if (repos.length === 0 && !this.emptyOk) fail('not_found', 'No quiz module installed');
    const seen = new Set<string>();
    const questions: QuizQuestion[] = [];
    for (const repo of repos) {
      if (questions.length >= this.maxQuestions) break;
      for (const q of repo.getQuestions(passages, filter)) {
        if (seen.has(q.key)) continue; // the first module wins a duplicate key
        seen.add(q.key);
        questions.push(q);
        if (questions.length >= this.maxQuestions) break;
      }
    }
    return questions;
  }
}

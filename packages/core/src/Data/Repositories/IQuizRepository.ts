import type { PackDef } from '../../Quiz/Practice/types';
import type { QuizChapterCoverage, QuizFilter, QuizModuleInfo, QuizPassage, QuizQuestion } from '../../Quiz/types';

/** Read access to one quiz module (`quiz_*.db`). */
export interface IQuizRepository {
  /** module_info plus the module's data sources (attribution). */
  getInfo(): QuizModuleInfo;
  /** Questions per chapter, by each question's primary passage. */
  getCoverage(): QuizChapterCoverage[];
  /** Every question with a passage overlapping any of `passages`, in text order. */
  getQuestions(passages: QuizPassage[], filter?: QuizFilter): QuizQuestion[];
  /** The questions with these keys (unknown keys are skipped). */
  getQuestionsByKeys(keys: string[]): QuizQuestion[];
  /**
   * Practice packs carried by this module (schema 0.2.0 `practice_*` tables), with shown strings in `lang`
   * (falling back to 'en', then to the keys). [] when the module has none. Optional for older implementers.
   */
  getPracticePacks?(lang: string): PackDef[];
}

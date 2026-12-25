/**
 * The Quiz module's main-process API, shared by `./index.ts` (implements it through
 * `ipc.handle`) and the renderer's `createModuleClient<QuizApi>('quiz')`.
 */
import type { QuizPractice } from '@bible/core/browser';
import type {
  QuizAttempt,
  QuizCatalog,
  QuizFilter,
  QuizItemStat,
  QuizPassage,
  QuizQuestion,
  QuizSessionSummary,
} from '@bible/core/browser';

export interface QuizApi {
  getCatalog(): QuizCatalog;
  getQuestions(passages: QuizPassage[], filter?: QuizFilter): QuizQuestion[];
  getStats(keys: string[]): Record<string, QuizItemStat>;
  recordAttempt(attempt: QuizAttempt): void;
  recordSession(summary: QuizSessionSummary): void;
  listSessions(limit?: number): QuizSessionSummary[];
  /** Practice records (owner `app:practice`) of one collection: 'pack' | 'section' | 'bucket'. */
  practiceList(collection: string): Array<{ key: string; value: unknown }>;
  /** Practice packs of every installed quiz module, strings in `lang` (falls back to English). */
  practicePacks(lang: string): QuizPractice.PackDef[];
  practicePut(rows: Array<{ collection: string; key: string; value: unknown }>): void;
}

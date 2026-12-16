/**
 * Main-process half of the Quiz feature module (tasks 0074, 0125).
 *
 * Questions: every installed quiz module (module_type 'quiz', `quiz_*.db`) is
 * opened read-only and queried; a catalog merges them. Progress: per-question
 * stats and finished-quiz summaries are `user_data_item` rows (owner
 * `app:quiz`) in the shared user database, via core's
 * `UserDataQuizProgressStore`.
 *
 * Channels are `module:quiz:<method>` (see `FeatureMainModule`); replies use
 * the `Result<T>` envelope. The renderer side is `src/ui/modules/quiz/quizAPI.ts`.
 */
import log from 'electron-log';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';
import {
  SqliteModuleRepositoryFactory,
  UserDataQuizProgressStore,
  UserDataRepository,
  nodeCodecRegistry,
  wrapSqlConnection,
} from '@bible/core';
import type { ICodecRegistry, IModuleRepositoryFactory, IQuizRepository } from '@bible/core';
import type {
  QuizAttempt,
  QuizCatalog,
  QuizFilter,
  QuizItemStat,
  QuizPassage,
  QuizQuestion,
  QuizSessionSummary,
} from '@bible/core/browser';
// TODO(coordinator): import from '@bible/core' once the Services/Api barrel lines for wordstudy/quiz land.
import { QuizContentService } from '@bible/core/Services/Api/quiz/QuizContentService';
import { getDataPath, getUserModulesPath, resolveModulePath } from '../../utils/appPaths';
import { IpcKnownError } from '../../ipc/result';
import type { FeatureMainModule, ModuleIpc } from '../FeatureMainModule';
import { getModuleDatabaseRegistry } from '../../services/ModuleDatabaseRegistry';
import { listInstalledModules } from '../../services/installedModules';
import { getSharedUserDb } from '../../services/sharedUserDb';
import { initializeUserSchema } from '../../schema/userSchema';

const repositoryFactory: IModuleRepositoryFactory = new SqliteModuleRepositoryFactory();
const codecs: ICodecRegistry = nodeCodecRegistry();

const QUIZ_FILE = /^quiz.*\.db$/i;
const MAX_PASSAGES = 50;
const MAX_KEYS = 2000;
const MAX_SESSIONS_LIMIT = 200;
const MAX_STRING = 200;

const isDateString = (v: unknown): v is string => typeof v === 'string' && v.length <= 64 && !Number.isNaN(Date.parse(v));
const isShortString = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_STRING;

interface OpenQuiz {
  path: string;
  repo: IQuizRepository;
}

/**
 * Opened modules and the merged catalog, valid for one candidate path list
 * (`openedFor`). Each `quiz:getCatalog` call re-probes the paths; when the
 * list changed (a module installed or removed) the modules are reopened and the
 * catalog dropped. Empty results are not cached.
 */
let openModules: OpenQuiz[] | null = null;
let cachedCatalog: QuizCatalog | null = null;
let openedFor: string | null = null;

function quizFilesIn(dir: string): string[] {
  try {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => QUIZ_FILE.test(name))
      .sort()
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

/**
 * Candidate database paths: modules registered in `main.db` with type 'quiz',
 * then any `quiz*.db` file in the user modules and bundled data directories.
 */
export function findQuizModulePaths(): string[] {
  const paths: string[] = [];
  try {
    for (const module of listInstalledModules('quiz')) {
      paths.push(resolveModulePath(module.databasePath));
    }
  } catch (error) {
    log.debug('[quiz] module registry lookup failed, probing files:', error);
  }
  paths.push(...quizFilesIn(getUserModulesPath()), ...quizFilesIn(getDataPath()));
  return [...new Set(paths)];
}

/** Every readable quiz module. Files that are not quiz modules are skipped. */
function loadModules(refresh = false): OpenQuiz[] {
  const candidates = findQuizModulePaths();
  const signature = candidates.join('\n');
  if (openModules && (!refresh || signature === openedFor)) return openModules;
  if (openModules) {
    // The set of files changed: drop what we hold (handles are shared via the registry, so close ours by path).
    const stillThere = new Set(candidates);
    for (const m of openModules) if (!stillThere.has(m.path)) getModuleDatabaseRegistry().close(m.path);
    openModules = null;
    cachedCatalog = null;
  }
  const found: OpenQuiz[] = [];
  const seenUuids = new Set<string>();
  for (const dbPath of candidates) {
    const db = getModuleDatabaseRegistry().openByPath(dbPath, { readonly: true });
    if (!db) continue;
    const repo = repositoryFactory.create(wrapSqlConnection(db), 'quiz', codecs) as IQuizRepository | null;
    if (!repo) continue;
    try {
      const info = repo.getInfo();
      if (info.uuid && seenUuids.has(info.uuid)) continue;
      seenUuids.add(info.uuid);
      repo.getCoverage(); // throws when the quiz tables are missing
      found.push({ path: dbPath, repo });
      log.info('Quiz module loaded:', dbPath);
    } catch (error) {
      log.warn(`[quiz] ${dbPath} is not a readable quiz module:`, error);
    }
  }
  if (found.length > 0) {
    openModules = found;
    openedFor = signature;
  }
  return found;
}

/** Desktop: no question cap, and no installed module answers empty instead of an error. */
const content = new QuizContentService(() => loadModules().map((m) => m.repo), { maxQuestions: Infinity, emptyOk: true });

function getCatalog(): QuizCatalog {
  const modules = loadModules(true);
  if (modules.length === 0) return { modules: [], coverage: [] };
  if (cachedCatalog) return cachedCatalog;
  cachedCatalog = content.getCatalog();
  return cachedCatalog;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function parsePassages(raw: unknown): QuizPassage[] {
  if (!Array.isArray(raw) || raw.length > MAX_PASSAGES) {
    throw new IpcKnownError('invalid_input', `passages must be an array of at most ${MAX_PASSAGES} ranges.`);
  }
  return raw.map((p) => {
    const r = p as Partial<QuizPassage> | null;
    if (!r || typeof r !== 'object' || !isFiniteNumber(r.start) || !isFiniteNumber(r.end)) {
      throw new IpcKnownError('invalid_input', 'Each passage needs numeric start and end.');
    }
    return { start: r.start, end: r.end };
  });
}

function parseFilter(raw: unknown): QuizFilter | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new IpcKnownError('invalid_input', 'filter must be an object.');
  const f = raw as Record<string, unknown>;
  const out: QuizFilter = {};
  for (const field of ['kinds', 'modes', 'moduleUuids'] as const) {
    const v = f[field];
    if (v === undefined) continue;
    if (!Array.isArray(v) || v.length > 100 || v.some((x) => typeof x !== 'string')) {
      throw new IpcKnownError('invalid_input', `filter.${field} must be an array of strings.`);
    }
    out[field] = v as string[];
  }
  return out;
}

function parseKeys(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length > MAX_KEYS || raw.some((k) => typeof k !== 'string' || !isShortString(k))) {
    throw new IpcKnownError('invalid_input', `keys must be an array of at most ${MAX_KEYS} non-empty strings.`);
  }
  return raw as string[];
}

const RESULTS = new Set(['correct', 'partly', 'incorrect', 'ungraded', 'skipped']);

function parseAttempt(raw: unknown): QuizAttempt {
  const a = raw as Partial<QuizAttempt> | null;
  if (!a || typeof a !== 'object' || !isShortString(a.key)
      || typeof a.result !== 'string' || !RESULTS.has(a.result) || !isDateString(a.at)
      || (a.quizId !== undefined && !isShortString(a.quizId))) {
    throw new IpcKnownError('invalid_input', 'Invalid quiz attempt.');
  }
  return { key: a.key, result: a.result, at: a.at, ...(a.quizId !== undefined ? { quizId: a.quizId } : {}) };
}

function parseSession(raw: unknown): QuizSessionSummary {
  const s = raw as Partial<QuizSessionSummary> | null;
  if (!s || typeof s !== 'object' || !isShortString(s.id)
      || !isDateString(s.date) || !isFiniteNumber(s.total) || !isFiniteNumber(s.graded)
      || !isFiniteNumber(s.correct) || !isFiniteNumber(s.partly) || !isFiniteNumber(s.score)
      || !Array.isArray(s.missedKeys) || s.missedKeys.length > MAX_KEYS || s.missedKeys.some((k) => !isShortString(k))
      || (s.label !== undefined && (typeof s.label !== 'string' || s.label.length > MAX_STRING))) {
    throw new IpcKnownError('invalid_input', 'Invalid quiz session summary.');
  }
  return {
    id: s.id,
    date: s.date,
    ...(s.label !== undefined ? { label: s.label } : {}),
    passages: parsePassages(s.passages),
    total: s.total,
    graded: s.graded,
    correct: s.correct,
    partly: s.partly,
    score: s.score,
    missedKeys: s.missedKeys as string[],
  };
}

let storeInit: Promise<UserDataQuizProgressStore> | null = null;

/** The progress store over the shared user DB, opened once (a failed open is retried). */
async function getProgressStore(): Promise<UserDataQuizProgressStore> {
  if (!storeInit) {
    storeInit = (async () => {
      const db = await getSharedUserDb();
      initializeUserSchema(db);
      return new UserDataQuizProgressStore(new UserDataRepository(db));
    })().catch((err: unknown) => {
      storeInit = null;
      throw err;
    });
  }
  return storeInit;
}

function registerQuizIpc(ipc: ModuleIpc): void {
  ipc.handle('getCatalog', () => getCatalog());

  ipc.handle('getQuestions', (rawPassages: unknown, rawFilter?: unknown): QuizQuestion[] => {
    const passages = parsePassages(rawPassages);
    const filter = parseFilter(rawFilter);
    loadModules(true); // re-probe so an install or removal shows up
    return content.getQuestions(passages, filter);
  });

  ipc.handle('getStats', async (rawKeys: unknown): Promise<Record<string, QuizItemStat>> => {
    const keys = parseKeys(rawKeys);
    const stats = await (await getProgressStore()).getStats(keys);
    return Object.fromEntries(stats);
  });

  ipc.handle('recordAttempt', async (raw: unknown): Promise<void> => {
    const attempt = parseAttempt(raw);
    await (await getProgressStore()).recordAttempt(attempt);
  });

  ipc.handle('recordSession', async (raw: unknown): Promise<void> => {
    const summary = parseSession(raw);
    await (await getProgressStore()).recordSession(summary);
  });

  ipc.handle('listSessions', async (rawLimit?: unknown): Promise<QuizSessionSummary[]> => {
    if (rawLimit !== undefined && rawLimit !== null
        && (!Number.isInteger(rawLimit) || (rawLimit as number) < 1 || (rawLimit as number) > MAX_SESSIONS_LIMIT)) {
      throw new IpcKnownError('invalid_input', `limit must be an integer from 1 to ${MAX_SESSIONS_LIMIT}.`);
    }
    return (await getProgressStore()).listSessions((rawLimit as number | undefined) ?? undefined);
  });
}

function closeQuizDbs(): void {
  // Handles are owned by ModuleDatabaseRegistry (closed on `will-quit`);
  // drop only our cached copies.
  for (const m of openModules ?? []) getModuleDatabaseRegistry().close(m.path);
  openModules = null;
  cachedCatalog = null;
  openedFor = null;
  storeInit = null;
}

const quizMainModule: FeatureMainModule = {
  id: 'quiz',
  registerIpc(ipc) {
    registerQuizIpc(ipc);
  },
  close: closeQuizDbs,
};

export default quizMainModule;

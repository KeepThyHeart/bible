/**
 * Golden snapshots, groups G7 and G8: the feature modules' IPC channels, `module:<id>:<method>`.
 * G7 word study (`module:word-study:*`) and quiz (`module:quiz:*`); G8 timeline (`module:timeline:*`) and
 * cross-reference graph (`module:xref-graph:*`). Their persistence (saved word groups, quiz progress) runs
 * against an in-memory user database built from the real user schema.
 */
import { describe, beforeAll, afterAll, vi } from 'vitest';

vi.mock('electron', async () => (await import('./harness')).electronMock());
vi.mock('electron-log', async () => (await import('./harness')).logMock());
vi.mock('electron-log/main', async () => (await import('./harness')).logMock());
vi.mock('../../../utils/appPaths', async (orig) => ({ ...(await orig<object>()), ...(await import('./harness')).appPathsOverrides() }));
vi.mock('../../../services/sharedUserDb', async () => {
  const { SqliteProvider } = await import('../../../providers/SqliteProvider');
  let db: InstanceType<typeof SqliteProvider> | null = null;
  return { getSharedUserDb: async () => (db ??= new SqliteProvider(':memory:')) };
});

import { buildFixtures, call, cases, cleanupRoot, fakeIpcMain, goldenStore, nativeSqliteAvailable, verseId } from './harness';
import { createModuleIpc } from '../../../modules/moduleIpc';
import type { FeatureMainModule, MainModuleDeps } from '../../../modules/FeatureMainModule';

const golden = goldenStore(__filename);
const { t, snap } = cases(golden);

const deps: MainModuleDeps = { userDataPath: '/unused', getWindows: () => [], log: { info() {}, warn() {}, error() {} } };
const modules: FeatureMainModule[] = [];
async function register(load: () => Promise<{ default: FeatureMainModule }>): Promise<void> {
  const m = (await load()).default;
  m.registerIpc(createModuleIpc(m.id, fakeIpcMain, deps), deps);
  modules.push(m);
}

describe.skipIf(!nativeSqliteAvailable)('golden: feature module channels', () => {
  beforeAll(async () => {
    buildFixtures();
    await register(() => import('../../../modules/word-study'));
    await register(() => import('../../../modules/quiz'));
    await register(() => import('../../../modules/timeline/module'));
    await register(() => import('../../../modules/xref-graph'));
  });
  afterAll(() => {
    for (const m of modules) m.close?.();
    golden.flush();
    cleanupRoot();
  });

  // ---- G7: word study ----
  t('module:word-study:resolve', async () => {
    snap(await call('module:word-study:resolve', 'love'), 'english word');
    snap(await call('module:word-study:resolve', 'G25'), 'strongs number');
    snap(await call('module:word-study:resolve', 'zzzz'), 'no match');
    snap(await call('module:word-study:resolve', ''), 'invalid');
  });
  t('module:word-study:getOverview', async () => {
    snap(await call('module:word-study:getOverview', { kind: 'strongs', strongs: 'G25' }, { module: 'KJV' }), 'strongs subject');
    snap(await call('module:word-study:getOverview', { kind: 'group', group: { id: 'g1', label: 'Love', terms: ['love', 'loved'] } }, { module: 'KJV' }), 'group subject');
    snap(await call('module:word-study:getOverview', { kind: 'strongs', strongs: 'nope' }), 'invalid strongs');
    snap(await call('module:word-study:getOverview', { kind: 'other' }), 'invalid subject kind');
  });
  t('module:word-study:getOccurrences', async () => {
    snap(await call('module:word-study:getOccurrences', { kind: 'strongs', strongs: 'G25' }, { module: 'KJV' }), 'strongs subject');
    snap(await call('module:word-study:getOccurrences', { kind: 'group', group: { id: 'g1', label: 'Love', terms: ['love'] } }, { module: 'KJV', limit: 1 }), 'group subject, limited');
    snap(await call('module:word-study:getOccurrences', { kind: 'strongs', strongs: 'G25' }, { module: 'KJV', book: 99 }), 'invalid book');
    snap(await call('module:word-study:getOccurrences', { kind: 'strongs', strongs: 'G25' }, {}), 'missing module');
  });
  t('module:word-study:saved groups (listGroups, saveGroup, deleteGroup)', async () => {
    snap(await call('module:word-study:listGroups'), 'listGroups, empty');
    snap(await call('module:word-study:saveGroup', { id: 'wg-golden', label: 'Love', terms: ['love', 'loved'], stem: true, notes: 'n' }), 'saveGroup');
    snap(await call('module:word-study:listGroups'), 'listGroups, one group');
    snap(await call('module:word-study:saveGroup', { terms: [] }), 'saveGroup, invalid');
    snap(await call('module:word-study:deleteGroup', 'wg-golden'), 'deleteGroup');
    snap(await call('module:word-study:deleteGroup', 'wg-golden'), 'deleteGroup, already gone');
    snap(await call('module:word-study:listGroups'), 'listGroups, empty again');
  });

  // ---- G7: quiz ----
  const johnRange = [{ start: verseId(43, 3, 1), end: verseId(43, 3, 36) }];
  t('module:quiz:getCatalog', async () => snap(await call('module:quiz:getCatalog')));
  t('module:quiz:getQuestions', async () => {
    snap(await call('module:quiz:getQuestions', johnRange), 'john 3');
    snap(await call('module:quiz:getQuestions', [{ start: verseId(1, 1, 1), end: verseId(66, 22, 21) }]), 'whole canon');
    snap(await call('module:quiz:getQuestions', johnRange, { kinds: ['nothing'] }), 'filter excludes all');
    snap(await call('module:quiz:getQuestions', 'bad'), 'invalid passages');
    snap(await call('module:quiz:getQuestions', johnRange, { kinds: 'bad' }), 'invalid filter');
  });
  t('module:quiz:progress (getStats, recordAttempt, recordSession, listSessions)', async () => {
    snap(await call('module:quiz:getStats', ['q-john-3-16']), 'getStats, none yet');
    snap(await call('module:quiz:recordAttempt', { key: 'q-john-3-16', result: 'correct', at: '2026-01-02T03:04:05.000Z', quizId: 'Q' }), 'recordAttempt');
    snap(await call('module:quiz:recordAttempt', { key: 'q-john-3-16', result: 'maybe', at: 'x' }), 'recordAttempt, invalid');
    snap(await call('module:quiz:getStats', ['q-john-3-16', 'q-gen-1-1']), 'getStats, after an attempt');
    snap(await call('module:quiz:listSessions'), 'listSessions, none yet');
    snap(
      await call('module:quiz:recordSession', {
        id: 's1', date: '2026-01-02T03:04:05.000Z', label: 'golden', passages: johnRange,
        total: 2, graded: 2, correct: 1, partly: 0, score: 0.5, missedKeys: ['q-gen-1-1'],
      }),
      'recordSession',
    );
    snap(await call('module:quiz:recordSession', { id: 's2' }), 'recordSession, invalid');
    snap(await call('module:quiz:listSessions'), 'listSessions, one session');
    snap(await call('module:quiz:listSessions', 1), 'listSessions, limit 1');
    snap(await call('module:quiz:listSessions', 0), 'listSessions, invalid limit');
    snap(await call('module:quiz:getStats', 'bad'), 'getStats, invalid keys');
  });

  // ---- G8: timeline ----
  t('module:timeline:getDataset', async () => snap(await call('module:timeline:getDataset')));

  // ---- G8: cross-reference graph ----
  t('module:xref-graph:getEgoGraph', async () => {
    snap(await call('module:xref-graph:getEgoGraph', verseId(43, 3, 16), { depth: 1 }), 'depth 1');
    snap(await call('module:xref-graph:getEgoGraph', verseId(43, 3, 16), { depth: 2, maxNodes: 3, minWeight: 0 }), 'depth 2, node cap');
    snap(await call('module:xref-graph:getEgoGraph', verseId(19, 23, 1), { depth: 1 }), 'verse with no links');
    snap(await call('module:xref-graph:getEgoGraph', verseId(43, 3, 16), { depth: 9 }), 'invalid depth');
    snap(await call('module:xref-graph:getEgoGraph', verseId(43, 3, 16), { depth: 1, minWeight: 2 }), 'invalid minWeight');
    snap(await call('module:xref-graph:getEgoGraph', 'x', { depth: 1 }), 'invalid anchor');
  });
  t('module:xref-graph:getNeighbours', async () => {
    snap(await call('module:xref-graph:getNeighbours', verseId(43, 3, 16)), 'default limit');
    snap(await call('module:xref-graph:getNeighbours', verseId(43, 3, 16), 1), 'limit 1');
    snap(await call('module:xref-graph:getNeighbours', verseId(19, 23, 1)), 'none');
  });
  t('module:xref-graph:getBookMatrix', async () => snap(await call('module:xref-graph:getBookMatrix')));
  t('module:xref-graph:getChapterArcs', async () => snap(await call('module:xref-graph:getChapterArcs')));
});

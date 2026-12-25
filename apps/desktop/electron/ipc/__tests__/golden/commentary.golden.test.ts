/**
 * Golden snapshots, group G2 (commentary): every `commentary:*` channel in commentaryHandlers.ts.
 */
import { describe, beforeAll, afterAll, vi } from 'vitest';

vi.mock('electron', async () => (await import('./harness')).electronMock());
vi.mock('electron-log', async () => (await import('./harness')).logMock());
vi.mock('electron-log/main', async () => (await import('./harness')).logMock());
vi.mock('../../../utils/appPaths', async (orig) => ({ ...(await orig<object>()), ...(await import('./harness')).appPathsOverrides() }));

import { buildFixtures, call, goldenStore, cases, cleanupRoot, nativeSqliteAvailable, verseId } from './harness';

const golden = goldenStore(__filename);
const { t, snap } = cases(golden);

describe.skipIf(!nativeSqliteAvailable)('golden: commentary channels', () => {
  beforeAll(async () => {
    buildFixtures();
    (await import('../../commentaryHandlers')).registerCommentaryHandlers({} as never);
  });
  afterAll(async () => {
    (await import('../../commentaryHandlers')).closeCommentaryDbs();
    golden.flush();
    cleanupRoot();
  });

  // Runs first on purpose: pins the reply before any other call has opened the module.
  t('commentary:getEntriesForVerse (first call in the file)', async () => {
    snap(await call('commentary:getEntriesForVerse', 'MHC', verseId(43, 3, 16)));
  });
  t('commentary:getAvailableCommentaries', async () => snap(await call('commentary:getAvailableCommentaries')));
  t('commentary:getCommentaryInfo', async () => {
    snap(await call('commentary:getCommentaryInfo', 'MHC'), 'installed');
    snap(await call('commentary:getCommentaryInfo', 'GONE'), 'file missing');
    snap(await call('commentary:getCommentaryInfo', 'NOPE'), 'unknown');
    snap(await call('commentary:getCommentaryInfo', ''), 'invalid');
  });
  t('commentary:getEntriesForVerse', async () => {
    snap(await call('commentary:getEntriesForVerse', 'MHC', verseId(43, 3, 16)), 'verse and covering section');
    snap(await call('commentary:getEntriesForVerse', 'MHC', verseId(43, 3, 15)), 'inside a range entry');
    snap(await call('commentary:getEntriesForVerse', 'MHC', verseId(19, 23, 1)), 'no entries');
    snap(await call('commentary:getEntriesForVerse', 'NOPE', verseId(43, 3, 16)), 'unknown module');
  });
  t('commentary:hasContentForVerse', async () => {
    snap(await call('commentary:hasContentForVerse', 'MHC', verseId(43, 3, 16)), 'yes');
    snap(await call('commentary:hasContentForVerse', 'MHC', verseId(19, 23, 1)), 'no');
    snap(await call('commentary:hasContentForVerse', 'NOPE', verseId(43, 3, 16)), 'unknown module');
  });
  t('commentary:getNextVerseWithContent', async () => {
    snap(await call('commentary:getNextVerseWithContent', 'MHC', verseId(43, 3, 16)), 'next');
    snap(await call('commentary:getNextVerseWithContent', 'MHC', verseId(66, 22, 21)), 'none after');
    snap(await call('commentary:getNextVerseWithContent', 'NOPE', verseId(43, 3, 16)), 'unknown module');
  });
  t('commentary:getPreviousVerseWithContent', async () => {
    snap(await call('commentary:getPreviousVerseWithContent', 'MHC', verseId(43, 3, 20)), 'previous');
    snap(await call('commentary:getPreviousVerseWithContent', 'MHC', verseId(1, 1, 1)), 'none before');
    snap(await call('commentary:getPreviousVerseWithContent', 'NOPE', verseId(43, 3, 20)), 'unknown module');
  });
  t('commentary:getAllEntrySummaries', async () => {
    snap(await call('commentary:getAllEntrySummaries', 'MHC'), 'installed');
    snap(await call('commentary:getAllEntrySummaries', 'NOPE'), 'unknown module');
  });
  t('commentary:search', async () => {
    snap(await call('commentary:search', 'MHC', 'loved'), 'hit');
    snap(await call('commentary:search', 'MHC', 'God', { limit: 1 }), 'limit');
    snap(await call('commentary:search', 'MHC', 'zzzz'), 'no hit');
    snap(await call('commentary:search', 'NOPE', 'loved'), 'unknown module');
  });
  t('commentary:batchRestoreSession', async () => {
    snap(await call('commentary:batchRestoreSession', { abbreviations: ['MHC', 'NOPE'], verseId: verseId(43, 3, 16) }), 'entries for the open tab');
    snap(await call('commentary:batchRestoreSession', { abbreviations: ['MHC'], verseId: verseId(43, 3, 16), browseModeByTab: { MHC: true } }), 'browse mode skips entries');
    snap(await call('commentary:batchRestoreSession', { abbreviations: [], verseId: -1 }), 'invalid verse id');
  });
});

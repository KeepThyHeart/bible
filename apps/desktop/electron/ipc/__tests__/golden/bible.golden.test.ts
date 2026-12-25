/**
 * Golden snapshots, group G1 (Bible text) and the bible-side study channels (interlinear, verse texts).
 * Channels: bible:* in bibleHandlers.ts and studyHandlers.ts. See harness.ts.
 */
import { describe, beforeAll, afterAll, vi } from 'vitest';

vi.mock('electron', async () => (await import('./harness')).electronMock());
vi.mock('electron-log', async () => (await import('./harness')).logMock());
vi.mock('electron-log/main', async () => (await import('./harness')).logMock());
vi.mock('../../../utils/appPaths', async (orig) => ({ ...(await orig<object>()), ...(await import('./harness')).appPathsOverrides() }));

import { buildFixtures, call, goldenStore, cases, cleanupRoot, nativeSqliteAvailable, verseId } from './harness';

const golden = goldenStore(__filename);
const { t, snap } = cases(golden);

const KJV = 'KJV';

describe.skipIf(!nativeSqliteAvailable)('golden: bible channels', () => {
  beforeAll(async () => {
    buildFixtures();
    const { registerBibleHandlers } = await import('../../bibleHandlers');
    await import('../../studyHandlers').then((m) => m.registerStudyHandlers({} as never));
    registerBibleHandlers({} as never);
  });
  afterAll(async () => {
    (await import('../../bibleHandlers')).closeBibleDb();
    golden.flush();
    cleanupRoot();
  });

  t('bible:getAvailableBibles', async () => snap(await call('bible:getAvailableBibles')));
  t('bible:getBookName', async () => {
    snap(await call('bible:getBookName', 43), 'john');
    snap(await call('bible:getBookName', 0), 'invalid');
  });
  t('bible:getAllBooks', async () => snap(await call('bible:getAllBooks')));
  t('bible:getVerse', async () => {
    snap(await call('bible:getVerse', KJV, verseId(43, 3, 16)), 'with paragraph start');
    snap(await call('bible:getVerse', KJV, verseId(1, 1, 3)), 'with metadata');
    snap(await call('bible:getVerse', KJV, verseId(43, 3, 99)), 'missing verse');
    snap(await call('bible:getVerse', 'NOPE', verseId(43, 3, 16)), 'missing module');
    snap(await call('bible:getVerse', KJV, 'x'), 'invalid verse id');
  });
  t('bible:getVerses', async () => {
    snap(await call('bible:getVerses', KJV, verseId(43, 3, 16), verseId(43, 3, 18)), 'range');
    snap(await call('bible:getVerses', 'NOPE', verseId(43, 3, 16), verseId(43, 3, 18)), 'missing module');
  });
  t('bible:getChapter', async () => {
    snap(await call('bible:getChapter', KJV, 1, 1), 'genesis 1 (interlinear data present)');
    snap(await call('bible:getChapter', 'ASV', 43, 3), 'asv, no interlinear');
    snap(await call('bible:getChapter', 'NOPE', 1, 1), 'missing module');
    snap(await call('bible:getChapter', KJV, 1, 0), 'invalid chapter');
  });
  t('bible:getInitialData', async () => {
    snap(await call('bible:getInitialData', 'KJV', 43, 3), 'requested');
    snap(await call('bible:getInitialData', null, 1, 1), 'default pick');
    snap(await call('bible:getInitialData', 'NOPE', 43, 3), 'requested missing falls back');
  });
  t('bible:search', async () => {
    snap(await call('bible:search', KJV, 'loved'), 'hit');
    snap(await call('bible:search', KJV, 'zzzz'), 'no hit');
    snap(await call('bible:search', 'NOPE', 'loved'), 'missing module');
  });

  // studyHandlers.ts: interlinear words and verse texts
  t('bible:getInterlinearWords', async () => {
    snap(await call('bible:getInterlinearWords', KJV, verseId(43, 3, 16)), 'verse with words');
    snap(await call('bible:getInterlinearWords', KJV, verseId(1, 1, 1)), 'verse without words');
    snap(await call('bible:getInterlinearWords', 'NOPE', verseId(43, 3, 16)), 'missing module');
  });
  t('bible:getInterlinearWordsForChapter', async () => {
    snap(await call('bible:getInterlinearWordsForChapter', KJV, 43, 3), 'chapter');
    snap(await call('bible:getInterlinearWordsForChapter', 'NOPE', 43, 3), 'missing module');
  });
  t('bible:hasInterlinearData', async () => {
    snap(await call('bible:hasInterlinearData', KJV), 'kjv');
    snap(await call('bible:hasInterlinearData', 'ASV'), 'asv');
    snap(await call('bible:hasInterlinearData', 'NOPE'), 'missing module');
  });
  t('bible:getVerseTexts', async () => {
    snap(await call('bible:getVerseTexts', KJV, [verseId(43, 3, 16), verseId(1, 1, 1), verseId(43, 3, 99)]), 'some missing');
    snap(await call('bible:getVerseTexts', 'NOPE', [verseId(43, 3, 16)]), 'missing module');
  });
});

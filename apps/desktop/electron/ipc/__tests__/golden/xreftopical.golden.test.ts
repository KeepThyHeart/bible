/**
 * Golden snapshots, group G4 (cross-references and topical index): every `xref:*` channel
 * (crossReferenceHandlers.ts) and every `topical:*` channel (topicalIndexHandlers.ts).
 */
import { describe, beforeAll, afterAll, vi } from 'vitest';

vi.mock('electron', async () => (await import('./harness')).electronMock());
vi.mock('electron-log', async () => (await import('./harness')).logMock());
vi.mock('electron-log/main', async () => (await import('./harness')).logMock());
vi.mock('../../../utils/appPaths', async (orig) => ({ ...(await orig<object>()), ...(await import('./harness')).appPathsOverrides() }));

import { buildFixtures, call, goldenStore, cases, cleanupRoot, nativeSqliteAvailable, verseId } from './harness';

const golden = goldenStore(__filename);
const { t, snap } = cases(golden);

describe.skipIf(!nativeSqliteAvailable)('golden: xref and topical channels', () => {
  beforeAll(async () => {
    buildFixtures();
    (await import('../../crossReferenceHandlers')).registerCrossReferenceHandlers({} as never);
    (await import('../../topicalIndexHandlers')).registerTopicalIndexHandlers({} as never);
  });
  afterAll(async () => {
    (await import('../../crossReferenceHandlers')).closeXrefDbs();
    (await import('../../topicalIndexHandlers')).closeTopicalDbs();
    golden.flush();
    cleanupRoot();
  });

  // ---- xref ----
  t('xref:getAvailable', async () => snap(await call('xref:getAvailable')));
  // First call in the file: pins the reply before any other call has opened the module.
  t('xref:getEntryCount (first call in the file)', async () => {
    snap(await call('xref:getEntryCount', 'TSK', verseId(43, 3, 16)));
  });
  t('xref:getGroupsForVerse', async () => {
    snap(await call('xref:getGroupsForVerse', 'TSK', verseId(43, 3, 16)), 'with entries');
    snap(await call('xref:getGroupsForVerse', 'TSK', verseId(1, 1, 2)), 'inside a group range');
    snap(await call('xref:getGroupsForVerse', 'TSK', verseId(19, 23, 1)), 'none');
    snap(await call('xref:getGroupsForVerse', 'NOPE', verseId(43, 3, 16)), 'unknown module');
  });
  t('xref:getGroupsForRange', async () => {
    snap(await call('xref:getGroupsForRange', 'TSK', verseId(1, 1, 1), verseId(43, 3, 16)), 'range');
    snap(await call('xref:getGroupsForRange', 'NOPE', verseId(1, 1, 1), verseId(1, 1, 2)), 'unknown module');
  });
  t('xref:getReverseReferencesForRange', async () => {
    snap(await call('xref:getReverseReferencesForRange', 'TSK', verseId(43, 1, 1), verseId(43, 3, 20)), 'range');
    snap(await call('xref:getReverseReferencesForRange', 'NOPE', verseId(43, 1, 1), verseId(43, 3, 20)), 'unknown module');
  });
  t('xref:getReverseReferences', async () => {
    snap(await call('xref:getReverseReferences', 'TSK', verseId(45, 5, 8)), 'cited');
    snap(await call('xref:getReverseReferences', 'TSK', verseId(19, 23, 1)), 'not cited');
    snap(await call('xref:getReverseReferences', 'NOPE', verseId(45, 5, 8)), 'unknown module');
  });
  t('xref:getEntryCount', async () => {
    snap(await call('xref:getEntryCount', 'TSK', verseId(43, 3, 16)), 'count');
    snap(await call('xref:getEntryCount', 'TSK', verseId(19, 23, 1)), 'zero');
    snap(await call('xref:getEntryCount', 'NOPE', verseId(43, 3, 16)), 'unknown module');
  });

  // ---- topical ----
  t('topical:getAvailable', async () => snap(await call('topical:getAvailable')));
  t('topical:getTopicsForVerse (first call in the file)', async () => {
    snap(await call('topical:getTopicsForVerse', verseId(43, 3, 16)));
  });
  t('topical:getTopic', async () => {
    snap(await call('topical:getTopic', 'NAVE', 2), 'child topic');
    snap(await call('topical:getTopic', 'NAVE', 1), 'root topic');
    snap(await call('topical:getTopic', 'NAVE', 99), 'missing topic');
    snap(await call('topical:getTopic', 'NOPE', 1), 'unknown module');
    snap(await call('topical:getTopic', 'NAVE', 0), 'invalid id');
  });
  t('topical:getTopicsForVerse', async () => {
    snap(await call('topical:getTopicsForVerse', verseId(43, 3, 16)), 'with ancestors');
    snap(await call('topical:getTopicsForVerse', verseId(19, 23, 1)), 'none');
  });
  t('topical:getChildren', async () => {
    snap(await call('topical:getChildren', 'NAVE', 1), 'children');
    snap(await call('topical:getChildren', 'NAVE', 4), 'leaf');
    snap(await call('topical:getChildren', 'NOPE', 1), 'unknown module');
  });
  t('topical:getParentChain', async () => {
    snap(await call('topical:getParentChain', 'NAVE', 2), 'chain');
    snap(await call('topical:getParentChain', 'NAVE', 1), 'root');
    snap(await call('topical:getParentChain', 'NOPE', 2), 'unknown module');
  });
  t('topical:getVersesForTopic', async () => {
    snap(await call('topical:getVersesForTopic', 'NAVE', 2), 'verses');
    snap(await call('topical:getVersesForTopic', 'NAVE', 2, 1, 1), 'paged');
    snap(await call('topical:getVersesForTopic', 'NAVE', 99), 'missing topic');
    snap(await call('topical:getVersesForTopic', 'NOPE', 2), 'unknown module');
  });
  t('topical:searchTopics', async () => {
    snap(await call('topical:searchTopics', 'love'), 'all sources');
    snap(await call('topical:searchTopics', 'love', ['NAVE'], 1, 0), 'one source, limited');
    snap(await call('topical:searchTopics', 'zzzz'), 'no hit');
  });
  t('topical:browseTopics', async () => {
    snap(await call('topical:browseTopics'), 'everything');
    snap(await call('topical:browseTopics', ['NAVE'], 2, 0, undefined, true), 'roots only, limited');
    snap(await call('topical:browseTopics', ['NAVE'], 10, 0, 'L'), 'filtered');
  });
  t('topical:getAlsoIn', async () => {
    snap(await call('topical:getAlsoIn', 'Love', 'OTHER'), 'name in the module');
    snap(await call('topical:getAlsoIn', 'Love', 'NAVE'), 'excluding its own module');
    snap(await call('topical:getAlsoIn', 'Nothing', 'NAVE'), 'no match');
  });
});

/**
 * Golden snapshots, group G5 (tag graph, genealogy, study cache): every `tagGraph:*` channel
 * (tagGraphHandlers.ts) and every `study:*` channel plus the user cross-reference channels
 * (studyHandlers.ts, StudyCacheService.ts).
 */
import { describe, beforeAll, afterAll, vi } from 'vitest';

vi.mock('electron', async () => (await import('./harness')).electronMock());
vi.mock('electron-log', async () => (await import('./harness')).logMock());
vi.mock('electron-log/main', async () => (await import('./harness')).logMock());
vi.mock('../../../utils/appPaths', async (orig) => ({ ...(await orig<object>()), ...(await import('./harness')).appPathsOverrides() }));

import { buildFixtures, call, cases, cleanupRoot, goldenStore, nativeSqliteAvailable, verseId } from './harness';

const golden = goldenStore(__filename);
const { t, snap } = cases(golden);

// Registry ids are assigned in MODULES order: KJV 1, ASV 2, MHC 3, GONE 4, strongsgreek 5, strongshebrew 6, WEBSTER 7, NAVE 8, TSK 9, BOOK1 10.
const MHC = 3;
const TSK = 9;

describe.skipIf(!nativeSqliteAvailable)('golden: tag graph and study channels', () => {
  beforeAll(async () => {
    buildFixtures();
    (await import('../../tagGraphHandlers')).registerTagGraphHandlers({} as never);
    (await import('../../studyHandlers')).registerStudyHandlers({} as never);
  });
  afterAll(async () => {
    (await import('../../tagGraphHandlers')).closeTagGraphDb();
    golden.flush();
    cleanupRoot();
  });

  // ---- tag graph ----
  t('tagGraph:getEntity', async () => {
    snap(await call('tagGraph:getEntity', 'abraham', 'people'), 'person');
    snap(await call('tagGraph:getEntity', 'canaan', 'places'), 'place');
    snap(await call('tagGraph:getEntity', 'covenant', 'themes'), 'theme');
    snap(await call('tagGraph:getEntity', 'nobody', 'people'), 'missing');
    snap(await call('tagGraph:getEntity', 'abraham', 'bogus'), 'invalid category');
  });
  t('tagGraph:getAssociationsForEntity', async () => {
    snap(await call('tagGraph:getAssociationsForEntity', 'abraham', 'people'), 'with associations');
    snap(await call('tagGraph:getAssociationsForEntity', 'canaan', 'places'), 'reverse side');
    snap(await call('tagGraph:getAssociationsForEntity', 'isaac', 'people'), 'none');
    snap(await call('tagGraph:getAssociationsForEntity', 'abraham', 'bogus'), 'invalid category');
  });
  t('tagGraph:getPeopleRelationships', async () => {
    snap(await call('tagGraph:getPeopleRelationships', 'isaac'), 'two parents');
    snap(await call('tagGraph:getPeopleRelationships', 'nobody'), 'none');
  });
  t('tagGraph:searchEntities', async () => {
    snap(await call('tagGraph:searchEntities', 'abra'), 'all categories');
    snap(await call('tagGraph:searchEntities', 'Abram', ['people']), 'by alias');
    snap(await call('tagGraph:searchEntities', 'a', ['places', 'themes']), 'two categories');
    snap(await call('tagGraph:searchEntities', 'zzzz'), 'no hit');
    snap(await call('tagGraph:searchEntities', 'abra', ['bogus']), 'invalid category');
  });
  t('tagGraph:getEntityAliases', async () => {
    snap(await call('tagGraph:getEntityAliases', 'abraham', 'people'), 'person');
    snap(await call('tagGraph:getEntityAliases', 'canaan', 'places'), 'place');
    snap(await call('tagGraph:getEntityAliases', 'isaac', 'people'), 'none');
  });
  t('tagGraph:getTopicLinksForEntity', async () => {
    snap(await call('tagGraph:getTopicLinksForEntity', 'abraham', 'people'), 'all modules');
    snap(await call('tagGraph:getTopicLinksForEntity', 'abraham', 'people', 'NAVE'), 'one module');
    snap(await call('tagGraph:getTopicLinksForEntity', 'abraham', 'people', 'OTHER'), 'other module');
    snap(await call('tagGraph:getTopicLinksForEntity', 'abraham', 'bogus'), 'invalid category');
  });
  t('tagGraph:getEntityForTopic', async () => {
    snap(await call('tagGraph:getEntityForTopic', 'NAVE', 2), 'linked');
    snap(await call('tagGraph:getEntityForTopic', 'NAVE', 99), 'unlinked');
    snap(await call('tagGraph:getEntityForTopic', 'NAVE', 0), 'invalid id');
  });
  t('tagGraph:getEntityByName', async () => {
    snap(await call('tagGraph:getEntityByName', 'Abraham'), 'exact');
    snap(await call('tagGraph:getEntityByName', 'abram'), 'alias');
    snap(await call('tagGraph:getEntityByName', 'Canaan'), 'place');
    snap(await call('tagGraph:getEntityByName', 'Nobody'), 'missing');
  });
  t('tagGraph:getVersesForEntity', async () => {
    snap(await call('tagGraph:getVersesForEntity', 'abraham', 'people'), 'person');
    snap(await call('tagGraph:getVersesForEntity', 'canaan', 'places'), 'place');
    snap(await call('tagGraph:getVersesForEntity', 'covenant', 'themes'), 'none');
  });
  t('tagGraph:getFacetsForEntity', async () => {
    snap(await call('tagGraph:getFacetsForEntity', 'abraham', 'people'), 'with facet');
    snap(await call('tagGraph:getFacetsForEntity', 'isaac', 'people'), 'none');
  });
  t('tagGraph:getGenealogyDataset', async () => snap(await call('tagGraph:getGenealogyDataset')));

  // ---- study: verse links ----
  t('study:getVerseLinks', async () => {
    snap(await call('study:getVerseLinks', verseId(43, 3, 16)), 'all modules');
    snap(await call('study:getVerseLinks', verseId(43, 3, 16), [MHC]), 'only the open commentary');
    snap(await call('study:getVerseLinks', verseId(19, 23, 1)), 'no links');
  });
  t('study:getBatchVerseLinks', async () => {
    snap(await call('study:getBatchVerseLinks', [verseId(43, 3, 16), verseId(1, 1, 1), verseId(19, 23, 1)]), 'three verses');
    snap(await call('study:getBatchVerseLinks', [verseId(43, 3, 16)], [TSK]), 'only the open xref module');
    snap(await call('study:getBatchVerseLinks', []), 'empty');
  });
  t('study:getCommentaryMentions', async () => {
    snap(await call('study:getCommentaryMentions', MHC, verseId(43, 3, 16)), 'fixture without verse_reference table');
    snap(await call('study:getCommentaryMentions', 999, verseId(43, 3, 16)), 'unknown module id');
  });

  // ---- study: overview (computed live, cached under userData/cache) ----
  t('study:getOverview', async () => {
    snap(await call('study:getOverview', 43, 3), 'john 3 computed');
    snap(await call('study:getOverview', 43, 3), 'john 3 again (served from the cache)');
    snap(await call('study:getOverview', 1, 1), 'genesis 1');
    snap(await call('study:getOverview', 19, 23), 'chapter without data');
  });

  // ---- study: user cross-references (user_golden.db built from the user schema) ----
  t('bible:getUserCrossReferences', async () => {
    snap(await call('bible:getUserCrossReferences', 'nobody', verseId(43, 3, 16)), 'no user database');
    snap(await call('bible:getUserCrossReferences', 'golden', verseId(43, 3, 16)), 'seeded row');
  });
  t('bible:createUserCrossReference', async () => {
    snap(await call('bible:createUserCrossReference', 'nobody', verseId(43, 3, 16), verseId(45, 5, 8), 'note'), 'no user database');
    snap(await call('bible:createUserCrossReference', 'golden', verseId(43, 3, 16), verseId(45, 5, 8), 'my note'), 'created');
    snap(await call('bible:getUserCrossReferences', 'golden', verseId(43, 3, 16)), 'read back');
  });
  t('bible:deleteUserCrossReference', async () => {
    snap(await call('bible:deleteUserCrossReference', 'nobody', 1), 'no user database');
    snap(await call('bible:deleteUserCrossReference', 'golden', 1), 'deleted');
    snap(await call('bible:deleteUserCrossReference', 'golden', 1), 'already gone');
    snap(await call('bible:getUserCrossReferences', 'golden', verseId(43, 3, 16)), 'read back');
  });
});

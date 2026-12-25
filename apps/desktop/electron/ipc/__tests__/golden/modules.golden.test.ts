/**
 * Golden snapshots, group G6 (modules): the read side of the module registry. `module:get-installed`,
 * `module:get-available`, `module:get-details`, `module:get-provenance` (moduleHandlers.ts) and the book module's
 * `book:*` channels (bookHandlers.ts, all of them). The per-type `*:getAvailable*` lists are pinned in the group tests that
 * own them (bible, commentary, dictionary, xref/topical). Install, update, catalog and keyword-index channels
 * are out of scope: they write, download or talk to the network.
 */
import { describe, beforeAll, afterAll, vi } from 'vitest';

vi.mock('electron', async () => (await import('./harness')).electronMock());
vi.mock('electron-log', async () => (await import('./harness')).logMock());
vi.mock('electron-log/main', async () => (await import('./harness')).logMock());
vi.mock('../../../utils/appPaths', async (orig) => ({ ...(await orig<object>()), ...(await import('./harness')).appPathsOverrides() }));

import { buildFixtures, call, cases, cleanupRoot, goldenStore, nativeSqliteAvailable, verseId } from './harness';

const golden = goldenStore(__filename);
const { t, snap } = cases(golden);

describe.skipIf(!nativeSqliteAvailable)('golden: module registry and book channels', () => {
  beforeAll(async () => {
    buildFixtures();
    // The module controller reaches the network gateway; keep the network off.
    (await import('../../../services/NetworkGateway')).initNetworkGateway({ get: () => ({ allowNetwork: false }) });
    (await import('../../moduleHandlers')).registerModuleHandlers({} as never);
    (await import('../../bookHandlers')).registerBookHandlers({} as never);
  });
  afterAll(async () => {
    (await import('../../bookHandlers')).closeBookDbs();
    golden.flush();
    cleanupRoot();
  });

  t('module:get-installed', async () => snap(await call('module:get-installed')));
  t('module:get-available', async () => {
    snap(await call('module:get-available'), 'no filter');
    snap(await call('module:get-available', { type: 'bible' }), 'filter by type');
  });
  t('module:get-details', async () => {
    snap(await call('module:get-details', 1), 'bible');
    snap(await call('module:get-details', 999), 'unknown id');
    snap(await call('module:get-details', 0), 'invalid id');
  });
  t('module:get-provenance', async () => {
    snap(await call('module:get-provenance', 1), 'bible');
    snap(await call('module:get-provenance', 3), 'commentary');
    snap(await call('module:get-provenance', 4), 'file missing');
    snap(await call('module:get-provenance', 999), 'unknown id');
  });

  t('book:getAvailableBooks', async () => snap(await call('book:getAvailableBooks')));
  t('book:getBookInfo', async () => {
    snap(await call('book:getBookInfo', 'BOOK1'), 'installed');
    snap(await call('book:getBookInfo', 'NOPE'), 'unknown');
  });
  t('book:getSection', async () => {
    snap(await call('book:getSection', 'BOOK1', 2), 'found');
    snap(await call('book:getSection', 'BOOK1', 99), 'missing section');
    snap(await call('book:getSection', 'NOPE', 2), 'unknown module');
  });
  t('book:getTopLevelSections', async () => {
    snap(await call('book:getTopLevelSections', 'BOOK1'), 'installed');
    snap(await call('book:getTopLevelSections', 'NOPE'), 'unknown module');
  });
  t('book:getSectionsByParent', async () => {
    snap(await call('book:getSectionsByParent', 'BOOK1', 1), 'children');
    snap(await call('book:getSectionsByParent', 'BOOK1', 3), 'none');
  });
  t('book:getAllSectionSummaries', async () => snap(await call('book:getAllSectionSummaries', 'BOOK1')));
  t('book:getNextSection', async () => {
    snap(await call('book:getNextSection', 'BOOK1', 1), 'from a parent');
    snap(await call('book:getNextSection', 'BOOK1', 3), 'last');
  });
  t('book:getPreviousSection', async () => {
    snap(await call('book:getPreviousSection', 'BOOK1', 3), 'has previous');
    snap(await call('book:getPreviousSection', 'BOOK1', 1), 'first');
  });
  t('book:getParentSection', async () => {
    snap(await call('book:getParentSection', 'BOOK1', 2), 'has parent');
    snap(await call('book:getParentSection', 'BOOK1', 1), 'top level');
  });
  t('book:searchSections', async () => {
    snap(await call('book:searchSections', 'BOOK1', 'love'), 'hit');
    snap(await call('book:searchSections', 'BOOK1', 'zzzz'), 'no hit');
    snap(await call('book:searchSections', 'BOOK1', 'chapter', 1), 'limit');
  });
  t('book:getScriptureReferences', async () => {
    snap(await call('book:getScriptureReferences', 'BOOK1', 2), 'with references');
    snap(await call('book:getScriptureReferences', 'BOOK1', 1), 'none');
  });
  t('book:getSectionsReferencingVerse', async () => {
    snap(await call('book:getSectionsReferencingVerse', 'BOOK1', verseId(43, 3, 16)), 'cited');
    snap(await call('book:getSectionsReferencingVerse', 'BOOK1', verseId(19, 23, 1)), 'not cited');
  });
});

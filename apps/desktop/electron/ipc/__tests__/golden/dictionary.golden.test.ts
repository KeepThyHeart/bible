/**
 * Golden snapshots, group G3 (dictionary, Strong's): every `dictionary:*` channel in dictionaryHandlers.ts.
 * Strong's goes through the same channels (the `strongsgreek` / `strongshebrew` modules).
 */
import { describe, beforeAll, afterAll, vi } from 'vitest';

vi.mock('electron', async () => (await import('./harness')).electronMock());
vi.mock('electron-log', async () => (await import('./harness')).logMock());
vi.mock('electron-log/main', async () => (await import('./harness')).logMock());
vi.mock('../../../utils/appPaths', async (orig) => ({ ...(await orig<object>()), ...(await import('./harness')).appPathsOverrides() }));

import { buildFixtures, call, goldenStore, cases, cleanupRoot, nativeSqliteAvailable, verseId } from './harness';

const golden = goldenStore(__filename);
const { t, snap } = cases(golden);

describe.skipIf(!nativeSqliteAvailable)('golden: dictionary channels', () => {
  beforeAll(async () => {
    buildFixtures();
    (await import('../../dictionaryHandlers')).registerDictionaryHandlers({} as never);
  });
  afterAll(async () => {
    (await import('../../dictionaryHandlers')).closeDictionaryDbs();
    golden.flush();
    cleanupRoot();
  });

  t('dictionary:getAvailableDictionaries', async () => snap(await call('dictionary:getAvailableDictionaries')));
  t('dictionary:lookUp (first call in the file)', async () => {
    snap(await call('dictionary:lookUp', 'love', 'G25'));
  });
  t('dictionary:getDictionaryInfo', async () => {
    snap(await call('dictionary:getDictionaryInfo', 'strongsgreek'), 'strongs greek');
    snap(await call('dictionary:getDictionaryInfo', 'WEBSTER'), 'webster');
    snap(await call('dictionary:getDictionaryInfo', 'strongshebrew'), 'strongs hebrew');
    snap(await call('dictionary:getDictionaryInfo', 'NOPE'), 'unknown');
  });
  t('dictionary:getEntry', async () => {
    snap(await call('dictionary:getEntry', 'strongsgreek', 1), 'found');
    snap(await call('dictionary:getEntry', 'strongsgreek', 999), 'missing entry');
    snap(await call('dictionary:getEntry', 'NOPE', 1), 'unknown module');
    snap(await call('dictionary:getEntry', 'strongsgreek', 0), 'invalid id');
  });
  t('dictionary:getEntryByKey', async () => {
    snap(await call('dictionary:getEntryByKey', 'strongsgreek', '00025'), 'strongs key');
    snap(await call('dictionary:getEntryByKey', 'WEBSTER', 'love'), 'word key');
    snap(await call('dictionary:getEntryByKey', 'strongsgreek', '09999'), 'missing key');
    snap(await call('dictionary:getEntryByKey', 'NOPE', 'love'), 'unknown module');
  });
  t('dictionary:searchEntries', async () => {
    snap(await call('dictionary:searchEntries', 'WEBSTER', 'lov'), 'prefix');
    snap(await call("dictionary:searchEntries", "strongsgreek", "love", 1), 'limit');
    snap(await call('dictionary:searchEntries', 'WEBSTER', 'zzzz'), 'no hit');
    snap(await call('dictionary:searchEntries', 'NOPE', 'love'), 'unknown module');
  });
  t('dictionary:lookUp', async () => {
    snap(await call('dictionary:lookUp', 'love', 'G25'), 'word and strongs');
    snap(await call('dictionary:lookUp', 'loved'), 'word only');
    snap(await call('dictionary:lookUp', 'love', undefined, 1), 'per-dictionary limit');
    snap(await call('dictionary:lookUp', 'zzzz'), 'no hit');
  });
  t('dictionary:getAllEntries', async () => {
    snap(await call('dictionary:getAllEntries', 'strongsgreek'), 'all');
    snap(await call('dictionary:getAllEntries', 'strongsgreek', 1, 1), 'paged');
    snap(await call('dictionary:getAllEntries', 'NOPE'), 'unknown module');
  });
  t('dictionary:getOccurrences', async () => {
    snap(await call('dictionary:getOccurrences', 'strongsgreek', '00025'), 'with hits');
    snap(await call('dictionary:getOccurrences', 'strongsgreek', '00026'), 'none');
    snap(await call('dictionary:getOccurrences', 'NOPE', 'G25'), 'unknown module');
  });
  t('dictionary:getOccurrencesForVerse', async () => {
    snap(await call('dictionary:getOccurrencesForVerse', 'strongsgreek', verseId(43, 3, 16)), 'with hits');
    snap(await call('dictionary:getOccurrencesForVerse', 'strongsgreek', verseId(1, 1, 1)), 'none');
    snap(await call('dictionary:getOccurrencesForVerse', 'NOPE', verseId(43, 3, 16)), 'unknown module');
  });
});

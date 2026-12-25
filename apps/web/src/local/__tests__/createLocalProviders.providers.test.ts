import { describe, it, expect } from 'vitest';
import { LocalBackendClient } from '../LocalBackendClient';
import { createLocalProviders, OfflineSearchError } from '../createLocalProviders';
import { fakeWorker } from './fakeWorker';

/** Records every call and answers with a canned value, so each provider's wiring is visible. */
function setup(answers: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const handler = (name: string) =>
    new Proxy({}, { get: (_t, op: string) => (...args: unknown[]) => { calls.push(`${name}.${op}(${JSON.stringify(args)})`); return answers[`${name}.${op}`] ?? null; } });
  const names = ['bible', 'commentary', 'dictionary', 'interlinear', 'strongs', 'xref', 'topical', 'tagGraph', 'modules', 'wordStudy', 'quiz', 'timeline', 'xrefGraph'];
  const services = Object.fromEntries(names.map((n) => [n, handler(n)]));
  // dispatch checks `op in target`, which a Proxy without a `has` trap would deny.
  for (const n of names) {
    const inner = services[n] as object;
    services[n] = new Proxy(inner, { has: () => true });
  }
  const client = new LocalBackendClient(fakeWorker(services));
  return { calls, providers: createLocalProviders(client.call) };
}

describe('createLocalProviders', () => {
  it('bible: forwards, serves locally, no prefetch', async () => {
    const { calls, providers } = setup();
    await providers.bible.getChapter('KJV', 43, 3);
    await providers.bible.getVerseTexts('KJV', [43003016]);
    expect(calls).toEqual(['bible.getChapter(["KJV",43,3])', 'bible.getVerseTexts(["KJV",[43003016]])']);
    expect(providers.bible.isServedLocally?.('KJV')).toBe(true);
    expect(providers.bible.prefetchChapter).toBeUndefined();
  });

  it('commentary: forwards including the per-verse fast path', async () => {
    const { calls, providers } = setup();
    await providers.commentary.getCommentary('MHC', 43, 3);
    await providers.commentary.getVerseEntries!('MHC', 43003016);
    await providers.commentary.getAllCommentary(43, 3, ['MHC']);
    expect(calls).toEqual([
      'commentary.getCommentary(["MHC",43,3])',
      'commentary.getVerseEntries(["MHC",43003016])',
      'commentary.getAllCommentary([43,3,["MHC"]])',
    ]);
  });

  it('reading services forward by name', async () => {
    const { calls, providers } = setup();
    await providers.interlinear.getInterlinear(43, 3);
    await providers.strongs.getEntry('G26');
    await providers.crossRef.getGroupsForVerse('TSK', 43003016);
    await providers.topical.getTopicsForVerse(43003016);
    await providers.tagGraph.getEntity('person', 'p1');
    await providers.genealogy!.getDataset();
    expect(calls.map((c) => c.split('(')[0])).toEqual([
      'interlinear.getInterlinear', 'strongs.getEntry', 'xref.getGroupsForVerse', 'topical.getTopicsForVerse', 'tagGraph.getEntity', 'tagGraph.getDataset',
    ]);
  });

  it('modules: lists from the service, semantic index and sections are fixed answers', async () => {
    const { calls, providers } = setup();
    await providers.modules.getAvailableModules('bible');
    await providers.modules.getBooks();
    expect(await providers.modules.getSemanticIndexInfo()).toEqual({ available: false });
    expect(await providers.modules.getModuleSections()).toEqual({ configured: false });
    expect(calls).toEqual(['modules.listModules(["bible"])', 'modules.getBooks([])']);
  });

  it('dictionary and the feature-module providers forward', async () => {
    const { calls, providers } = setup();
    await providers.dictionary.getEntry('WEB', 'love');
    await providers.wordStudy.resolve('love');
    await providers.timeline.getDataset();
    await providers.xrefGraph.getBookMatrix();
    expect(calls.map((c) => c.split('(')[0])).toEqual(['dictionary.getEntry', 'wordStudy.resolve', 'timeline.getDataset', 'xrefGraph.getBookMatrix']);
    expect(typeof providers.quiz).toBe('object');
  });

  it('study overview has no cache and makes no calls', async () => {
    const { calls, providers } = setup();
    await providers.studyOverview.loadChapter(43, 3);
    expect(providers.studyOverview.isCacheAvailable()).toBe(false);
    expect(providers.studyOverview.hasChapter(43, 3)).toBe(false);
    expect(providers.studyOverview.getTopicsForVerse(43, 3, 43003016)).toEqual([]);
    expect(providers.studyOverview.getCommentaryHomeForVerse(43, 3, 16)).toEqual({ verseModules: [], chapterModules: [] });
    expect(calls).toEqual([]);
  });

  it('meaning search rejects as offline unless a provider is given', async () => {
    const { providers } = setup();
    await expect(providers.search.semanticSearch('love')).rejects.toBeInstanceOf(OfflineSearchError);
    const given = { semanticSearch: async () => 'x' } as never;
    const p = createLocalProviders(async () => null, { search: given });
    await expect(p.search.semanticSearch('x')).resolves.toBe('x');
  });
});

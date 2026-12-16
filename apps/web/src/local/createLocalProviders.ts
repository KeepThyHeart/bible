import {
  remote,
  type IGenealogyDataProvider,
  type IQuizCatalogSource,
  type ITimelineDataProvider,
  type IWordStudyProvider,
  type IXrefGraphProvider,
  type Providers,
  type Services,
} from '@bible/core/browser';

type Call = (svc: string, op: string, args: unknown[]) => Promise<unknown>;

/** Everything the phone build installs: the shared bag plus the four feature-module providers. */
export interface LocalProviders extends Providers.IDataProviders {
  dictionary: Providers.IDictionaryDataProvider;
  genealogy: IGenealogyDataProvider;
  wordStudy: IWordStudyProvider;
  timeline: ITimelineDataProvider;
  quiz: IQuizCatalogSource;
  xrefGraph: IXrefGraphProvider;
}

export interface LocalProvidersOptions {
  /** Online search (the server provider when `VITE_SERVER_URL` is set). Default: every search rejects as offline. */
  search?: Providers.ISearchProvider;
}

/** What the UI already shows for "needs the network": a plain Error with this message. */
export class OfflineSearchError extends Error {
  readonly code = 'SEARCH_OFFLINE';
  constructor() {
    super('Search is available when online.');
    this.name = 'OfflineSearchError';
  }
}

export function offlineSearchProvider(): Providers.ISearchProvider {
  const reject = () => Promise.reject(new OfflineSearchError());
  return { keywordSearch: reject, semanticSearch: reject, strongsSearch: reject, warmupSemanticSearch: reject };
}

/**
 * Study overview with no cache: the provider reports `isCacheAvailable() === false`, so the study
 * pane falls back to per-verse calls on the other providers.
 */
export function noCacheStudyOverview(): Providers.IStudyOverviewProvider {
  return {
    loadChapter: async () => {},
    getCommentaryHomeForVerse: () => ({ verseModules: [], chapterModules: [] }),
    getTopicsForVerse: () => [],
    getCrossRefsForVerse: () => [],
    getEntitiesForVerse: () => [],
    hasChapter: () => false,
    isCacheAvailable: () => false,
  };
}

/**
 * Builds the phone's providers from one RPC `call` (a `LocalBackendClient.call`). Each is the
 * core service seen through `remote()`; the Bible and commentary providers are wrapped explicitly
 * because the proxy would otherwise invent optional members (`prefetchChapter`, `isServedLocally`).
 */
export function createLocalProviders(call: Call, options: LocalProvidersOptions = {}): LocalProviders {
  const r = <K extends keyof Services>(svc: K) => remote<Services[K]>(call, svc);

  const bible = r('bible');
  const commentary = r('commentary');
  const modules = r('modules');
  const tagGraph = r('tagGraph');

  return {
    bible: {
      getChapter: (m, b, c) => bible.getChapter(m, b, c),
      getVerse: (m, id) => bible.getVerse(m, id),
      getVerseTexts: (m, ids) => bible.getVerseTexts(m, ids),
      getBookTopics: (b) => bible.getBookTopics(b),
      getVerseOfTheDay: () => bible.getVerseOfTheDay(),
      isServedLocally: () => true,
      // prefetchChapter stays undefined: everything is already on the device.
    },
    commentary: {
      getCommentary: (m, b, c) => commentary.getCommentary(m, b, c),
      getAllCommentary: (b, c, mods) => commentary.getAllCommentary(b, c, mods),
      getAvailability: (b, c, v) => commentary.getAvailability(b, c, v),
      getHomeData: (b, c, v) => commentary.getHomeData(b, c, v),
      getModuleInfo: (m) => commentary.getModuleInfo(m),
      getChapterOverview: (b, c) => commentary.getChapterOverview(b, c),
      getVerseEntries: (m, id) => commentary.getVerseEntries(m, id),
    },
    search: options.search ?? offlineSearchProvider(),
    interlinear: r('interlinear'),
    modules: {
      getAvailableModules: (type) => modules.listModules(type as Parameters<Services['modules']['listModules']>[0]) as Promise<Providers.ModuleInfo[]>,
      getBooks: () => modules.getBooks() as Promise<Providers.BookInfo[]>,
      getSemanticIndexInfo: async () => ({ available: false }) as Providers.SemanticIndexInfo,
      getModuleSections: async () => ({ configured: false }) as Awaited<ReturnType<Providers.IModuleProvider['getModuleSections']>>,
    },
    strongs: r('strongs'),
    crossRef: r('xref'),
    topical: r('topical'),
    tagGraph,
    studyOverview: noCacheStudyOverview(),
    genealogy: tagGraph as unknown as IGenealogyDataProvider,
    dictionary: r('dictionary'),
    wordStudy: r('wordStudy'),
    timeline: r('timeline'),
    quiz: r('quiz'),
    xrefGraph: r('xrefGraph'),
  };
}

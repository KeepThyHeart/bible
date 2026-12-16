/**
 * `ISearchProvider` for the phone build (task 0279 round 3, P6.1): keyword and Strong's search are answered on the
 * device by the backend worker's `search` service (core's `SearchApiService` over the module pool). Meaning
 * ("semantic") search needs a server: it goes to `online` when the build has one, else rejects as offline.
 */
import type { Providers } from '@bible/core/browser';

type Call = (svc: string, op: string, args: unknown[]) => Promise<unknown>;
type SearchOptions = Parameters<Providers.ISearchProvider['keywordSearch']>[2];
type StrongsOptions = Parameters<Providers.ISearchProvider['strongsSearch']>[1];

/** What the UI already shows for "needs the network": a plain Error with this message. */
export class OfflineSearchError extends Error {
  readonly code = 'SEARCH_OFFLINE';
  constructor() {
    super('Search is available when online.');
    this.name = 'OfflineSearchError';
  }
}

export type SearchIndexState = 'ready' | 'building' | 'unbuilt' | 'failed' | 'unsupported';

export class LocalSearchProvider implements Providers.ISearchProvider {
  constructor(
    private readonly call: Call,
    /** Online search for meaning queries (the server provider when `VITE_SERVER_URL` is set). */
    private readonly online?: Providers.ISearchProvider,
  ) {}

  keywordSearch(query: string, modules: string[], options?: SearchOptions): ReturnType<Providers.ISearchProvider['keywordSearch']> {
    const o = options?.pageSize !== undefined ? { pageSize: options.pageSize } : undefined;
    return this.call('search', 'keywordSearch', o ? [query, modules, o] : [query, modules]) as ReturnType<Providers.ISearchProvider['keywordSearch']>;
  }

  strongsSearch(number: string, options?: StrongsOptions): ReturnType<Providers.ISearchProvider['strongsSearch']> {
    return this.call('search', 'strongsSearch', options ? [number, options] : [number]) as ReturnType<Providers.ISearchProvider['strongsSearch']>;
  }

  semanticSearch(query: string, options?: SearchOptions): ReturnType<Providers.ISearchProvider['semanticSearch']> {
    return this.online ? this.online.semanticSearch(query, options) : Promise.reject(new OfflineSearchError());
  }

  /** Nothing to warm up on the device; the online provider's own warm-up runs when there is one. */
  async warmupSemanticSearch(): Promise<void> {
    if (this.online) await this.online.warmupSemanticSearch().catch(() => undefined);
  }

  /** Index state of an installed Bible (`local.searchIndexStatus`). */
  indexStatus(abbr: string): Promise<SearchIndexState> {
    return this.call('local', 'searchIndexStatus', [abbr]) as Promise<SearchIndexState>;
  }

  /** Build the Bible's keyword index now (resolves when it is done). */
  ensureIndex(abbr: string): Promise<SearchIndexState> {
    return (this.call('local', 'ensureSearchIndex', [abbr]) as Promise<{ state: SearchIndexState }>).then((r) => r.state);
  }
}

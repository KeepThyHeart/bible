import type { ISearchProvider } from '../providers/interfaces';
import type { SearchResultSet } from '../types';

/** The part of the offline Bible provider this needs (`OfflineBibleProvider.localKeywordSearch`). */
export interface LocalKeywordSearcher {
  localKeywordSearch(query: string, modules: string[], pageSize?: number): Promise<SearchResultSet | null>;
}

/** How long a keyword search waits for the server before searching the downloaded Bible instead. */
export const SERVER_SEARCH_TIMEOUT_MS = 8000;

/**
 * True for a failure that means the server was not reached (no network, a hung connection), as
 * opposed to an answer from it: "API error 400: ..." is the server rejecting the query, and saying
 * so is more useful than an offline result.
 */
export function isUnreachable(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (/^(API error|Keyword search failed:) \d+/.test(err.message)) return false;
  if ((err as { validationMessage?: unknown }).validationMessage) return false;
  return true;
}

function timeoutAfter<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Search server did not answer in time')), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Keyword search that keeps working offline: the server's search as before, and when the server
 * cannot be reached, a plain whole-word search of the downloaded Bible (see
 * `offline/localKeywordSearch.ts`). When the browser already knows it is offline the server is not
 * tried at all. With no Bible downloaded, the server's error stands.
 */
export function withOfflineKeywordSearch(
  provider: ISearchProvider,
  getLocal: () => Promise<LocalKeywordSearcher | null>,
): ISearchProvider {
  const keywordSearch: ISearchProvider['keywordSearch'] = async (query, modules, options) => {
    const local = async (): Promise<SearchResultSet | null> => {
      const searcher = await getLocal().catch(() => null);
      return searcher ? searcher.localKeywordSearch(query, modules, options?.pageSize) : null;
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offline = await local().catch(() => null);
      if (offline) return offline;
    }
    try {
      return await timeoutAfter(provider.keywordSearch(query, modules, options), SERVER_SEARCH_TIMEOUT_MS);
    } catch (err) {
      if (!isUnreachable(err)) throw err;
      const offline = await local().catch(() => null);
      if (offline) return offline;
      throw err;
    }
  };
  // A proxy, not a copy: provider classes keep their methods on the prototype, and other
  // members (semantic search, status) must reach the original object as before.
  return new Proxy(provider, {
    get(target, prop, receiver) {
      if (prop === 'keywordSearch') return keywordSearch;
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

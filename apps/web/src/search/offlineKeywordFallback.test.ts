import { describe, it, expect, vi, afterEach } from 'vitest';
import { withOfflineKeywordSearch, isUnreachable } from './offlineKeywordFallback';
import type { ISearchProvider } from '../providers/interfaces';

const LOCAL = { results: [{ verseId: 19023001, reference: 'Psalms 23:1', text: 't', module: 'KJV', type: 'exact' as const }], total: 1 };
const SERVER = { results: [], total: 0 };

function setup(keywordSearch: ISearchProvider['keywordSearch'], local: unknown = LOCAL) {
  const provider = { keywordSearch, semanticSearch: vi.fn(async () => SERVER) } as unknown as ISearchProvider;
  const searcher = { localKeywordSearch: vi.fn(async () => local) };
  return { wrapped: withOfflineKeywordSearch(provider, async () => searcher as never), searcher, provider };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('withOfflineKeywordSearch', () => {
  it('uses the server when it answers', async () => {
    const { wrapped, searcher } = setup(async () => SERVER);
    expect(await wrapped.keywordSearch('shepherd', ['KJV'])).toBe(SERVER);
    expect(searcher.localKeywordSearch).not.toHaveBeenCalled();
  });

  it('searches the downloaded Bible when the server cannot be reached', async () => {
    const { wrapped } = setup(async () => { throw new Error('Network error: Unable to connect to the server.'); });
    expect(await wrapped.keywordSearch('shepherd', ['KJV'])).toBe(LOCAL);
  });

  it('does not wait on a hung server forever', async () => {
    vi.useFakeTimers();
    const { wrapped } = setup(() => new Promise(() => {}));
    const p = wrapped.keywordSearch('shepherd', ['KJV']);
    await vi.advanceTimersByTimeAsync(8000);
    expect(await p).toBe(LOCAL);
  });

  it('skips the server when the browser knows it is offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const server = vi.fn(async () => SERVER);
    const { wrapped } = setup(server);
    expect(await wrapped.keywordSearch('shepherd', ['KJV'])).toBe(LOCAL);
    expect(server).not.toHaveBeenCalled();
  });

  it('keeps the server rejecting a query as an error', async () => {
    const { wrapped } = setup(async () => { throw new Error('API error 400: unmatched quote'); });
    await expect(wrapped.keywordSearch('"x', ['KJV'])).rejects.toThrow('API error 400');
    expect(isUnreachable(new Error('Keyword search failed: 400'))).toBe(false);
  });

  it('with no Bible downloaded, the original error stands', async () => {
    const { wrapped } = setup(async () => { throw new Error('Network error'); }, null);
    await expect(wrapped.keywordSearch('x', ['KJV'])).rejects.toThrow('Network error');
  });

  it('leaves the other search methods alone', async () => {
    const { wrapped, provider } = setup(async () => SERVER);
    await wrapped.semanticSearch('love', {});
    expect(provider.semanticSearch).toHaveBeenCalled();
  });
});

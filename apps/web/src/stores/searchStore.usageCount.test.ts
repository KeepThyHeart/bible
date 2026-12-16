import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { searchStore } from './searchStore';
import { setUsageSink } from '../modules/usage-stats/signal';

describe('searchStore usage counting', () => {
  const search = vi.fn();
  beforeEach(() => {
    search.mockClear();
    setUsageSink({ search, feature: vi.fn() });
    (searchStore as any).search = {
      keywordSearch: vi.fn().mockResolvedValue({ results: [], total: 0 }),
      semanticSearch: vi.fn().mockResolvedValue({ results: [], total: 0 }),
    };
  });
  afterEach(() => setUsageSink(null));

  it('counts a user-initiated search once, not retries or type switches', async () => {
    await searchStore.performSearch('mercy', 'keyword').catch(() => {});
    expect(search).toHaveBeenCalledTimes(1);
    await searchStore.retryLast().catch(() => {});
    searchStore.switchToKeywordResults();
    searchStore.setSearchType('semantic');
    await Promise.resolve();
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('count:false suppresses a strongs re-run', async () => {
    await searchStore.performStrongsSearch('G1234', undefined, { count: false }).catch(() => {});
    expect(search).not.toHaveBeenCalled();
    await searchStore.performStrongsSearch('G1234').catch(() => {});
    expect(search).toHaveBeenCalledWith('strongs');
  });
});

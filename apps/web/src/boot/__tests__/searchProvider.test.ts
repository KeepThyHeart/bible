import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getSearchProvider, resetSearchProviderForTests } from '../searchProvider';
import { RemoteSearchProvider } from '../../search/remote/RemoteSearchProvider';
import { BrowserSearchProvider } from '../../search/BrowserSearchProvider';

// `kind` tells the plain server provider apart once it is wrapped for offline keyword search.
const search = { kind: 'server', keywordSearch: async () => ({ results: [], total: 0 }) };
const providers = { search, bible: {} } as never;

describe('getSearchProvider', () => {
  beforeEach(() => resetSearchProviderForTests());

  it("'remote' mode picks the RemoteSearchProvider", async () => {
    const p = await getSearchProvider({
      baseUrl: '', providers, semanticMode: 'remote', remoteSearch: { via: 'server', noticeVersion: 1 },
    });
    expect(p).toBeInstanceOf(RemoteSearchProvider);
    // Memoised.
    expect(await getSearchProvider({ baseUrl: '', providers, semanticMode: 'remote' })).toBe(p);
  });

  it('server mode keeps the plain server provider', async () => {
    expect((await getSearchProvider({ baseUrl: '', providers, semanticMode: 'server' }) as unknown as typeof search).kind).toBe('server');
  });

  it('remote mode without its settings does not build the remote provider', async () => {
    expect((await getSearchProvider({ baseUrl: '', providers, semanticMode: 'remote' }) as unknown as typeof search).kind).toBe('server');
  });

  it('browser mode keeps the browser provider', async () => {
    const p = await getSearchProvider({ baseUrl: 'http://x', providers, semanticMode: 'browser' });
    expect(p).toBeInstanceOf(BrowserSearchProvider);
  });

  describe('phone build', () => {
    beforeEach(() => vi.stubEnv('MODE', 'android'));
    afterEach(() => vi.unstubAllEnvs());

    it('keeps the on-device provider even in browser mode (no /api keyword calls)', async () => {
      expect(await getSearchProvider({ baseUrl: 'http://x', providers, semanticMode: 'browser' })).toBe(search);
    });
  });
});

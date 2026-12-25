import type { ISearchProvider } from '../providers/interfaces';
import { settingsStore } from '../stores/settingsStore';
import { preferredBible } from '../host/preferredBible';
import { getOfflineBible } from './offlineBible';
import type { ShellContext } from './shellContext';
import { withOfflineKeywordSearch, type LocalKeywordSearcher } from '../search/offlineKeywordFallback';

let pending: Promise<ISearchProvider> | null = null;

/**
 * The search provider shared by Study's search store and the Presenter's verse
 * search. Semantic search provider selection:
 *  - Server declares 'remote' mode   -> online meaning search behind a consent (RemoteSearchProvider).
 *  - Server declares 'browser' mode  -> always run search locally.
 *  - Server declares 'server'/'off'  -> honour the per-user opt-in (default: server pipeline).
 * Memoised: both callers get the same instance.
 */
export function getSearchProvider(
  ctx: Pick<ShellContext, 'baseUrl' | 'providers' | 'semanticMode' | 'remoteSearch'>,
): Promise<ISearchProvider> {
  if (!pending) {
    // The phone already searches on the device: there is no server to fall back from, and the wrapper's
    // timeout would cut off a search that is waiting for its index to be built.
    pending = buildSearchProvider(ctx).then(provider => import.meta.env.MODE === 'android' ? provider : withOfflineKeywordSearch(
      provider,
      async () => (await getOfflineBible(ctx)) as unknown as LocalKeywordSearcher,
    ));
    pending.catch(() => { pending = null; });
  }
  return pending;
}

function buildSearchProvider(
  ctx: Pick<ShellContext, 'baseUrl' | 'providers' | 'semanticMode' | 'remoteSearch'>,
): Promise<ISearchProvider> {
  return (async (): Promise<ISearchProvider> => {
      if (ctx.semanticMode === 'remote' && ctx.remoteSearch) {
        const { RemoteSearchProvider } = await import('../search/remote/RemoteSearchProvider');
        const { remoteConsentStore } = await import('../search/remote/consentStore');
        const remote = ctx.remoteSearch;
        return new RemoteSearchProvider({
          baseUrl: ctx.baseUrl,
          inner: ctx.providers.search,
          consent: remoteConsentStore,
          // Only the browser-direct path needs verse text from the client side.
          getBible: () => getOfflineBible(ctx),
          getActiveModule: () => preferredBible.module,
          remote: remote.via === 'browser' ? { url: remote.url, apiKey: remote.apiKey } : undefined,
        });
      }
      // The phone answers keyword and Strong's search on the device (its providers' LocalSearchProvider) and has no
      // browser meaning-search index, so it never takes the browser provider, whose keyword search calls /api.
      if (import.meta.env.MODE === 'android') return ctx.providers.search;
      const browserSearchEnabled = ctx.semanticMode === 'browser' || settingsStore.browserSemanticSearch;
      if (!browserSearchEnabled) return ctx.providers.search;
      const { BrowserSearchProvider } = await import('../search/BrowserSearchProvider');
      const baseUrl = ctx.baseUrl;
      return new BrowserSearchProvider(
        baseUrl,
        `${baseUrl}/data/semantic_128d_int8.bin`,
        `${baseUrl}/data/semantic_128d_int8.meta.json`,
        await getOfflineBible(ctx), // resolve verse text offline-first from the active version's cached module
        () => preferredBible.module,
        `${baseUrl}/data/models`, // self-hosted model (offline; no HuggingFace CDN)
        `${baseUrl}/ort/`,        // self-hosted ONNX Runtime wasm (CSP blocks the jsDelivr default)
      );
    })();
}

/** Test hook: forget the memoised provider. */
export function resetSearchProviderForTests(): void {
  pending = null;
}

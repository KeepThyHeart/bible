import { createServerProviders } from '../providers/ServerDataProvider';
import { setAppProviders } from '../providers/appProviders';
import { moduleStore } from '../stores/moduleStore';
import { settingsStore } from '../stores/settingsStore';
import { API_BASE } from '../utils/apiUrl';
import { navigateToLoginOnce, showBootError } from '../utils/bootGuard';
import { bootFetch } from '../utils/bootPrefetch';
import { remoteConsentStore } from '../search/remote/consentStore';
import { pwaFlag, pwaUpdateMode, setClientConfig, type RemoteSearchConfig } from '../utils/clientConfig';
import { applyUpdateIfStale, registerServiceWorker, unregisterServiceWorkers } from '../utils/appUpdate';
import i18n, { ensureLocaleLoaded } from '../i18n';
import { installBidiCopy } from '../utils/bidiCopy';
import type { IDataProviders } from '../providers/interfaces';
import type { ShellContext } from './shellContext';

/**
 * How long boot waits for the server before starting in offline mode. A network that fails
 * outright (airplane mode, server down) rejects at once; one that hangs (weak signal, Wi-Fi with
 * no internet behind it) never answers, and every request below was awaited before the first
 * paint, so the loading screen stayed up for good.
 */
export const BOOT_SERVER_TIMEOUT_MS = 6000;

/** `p`, or a rejection once `ms` has passed without an answer. */
function timeoutAfter<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Server did not answer in time')), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * The app-independent half of boot: locale, health/config/version,
 * service worker, update check, providers, module manifest, theme.
 * Resolves to null when boot must stop and render nothing (unauthorized, or the
 * page is being replaced by a fresh build). No app-specific store is touched.
 */
export async function bootShell(): Promise<ShellContext | null> {
  const baseUrl = API_BASE;

  // Kicked off now, awaited just before the first render: `en`'s catalogs are
  // bundled eagerly (see `i18n.ts`), so this resolves instantly unless
  // detection landed on a lazily-loaded locale.
  const localeReady = ensureLocaleLoaded(i18n.language);
  installBidiCopy();

  // Quick auth + config + build check -- in parallel. If the server is
  // unreachable, continue in offline mode.
  let serverOnline = true;
  let serverStaleDays: number | undefined;
  // Cache a lite copy of each translation the reader opens. The server can turn
  // this off for a deployment that would rather not push several MB per
  // translation to every visitor.
  let offlineAutoDownload = import.meta.env.MODE !== 'android';
  // Where semantic search runs. Server advertises this via /api/config; default
  // to 'browser' so the app works even if the server declares nothing.
  let semanticMode: 'server' | 'browser' | 'off' | 'remote' = 'browser';
  let remoteSearch: RemoteSearchConfig | undefined;

  // The phone has no server to ask: health, config and version are not fetched (its config is built in).
  const phone = import.meta.env.MODE === 'android';

  const healthPromise = phone ? Promise.resolve('offline' as const) : timeoutAfter(bootFetch(`${baseUrl}/api/health`)
    .then(async (res) => {
      const body = await res.text();
      if (res.status === 401 || res.status === 403 ||
          (body.includes('<form') && body.includes('login'))) {
        // Report it; do not act on it here. Reloading in place was the old
        // behaviour and it is what looped -- the service worker answered the
        // reload from cache, so the login page was never reachable.
        return 'unauthorized' as const;
      }
      return 'ok' as const;
    }), BOOT_SERVER_TIMEOUT_MS)
    .catch(() => {
      serverOnline = false;
      console.log('[PWA] Server unreachable — starting in offline mode');
      return 'offline' as const;
    });

  const configPromise: Promise<any> = phone ? Promise.resolve(null) : timeoutAfter(
    bootFetch(`${baseUrl}/api/config`).then(async (res) => (res.ok ? res.json() : null)),
    BOOT_SERVER_TIMEOUT_MS,
  )
    .catch(() => null);

  // `no-store` so this one answer can never come from a cache -- it is the check
  // that decides whether everything else in this bundle is stale.
  const versionPromise: Promise<any> = phone ? Promise.resolve(null) : timeoutAfter(
    bootFetch(`${baseUrl}/api/version`, { cache: 'no-store' }).then(async (res) => (res.ok ? res.json() : null)),
    BOOT_SERVER_TIMEOUT_MS,
  )
    .catch(() => null);

  if (phone) serverOnline = false;
  const [healthResult, cfg, versionInfo] = await Promise.all([
    healthPromise,
    configPromise,
    versionPromise,
  ]);

  if (healthResult === 'unauthorized') {
    // One automatic attempt to reach the login page; if that allowance is spent,
    // hand control to the user rather than trying again.
    if (!navigateToLoginOnce()) {
      showBootError('Your session has expired. Reload to sign in again.');
    }
    return null;
  }

  // Publish it before anything reads it. See utils/clientConfig.ts.
  // The Android app has no server to ask: it ships its own answer (phone/phoneConfig.ts).
  setClientConfig(import.meta.env.MODE === 'android' ? (await import('../phone/phoneConfig')).phoneClientConfig(cfg) : cfg);

  if (cfg) {
    if (typeof cfg.staleDays === 'number') serverStaleDays = cfg.staleDays;
    if (cfg.commentaryPopularity) moduleStore.setServerPopularity(cfg.commentaryPopularity);
    if (cfg.ui) settingsStore.applyServerUiConfig(cfg.ui);
    if (cfg.offlineDownloads) settingsStore.setServerOfflineDownloads(true);
    if (cfg.offlineAutoDownload === false) offlineAutoDownload = false;
    if (cfg.search?.semantic === 'remote') {
      // A remote mode without its settings cannot search; treat it as off.
      semanticMode = cfg.search.remote ? 'remote' : 'off';
      remoteSearch = cfg.search.remote;
    } else if (cfg.search?.semantic) {
      semanticMode = cfg.search.semantic;
    }
  }

  // Remote meaning search: tell the consent store before any search can run.
  // Reads localStorage, sends nothing.
  remoteConsentStore.configure(
    semanticMode === 'remote' && remoteSearch
      ? { via: remoteSearch.via, noticeVersion: remoteSearch.noticeVersion }
      : null,
  );

  // Service worker first, so a browser running a stale build starts pulling the
  // new worker before any of the app's own code has a chance to misbehave.
  //
  // `features.pwa` decides: on registers the worker, off tears down any worker an
  // earlier visit installed. When the server did not answer (offline boot) the
  // flag is unknown and nothing is touched: unregistering now would remove the
  // worker that is the reason this page could boot offline at all.
  const pwa = pwaFlag();
  if (pwa === true) registerServiceWorker({ updateMode: pwaUpdateMode() });
  else if (pwa === false) await unregisterServiceWorkers();

  // Update check before anything lazy is requested: a stale bundle's chunk URLs
  // may 404 after a deploy. Skipped when offline -- nothing to compare against.
  if (serverOnline && await applyUpdateIfStale(versionInfo?.buildId)) return null;

  const providers = import.meta.env.MODE === 'android' ? await createPhoneProviders(baseUrl) : createServerProviders(baseUrl);
  setAppProviders(providers);
  moduleStore.init(providers.modules);

  const ctx: ShellContext = {
    baseUrl,
    providers,
    serverOnline,
    serverStaleDays,
    offlineAutoDownload,
    semanticMode,
    remoteSearch,
    localeReady,
  };

  settingsStore.applyTheme();

  // Load module manifest -- in offline mode this may fail, but the app can
  // still render with locally-cached Bible data from OPFS.
  // Capped too when offline: a hung request here would hold the loading screen just the same.
  // Not on the phone: its manifest comes from the on-device worker, which has its own timeout.
  try {
    await (serverOnline || phone ? moduleStore.loadManifest() : timeoutAfter(moduleStore.loadManifest(), BOOT_SERVER_TIMEOUT_MS));
  } catch (err) {
    if (serverOnline) throw err; // unexpected failure when server is up
    console.warn('[PWA] Module manifest unavailable offline — using cached data');
  }

  return ctx;
}

/**
 * The Android app answers from its on-device backend (a worker running the core services over the
 * installed modules) and installs the same-shaped providers for the feature modules and the dictionary.
 * Online search goes to the configured server when the build has one, else it rejects as offline.
 */
async function createPhoneProviders(baseUrl: string): Promise<IDataProviders> {
  const [{ createWorkerClient }, { createLocalProviders }, { setDictionaryProvider }, ws, tl, qz, xg] = await Promise.all([
    import('../local/LocalBackendClient'),
    import('../local/createLocalProviders'),
    import('../providers/dictionarySeam'),
    import('../modules/word-study/WordStudyProvider'),
    import('../modules/timeline/TimelineDataProvider'),
    import('../modules/quiz/QuizDataProvider'),
    import('../modules/xref-graph/XrefGraphProvider'),
  ]);
  const hasServer = Boolean(import.meta.env.VITE_SERVER_URL);
  const client = createWorkerClient();
  // Module installs and file imports go into the worker's module pool (task 0279 round 2).
  const assets = await import('../offline/moduleAssets');
  assets.setPhoneModuleBackend(client.call);
  void assets.reconcilePoolModules();
  const local = createLocalProviders(client.call, {
    search: hasServer ? createServerProviders(baseUrl).search : undefined,
  });
  setDictionaryProvider(local.dictionary);
  ws.setWordStudyProvider(local.wordStudy);
  tl.setTimelineProvider(local.timeline);
  qz.setQuizProvider(local.quiz);
  xg.setXrefGraphProvider(local.xrefGraph);
  return local;
}

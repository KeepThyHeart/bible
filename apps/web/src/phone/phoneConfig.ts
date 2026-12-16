/**
 * The Android app has no server to ask for `/api/config`, so it ships this answer. A real answer from a configured
 * server (`VITE_SERVER_URL`) is merged over it. Only used when the build mode is `android`.
 */
import type { ClientConfig } from '../utils/clientConfig';

export const PHONE_CLIENT_CONFIG: ClientConfig = {
  pwaEnabled: false,
  offlineDownloads: true,
  // The module pool is the store; nothing is copied from a server.
  offlineAutoDownload: false,
  features: {
    // User data lives in the native database (see userdb/openNativeUserDb.ts).
    localUserDb: true,
    // The app shell is bundled in the APK; a service worker would only get in the way.
    pwa: false,
    offlineDownloads: true,
    // The module pool is the store; nothing is copied from a server.
  offlineAutoDownload: false,
  },
};

export function phoneClientConfig(fromServer: ClientConfig | null): ClientConfig {
  return { ...PHONE_CLIENT_CONFIG, ...(fromServer ?? {}), features: { ...PHONE_CLIENT_CONFIG.features, ...(fromServer?.features ?? {}) } };
}

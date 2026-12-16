/**
 * Phone foreground sync (A2, design P3.4): sync when the app comes to the foreground, never on a timer in the
 * background. Sources: the Capacitor `App` plugin's `appStateChange` (`isActive`) and `visibilitychange` (the WebView
 * also reports it). Both go through one throttle so a resume that fires both syncs once. The caller passes `syncNow`
 * (the accounts store's `onVisible`, which already skips when signed out) and disposes the returned function.
 */

interface AppPlugin {
  addListener(event: 'appStateChange', cb: (s: { isActive: boolean }) => void): unknown;
}
interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  registerPlugin?: <T>(name: string) => T;
}

export interface ForegroundSyncOptions {
  /** Called on each foreground event that passes the throttle. */
  syncNow: () => void | Promise<void>;
  /** Minimum gap between two syncs. Default 30 s. */
  throttleMs?: number;
  now?: () => number;
  /** Test seams. Default: the Capacitor `App` plugin and `document`. */
  app?: AppPlugin | null;
  doc?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
}

export const FOREGROUND_THROTTLE_MS = 30_000;

function defaultApp(): AppPlugin | null {
  const c = (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return c?.isNativePlatform?.() && c.registerPlugin ? c.registerPlugin<AppPlugin>('App') : null;
}

export function installForegroundSync(o: ForegroundSyncOptions): () => void {
  const now = o.now ?? Date.now;
  const gap = o.throttleMs ?? FOREGROUND_THROTTLE_MS;
  let last = -Infinity;
  let disposed = false;
  const fire = (): void => {
    if (disposed) return;
    const t = now();
    if (t - last < gap) return;
    last = t;
    try { void Promise.resolve(o.syncNow()).catch(() => undefined); } catch { /* the status shows it */ }
  };
  const app = o.app === undefined ? defaultApp() : o.app;
  let handle: unknown;
  if (app) handle = app.addListener('appStateChange', (s) => { if (s.isActive) fire(); });
  const doc = o.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const onVisible = (): void => { if (doc?.visibilityState === 'visible') fire(); };
  doc?.addEventListener('visibilitychange', onVisible);
  return () => {
    disposed = true;
    doc?.removeEventListener('visibilitychange', onVisible);
    const h = handle as { remove?: () => unknown } | Promise<{ remove?: () => unknown }> | undefined;
    if (h && 'then' in h) void h.then((x) => x.remove?.()).catch(() => undefined);
    else h?.remove?.();
  };
}

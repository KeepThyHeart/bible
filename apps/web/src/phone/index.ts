/**
 * Seams for the Android app (Vite mode `android`; `isPhoneBuild()` is false on the website and desktop, so this
 * chunk is never loaded there). Capacitor is reached through its global (`window.Capacitor`), so the web package has
 * no dependency on it.
 */

export function isPhoneBuild(): boolean {
  return import.meta.env.MODE === 'android';
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  registerPlugin?: <T>(name: string) => T;
}

function plugin<T>(name: string): T | null {
  const c = (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return c?.isNativePlatform?.() && c.registerPlugin ? c.registerPlugin<T>(name) : null;
}

/** Hardware Back: the in-app Back rules already listen to `popstate` (MobileApp), so step the history; leave when it is empty. */
export function installBackButton(): void {
  const app = plugin<{ addListener(event: string, cb: (e: { canGoBack: boolean }) => void): unknown; exitApp(): void }>('App');
  app?.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) window.history.back();
    else app.exitApp();
  });
}

/** Android WebView has no `navigator.share`: back it with the native share sheet (text and url only). */
export function installShare(): void {
  const share = plugin<{ share(o: { title?: string; text?: string; url?: string }): Promise<unknown> }>('Share');
  if (!share || typeof navigator === 'undefined' || typeof navigator.share === 'function') return;
  Object.defineProperty(navigator, 'share', {
    configurable: true,
    value: (data: ShareData) => share.share({ title: data.title, text: data.text, url: data.url }).then(() => undefined),
  });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: (data?: ShareData) => !data?.files?.length });
}

export function installPhone(): void {
  installBackButton();
  installShare();
}

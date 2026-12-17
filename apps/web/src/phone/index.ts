/**
 * Seams for the Android app (Vite mode `android`; `isPhoneBuild()` is false on the website and desktop, so this
 * chunk is never loaded there). Capacitor is reached through its global (`window.Capacitor`), so the web package has
 * no dependency on it.
 */

import { isPhoneBuild } from './isPhoneBuild';
export { isPhoneBuild };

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

/**
 * Native reminders, the verse-of-the-day widget feed and share-in/widget-tap routing. Everything is a no-op without
 * the native plugins (neutral flavor). Runs before the notifications module starts the reminder host.
 */
export async function installNative(): Promise<void> {
  // One awaited destructuring per module: Rollup then keeps only the named exports (a destructured `Promise.all`
  // result is opaque to it and retains each module's whole namespace, which dragged core Sync into the entry graph).
  const { setReminderDelivery, defaultNavigation } = await import('../modules/notifications/webReminders');
  const { createNativeReminders, getLocalNotifications } = await import('./nativeReminders');
  const { syncVotdWidget, createVotdFireRenderer } = await import('./votdWidget');
  const { installIntentIn } = await import('./intentIn');
  const { ReferenceParser } = await import('../../../../packages/core/src/Services/ReferenceParser');
  // Not in the core barrel (its `VerseRef` collides with audio's); a deep import keeps the barrel small.
  const { VerseOfTheDayService } = await import('../../../../packages/core/src/Services/VerseOfTheDayService');
  const { bibleStore } = await import('../stores/bibleStore');
  const { settingsStore } = await import('../stores/settingsStore');
  const { moduleStore } = await import('../stores/moduleStore');
  const { searchStore } = await import('../stores/searchStore');
  const { getAppProviders } = await import('../providers/appProviders');
  const { default: i18n } = await import('../i18n');
  const votd = VerseOfTheDayService.fromDefault();
  const bookName = (b: number): string => String(i18n.t(String(b), { ns: 'books' }));
  const getVerseTexts = (m: string, ids: number[]) => getAppProviders().bible.getVerseTexts(m, ids);
  const module = (): string => settingsStore.getDefaultBible();

  if (getLocalNotifications()) {
    const nav = defaultNavigation();
    setReminderDelivery(createNativeReminders({
      openTarget: (t) => nav.openTarget(t),
      renderFire: createVotdFireRenderer({ votd, getVerseTexts, getModule: module, bookName, t: (k, p) => String(i18n.t(k, p)) }),
    }));
  }

  let lastModule = '';
  const syncWidget = (): void => {
    const m = module();
    if (!m || m === lastModule) return;
    lastModule = m;
    void syncVotdWidget({ votd, getVerseTexts, module: m, bookName });
  };
  syncWidget();
  // The preferred Bible is known once the module list has loaded, and can change in settings.
  settingsStore.subscribe(syncWidget);
  moduleStore.subscribe(syncWidget);

  installIntentIn({
    parser: new ReferenceParser(),
    openRef: (r) => void bibleStore.navigateTo(r.book!, r.chapter ?? 1, r.verse ?? 1, r.endVerse ? { endVerse: r.endVerse } : undefined),
    openSearch: (q) => void searchStore.performSearch(q),
  });
}

export function installPhone(): void {
  installBackButton();
  installShare();
  void installNative().catch((err) => console.warn('[Phone] native wiring failed', err));
}

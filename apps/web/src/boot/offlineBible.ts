import type { IBibleDataProvider } from '../providers/interfaces';
import type { ShellContext } from './shellContext';

let pending: Promise<IBibleDataProvider> | null = null;

/**
 * The one offline-first Bible provider (OPFS -> server fallback), shared by
 * Study, search and the verse-of-the-day reminder. Built on first use so the
 * shell never loads the offline stack unless an app asks for it.
 */
export function getOfflineBible(ctx: Pick<ShellContext, 'providers'>): Promise<IBibleDataProvider> {
  if (!pending) {
    pending = (async () => {
      // Phone: the on-device pool is the store; there is no server copy to fall back from.
      if (import.meta.env.MODE === 'android') return ctx.providers.bible;
      const [{ BibleWorkerProxy }, { createOfflineBibleProvider }] = await Promise.all([
        import('../offline/BibleWorkerProxy'),
        import('../offline/sharedInstances'),
      ]);
      return createOfflineBibleProvider(ctx.providers.bible, new BibleWorkerProxy());
    })();
    pending.catch(() => { pending = null; });
  }
  return pending;
}

/**
 * The memoised provider if `getOfflineBible` already started building it, else null. For
 * modules that activate after Study's boot (which always builds it first) and need the same instance.
 */
export function peekOfflineBible(): Promise<IBibleDataProvider> | null {
  return pending;
}

/** Test hook: forget the memoised provider. */
export function resetOfflineBibleForTests(): void {
  pending = null;
}

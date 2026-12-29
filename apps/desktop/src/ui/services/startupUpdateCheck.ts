/**
 * The opt-in "Check for updates at startup" (tasks 0234, 0250, 0286).
 *
 * Runs once per launch, only when the user has ticked the preference
 * themselves (default off), and only when "Allow web requests" is on. It makes
 * the same single check as the Updates view (module catalogs AND the app,
 * minus the extension blocklist) and then, at most, raises the top banner
 * (UpdateBanner) for the updates found - it never downloads or installs anything and never
 * opens a dialog by itself.
 *
 * A check that failed (no network yet at login, a rate limit) is never reported as
 * "up to date": it is tried again after a few increasing waits (the settings are re-read
 * before each try, so turning web requests off stops it), and opening the Updates view
 * re-checks a failed or old result (`recheckWhenStale`). There is no recurring timer.
 */

import { useNetworkStore } from '../stores/useNetworkStore';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import { useUpdateBannerStore } from '../stores/useUpdateBannerStore';
import { useUpdatesStore, selectPendingCount } from '../stores/useUpdatesStore';

export type StartupUpdateCheckResult = 'disabled' | 'offline' | 'unavailable' | 'up-to-date' | 'update-available' | 'error';

/** Waits before the retries of a failed startup check: 30 s, 2 min, 10 min. */
export const STARTUP_RETRY_DELAYS_MS: readonly number[] = [30_000, 120_000, 600_000];

/** A check older than this is looked at again when the Updates view opens. */
export const STALE_AFTER_MS = 60 * 60 * 1000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One attempt: `error` when it threw or either side reported a failure and nothing was found. */
async function attempt(): Promise<StartupUpdateCheckResult> {
  const network = useNetworkStore.getState(); // allow-getstate: one-shot startup task
  await network.load();
  if (!useNetworkStore.getState().allowWebRequests) return 'offline'; // allow-getstate: one-shot startup task

  // checkAll returns at once while another run is under way; its half-cleared state must not read as "up to date".
  const busy = useUpdatesStore.getState().phase; // allow-getstate: one-shot startup task
  if (busy === 'checking' || busy === 'installing') return 'error';

  try {
    await useUpdatesStore.getState().checkAll({ startup: true }); // allow-getstate: one-shot startup task
    const state = useUpdatesStore.getState(); // allow-getstate: one-shot startup task
    const count = selectPendingCount(state);
    if (count > 0) {
      // The banner stays hidden when the user already dismissed these exact versions this session.
      useUpdateBannerStore.getState().announce(state); // allow-getstate: one-shot startup task
      return 'update-available';
    }
    // A failed check says nothing about what is out there: leave the banner as it was.
    if (state.appCheckError || state.catalogError) return 'error';
    useUpdateBannerStore.getState().hide(); // allow-getstate: one-shot startup task
    return 'up-to-date';
  } catch {
    return 'error'; // a failed background-ish check says nothing; the manual check reports errors
  }
}

export async function runStartupUpdateCheck(
  options: { retryDelaysMs?: readonly number[] } = {}
): Promise<StartupUpdateCheckResult> {
  if (!usePreferencesStore.getState().checkUpdatesAtStartup) return 'disabled'; // allow-getstate: one-shot startup task
  const delays = options.retryDelaysMs ?? STARTUP_RETRY_DELAYS_MS;

  let result = await attempt();
  for (const wait of delays) {
    if (result !== 'error') break;
    await sleep(wait);
    // The user may have changed the settings while we waited.
    if (!usePreferencesStore.getState().checkUpdatesAtStartup) return 'disabled'; // allow-getstate: one-shot startup task
    result = await attempt();
  }
  return result;
}

/**
 * Opening the Updates view: with automatic checks and web requests both on, look
 * again when this session has no result yet, the last one failed, or it is old.
 * Returns whether a check was started. Never a recurring timer.
 */
export async function recheckWhenStale(now: number = Date.now()): Promise<boolean> {
  if (!usePreferencesStore.getState().checkUpdatesAtStartup) return false; // allow-getstate: view-open task
  await useNetworkStore.getState().load(); // allow-getstate: view-open task
  if (!useNetworkStore.getState().allowWebRequests) return false; // allow-getstate: view-open task
  const state = useUpdatesStore.getState(); // allow-getstate: view-open task
  if (state.phase === 'checking' || state.phase === 'installing') return false;
  const checkedMs = state.checkedAt ? Date.parse(state.checkedAt) : NaN;
  const failed = Boolean(state.appCheckError || state.catalogError);
  const stale = Number.isNaN(checkedMs) || now - checkedMs > STALE_AFTER_MS;
  if (!stale && !failed) return false;
  await state.checkAll({ startup: true });
  return true;
}

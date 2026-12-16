/**
 * The opt-in "Check for updates at startup" (tasks 0234, 0250).
 *
 * Runs once per launch, only when the user has ticked the preference
 * themselves (default off), and only when "Allow web requests" is on. It makes
 * the same single check as the Updates view (module catalogs AND the app,
 * minus the extension blocklist) and then, at most, raises the top banner
 * (UpdateBanner) for the updates found - it never downloads or installs anything and never
 * opens a dialog by itself.
 */

import { useNetworkStore } from '../stores/useNetworkStore';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import { useUpdateBannerStore } from '../stores/useUpdateBannerStore';
import { useUpdatesStore, selectPendingCount } from '../stores/useUpdatesStore';

export type StartupUpdateCheckResult = 'disabled' | 'offline' | 'unavailable' | 'up-to-date' | 'update-available' | 'error';

export async function runStartupUpdateCheck(): Promise<StartupUpdateCheckResult> {
  if (!usePreferencesStore.getState().checkUpdatesAtStartup) return 'disabled'; // allow-getstate: one-shot startup task

  const network = useNetworkStore.getState(); // allow-getstate: one-shot startup task
  await network.load();
  if (!useNetworkStore.getState().allowWebRequests) return 'offline'; // allow-getstate: one-shot startup task

  try {
    await useUpdatesStore.getState().checkAll({ startup: true }); // allow-getstate: one-shot startup task
    const state = useUpdatesStore.getState(); // allow-getstate: one-shot startup task
    const count = selectPendingCount(state);
    if (count > 0) {
      // The banner stays hidden when the user already dismissed these exact versions this session.
      useUpdateBannerStore.getState().announce(state); // allow-getstate: one-shot startup task
      return 'update-available';
    }
    useUpdateBannerStore.getState().hide(); // allow-getstate: one-shot startup task
    return state.appCheckError && state.catalogError ? 'error' : 'up-to-date';
  } catch {
    return 'error'; // a failed background-ish check says nothing; the manual check reports errors
  }
}

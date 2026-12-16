/**
 * The anonymous usage-stats module's manifest (web): data only, loaded at boot. Off unless the
 * `usageStats` flag is on. The server half (`/api/usage`, `/stats`) is informational here. The
 * beacon never carries text, ids or account data; see `beacon.ts` and the task 0236 design.
 */
import type { FeatureModuleManifest, PreferencesSectionContribution } from '@bible/core/browser';
import { READER_BOOT_EVENT } from '../host/readerHooks';

export const USAGE_STATS_MODULE_ID = 'usage-stats';

export const privacySettingsSection: PreferencesSectionContribution = {
  id: 'privacy',
  title: { key: 'settings.tabs.privacy', fallback: 'Privacy' },
  icon: { kind: 'builtin', name: 'fa-user-shield' },
  order: 85,
};

export const usageStatsManifest: FeatureModuleManifest = {
  id: USAGE_STATS_MODULE_ID,
  flag: 'usageStats',
  platforms: ['web'],
  // The boot probe (binding.ts) activates it after first paint; the reader boot event is the declared
  // fallback, so the manifest check does not flag its hooks as unreachable.
  activationEvents: [READER_BOOT_EVENT],
  hooks: [{ event: 'reader.chapterRendered' }, { event: 'app.didActivate' }],
  contributes: {
    preferencesSections: [privacySettingsSection],
    i18nNamespace: 'usageStats',
    serverRoutes: [
      { id: 'usage-api', path: '/api/usage' },
      { id: 'stats-page', path: '/stats' },
    ],
  },
};

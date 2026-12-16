/**
 * Usage-stats web binding: entry-chunk code, so only lazy loaders and a boot probe. The probe asks
 * for activation after first paint; `module.ts` decides (GPC / DNT / opt-out) whether to do anything.
 */
import type { WebFeatureModule } from '../moduleHost';
import { loadNamespace } from '../../i18n';
import { usageStatsManifest } from './manifest';

export const usageStatsModule: WebFeatureModule = {
  manifest: usageStatsManifest,
  binding: {
    id: 'usage-stats',
    load: () => import('./module'),
    views: {
      'preferences:privacy': async () => {
        await loadNamespace('usageStats');
        return import('./PrivacySettingsView');
      },
    },
  },
  probe: () => ({ activate: true }),
};

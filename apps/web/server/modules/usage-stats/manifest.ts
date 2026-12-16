/** The usage-stats server feature-module manifest (task 0236). Data only. Web only: the desktop app never sends usage data. */

import type { FeatureModuleManifest } from '../../core.js';

export const usageStatsManifest: FeatureModuleManifest = {
  id: 'usage-stats',
  flag: 'usageStats',
  platforms: ['web'],
  activationEvents: ['onStartupFinished'],
  contributes: {
    serverRoutes: [
      { id: 'usage-stats-beacon', path: '/api/usage' },
      { id: 'usage-stats-dashboard', path: '/stats' },
    ],
  },
};

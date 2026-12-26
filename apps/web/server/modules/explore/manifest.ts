/** The Explore server feature-module manifest. Data only. */

import type { FeatureModuleManifest } from '../../core.js';

export const exploreManifest: FeatureModuleManifest = {
  id: 'explore',
  flag: 'explore',
  platforms: ['web'],
  activationEvents: ['onStartupFinished'],
  contributes: {
    serverRoutes: [{ id: 'explore-api', path: '/api/explore' }],
  },
};

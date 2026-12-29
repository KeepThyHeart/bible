/**
 * The Reading plans feature-module manifest (web): data only, loaded at boot.
 * Off by default: the `readingPlans` flag (which needs `localUserDb`). Plans are personal content, so they live in the
 * local user database, the only web store that syncs. For a full trial turn on `audio`, `localUserDb`, `accounts` and
 * `readingPlans` together. Ids are shared (`#/@reading-plans`): never rename them.
 */
import type { AppDescriptor, FeatureModuleManifest } from '@bible/core/browser';

export const READING_PLANS_MODULE_ID = 'reading-plans';
export const READING_PLANS_APP_ID = 'reading-plans';
export const READING_PLANS_FLAG = 'readingPlans';

export const readingPlansDescriptor: AppDescriptor = {
  id: READING_PLANS_APP_ID,
  title: { key: 'apps.readingPlans.title', fallback: 'Reading plans' },
  icon: { kind: 'builtin', name: 'fa-calendar-check' },
  order: 45,
  platforms: ['web'],
  deepLink: { segment: 'reading-plans' },
  lifecycle: { keepAlive: 'never', restore: 'default' },
};

export const readingPlansManifest: FeatureModuleManifest = {
  id: READING_PLANS_MODULE_ID,
  flag: READING_PLANS_FLAG,
  platforms: ['web'],
  contributes: {
    apps: [readingPlansDescriptor],
  },
};

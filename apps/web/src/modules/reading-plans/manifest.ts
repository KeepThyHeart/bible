/**
 * The Reading Plans feature-module manifest (web): data only, loaded at boot. Plans are browsed, listened to
 * and remembered in this browser alone; there is no server half. The app's segment is in links and QR codes
 * made by the desktop app (`@bible/core` `ReadingPlans/planLink.ts`): never rename it.
 */
import type { AppDescriptor, FeatureModuleManifest } from '@bible/core/browser';

export const READING_PLANS_APP_ID = 'reading-plans';

export const readingPlansDescriptor: AppDescriptor = {
  id: READING_PLANS_APP_ID,
  title: { key: 'apps.readingPlans.title', fallback: 'Reading plans' },
  icon: { kind: 'builtin', name: 'fa-calendar-days' },
  order: 15,
  platforms: ['web'],
  deepLink: { segment: 'plans' },
  lifecycle: { keepAlive: 'never', restore: 'default' },
};

export const readingPlansManifest: FeatureModuleManifest = {
  id: 'reading-plans',
  flag: 'readingPlans',
  platforms: ['web'],
  contributes: { apps: [readingPlansDescriptor], i18nNamespace: 'readingPlans' },
};

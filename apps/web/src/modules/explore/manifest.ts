/**
 * The Explore feature-module manifest (web): data only, loaded at boot. Ids, orders and label keys are
 * persisted or shown before the module's code loads: never rename them. The server half
 * (`server/modules/explore`) mounts `/api/explore`; with the server reporting the module off, the client
 * drops all of this. Flag: `explore` (default off, independent of `quiz`).
 */
import type { AppDescriptor, FeatureModuleManifest } from '@bible/core/browser';

export const EXPLORE_MODULE_ID = 'explore';

export const exploreDescriptor: AppDescriptor = {
  id: 'explore',
  title: { key: 'apps.explore.title', fallback: 'Explore' },
  icon: { kind: 'builtin', name: 'fa-compass' },
  order: 22,
  platforms: ['web'],
  deepLink: { segment: 'explore' },
  // Stays mounted while a section is on screen (the page marks the app busy), so Open in Bible and Back lose nothing.
  lifecycle: { keepAlive: 'while-busy', restore: 'default' },
};

export const exploreManifest: FeatureModuleManifest = {
  id: EXPLORE_MODULE_ID,
  flag: 'explore',
  platforms: ['web'],
  contributes: {
    apps: [exploreDescriptor],
    i18nNamespace: 'explore',
    serverRoutes: [{ id: 'explore-api', path: '/api/explore' }],
  },
};

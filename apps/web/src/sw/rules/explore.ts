import type { CacheRule } from '../cacheRules';

const DAY = 60 * 60 * 24;

/**
 * Explore: the badge catalog (tours as data) and the badge pictures. Both are static for a module version and the
 * same for every reader, so a tour already opened keeps working offline. The catalog is kept for one day so an
 * updated module shows up soon (no network-first strategy exists); the pictures are kept longer. Progress is never
 * sent to the server, so nothing user-specific is cached here.
 */
export const EXPLORE_RULES: CacheRule[] = [
  {
    id: 'explore-badges',
    owner: 'explore',
    strategy: 'cache-first',
    pattern: /(^|\/)api\/explore\/badges(\/[A-Za-z0-9._-]+)?(\?|$)/,
    cacheName: 'explore-badges',
    allowApi: true,
    maxEntries: 40,
    maxAgeSeconds: 1 * DAY,
  },
  {
    id: 'explore-art',
    owner: 'explore',
    strategy: 'cache-first',
    pattern: /(^|\/)api\/explore\/art\/[A-Za-z0-9._-]+\/[0-9]+(\?|$)/,
    cacheName: 'explore-art',
    allowApi: true,
    maxEntries: 200,
    maxAgeSeconds: 30 * DAY,
  },
];

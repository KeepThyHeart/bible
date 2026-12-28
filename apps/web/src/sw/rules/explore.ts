import type { CacheRule } from '../cacheRules';

const DAY = 60 * 60 * 24;

/**
 * Explore: the badge catalog (tours as data), the questions of each section opened, and the badge pictures. All are
 * static for a module version and the same for every reader, so a tour already opened keeps working offline. The
 * catalog is kept for one day so an updated module shows up soon (no network-first strategy exists). A section's URL
 * carries the badge version (`v=`), so a changed section is another URL and the kept ones can stay a month; only the
 * sections a person opened are kept, and the oldest go first. A badge's catalog of names, forms and spoken words
 * (`/badges/<key>/catalog?v=`, up to about 100 KB before compression) is loaded once with the first step of a badge and
 * follows the same rule, so a tour already opened still plays offline. The pictures are kept longest. Progress and the testing
 * key are never cached: `POST /api/explore/testing` is not a GET and matches no rule.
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
    id: 'explore-sections',
    owner: 'explore',
    strategy: 'cache-first',
    pattern: /(^|\/)api\/explore\/badges\/[A-Za-z0-9._-]+\/sections\/[a-z0-9-]+(\?|$)/,
    cacheName: 'explore-sections',
    allowApi: true,
    maxEntries: 120,
    maxAgeSeconds: 30 * DAY,
  },
  {
    id: 'explore-catalog',
    owner: 'explore',
    strategy: 'cache-first',
    pattern: /(^|\/)api\/explore\/badges\/[A-Za-z0-9._-]+\/catalog(\?|$)/,
    cacheName: 'explore-catalogs',
    allowApi: true,
    maxEntries: 12,
    maxAgeSeconds: 30 * DAY,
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

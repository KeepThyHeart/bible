/**
 * Route order in the service worker (src/sw.ts).
 *
 * Workbox's router answers with the first registered route that matches. The
 * precache route matches navigations too (`/` -> precached `index.html` via
 * directoryIndex, `/present/solo` -> `present/solo.html` via cleanURLs), so if it
 * is registered before the network-first navigation route, every visit to `/`
 * is answered from the cache. That is what production did: a returning visitor
 * booted the previous build after each deploy, found it stale, and waited on the
 * update with a blank page.
 *
 * The worker cannot be imported here (it runs top-level `self.*` calls), so this
 * reads the source, like the other worker checks in cacheRules.test.ts.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect } from 'vitest';

const src = readFileSync(resolve(__dirname, '../sw.ts'), 'utf8')
  // Comments mention the function names; only code counts.
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

describe('service worker route order', () => {
  it('does not use precacheAndRoute (it registers the precache route too early)', () => {
    expect(src).not.toMatch(/\bprecacheAndRoute\s*\(/);
  });

  it('registers the precache route only after the navigation route', () => {
    const nav = src.search(/registerRoute\(\s*new NavigationRoute\(/);
    const precacheRoute = src.search(/\baddRoute\s*\(/);
    expect(nav).toBeGreaterThan(-1);
    expect(precacheRoute).toBeGreaterThan(nav);
  });
});

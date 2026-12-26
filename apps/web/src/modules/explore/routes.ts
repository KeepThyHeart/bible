/**
 * Explore's routes: the part of the URL after `#/@explore/`. The whole UI state that matters for System
 * Back lives here, so Back closes About, then goes up a breadcrumb level, then leaves Explore.
 *
 *   ''                                   home
 *   'b/<badge>'                          badge page
 *   'b/<badge>/s/<section>'              section
 *   'b/<badge>/s/<section>/about'        About this section (dialog or sheet over the section)
 *   'b/<badge>/about/<section>'          About this section (over the badge page)
 *   'b/<badge>/r/<level>'                final review
 */
export type ExploreRoute =
  | { page: 'home' }
  | { page: 'badge'; badge: string; about?: string }
  | { page: 'section'; badge: string; section: string; about?: boolean }
  | { page: 'review'; badge: string; level: number };

export const routeTo = {
  home: () => '',
  badge: (badge: string) => `b/${encodeURIComponent(badge)}`,
  section: (badge: string, section: string) => `b/${encodeURIComponent(badge)}/s/${encodeURIComponent(section)}`,
  aboutOnSection: (badge: string, section: string) => `${routeTo.section(badge, section)}/about`,
  aboutOnBadge: (badge: string, section: string) => `${routeTo.badge(badge)}/about/${encodeURIComponent(section)}`,
  review: (badge: string, level: number) => `${routeTo.badge(badge)}/r/${level}`,
};

export function parseRoute(route: string): ExploreRoute {
  const p = route.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  if (p[0] !== 'b' || !p[1]) return { page: 'home' };
  const badge = p[1];
  if (p[2] === 's' && p[3]) return { page: 'section', badge, section: p[3], ...(p[4] === 'about' ? { about: true } : {}) };
  if (p[2] === 'r' && p[3] && /^[1-3]$/.test(p[3])) return { page: 'review', badge, level: Number(p[3]) };
  if (p[2] === 'about' && p[3]) return { page: 'badge', badge, about: p[3] };
  return { page: 'badge', badge };
}

/** Where the user goes on "up one level" from a route (breadcrumb parent), or null from home. */
export function parentRoute(r: ExploreRoute): string | null {
  switch (r.page) {
    case 'home': return null;
    case 'badge': return r.about ? routeTo.badge(r.badge) : routeTo.home();
    case 'section': return r.about ? routeTo.section(r.badge, r.section) : routeTo.badge(r.badge);
    case 'review': return routeTo.badge(r.badge);
  }
}

export interface ExploreNav {
  /** Push a route (a new history entry). */
  go(route: string): void;
  /** Replace the current entry. */
  replace(route: string): void;
  /** History back (closes a dialog, goes up a level). */
  back(): void;
}

/**
 * Explore's routes: the part of the URL after `#/@explore/`. The whole UI state that matters for System
 * Back lives here, so Back closes About, then goes up a breadcrumb level, then leaves Explore.
 *
 *   ''                                   home
 *   'b/<badge>'                          badge page
 *   'b/<badge>/s/<section>'              section
 *   'b/<badge>/s/<section>/about'        About this section (dialog or sheet over the section)
 *   'b/<badge>/about/<section>'          About this section (over the badge page)
 *   'b/<badge>/r/<level>'                final review (a module without steps)
 *   'b/<badge>/s/<section>/<step>'       a step; '/replay' and '/testout' after it
 *   'b/<badge>/s/<section>/review'       the section's next due review
 *   'review'                             every due review, as one sitting
 *   'b/<badge>/r/<level>/<stage>'        a badge or star review stage; '/practise' after it
 *   'testing/<key>'                      turns the testing switch on (asks the server)
 */
export type ExploreRoute =
  | { page: 'home' }
  | { page: 'badge'; badge: string; about?: string }
  | { page: 'section'; badge: string; section: string; about?: boolean }
  | { page: 'review'; badge: string; level: number }
  | { page: 'step'; badge: string; section: string; step: string; mode: 'play' | 'replay' | 'testout' }
  | { page: 'sectionReview'; badge: string; section: string }
  | { page: 'dueReviews' }
  | { page: 'stage'; badge: string; level: number; stage: number; practise: boolean }
  | { page: 'testing'; key: string };

/** Step keys that cannot be used because a route word takes their place. */
export const RESERVED_STEP_KEYS = ['about', 'review'] as const;

export const routeTo = {
  home: () => '',
  badge: (badge: string) => `b/${encodeURIComponent(badge)}`,
  section: (badge: string, section: string) => `b/${encodeURIComponent(badge)}/s/${encodeURIComponent(section)}`,
  aboutOnSection: (badge: string, section: string) => `${routeTo.section(badge, section)}/about`,
  aboutOnBadge: (badge: string, section: string) => `${routeTo.badge(badge)}/about/${encodeURIComponent(section)}`,
  review: (badge: string, level: number) => `${routeTo.badge(badge)}/r/${level}`,
  step: (badge: string, section: string, step: string, mode: 'play' | 'replay' | 'testout' = 'play') =>
    `${routeTo.section(badge, section)}/${encodeURIComponent(step)}${mode === 'play' ? '' : `/${mode}`}`,
  sectionReview: (badge: string, section: string) => `${routeTo.section(badge, section)}/review`,
  dueReviews: () => 'review',
  stage: (badge: string, level: number, stage: number, practise = false) =>
    `${routeTo.badge(badge)}/r/${level}/${stage}${practise ? '/practise' : ''}`,
  testing: (key: string) => `testing/${encodeURIComponent(key)}`,
};

export function parseRoute(route: string): ExploreRoute {
  const p = route.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  if (p[0] === 'review' && !p[1]) return { page: 'dueReviews' };
  if (p[0] === 'testing' && p[1]) return { page: 'testing', key: p[1] };
  if (p[0] !== 'b' || !p[1]) return { page: 'home' };
  const badge = p[1];
  if (p[2] === 's' && p[3]) {
    const section = p[3];
    if (p[4] === 'about') return { page: 'section', badge, section, about: true };
    if (p[4] === 'review') return { page: 'sectionReview', badge, section };
    if (p[4]) return { page: 'step', badge, section, step: p[4], mode: p[5] === 'replay' ? 'replay' : p[5] === 'testout' ? 'testout' : 'play' };
    return { page: 'section', badge, section };
  }
  if (p[2] === 'r' && p[3] && /^[1-3]$/.test(p[3])) {
    if (p[4] && /^[1-3]$/.test(p[4])) return { page: 'stage', badge, level: Number(p[3]), stage: Number(p[4]), practise: p[5] === 'practise' };
    return { page: 'review', badge, level: Number(p[3]) };
  }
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
    case 'step': return routeTo.section(r.badge, r.section);
    case 'sectionReview': return routeTo.badge(r.badge);
    case 'dueReviews': return routeTo.home();
    case 'stage': return routeTo.badge(r.badge);
    case 'testing': return routeTo.home();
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

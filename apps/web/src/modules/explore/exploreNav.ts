import { formatAppLink, parseAppLink } from '@bible/core/browser';
import { parentRoute, parseRoute } from './routes';
import type { ExploreNav } from './routes';

const SEGMENT = 'explore';
const CHECK_MS = 300;

/** The Explore route in the URL (`#/@explore/<route>`), or null when another app owns the hash. */
export function routeFromHash(): string | null {
  const link = parseAppLink(window.location.hash);
  return link && link.segment === SEGMENT ? link.route : null;
}

/** The route this history entry was pushed from, if it says so. Only then is the entry below it that page. */
export function exploreFrom(): string | undefined {
  const s = history.state as { exploreFrom?: unknown } | null;
  return s && typeof s === 'object' && typeof s.exploreFrom === 'string' ? s.exploreFrom : undefined;
}

export function writeRoute(route: string, mode: 'push' | 'replace', from?: string): void {
  const url = formatAppLink(SEGMENT, route);
  try {
    if (mode === 'push') history.pushState({ exploreFrom: from ?? '' }, '', url);
    else {
      // The entry below does not change when this one shows another page; it stops being true only when it names the page itself.
      const keep = exploreFrom();
      history.replaceState(keep !== undefined && keep !== route ? { exploreFrom: keep } : null, '', url);
    }
  } catch {
    window.location.hash = url.slice(1);
  }
}

const isAbove = (here: string, r: string): boolean => {
  for (let p = parentRoute(parseRoute(here)); p !== null; p = parentRoute(parseRoute(p))) if (p === r) return true;
  return false;
};

export interface NavHost {
  /** Put a route on screen. */
  setRoute(route: string): void;
  /** Just before `go` leaves `here` for `to`. */
  beforeGo?(here: string, to: string, up: boolean): void;
}

export interface ExploreHistoryNav extends ExploreNav {
  /** Call on every popstate, before reading the hash: finishes an "up" that did not land where it should. */
  onHistory(): void;
  /** Stop the pending check (unmount). */
  dispose(): void;
}

/**
 * Explore's navigation over the browser history. Every entry it pushes records the route it was pushed from, so a
 * breadcrumb goes up with Back only when the entry below really is that page; otherwise (a trip to the Bible and
 * back, a reload, a link) it replaces the entry. Either way the page wanted is on screen and Explore is never left.
 */
export function createExploreNav(host: NavHost): ExploreHistoryNav {
  let pending: { to: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = (r: string) => { host.setRoute(r); window.scrollTo?.(0, 0); };
  const settle = () => {
    const p = pending;
    pending = null;
    clearTimeout(timer);
    if (p && routeFromHash() !== p.to) { writeRoute(p.to, 'replace'); show(p.to); }
  };
  return {
    go(r) {
      const here = routeFromHash() ?? '';
      if (r === here) return;
      const up = isAbove(here, r);
      host.beforeGo?.(here, r, up);
      if (!up) { writeRoute(r, 'push', here); show(r); return; }
      if (exploreFrom() === r) {
        pending = { to: r };
        clearTimeout(timer);
        timer = setTimeout(settle, CHECK_MS);
        history.back();
        return;
      }
      writeRoute(r, 'replace');
      show(r);
    },
    replace(r) { writeRoute(r, 'replace'); show(r); },
    back() { history.back(); },
    onHistory() { if (pending) settle(); },
    dispose() { pending = null; clearTimeout(timer); },
  };
}

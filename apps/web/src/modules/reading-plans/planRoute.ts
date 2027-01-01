/**
 * The app's own pages in the URL (`#/@plans/<route>`), so the phone's Back button closes a sheet or goes up a page.
 * '' the current plan (or the list), `all` the list, `<plan>` a plan, `<plan>/days` its days, `<plan>/catch-up`.
 * A scanned link (`s/…`, `c/…`) is read once and replaced, so a reload cannot apply it again.
 */
import { useEffect, useState } from 'preact/hooks';
import { formatAppLink, parseAppLink, ReadingPlans } from '@bible/core/browser';

const SEGMENT = ReadingPlans.PLAN_LINK_SEGMENT;
const listeners = new Set<() => void>();

const routeInUrl = (): string | null => {
  const link = parseAppLink(window.location.hash);
  return link?.segment === SEGMENT ? link.route : null;
};

export function goTo(route: string, mode: 'push' | 'replace' = 'push'): void {
  const url = formatAppLink(SEGMENT, route);
  if (mode === 'push') history.pushState(null, '', url); else history.replaceState(null, '', url);
  for (const fn of [...listeners]) fn();
}

export function useRoute(): string {
  const [route, setRoute] = useState(() => routeInUrl() ?? '');
  useEffect(() => {
    const read = (): void => { const r = routeInUrl(); if (r !== null) setRoute(r); };
    listeners.add(read);
    window.addEventListener('popstate', read);
    window.addEventListener('hashchange', read);
    return () => {
      listeners.delete(read);
      window.removeEventListener('popstate', read);
      window.removeEventListener('hashchange', read);
    };
  }, []);
  return route;
}

export const isLinkRoute = (route: string): boolean => /^[sc]\//.test(route);

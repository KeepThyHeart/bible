import { useEffect, useRef } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import type { ExploreNav } from './routes';

export interface Crumb {
  label: string;
  /** Route to go to; the last crumb has none. */
  route?: string;
}

/**
 * Breadcrumbs with the shared `.kth-crumbs` classes ("Explore > Genesis > Noah and the flood"). The last
 * crumb is the page heading (`h1`, tabindex -1) and takes focus when the page changes.
 */
export function Crumbs({ items, nav, focusKey }: { items: Crumb[]; nav: ExploreNav; focusKey?: string }) {
  const { t } = useTranslation();
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h1.current?.focus({ preventScroll: true }); }, [focusKey ?? items.map((i) => i.label).join('/')]);
  return (
    <nav class="kth-crumbs" aria-label={t('explore.crumbs.label')}>
      <ol class="kth-crumbs__list">
        {items.map((c, i) => (i < items.length - 1 ? (
          <>
            <li class="kth-crumbs__item"><button type="button" class="kth-crumbs__link" onClick={() => nav.go(c.route ?? '')}>{c.label}</button></li>
            <li class="kth-crumbs__item kth-crumbs__sep" aria-hidden="true">{'\u203A'}</li>
          </>
        ) : (
          <li class="kth-crumbs__item"><h1 class="kth-crumbs__current" tabIndex={-1} aria-current="page" ref={h1}>{c.label}</h1></li>
        )))}
      </ol>
    </nav>
  );
}

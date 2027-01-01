import { useEffect, useRef } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import type { ExploreNav } from './routes';

export interface Crumb {
  label: string;
  /** Route to go to; the last crumb has none. */
  route?: string;
}

export interface CrumbsProps {
  items: Crumb[];
  nav: ExploreNav;
  focusKey?: string;
  /** The page has its own visible h1 (a step's head): the last crumb is plain text then. */
  noHeading?: boolean;
}

/**
 * The one breadcrumb of every Explore page: Explore > badge > section > step. One line; the earlier crumbs keep their
 * words and the last one is cut with an ellipsis. Each link is a tap target at least 40px high. The last crumb is the page
 * heading (`h1`, tabindex -1) and takes focus when the page changes, unless the page has a heading of its own.
 */
export function Crumbs({ items, nav, focusKey, noHeading }: CrumbsProps) {
  const { t } = useTranslation();
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h1.current?.focus({ preventScroll: true }); }, [focusKey ?? items.map((i) => i.label).join('/')]);
  return (
    <nav class="explore-crumbs kth-crumbs" aria-label={t('explore.crumbs.label')}>
      <ol class="explore-crumbs__list kth-crumbs__list">
        {items.map((c, i) => (i < items.length - 1 ? (
          <>
            <li class="explore-crumbs__item kth-crumbs__item"><button type="button" class="explore-crumbs__link kth-crumbs__link" onClick={() => nav.go(c.route ?? '')}>{c.label}</button></li>
            <li class="explore-crumbs__sep kth-crumbs__item kth-crumbs__sep" aria-hidden="true">{'\u203A'}</li>
          </>
        ) : (
          <li class="explore-crumbs__item explore-crumbs__item--last kth-crumbs__item">
            {noHeading
              ? <span class="explore-crumbs__current" aria-current="page">{c.label}</span>
              : <h1 class="explore-crumbs__current kth-crumbs__current" tabIndex={-1} aria-current="page" ref={h1}>{c.label}</h1>}
          </li>
        )))}
      </ol>
    </nav>
  );
}

/** The page's title under the crumbs: its heading, which takes focus when the page changes. */
export function PageTitle({ text }: { text: string }) {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h1.current?.focus({ preventScroll: true }); }, [text]);
  return <h1 class="explore-title" tabIndex={-1} ref={h1}>{text}</h1>;
}

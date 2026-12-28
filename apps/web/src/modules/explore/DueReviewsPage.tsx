import type { Explore } from '@bible/core/browser';
import type { ExploreNav } from './routes';

export interface DueReviewsPageProps { ctl: Explore.ExploreController; nav: ExploreNav }

/** Placeholder: replaced by its work package. */
export function DueReviewsPage(_props: DueReviewsPageProps) {
  return <div class="explore-app explore-app--message" role="status" />;
}

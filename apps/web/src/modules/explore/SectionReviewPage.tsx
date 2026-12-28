import type { Explore } from '@bible/core/browser';
import type { ExploreNav } from './routes';

export interface SectionReviewPageProps { ctl: Explore.ExploreController; nav: ExploreNav; badgeKey: string; sectionKey: string }

/** Placeholder: replaced by its work package. */
export function SectionReviewPage(_props: SectionReviewPageProps) {
  return <div class="explore-app explore-app--message" role="status" />;
}

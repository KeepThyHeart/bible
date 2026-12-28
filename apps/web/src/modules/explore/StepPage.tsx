import type { Explore } from '@bible/core/browser';
import type { ExploreNav } from './routes';

export interface StepPageProps { ctl: Explore.ExploreController; nav: ExploreNav; badgeKey: string; sectionKey: string; stepKey: string; mode: 'play' | 'replay' | 'testout' }

/** Placeholder: replaced by its work package. */
export function StepPage(_props: StepPageProps) {
  return <div class="explore-app explore-app--message" role="status" />;
}

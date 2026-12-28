import type { Explore } from '@bible/core/browser';
import type { ExploreNav } from './routes';

export interface StagePageProps { ctl: Explore.ExploreController; nav: ExploreNav; badgeKey: string; level: number; stage: number; practise: boolean }

/** Placeholder: replaced by its work package. */
export function StagePage(_props: StagePageProps) {
  return <div class="explore-app explore-app--message" role="status" />;
}

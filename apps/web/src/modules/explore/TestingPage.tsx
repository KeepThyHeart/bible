import type { Explore } from '@bible/core/browser';
import type { ExploreNav } from './routes';

export interface TestingPageProps { ctl: Explore.ExploreController; nav: ExploreNav; keyText: string }

/** Placeholder: replaced by its work package. */
export function TestingPage(_props: TestingPageProps) {
  return <div class="explore-app explore-app--message" role="status" />;
}

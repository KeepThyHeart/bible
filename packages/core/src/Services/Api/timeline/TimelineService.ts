import type { ITimelineDataProvider, TimelineDataset } from '../../../Timeline/types';

import type { ServiceContext } from '../ServiceContext';
import type { SyncOf } from '../types';

/**
 * The installed timeline module as one `TimelineDataset`. The dataset is static for the life of
 * an installed module version, so a non-null result is memoised; `null` (no module installed) is
 * deliberately not, so a module installed later is picked up. Hosts that cache `null` (web) do it
 * in their own route.
 */
export class TimelineService implements SyncOf<ITimelineDataProvider> {
  private cached: TimelineDataset | null = null;

  constructor(private ctx: ServiceContext) {}

  getDataset(): TimelineDataset | null {
    if (this.cached) return this.cached;
    const repo = this.ctx.modules.single('timeline');
    if (!repo) return null;
    this.cached = repo.getDataset();
    return this.cached;
  }

  /** Drop the memoised dataset (module installed, removed or closed). */
  reset(): void {
    this.cached = null;
  }
}

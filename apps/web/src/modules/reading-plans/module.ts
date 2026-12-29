/**
 * The Reading plans module's code (lazy chunk). The app adds nothing to the host beyond its page, so activation has
 * nothing to register; the plan service opens when the page first shows.
 */
import type { FeatureModuleContext } from '@bible/core/browser';

export async function activate(ctx: FeatureModuleContext): Promise<void> {
  void ctx;
}

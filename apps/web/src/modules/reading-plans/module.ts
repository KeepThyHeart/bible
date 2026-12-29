/**
 * The Reading plans module's code (lazy chunk). The app adds nothing to the host beyond its page, so activation only
 * reminds the user, once, of a listening that still waits for its "Mark as done?" answer.
 */
import type { FeatureModuleContext } from '@bible/core/browser';

export async function activate(ctx: FeatureModuleContext): Promise<void> {
  void ctx;
  try {
    await (await import('./pendingNotice')).showPendingNotice();
  } catch { /* a reminder must never break start-up */ }
}

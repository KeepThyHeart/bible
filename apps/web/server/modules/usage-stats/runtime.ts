/**
 * Holds the one stop hook of the usage-stats runtime, so `server/index.ts` can
 * flush and close on shutdown without importing the route file (which must stay
 * unimported when the module is off).
 */
let stopper: (() => void) | undefined;

export function setUsageStatsStopper(fn: (() => void) | undefined): void {
  stopper = fn;
}

/** Flush today's counts and close the store. Safe to call when the module never started. */
export function stopUsageStats(): void {
  const fn = stopper;
  stopper = undefined;
  try { fn?.(); } catch { /* shutting down */ }
}

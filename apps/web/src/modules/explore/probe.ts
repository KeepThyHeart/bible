import { TESTING_STORAGE_KEY } from './exploreService';

/**
 * Browser checks read the question being asked from `window.__exploreQ`. Works only while the testing switch is on (the
 * same local-storage key the switch uses) and `window.__exploreProbe` is set; otherwise nothing is exposed.
 */
export function exposeProbe(question: unknown): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { __exploreProbe?: boolean; __exploreQ?: unknown };
  if (!w.__exploreProbe) return;
  let on = false;
  try { on = typeof localStorage !== 'undefined' && localStorage.getItem(TESTING_STORAGE_KEY) === '1'; } catch { on = false; }
  if (on) w.__exploreQ = question;
}

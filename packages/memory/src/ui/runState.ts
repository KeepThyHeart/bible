/**
 * What the Start practicing card remembers between chunks (task 0287): the minutes practiced so far,
 * for Home and for each list page. Session only: it is not stored, and it is gone when the app closes.
 * Module-level on purpose, so it survives a redraw and a trip through practice.
 */
import type { PracticeClock } from './practiceClock';

const done = new Map<string, number>();

/** The card's key: `home` or `list:{id}`. */
export const runScope = (listId?: number | null): string => (listId === undefined || listId === null ? 'home' : `list:${listId}`);

/** Minutes practiced in this session on this scope; 0 when none. */
export function minutesDone(scope: string): number {
  return done.get(scope) ?? 0;
}

/** Adds a finished chunk; counts at least one minute for any practice. Returns the new total. */
export function addChunk(scope: string, clock: PracticeClock, now: number): number {
  clock.pause(now);
  const used = clock.usedAt(now);
  const add = used <= 0 ? 0 : Math.max(1, Math.round(used / 60_000));
  const total = (done.get(scope) ?? 0) + add;
  if (total > 0) done.set(scope, total);
  return total;
}

/** "Done for today": the card goes back to normal. */
export function clearChunks(scope: string): void {
  done.delete(scope);
}

export function resetRunState(): void {
  done.clear();
}

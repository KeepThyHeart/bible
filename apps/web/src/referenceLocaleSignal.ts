/**
 * A tiny change signal for the extra reference locales (`setExtraReferenceLocales` in
 * constants.ts), kept in its own module so `useReferenceDataVersion` can subscribe
 * without importing constants. Bumps a version that memoized alias tables depend on.
 */
let version = 0;
const listeners = new Set<() => void>();

export function extraReferenceLocalesVersion(): number {
  return version;
}

export function notifyExtraReferenceLocalesChanged(): void {
  version++;
  for (const l of [...listeners]) l();
}

/** Subscribe to changes of the extra reference locales; returns the unsubscribe. */
export function onExtraReferenceLocalesChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

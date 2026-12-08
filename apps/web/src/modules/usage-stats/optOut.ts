/** The opt-out preference: a boolean in localStorage (a preference, not an id). Import-light; used by module and view. */
export const OPT_OUT_KEY = 'kth.usage.optOut';

export function isOptedOut(): boolean {
  try { return localStorage.getItem(OPT_OUT_KEY) === '1'; } catch { return false; }
}

export function setOptedOut(out: boolean): void {
  try {
    if (out) localStorage.setItem(OPT_OUT_KEY, '1');
    else localStorage.removeItem(OPT_OUT_KEY);
  } catch { /* storage unavailable: the choice lasts until reload at most */ }
  for (const fn of listeners) fn(out);
}

const listeners = new Set<(out: boolean) => void>();
export function onOptOutChange(fn: (out: boolean) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** True when the browser asks not to be tracked (Global Privacy Control or Do Not Track). */
export function browserAsksNotToTrack(): boolean {
  if (typeof navigator === 'undefined') return false;
  const n = navigator as Navigator & { globalPrivacyControl?: boolean };
  return n.globalPrivacyControl === true || n.doNotTrack === '1';
}

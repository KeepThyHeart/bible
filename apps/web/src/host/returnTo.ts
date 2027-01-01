/**
 * "Back to <app>": an app that sends the person into the reader (Explore's Open in Bible) leaves a note here, and
 * the reader shows a bar with a way back until it is used or dismissed. Kept for the browser tab only
 * (sessionStorage), so a reload in the reader keeps it and a new tab never has it.
 */
export interface ReturnNote {
  readonly appId: string;
  /** The part of the app's URL after `#/@app/`. */
  readonly route: string;
  /** The words on the button, already in the person's language. */
  readonly label: string;
  /** The passage the person was sent to: a phone's Back press returns to the app once the reader is back on it. */
  readonly at?: { readonly book: number; readonly chapter: number };
  /** Mark of the app's own history entry (see `returnToApp`). */
  readonly mark?: string;
}

const KEY = 'kth.returnTo';
const listeners = new Set<() => void>();

function parse(raw: string | null): ReturnNote | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ReturnNote>;
    if (typeof v.appId !== 'string' || typeof v.route !== 'string' || typeof v.label !== 'string') return null;
    const at = v.at && typeof v.at.book === 'number' && typeof v.at.chapter === 'number' ? { book: v.at.book, chapter: v.at.chapter } : undefined;
    return { appId: v.appId, route: v.route, label: v.label, ...(at ? { at } : {}), ...(typeof v.mark === 'string' ? { mark: v.mark } : {}) };
  } catch {
    return null;
  }
}

export function getReturnNote(): ReturnNote | null {
  try { return parse(sessionStorage.getItem(KEY)); } catch { return null; }
}

export function setReturnNote(note: ReturnNote): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(note)); } catch { /* private mode: no bar */ }
  for (const fn of listeners) fn();
}

export function clearReturnNote(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* nothing to clear */ }
  for (const fn of listeners) fn();
}

export function subscribeReturnNote(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

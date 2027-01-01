import { openApp } from './appHost';
import { clearReturnNote } from './returnTo';
import type { ReturnNote } from './returnTo';

/** Longest wait for the browser to step back. */
const WAIT_MS = 500;
/** Browsers stop counting here: `history.length` tells nothing any more. */
const FULL = 50;

const markHere = (): unknown => (window.history.state as { returnMark?: unknown } | null)?.returnMark;

/**
 * Marks the history entry on screen as the one to return to and adds an entry on top for the reader to write its own URL in. Call it
 * just before leaving for the reader; the result goes into the return note.
 */
export function leaveEntryForReader(): ReturnNote['entry'] {
  const mark = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    window.history.replaceState({ ...(window.history.state as object | null), returnMark: mark }, '', window.location.href);
    window.history.pushState(null, '', window.location.href);
    return { mark, length: window.history.length };
  } catch { return undefined; }
}

/** Steps back to the marked entry over whatever the reader added. False when it is not where it should be. */
function stepBack(entry: NonNullable<ReturnNote['entry']>): Promise<boolean> {
  // The entry lies one below the top at the time of leaving; now the reader's entries lie on it too.
  const steps = window.history.length - entry.length + 1;
  if (steps < 1 || window.history.length >= FULL) return Promise.resolve(false);
  return new Promise((done) => {
    const end = (ok: boolean) => { clearTimeout(timer); window.removeEventListener('popstate', onPop); done(ok); };
    const onPop = () => end(markHere() === entry.mark);
    const timer = setTimeout(() => end(false), WAIT_MS);
    window.addEventListener('popstate', onPop);
    window.history.go(-steps);
  });
}

/**
 * Back to the app that sent the person to the reader. It goes back in the history rather than opening the app on top of it: from
 * there the browser's Back goes up inside the app and does not pass through the reader again. Where that fails (a full history, a
 * reload in a new tab, steps back inside the reader) the app is opened on top, as from a menu.
 */
export async function returnToApp(note: ReturnNote): Promise<void> {
  clearReturnNote();
  if (note.entry && await stepBack(note.entry)) return;
  await openApp(note.appId, note.route);
}

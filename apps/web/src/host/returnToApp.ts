import { parseAppLink } from '@bible/core/browser';
import { openApp } from './appHost';
import { clearReturnNote } from './returnTo';
import type { ReturnNote } from './returnTo';

/** Longest wait for one step back of the browser. */
const WAIT_MS = 500;
/** More entries than this on top of the app's page: open the app instead. */
const MOST_STEPS = 60;

const markHere = (): unknown => (window.history.state as { returnMark?: unknown } | null)?.returnMark;

/**
 * Marks the history entry on screen as the one to return to and adds an entry on top for the reader to write its own URL in. Call it
 * just before leaving for the reader; the result goes into the return note.
 */
export function leaveEntryForReader(): string | undefined {
  const mark = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    window.history.replaceState({ ...(window.history.state as object | null), returnMark: mark }, '', window.location.href);
    window.history.pushState(null, '', window.location.href);
    return mark;
  } catch { return undefined; }
}

/**
 * Steps back entry by entry to the marked one. One at a time, because nothing tells how far up the history the reader stands (a Back
 * inside it leaves `history.length` as it was): a longer jump could leave the site. The marked entry lies below as long as the note
 * exists, so it is met before the site's first entry. The entries passed on the way are nobody's navigation: their events stop here.
 * False when it is not met; the page then stands at some entry of the site.
 */
async function stepBack(mark: string, route: string): Promise<boolean> {
  let wake: (() => void) | null = null;
  let arrived = false;
  const onPop = (e: Event) => { arrived = markHere() === mark; if (!arrived) e.stopImmediatePropagation(); wake?.(); };
  const onHash = (e: Event) => { if (!arrived) e.stopImmediatePropagation(); };
  window.addEventListener('popstate', onPop, true);
  window.addEventListener('hashchange', onHash, true);
  try {
    for (let n = 0; n < MOST_STEPS; n++) {
      const moved = await new Promise<boolean>((done) => {
        const timer = setTimeout(() => done(false), WAIT_MS);
        wake = () => { clearTimeout(timer); done(true); };
        window.history.back();
      });
      if (!moved) return false;
      if (arrived) return true;
      // Another page of an app: the marked entry was passed or never there.
      const link = parseAppLink(window.location.hash);
      if (link && link.route !== route) return false;
      // The hashchange of this step comes after its popstate: let it be stopped too.
      await new Promise((done) => setTimeout(done, 0));
    }
    return false;
  } finally {
    window.removeEventListener('popstate', onPop, true);
    window.removeEventListener('hashchange', onHash, true);
  }
}

/**
 * Back to the app that sent the person to the reader. It goes back in the history rather than opening the app on top of it: from
 * there the browser's Back goes up inside the app and does not pass through the reader again. Where that fails the app is opened on
 * top, as from a menu.
 */
export async function returnToApp(note: ReturnNote): Promise<void> {
  clearReturnNote();
  if (note.mark && await stepBack(note.mark, note.route)) return;
  await openApp(note.appId, note.route);
}

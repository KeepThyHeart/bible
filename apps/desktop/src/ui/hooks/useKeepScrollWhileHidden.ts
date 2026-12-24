import { useEffect, useRef } from 'react';

/** The slice of dockview's panel api this hook uses. */
export interface VisibilityApi {
  readonly isVisible?: boolean;
  onDidVisibilityChange?: (cb: (event: { isVisible: boolean }) => void) => { dispose(): void };
}

/**
 * Keeps a pane's scroll position when its dockview tab is hidden and shown again.
 *
 * Dockview's default renderer ('onlyWhenVisible') takes a hidden tab's content out of the
 * document, and an element put back into the document starts at scrollTop 0. So switching to
 * another tab and back showed the chapter from its top, not the verse being read.
 *
 * The position (of the container, or of a scroller inside it, as in Parallel view) is recorded
 * while the tab is shown (by the time dockview reports the tab hidden, its content is already
 * detached and reads 0), and written back once the tab is shown again.
 * `contentKey` names what is on screen: if it changed while the tab was hidden (e.g. a linked
 * pane followed another one), the old offset means nothing, and `onContentChangedWhileHidden`
 * runs instead.
 */
export function useKeepScrollWhileHidden(
  api: VisibilityApi | null | undefined,
  scrollRef: React.RefObject<HTMLElement | null>,
  contentKey: string,
  onContentChangedWhileHidden?: (el: HTMLElement) => void,
): void {
  const savedRef = useRef<{ scroller: HTMLElement; top: number; key: string } | null>(null);
  const visibleRef = useRef(api?.isVisible !== false);
  const keyRef = useRef(contentKey);
  keyRef.current = contentKey;
  const changedRef = useRef(onContentChangedWhileHidden);
  changedRef.current = onContentChangedWhileHidden;

  // Record the offset on every scroll while shown. No dependency list: the scroll container can
  // mount after the first render (loading states), so the ref is read after every commit.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    // Capture, so a scroller nested inside (Parallel view has its own) is recorded too.
    const onScroll = (e: Event) => {
      if (!visibleRef.current || !el.isConnected) return;
      const scroller = e.target instanceof HTMLElement ? e.target : el;
      savedRef.current = { scroller, top: scroller.scrollTop, key: keyRef.current };
    };
    el.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => el.removeEventListener('scroll', onScroll, { capture: true });
  });

  useEffect(() => {
    if (!api?.onDidVisibilityChange) return undefined;
    let frame = 0;
    let keyWhenHidden: string | null = null;
    const sub = api.onDidVisibilityChange(({ isVisible }) => {
      if (isVisible === visibleRef.current) return;
      visibleRef.current = isVisible;
      cancelAnimationFrame(frame);
      if (!isVisible) {
        keyWhenHidden = keyRef.current;
        return;
      }
      const saved = savedRef.current;
      const hiddenKey = keyWhenHidden;
      // Wait a frame: the content has just been put back and may not be laid out yet.
      frame = requestAnimationFrame(() => {
        const el = scrollRef.current;
        if (!el) return;
        if (hiddenKey !== keyRef.current) {
          changedRef.current?.(el);
        } else if (saved && saved.key === keyRef.current && saved.scroller.isConnected) {
          saved.scroller.scrollTop = saved.top;
        }
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      sub.dispose();
    };
  }, [api, scrollRef]);
}

/**
 * The same, for a pane that has no single "what is on screen" key to compare: every pane other than
 * the Bible (Commentary, Dictionary, Books, Search, Notes, Topics, ...), applied once around the
 * pane's content (`PanelContentRenderer`).
 *
 * Whether the content changed while the tab was hidden is read from the content itself: React
 * still updates a hidden tab's (detached) elements, so a MutationObserver sees a new verse's
 * commentary, a new dictionary entry or new search results arrive. Any change of text or elements
 * while hidden means the old offset belongs to something else, and the pane is left as it comes
 * back (at the top, a fresh view). Only an untouched pane gets its place back.
 */
export function useKeepPaneScrollWhileHidden(
  api: VisibilityApi | null | undefined,
  rootRef: React.RefObject<HTMLElement | null>,
  enabled = true,
): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root || !api?.onDidVisibilityChange) return undefined;

    let visible = api.isVisible !== false;
    let saved: { scroller: HTMLElement; top: number } | null = null;
    let changedWhileHidden = false;
    let frame = 0;

    const onScroll = (e: Event) => {
      if (!visible || !root.isConnected) return;
      const scroller = e.target instanceof HTMLElement ? e.target : null;
      // Back at the top is the same as nothing to restore.
      saved = scroller && scroller.scrollTop > 0 ? { scroller, top: scroller.scrollTop } : null;
    };
    root.addEventListener('scroll', onScroll, { passive: true, capture: true });

    const observer = new MutationObserver(() => { changedWhileHidden = true; });

    const sub = api.onDidVisibilityChange(({ isVisible }) => {
      if (isVisible === visible) return;
      visible = isVisible;
      cancelAnimationFrame(frame);
      if (!isVisible) {
        changedWhileHidden = false;
        observer.observe(root, { childList: true, subtree: true, characterData: true });
        return;
      }
      // Changes still queued in the observer count too.
      if (observer.takeRecords().length > 0) changedWhileHidden = true;
      observer.disconnect();
      const restore = changedWhileHidden ? null : saved;
      if (changedWhileHidden) saved = null;
      if (!restore) return;
      // Wait a frame: the content has just been put back and may not be laid out yet.
      frame = requestAnimationFrame(() => {
        if (restore.scroller.isConnected) restore.scroller.scrollTop = restore.top;
      });
    });

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      sub.dispose();
      root.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, [api, rootRef, enabled]);
}

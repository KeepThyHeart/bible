import { useEffect, useRef } from 'react';
import { useFindStore } from '../stores/useFindStore';
import {
  findRanges,
  getFindRoots,
  initialMatchIndex,
  paintMatches,
  scrollToRange,
} from '../utils/findInText';

/** How long panes may keep changing before the matches are looked up again. */
const REFRESH_MS = 100;

/**
 * Runs the find bar's search over the window's visible reading panes. Mounted once, by `FindBar`
 * itself, so there is one search per window however many panes are open, and closing the bar (or
 * leaving Study) always clears the marks.
 */
export function useFindInText(barRef: React.RefObject<HTMLElement | null>): void {
  const query = useFindStore((s) => s.query);
  const isCaseSensitive = useFindStore((s) => s.isCaseSensitive);
  const currentMatchIndex = useFindStore((s) => s.currentMatchIndex);
  const stepSeq = useFindStore((s) => s.stepSeq);
  const setResult = useFindStore((s) => s.setResult);
  const rangesRef = useRef<Range[]>([]);

  useEffect(() => {
    const search = (isNewSearch: boolean) => {
      const roots = getFindRoots();
      const ranges = roots.flatMap((root) => findRanges(root, query, isCaseSensitive));
      rangesRef.current = ranges;
      // A refresh (chapter turned, pane opened, highlight added) keeps the reader's place in the
      // list and never scrolls: they did not ask to move.
      const kept = useFindStore.getState().currentMatchIndex; // allow-getstate: effect/observer callback, not render
      const index = isNewSearch ? initialMatchIndex(ranges, roots) : Math.min(kept, Math.max(ranges.length - 1, 0));
      setResult(ranges.length, index);
      paintMatches(ranges, index);
      if (isNewSearch && ranges[index]) scrollToRange(ranges[index]);
    };

    search(true);

    if (!query) return;
    let timer: number | undefined;
    const observer = new MutationObserver((records) => {
      if (timer !== undefined) return;
      // The bar's own match count changes with every result.
      if (records.every((r) => barRef.current?.contains(r.target))) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        search(false);
      }, REFRESH_MS);
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [query, isCaseSensitive, setResult, barRef]);

  // Next / previous.
  useEffect(() => {
    if (stepSeq === 0) return;
    const range = rangesRef.current[currentMatchIndex];
    if (!range) return;
    paintMatches(rangesRef.current, currentMatchIndex);
    scrollToRange(range);
    // `stepSeq` alone: a changed index without a step is a new result, painted by the search above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepSeq]);

  useEffect(() => () => {
    paintMatches([], 0);
    setResult(0, 0);
  }, [setResult]);
}

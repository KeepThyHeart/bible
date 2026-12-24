/**
 * Finding, scrolling to, and flashing the verse a link just landed on.
 *
 * Shared because two places scroll the Bible text and both had the same blind
 * spot. `useBibleScrolling` handles Standard and Reading modes; `StudyModeView`
 * runs its own effect because Study mode withholds its verses until the whole
 * chapter's study data lands, by which time the generic effect has already
 * fired against a ref that was still null.
 */

/**
 * The rendered row for a verse, inside one pane.
 *
 * Scoped to `container` on purpose: with two Bible panes open, a document-wide
 * lookup would find the other pane's copy of the same verse and scroll that.
 * Every verse row carries `data-verse-id` in all display modes, which is what
 * lets one lookup serve them all - `selectedVerseRef` is attached only to the
 * *selected* verse, and a preview deliberately does not move the selection.
 */
export function findVerseElement(
  container: HTMLElement | null,
  verseId: number,
): HTMLElement | null {
  if (!container) return null;
  return container.querySelector<HTMLElement>(`[data-verse-id="${verseId}"]`);
}

/**
 * Play the "you landed here" flash, restarting it if it is already running.
 *
 * A CSS animation fires when the class carrying it is applied, so following two
 * links to the same verse would animate once and then look inert. Removing the
 * class, reading `offsetWidth` to force the style recalculation, and re-adding
 * it is the standard way to re-arm one.
 */
export function restartArrivalFlash(verseEl: HTMLElement): void {
  verseEl.classList.remove('verse-flash');
  void verseEl.offsetWidth;
  verseEl.classList.add('verse-flash');
}

/** One verse row's position, relative to the viewport, for {@link pickResizeAnchor}. */
export interface RowBox {
  id: number;
  top: number;
  bottom: number;
}

export interface ResizeAnchor {
  id: number;
  /** Distance from the top of the scroll container to the top of the row (can be negative). */
  offset: number;
}

/**
 * Which verse to hold still while the pane changes size: the selected verse if
 * any part of it is on screen, otherwise the first verse that is.
 * Rows must be in document order.
 */
export function pickResizeAnchor(
  rows: readonly RowBox[],
  containerTop: number,
  containerBottom: number,
  selectedId: number | null,
): ResizeAnchor | null {
  const visible = rows.filter((r) => r.bottom > containerTop && r.top < containerBottom);
  const hit = (selectedId !== null && visible.find((r) => r.id === selectedId)) || visible[0];
  return hit ? { id: hit.id, offset: hit.top - containerTop } : null;
}

/**
 * The scrollTop that puts the anchor verse back where it was, even though the
 * pane (and so the text) changed size. A selected verse is also kept fully
 * inside a pane that has become shorter, when it fits.
 */
export function scrollTopForAnchor(args: {
  scrollTop: number;
  rowTop: number;
  rowHeight: number;
  containerTop: number;
  containerHeight: number;
  offset: number;
  keepInside: boolean;
}): number {
  const { scrollTop, rowTop, rowHeight, containerTop, containerHeight, keepInside } = args;
  let offset = args.offset;
  if (keepInside && rowHeight <= containerHeight) {
    offset = Math.min(Math.max(offset, 0), containerHeight - rowHeight);
  }
  return Math.max(0, scrollTop + (rowTop - containerTop) - offset);
}

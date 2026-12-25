/**
 * Priority overflow for the Bible pane toolbar.
 *
 * The toolbar must never wrap onto a second row. Instead, when the pane is too
 * narrow, the least important controls move into a "More" menu. This module is
 * the pure part: given each control's measured width and how important it is,
 * decide which stay in the bar and which go into the menu.
 */
export interface ToolbarItemMeasure {
  id: string;
  /** Width in px as last measured (kept from when the item was last visible). */
  width: number;
  /** Higher stays visible longer. Ignored when `pinned`. */
  priority: number;
  /** A pinned item never moves into the menu. */
  pinned?: boolean;
  /**
   * Width when shown icon-only. Items with one can drop their word label.
   */
  compactWidth?: number;
  /**
   * How useful the word label is (higher = more useful). Labels are dropped
   * lowest rank first, one rank at a time, and given back highest rank first.
   * Items sharing a rank (Previous and Next) change together.
   */
  labelRank?: number;
  /**
   * Moves into the menu only as a later resort: after every ordinary movable
   * item has gone and the compact widths have been tried. Late items of the
   * same priority move together (e.g. Previous and Next).
   */
  late?: boolean;
  /**
   * The word label stays while ordinary items can still make room by moving into
   * the menu. It is dropped only when that would not be enough.
   */
  keepLabel?: boolean;
}

export interface ToolbarOverflowResult {
  /** Ids that stay in the bar, in their original order. */
  visible: string[];
  /** Ids that move into the "More" menu, in their original order. */
  overflow: string[];
  /** Visible ids that show icon-only (word label hidden). */
  compactIds: string[];
}

/**
 * Per-item label shrinking, then overflow, then words back:
 *  1. everything fits with words: done;
 *  2. drop word labels one rank at a time, least useful words first, until it fits;
 *  3. still too wide with every label gone: move items into "More" by priority;
 *  4. after removals, give words back to the remaining items, most useful first, while they fit.
 *
 * @param items     Every control, in display order.
 * @param available Width the bar has, in px. A value <= 0 means "unknown" and keeps everything visible.
 * @param moreWidth Width of the "More" button, reserved whenever anything overflows.
 */
export function computeToolbarOverflow(
  items: ToolbarItemMeasure[],
  available: number,
  moreWidth: number,
): ToolbarOverflowResult {
  // First try with the `keepLabel` words held on. That counts only if it fits
  // without sending a late item (passage, display mode, ...) into the menu.
  if (available > 0 && items.some(i => i.keepLabel)) {
    const held = fitToolbar(
      items.map(i => (i.keepLabel ? { ...i, compactWidth: undefined } : i)),
      available,
      moreWidth,
    );
    const compact = new Set(held.compactIds);
    const used = items
      .filter(i => held.visible.includes(i.id))
      .reduce((sum, i) => sum + (compact.has(i.id) ? Math.min(i.width, i.compactWidth!) : i.width), 0);
    const lateKept = !items.some(i => i.late && held.overflow.includes(i.id));
    if (lateKept && used + (held.overflow.length > 0 ? moreWidth : 0) <= available) return held;
  }
  return fitToolbar(items, available, moreWidth);
}

function fitToolbar(
  items: ToolbarItemMeasure[],
  available: number,
  moreWidth: number,
): ToolbarOverflowResult {
  const all = items.map(i => i.id);
  if (!(available > 0)) return { visible: all, overflow: [], compactIds: [] };

  const total = items.reduce((sum, i) => sum + i.width, 0);
  if (total <= available) return { visible: all, overflow: [], compactIds: [] };

  const shrinkable = items.filter(i => i.compactWidth !== undefined);
  const ranks = [...new Set(shrinkable.map(i => i.labelRank ?? 0))].sort((a, b) => a - b);
  const compact = new Set<string>();
  const removed = new Set<string>();
  const w = (i: ToolbarItemMeasure) =>
    compact.has(i.id) && i.compactWidth !== undefined ? Math.min(i.width, i.compactWidth) : i.width;
  const sum = () => items.reduce((acc, i) => acc + (removed.has(i.id) ? 0 : w(i)), 0);
  const done = () => ({
    visible: all.filter(id => !removed.has(id)),
    overflow: all.filter(id => removed.has(id)),
    compactIds: all.filter(id => compact.has(id) && !removed.has(id)),
  });

  // Step 2: shrink labels one rank at a time.
  for (const rank of ranks) {
    for (const i of shrinkable) if ((i.labelRank ?? 0) === rank) compact.add(i.id);
    if (sum() <= available) return done();
  }

  // Step 3: drop the least important movable item first (stable: earlier items go first on a tie),
  // ordinary items before late ones; a late priority level goes together.
  const byPriority = (list: Array<{ item: ToolbarItemMeasure; index: number }>) =>
    list.sort((a, b) => a.item.priority - b.item.priority || a.index - b.index);
  const indexed = items.map((item, index) => ({ item, index }));
  const removable = byPriority(indexed.filter(({ item }) => !item.pinned && !item.late));
  const lateItems = byPriority(indexed.filter(({ item }) => !item.pinned && item.late));

  let used = sum() + moreWidth;
  for (const { item } of removable) {
    if (used <= available) break;
    removed.add(item.id);
    used -= w(item);
  }
  for (let n = 0; n < lateItems.length && used > available;) {
    const level = lateItems[n]!.item.priority;
    for (; n < lateItems.length && lateItems[n]!.item.priority === level; n++) {
      const { item } = lateItems[n]!;
      removed.add(item.id);
      used -= w(item);
    }
  }

  // Step 4: give words back, most useful first, while they fit.
  for (const rank of [...ranks].reverse()) {
    const group = shrinkable.filter(i => (i.labelRank ?? 0) === rank && !removed.has(i.id) && compact.has(i.id));
    const extra = group.reduce((acc, i) => acc + (i.width - Math.min(i.width, i.compactWidth!)), 0);
    if (group.length > 0 && used + extra <= available) {
      for (const i of group) compact.delete(i.id);
      used += extra;
    }
  }

  return done();
}

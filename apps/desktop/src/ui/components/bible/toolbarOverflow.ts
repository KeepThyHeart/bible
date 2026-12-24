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
}

export interface ToolbarOverflowResult {
  /** Ids that stay in the bar, in their original order. */
  visible: string[];
  /** Ids that move into the "More" menu, in their original order. */
  overflow: string[];
}

/**
 * @param items     Every control, in display order.
 * @param available Width the bar has, in px. A value <= 0 means "unknown" and keeps everything visible.
 * @param moreWidth Width of the "More" button, reserved whenever anything overflows.
 */
export function computeToolbarOverflow(
  items: ToolbarItemMeasure[],
  available: number,
  moreWidth: number,
): ToolbarOverflowResult {
  const all = items.map(i => i.id);
  if (!(available > 0)) return { visible: all, overflow: [] };

  const total = items.reduce((sum, i) => sum + i.width, 0);
  if (total <= available) return { visible: all, overflow: [] };

  // Drop the least important movable item first (stable: earlier items go first on a tie).
  const removable = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !item.pinned)
    .sort((a, b) => a.item.priority - b.item.priority || a.index - b.index);

  const removed = new Set<string>();
  let used = total + moreWidth;
  for (const { item } of removable) {
    if (used <= available) break;
    removed.add(item.id);
    used -= item.width;
  }

  return {
    visible: all.filter(id => !removed.has(id)),
    overflow: all.filter(id => removed.has(id)),
  };
}

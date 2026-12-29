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
   * Moves into the menu only as a later resort: after every ordinary movable
   * item has gone. Late items of the same priority move together (e.g. Previous and Next).
   */
  late?: boolean;
}

export interface ToolbarOverflowResult {
  /** Ids that stay in the bar, in their original order. */
  visible: string[];
  /** Ids that move into the "More" menu, in their original order. */
  overflow: string[];
}

/**
 * When everything fits, everything stays. Otherwise items move into "More" by
 * priority, ordinary items before late ones, until the rest fits.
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
  const all = items.map(i => i.id);
  const total = items.reduce((sum, i) => sum + i.width, 0);
  if (!(available > 0) || total <= available) return { visible: all, overflow: [] };

  // Least important first (stable: earlier items go first on a tie).
  const byPriority = (list: ToolbarItemMeasure[]) => [...list].sort((a, b) => a.priority - b.priority);
  const ordinary = byPriority(items.filter(i => !i.pinned && !i.late));
  const late = byPriority(items.filter(i => !i.pinned && i.late));

  const removed = new Set<string>();
  let used = total + moreWidth;
  const remove = (item: ToolbarItemMeasure) => {
    removed.add(item.id);
    used -= item.width;
  };
  for (const item of ordinary) {
    if (used <= available) break;
    remove(item);
  }
  // A late priority level goes together.
  for (const level of new Set(late.map(i => i.priority))) {
    if (used <= available) break;
    late.filter(i => i.priority === level).forEach(remove);
  }

  return {
    visible: all.filter(id => !removed.has(id)),
    overflow: all.filter(id => removed.has(id)),
  };
}

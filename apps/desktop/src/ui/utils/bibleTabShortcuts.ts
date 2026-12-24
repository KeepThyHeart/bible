/**
 * Alt+1 ... Alt+9 (Cmd+1 ... Cmd+9 on macOS) open the first ... ninth tab of the Bible tab strip: the group holding
 * the Bible tab last read, else the first one open. A tab's number is its place in the strip, so it matches what the
 * reader sees; the tab's tooltip shows it.
 */
interface PanelLike {
  id: string;
  params?: { contentType?: unknown };
  group?: GroupLike;
}
interface GroupLike {
  panels: readonly { id: string }[];
}
interface DockLike {
  panels?: readonly unknown[];
  getPanel?: (id: string) => unknown;
}

const MAX_TAB_SHORTCUT = 9;

const isMacPlatform = (): boolean => typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

/** The ids of the Bible strip's tabs, in order. */
function bibleStrip(dock: DockLike | null | undefined, lastActiveBiblePanelId: string | null | undefined): string[] {
  const lastActive = lastActiveBiblePanelId ? (dock?.getPanel?.(lastActiveBiblePanelId) as PanelLike | undefined) : undefined;
  const panel = lastActive ?? (dock?.panels as readonly PanelLike[] | undefined)?.find((p) => p.params?.contentType === 'bible');
  return (panel?.group?.panels ?? []).map((p) => p.id);
}

/** The tab's shortcut number (1-9), or undefined when it has none. */
export function bibleTabNumber(
  dock: DockLike | null | undefined, lastActiveBiblePanelId: string | null | undefined, panelId: string,
): number | undefined {
  const i = bibleStrip(dock, lastActiveBiblePanelId).indexOf(panelId);
  return i >= 0 && i < MAX_TAB_SHORTCUT ? i + 1 : undefined;
}

/** The id of the tab with that number. */
export function bibleTabAt(
  dock: DockLike | null | undefined, lastActiveBiblePanelId: string | null | undefined, number: number,
): string | undefined {
  return bibleStrip(dock, lastActiveBiblePanelId)[number - 1];
}

/** "Alt+2", as the tooltip shows it. */
export function bibleTabShortcutHint(number: number, isMac = isMacPlatform()): string {
  return `${isMac ? 'Cmd' : 'Alt'}+${number}`;
}

/**
 * The number a keystroke asks for. Read from the physical digit key, so it works on layouts whose digits need Shift
 * (French) and leaves Alt + numpad character codes on Windows alone.
 */
export function bibleTabNumberFromKey(
  e: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>, isMac = isMacPlatform(),
): number | undefined {
  if (e.ctrlKey || e.shiftKey) return undefined;
  if (isMac ? !e.metaKey || e.altKey : !e.altKey || e.metaKey) return undefined;
  const m = /^Digit([1-9])$/.exec(e.code);
  return m ? Number(m[1]) : undefined;
}

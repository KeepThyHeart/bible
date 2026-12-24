/**
 * Getting back to the Bible when the Bible pane itself is gone (Advanced mode lets
 * the reader move it into another group and close it) or buried behind another tab.
 */
import type { AppId, ActivateOptions } from '@bible/core/browser';
import { openApp } from '../apps/appHost';
import { useBibleStore } from '../stores/useBibleStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useStudyStore } from '../stores/useStudyStore';
import { encodeBibleContentKey } from '../stores/bible/contentKey';
import type { BiblePassageSeed } from '../stores/bible/contentKey';
import { VerseIdHelper } from '@bible/core/browser';

/** Where the reader was in the last Bible pane closed this run. Kept in memory only. */
let lastClosed: BiblePassageSeed | null = null;

/** Call before a removed pane's state is destroyed; ignores anything but a Bible pane. */
export function rememberClosedBiblePane(panelId: string): void {
  const seed = bibleSeedForPanel(panelId);
  if (seed) lastClosed = seed;
}

/** Where a Bible pane is reading right now (null for anything else). Read before the pane is closed. */
export function bibleSeedForPanel(panelId: string): BiblePassageSeed | null {
  const state = useBibleStore.getState().panels.get(panelId); // allow-getstate: dockview event callback
  const tab = state?.openTabs[state.activeTabIndex];
  if (!state || !tab) return null;
  return {
    abbreviation: tab.abbreviation,
    book: state.currentBook,
    chapter: state.currentChapter,
    selectedVerseId: state.selectedVerseId,
    displayMode: tab.displayMode,
  };
}

/** After a restart nothing is remembered; a restored Study pane still knows its verse. */
function seedFromStudyPane(): BiblePassageSeed | null {
  const abbreviation = useBibleStore.getState().getDefaultBible(); // allow-getstate: event handler
  if (!abbreviation) return null;
  for (const pane of useStudyStore.getState().panels.values()) { // allow-getstate: event handler
    if (!pane.currentVerseId) continue;
    const { bookNumber, chapter } = VerseIdHelper.parse(pane.currentVerseId);
    return { abbreviation, book: bookNumber, chapter, selectedVerseId: pane.currentVerseId };
  }
  return null;
}

/**
 * Leave a Bible pane open and showing: reopen one on the left at the last
 * reference if none is open, or bring one forward if every one is behind another tab.
 */
export function ensureBiblePane(): void {
  const layout = useLayoutStore.getState(); // allow-getstate: event handler - imperative dockview access
  const api = layout.dockviewApi;
  if (!api) return;
  const bibles = api.panels.filter(
    (p) => (p.params as { contentType?: string } | undefined)?.contentType === 'bible',
  );
  if (bibles.length > 0) {
    if (bibles.some((p) => p.api.isVisible)) return;
    (bibles.find((p) => p.id === layout.lastActiveBiblePanelId) ?? bibles[0]).api.setActive();
    return;
  }
  const seed = lastClosed ?? seedFromStudyPane();
  // An empty New Tab group (what closing the Bible often leaves) is the place for it; otherwise
  // a new column on the left, half the width.
  const emptyGroup = api.groups?.find((g) =>
    g.panels.every((p) => (p.params as { contentType?: string } | undefined)?.contentType === 'newtab'),
  );
  const id = layout.addPanel(
    'bible',
    seed ? encodeBibleContentKey(seed) : undefined,
    'Bible',
    emptyGroup ? { referenceGroup: emptyGroup, direction: 'within' } : { direction: 'left' },
    seed?.abbreviation,
    undefined,
    !emptyGroup && api.width > 0 ? { initialWidth: Math.round(api.width / 2) } : undefined,
  );
  if (id) api.getPanel(id)?.api.setActive();
}

/** The Bible button, the title and "Back to Bible": Study on screen, with a Bible pane in it. */
export async function openBible(options: ActivateOptions = {}): Promise<void> {
  await openApp('study', options);
  ensureBiblePane();
}

/** An app chosen by the reader (rail, app sheet, command). */
export function openChosenApp(id: AppId, options: ActivateOptions = {}): void {
  if (id === 'study') void openBible(options);
  else void openApp(id, options);
}

/** Test helper. */
export function resetClosedBiblePaneForTest(): void {
  lastClosed = null;
}

import { useEffect } from 'react';
import { useLayoutStore } from '../stores/useLayoutStore';
import { focusPanelRegion } from '../services/regionNavigation';
import { bibleTabAt, bibleTabNumberFromKey } from '../utils/bibleTabShortcuts';

/** Installs the Bible tab shortcuts (see `bibleTabShortcuts.ts`) while the workbench is on screen. */
export function useBibleTabShortcuts(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      const number = bibleTabNumberFromKey(e);
      if (number === undefined || e.defaultPrevented) return;
      // Dialogs own the keyboard while open.
      if (document.querySelector('[aria-modal="true"]')) return;
      const { dockviewApi, lastActiveBiblePanelId } = useLayoutStore.getState(); // allow-getstate: event handler - reads latest focus tracking, not a render
      const id = bibleTabAt(dockviewApi, lastActiveBiblePanelId, number);
      const panel = id ? dockviewApi?.getPanel(id) : undefined;
      if (!panel) return;
      e.preventDefault();
      panel.api.setActive();
      // The pane that had focus may now be hidden; put focus in the one just opened, once it has rendered.
      requestAnimationFrame(() => focusPanelRegion(panel.id));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}

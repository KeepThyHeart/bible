/**
 * "Open beside the Bible" (task 0222 R3-8): the Reading plans pane as a tab of the right-hand group (with Study,
 * Commentary and the like), so a plan and its passage are on screen together. There is at most one: an open Reading
 * plans pane is brought forward instead. With no right-hand group yet it opens to the right of the Bible.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { openApp } from '../../apps/appHost';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { genericEnglishTitle } from '../../utils/paneNames';
import { rightHandPosition } from '../../utils/rightHandGroup';

/** The Reading plans pane docked beside the Bible, if there is one. */
function besidePanel() {
  const layout = useLayoutStore.getState(); // allow-getstate: imperative panel lookup outside render
  for (const [panelId, panel] of layout.panels) {
    if (panel.contentType !== 'reading-plans') continue;
    const dock = layout.dockviewApi?.getPanel(panelId);
    if (dock) return dock;
  }
  return null;
}

/** From the reader: bring the pane beside the Bible forward when there is one, else open the Reading plans app. */
export async function openReadingPlans(): Promise<void> {
  if (!besidePanel()) { await openApp('reading-plans'); return; }
  await openApp('study');
  besidePanel()?.api.setActive();
}

const isShownBeside = (): boolean => besidePanel()?.api.isVisible === true;

/** True while the pane beside the Bible is the tab on show in its group: the reader then needs no way to it. */
export function useReadingPlansShownBeside(): boolean {
  const api = useLayoutStore((s) => s.dockviewApi);
  const subscribe = useCallback((notify: () => void) => {
    const subs = [api?.onDidLayoutChange?.(notify), api?.onDidActivePanelChange?.(notify)];
    const unsubscribe = useLayoutStore.subscribe(notify);
    return () => { subs.forEach((d) => d?.dispose()); unsubscribe(); };
  }, [api]);
  return useSyncExternalStore(subscribe, isShownBeside);
}

export async function openReadingPlansBeside(): Promise<void> {
  await openApp('study');
  const open = besidePanel();
  if (open) { open.api.setActive(); return; }
  const layout = useLayoutStore.getState(); // allow-getstate: imperative panel creation
  const inGroup = rightHandPosition();
  if (inGroup) {
    const id = layout.addPanel('reading-plans', undefined, genericEnglishTitle('reading-plans'), inGroup);
    if (id) layout.dockviewApi?.getPanel(id)?.api.setActive();
    return;
  }
  const api = layout.dockviewApi;
  const anchor = layout.lastActiveBiblePanelId && api?.getPanel(layout.lastActiveBiblePanelId) ? layout.lastActiveBiblePanelId : null;
  layout.addPanel(
    'reading-plans', undefined, genericEnglishTitle('reading-plans'),
    anchor ? { referencePanel: anchor, direction: 'right' } : { direction: 'right' },
    undefined, undefined, { initialWidth: 380 },
  );
}

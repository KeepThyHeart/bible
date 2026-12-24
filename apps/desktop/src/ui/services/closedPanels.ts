/**
 * Closed tabs and panes, kept so a close can be undone (toast "Undo") and
 * "Reopen closed tab" (Ctrl+Shift+T) can bring the latest one back.
 *
 * In memory only: nothing about what was open is written anywhere.
 */
import type { DockviewApi } from 'dockview-react';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { PanelContentType } from '../stores/useLayoutStore';
import { useToastStore } from '../stores/useToastStore';
import { encodeBibleContentKey } from '../stores/bible/contentKey';
import { bibleSeedForPanel } from './ensureBiblePane';
import { i18nService } from './I18nService';
import { localizePaneLabel } from '../utils/paneNames';

export interface ClosedPanelEntry {
  contentType: PanelContentType;
  contentKey?: string;
  title: string;
  subtitle?: string;
  /** The group it sat in, and a neighbour in that group, to put it back beside. */
  groupId?: string;
  siblingId?: string;
  /** Its place in the tab strip. */
  index: number;
}

const MAX_CLOSED = 20;
const stack: ClosedPanelEntry[] = [];

/** Translate, falling back to English until the catalog has the key. */
function tr(key: string, fallback: string, params?: Record<string, string>): string {
  const v = i18nService.t(key, params);
  const text = v === key || v === `[${key}]` ? fallback : v;
  return params ? text.replace(/\{(\w+)\}/g, (m, k: string) => params[k] ?? m) : text;
}

/** Remember a panel that is about to be closed. Returns the entry (null if it cannot be restored). */
export function recordClosedPanel(api: DockviewApi, panelId: string): ClosedPanelEntry | null {
  const panel = api.getPanel?.(panelId);
  if (!panel) return null;
  const params = (panel.params ?? {}) as { contentType?: PanelContentType; contentKey?: string; subtitle?: string };
  const contentType = params.contentType;
  // Extension panels belong to their extension's lifecycle; a new tab is empty. Neither is worth reopening.
  if (!contentType || contentType === 'newtab' || String(contentType).startsWith('ext:')) return null;
  let contentKey = params.contentKey;
  if (contentType === 'bible') {
    const seed = bibleSeedForPanel(panelId);
    if (seed) contentKey = encodeBibleContentKey(seed);
  }
  const group = panel.group;
  const siblings = group?.panels ?? [];
  const sibling = siblings.find((p) => p.id !== panelId);
  const entry: ClosedPanelEntry = {
    contentType,
    contentKey,
    title: panel.title ?? panelId,
    subtitle: params.subtitle,
    groupId: group?.id,
    siblingId: sibling?.id,
    index: Math.max(0, siblings.findIndex((p) => p.id === panelId)),
  };
  stack.push(entry);
  if (stack.length > MAX_CLOSED) stack.shift();
  return entry;
}

/** Put one closed panel back where it was, as far as the layout still allows. */
export function restoreClosedPanel(entry: ClosedPanelEntry): boolean {
  const layout = useLayoutStore.getState(); // allow-getstate: event handler - imperative dockview access
  const api = layout.dockviewApi;
  if (!api) return false;
  let position: Record<string, unknown>;
  if (entry.groupId && api.getGroup(entry.groupId)) {
    position = { referenceGroup: entry.groupId, direction: 'within' };
  } else if (entry.siblingId && api.getPanel(entry.siblingId)) {
    position = { referencePanel: entry.siblingId, direction: 'within' };
  } else {
    const empty = api.groups?.find((g) =>
      g.panels.every((p) => (p.params as { contentType?: string } | undefined)?.contentType === 'newtab'));
    position = empty ? { referenceGroup: empty, direction: 'within' } : { direction: 'right' };
  }
  const id = layout.addPanel(entry.contentType, entry.contentKey, entry.title, position, entry.subtitle);
  if (!id) return false;
  const panel = api.getPanel(id);
  try {
    const group = panel?.group;
    if (panel && group && position.direction === 'within' && group.panels.length > entry.index) {
      panel.api.moveTo({ group, index: entry.index });
    }
  } catch { /* the tab is back; its exact slot is a nicety */ }
  panel?.api.setActive();
  return true;
}

/** Reopen the most recently closed panel. False when there is none. */
export function reopenClosedPanel(): boolean {
  while (stack.length > 0) {
    const entry = stack.pop()!;
    if (restoreClosedPanel(entry)) return true;
  }
  return false;
}

export function hasClosedPanels(): boolean {
  return stack.length > 0;
}

/** Close a panel, remember it, and offer "Undo" in a toast. */
export function closePanelWithUndo(api: DockviewApi, panelId: string, close?: () => void): void {
  const panel = api.getPanel?.(panelId);
  const stored = panel?.title ?? '';
  const entry = recordClosedPanel(api, panelId);
  // The stored title of a generic pane is the English key-word ("Study");
  // name it the way its tab does ("Verse study").
  const name = stored || entry?.title || '';
  const title = entry ? localizePaneLabel((k) => tr(k, name), entry.contentType, name) ?? name : name;
  if (close) close();
  else panel?.api.close();
  if (!entry) return;
  useToastStore.getState().addToast( // allow-getstate: event handler
    tr('ui.closedTab.toast', 'Closed "{name}".', { name: title }),
    'info',
    undefined,
    {
      label: tr('ui.closedTab.undo', 'Undo'),
      run: () => {
        const i = stack.lastIndexOf(entry);
        if (i >= 0) stack.splice(i, 1);
        restoreClosedPanel(entry);
      },
    },
  );
}

/** Show an Undo toast after a layout change; `undo` restores the snapshot taken before it. */
export function offerLayoutUndo(message: string, undo: () => void): void {
  useToastStore.getState().addToast(message, 'info', undefined, { // allow-getstate: event handler
    label: tr('ui.closedTab.undo', 'Undo'),
    run: undo,
  });
}

/** Test helper. */
export function resetClosedPanelsForTest(): void {
  stack.length = 0;
}

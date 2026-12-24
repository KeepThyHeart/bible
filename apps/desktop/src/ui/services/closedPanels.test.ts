import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useToastStore } from '../stores/useToastStore';
import {
  closePanelWithUndo, reopenClosedPanel, hasClosedPanels, resetClosedPanelsForTest,
} from './closedPanels';

function fakeApi(panels: Array<{ id: string; title: string; contentType: string; contentKey?: string }>) {
  const group = { id: 'g1', get panels() { return list; } };
  const list: Array<{ id: string }> = [];
  const byId = new Map<string, any>();
  for (const p of panels) {
    const panel = {
      id: p.id, title: p.title, group, params: { contentType: p.contentType, contentKey: p.contentKey },
      api: { close: vi.fn(() => { list.splice(list.findIndex((x) => x.id === p.id), 1); byId.delete(p.id); }), setActive: vi.fn(), moveTo: vi.fn() },
    };
    byId.set(p.id, panel);
    list.push(panel);
  }
  return { getPanel: (id: string) => byId.get(id), getGroup: (id: string) => (id === 'g1' ? group : undefined), groups: [group] };
}

describe('closed panels', () => {
  const addPanel = vi.fn((..._a: unknown[]) => 'new-id');
  beforeEach(() => {
    resetClosedPanelsForTest();
    useToastStore.setState({ toasts: [] });
    addPanel.mockClear();
  });

  it('closing shows an Undo toast that puts the panel back in its group', () => {
    const api = fakeApi([{ id: 'a', title: 'Notes', contentType: 'notes' }, { id: 'b', title: 'Topics', contentType: 'topics' }]);
    useLayoutStore.setState({ dockviewApi: api as never, addPanel } as never);
    closePanelWithUndo(api as never, 'b');
    const toast = useToastStore.getState().toasts[0];
    expect(toast.message).toContain('Topics');
    expect(toast.action?.label).toBe('Undo');
    toast.action!.run();
    expect(addPanel).toHaveBeenCalledWith('topics', undefined, 'Topics', { referenceGroup: 'g1', direction: 'within' }, undefined);
    expect(hasClosedPanels()).toBe(false);
  });

  it('reopenClosedPanel restores the most recent close first, and reports when empty', () => {
    const api = fakeApi([{ id: 'a', title: 'Notes', contentType: 'notes' }, { id: 'b', title: 'Topics', contentType: 'topics' }]);
    useLayoutStore.setState({ dockviewApi: api as never, addPanel } as never);
    closePanelWithUndo(api as never, 'a');
    closePanelWithUndo(api as never, 'b');
    expect(reopenClosedPanel()).toBe(true);
    expect(addPanel.mock.calls[0][0]).toBe('topics');
    expect(reopenClosedPanel()).toBe(true);
    expect(addPanel.mock.calls[1][0]).toBe('notes');
    expect(reopenClosedPanel()).toBe(false);
  });

  it('names a generic pane the way its tab does, not by its stored English title', async () => {
    const { i18nService } = await import('./I18nService');
    const spy = vi.spyOn(i18nService, 't').mockImplementation((key: string) =>
      key === 'paneName.study' ? 'Verse study' : key);
    const api = fakeApi([{ id: 'a', title: 'Notes', contentType: 'notes' }, { id: 's', title: 'Study', contentType: 'study' }]);
    useLayoutStore.setState({ dockviewApi: api as never, addPanel } as never);
    closePanelWithUndo(api as never, 's');
    expect(useToastStore.getState().toasts[0].message).toContain('Verse study');
    spy.mockRestore();
  });
});

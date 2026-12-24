import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureBiblePane, rememberClosedBiblePane, resetClosedBiblePaneForTest } from './ensureBiblePane';
import { useBibleStore } from '../stores/useBibleStore';
import { buildPresetLayout } from './PresetApplier';
import { FIRST_RUN_LAYOUT } from '../presets/studyMode';
import { useLayoutStore } from '../stores/useLayoutStore';
import { decodeBibleContentKey } from '../stores/bible/contentKey';

function fakeApi(panels: { id: string; contentType: string; isVisible: boolean }[]) {
  const list = panels.map((p) => ({ id: p.id, params: { contentType: p.contentType }, api: { isVisible: p.isVisible, setActive: vi.fn() } }));
  const api = {
    width: 1000,
    panels: list,
    addPanel: vi.fn(),
    getPanel: (id: string) => list.find((p) => p.id === id),
  };
  useLayoutStore.setState({ dockviewApi: api as never, panels: new Map(), lastActiveBiblePanelId: null });
  return api;
}

describe('ensureBiblePane', () => {
  beforeEach(() => resetClosedBiblePaneForTest());

  it('reopens a closed Bible pane on the left at the reference it had', () => {
    useBibleStore.setState({
      panels: new Map([['b1', {
        openTabs: [{ abbreviation: 'KJV', displayMode: 'standard' }], activeTabIndex: 0,
        currentBook: 45, currentChapter: 8, selectedVerseId: 45008028, studyOptionsByTab: new Map(),
      }]]) as never,
    });
    rememberClosedBiblePane('b1');
    const api = fakeApi([{ id: 's', contentType: 'study', isVisible: true }]);

    ensureBiblePane();

    expect(api.addPanel).toHaveBeenCalledTimes(1);
    const added = api.addPanel.mock.calls[0]![0];
    expect(added.position).toEqual({ direction: 'left' });
    expect(decodeBibleContentKey(added.params.contentKey)).toMatchObject({ abbreviation: 'KJV', book: 45, chapter: 8, selectedVerseId: 45008028 });
  });

  it('brings forward a Bible pane hidden behind another tab, without opening a second', () => {
    const api = fakeApi([{ id: 'b', contentType: 'bible', isVisible: false }, { id: 'c', contentType: 'commentary', isVisible: true }]);
    ensureBiblePane();
    expect(api.panels[0]!.api.setActive).toHaveBeenCalled();
    expect(api.addPanel).not.toHaveBeenCalled();
  });

  it('leaves a showing Bible pane alone', () => {
    const api = fakeApi([{ id: 'b', contentType: 'bible', isVisible: true }]);
    ensureBiblePane();
    expect(api.panels[0]!.api.setActive).not.toHaveBeenCalled();
    expect(api.addPanel).not.toHaveBeenCalled();
  });
});

describe('Reset to default layout', () => {
  it('rebuilds the first-run arrangement, Bible included', () => {
    const panel = (id: string, contentType: string) => ({ id, params: { contentType }, title: id });
    const current = {
      grid: { root: { type: 'branch', size: 1000, data: [{ type: 'leaf', size: 1000, data: { id: 'g', views: ['n', 'c', 's', 'd', 'b'], activeView: 'n' } }] }, width: 1000, height: 800, orientation: 'HORIZONTAL' },
      panels: { n: panel('n', 'notes'), c: panel('c', 'commentary'), s: panel('s', 'study'), d: panel('d', 'dictionary'), b: panel('b', 'bible') },
    };
    const root = buildPresetLayout(FIRST_RUN_LAYOUT, current as never).layout.grid.root as unknown as { data: { size: number; data: { views: string[] } }[] };
    expect(root.data.map((leaf) => leaf.data.views)).toEqual([['b'], ['s', 'c', 'd', 'n']]);
    expect(root.data.map((leaf) => leaf.size)).toEqual([500, 500]);
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as appHost from '../../apps/appHost';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { act, renderHook } from '@testing-library/react';
import { openReadingPlans, openReadingPlansBeside, useReadingPlansShownBeside } from './openBeside';

describe('openReadingPlansBeside', () => {
  const addPanel = vi.fn();
  beforeEach(() => {
    addPanel.mockReset();
    vi.spyOn(appHost, 'openApp').mockResolvedValue({} as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it('opens as a tab of the right-hand group (beside Study, Commentary...) when there is one', async () => {
    const setActive = vi.fn();
    const group = { id: 'g-right' };
    addPanel.mockReturnValue('rp1');
    useLayoutStore.setState({
      panels: new Map([['c1', { panelId: 'c1', contentType: 'commentary' }]]), addPanel, lastActiveBiblePanelId: 'b1',
      getPanelsByType: (type: string) => (type === 'commentary' ? [{ panelId: 'c1', contentType: 'commentary' }] : []),
      dockviewApi: { getPanel: (id: string) => (id === 'c1' ? { group } : id === 'rp1' ? { api: { setActive } } : undefined) },
    } as never);
    await openReadingPlansBeside();
    expect(addPanel).toHaveBeenCalledWith('reading-plans', undefined, 'Reading plans', { referenceGroup: group, direction: 'within' });
    expect(setActive).toHaveBeenCalled();
  });

  it('with no right-hand group, adds a 380px pane to the right of the last active Bible panel', async () => {
    useLayoutStore.setState({ panels: new Map(), addPanel, getPanelsByType: () => [], lastActiveBiblePanelId: 'b1', dockviewApi: { getPanel: (id: string) => (id === 'b1' ? {} : undefined) } } as never);
    await openReadingPlansBeside();
    expect(appHost.openApp).toHaveBeenCalledWith('study');
    expect(addPanel).toHaveBeenCalledWith('reading-plans', undefined, 'Reading plans', { referencePanel: 'b1', direction: 'right' }, undefined, undefined, { initialWidth: 380 });
  });

  it('activates an open Reading plans pane instead', async () => {
    const setActive = vi.fn();
    useLayoutStore.setState({
      panels: new Map([['p1', { panelId: 'p1', contentType: 'reading-plans' }]]), addPanel, lastActiveBiblePanelId: null,
      dockviewApi: { getPanel: () => ({ api: { setActive } }) },
    } as never);
    await openReadingPlansBeside();
    expect(setActive).toHaveBeenCalled();
    expect(addPanel).not.toHaveBeenCalled();
  });
});

describe('openReadingPlans (from the reader)', () => {
  beforeEach(() => { vi.spyOn(appHost, 'openApp').mockResolvedValue({} as never); });
  afterEach(() => { vi.restoreAllMocks(); useLayoutStore.setState({ panels: new Map(), dockviewApi: null }); });

  it('opens the app when no pane is docked', async () => {
    useLayoutStore.setState({ panels: new Map(), dockviewApi: { getPanel: () => undefined } } as never);
    await openReadingPlans();
    expect(appHost.openApp).toHaveBeenCalledWith('reading-plans');
  });

  it('activates the docked pane instead of opening the app', async () => {
    const setActive = vi.fn();
    useLayoutStore.setState({
      panels: new Map([['p1', { panelId: 'p1', contentType: 'reading-plans' }]]), dockviewApi: { getPanel: () => ({ api: { setActive } }) },
    } as never);
    await openReadingPlans();
    expect(setActive).toHaveBeenCalled();
    expect(appHost.openApp).not.toHaveBeenCalledWith('reading-plans');
  });

  it('useReadingPlansShownBeside follows the docked tab coming forward and going behind', () => {
    let isVisible = false;
    let fire = () => {};
    useLayoutStore.setState({
      panels: new Map([['p1', { panelId: 'p1', contentType: 'reading-plans' }]]),
      dockviewApi: {
        getPanel: () => ({ api: { get isVisible() { return isVisible; } } }),
        onDidLayoutChange: (cb: () => void) => { fire = cb; return { dispose: () => {} }; },
      },
    } as never);
    const { result } = renderHook(() => useReadingPlansShownBeside());
    expect(result.current).toBe(false);
    act(() => { isVisible = true; fire(); });
    expect(result.current).toBe(true);
    act(() => { isVisible = false; fire(); });
    expect(result.current).toBe(false);
  });
});

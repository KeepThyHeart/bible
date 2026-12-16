/**
 * The rule deciding whether a group may be collapsed, isolated from dockview.
 *
 * The live behaviour (a group actually going to zero width, surviving a session
 * round-trip, and losing to a preset applied afterwards) is covered against a
 * real dockview in `services/__tests__/layoutPresetIntegration.test.ts`. What is
 * worth pinning down here is the boundary: collapsing must never be able to
 * empty the workbench.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { canCollapseGroup, leftRightTwoPaneGroupIds, useLayoutStore } from './useLayoutStore';

describe('canCollapseGroup', () => {
  it('allows collapsing while another group stays visible', () => {
    expect(canCollapseGroup(['a', 'b'], [], 'a')).toBe(true);
    expect(canCollapseGroup(['a', 'b', 'c'], ['c'], 'a')).toBe(true);
  });

  it('refuses to collapse the last visible group', () => {
    expect(canCollapseGroup(['a', 'b'], ['b'], 'a')).toBe(false);
    expect(canCollapseGroup(['a', 'b', 'c'], ['b', 'c'], 'a')).toBe(false);
  });

  it('refuses when there is only one group at all', () => {
    expect(canCollapseGroup(['a'], [], 'a')).toBe(false);
  });

  it('refuses a group that is already collapsed', () => {
    expect(canCollapseGroup(['a', 'b', 'c'], ['a'], 'a')).toBe(false);
  });

  it('refuses a group the workbench does not have', () => {
    // A stale id from a disposed group - dockview would silently do nothing.
    expect(canCollapseGroup(['a', 'b'], [], 'gone')).toBe(false);
  });

  it('ignores collapsed ids that no longer name a live group', () => {
    // Leftovers from a previous workbench must not count towards "how much is
    // still visible", or a stale entry could block a legitimate collapse.
    expect(canCollapseGroup(['a', 'b'], ['stale'], 'a')).toBe(true);
  });
});

describe('leftRightTwoPaneGroupIds', () => {
  const leaf = (id: string) => ({ type: 'leaf', data: { id } });
  it('gives the leading and trailing group of a left/right split', () => {
    expect(leftRightTwoPaneGroupIds({ orientation: 'HORIZONTAL', root: { type: 'branch', data: [leaf('bible'), leaf('study')] } }))
      .toEqual(['bible', 'study']);
  });
  it('is null for any other arrangement', () => {
    expect(leftRightTwoPaneGroupIds({ orientation: 'VERTICAL', root: { type: 'branch', data: [leaf('a'), leaf('b')] } })).toBeNull();
    expect(leftRightTwoPaneGroupIds({ orientation: 'HORIZONTAL', root: { type: 'branch', data: [leaf('a'), leaf('b'), leaf('c')] } })).toBeNull();
    expect(leftRightTwoPaneGroupIds(undefined)).toBeNull();
  });
});

describe('Reading mode hiding the study side', () => {
  const real = useLayoutStore.getState();
  const leaf = (id: string) => ({ type: 'leaf', data: { id } });
  const fakeApi = (panelGroup: Record<string, string>, groups = ['bible', 'study']) => ({
    toJSON: () => ({ grid: { orientation: 'HORIZONTAL', root: { type: 'branch', data: groups.map(leaf) } } }),
    getPanel: (id: string) => (panelGroup[id] ? { group: { id: panelGroup[id] } } : undefined),
  });

  let collapseGroup: ReturnType<typeof vi.fn<(groupId: string) => boolean>>;
  let expandCollapsedGroups: ReturnType<typeof vi.fn<() => void>>;
  beforeEach(() => {
    collapseGroup = vi.fn<(groupId: string) => boolean>((groupId: string) => {
      useLayoutStore.setState(s => ({ collapsedGroups: [...s.collapsedGroups, { groupId, axis: 'width' as const }] }));
      return true;
    });
    expandCollapsedGroups = vi.fn<() => void>(() => useLayoutStore.setState({ collapsedGroups: [] }));
    useLayoutStore.setState({ collapsedGroups: [], readingCollapsedGroupId: null, collapseGroup, expandCollapsedGroups });
  });
  afterEach(() => {
    useLayoutStore.setState({
      dockviewApi: null, collapsedGroups: [], readingCollapsedGroupId: null,
      collapseGroup: real.collapseGroup, expandCollapsedGroups: real.expandCollapsedGroups,
    });
  });

  it('hides the study side when the Bible pane is on the leading side, and brings it back after', () => {
    useLayoutStore.setState({ dockviewApi: fakeApi({ bible1: 'bible' }) as never });
    expect(useLayoutStore.getState().collapseStudySideForReading('bible1')).toBe(true);
    expect(collapseGroup).toHaveBeenCalledWith('study');
    useLayoutStore.getState().restoreStudySideAfterReading();
    expect(expandCollapsedGroups).toHaveBeenCalledOnce();
    expect(useLayoutStore.getState().readingCollapsedGroupId).toBeNull();
  });

  it('never hides the group the Bible pane itself is in', () => {
    useLayoutStore.setState({ dockviewApi: fakeApi({ bible1: 'study' }) as never });
    expect(useLayoutStore.getState().collapseStudySideForReading('bible1')).toBe(false);
    expect(collapseGroup).not.toHaveBeenCalled();
  });

  it('does nothing outside a plain left/right split', () => {
    useLayoutStore.setState({ dockviewApi: fakeApi({ bible1: 'a' }, ['a', 'b', 'c']) as never });
    expect(useLayoutStore.getState().collapseStudySideForReading('bible1')).toBe(false);
  });

  it('leaves alone a pane the reader already brought back by hand', () => {
    useLayoutStore.setState({ dockviewApi: fakeApi({ bible1: 'bible' }) as never });
    useLayoutStore.getState().collapseStudySideForReading('bible1');
    useLayoutStore.setState({ collapsedGroups: [] }); // "Show hidden panes"
    useLayoutStore.getState().restoreStudySideAfterReading();
    expect(expandCollapsedGroups).not.toHaveBeenCalled();
  });
});

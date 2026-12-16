import { describe, it, expect, beforeEach } from 'vitest';
import { useUpdateBannerStore, pendingUpdateIds } from './useUpdateBannerStore';
import type { AppUpdateItem, ModuleUpdateItem } from './useUpdatesStore';

const app = (toVersion: string, status: AppUpdateItem['status'] = 'available'): AppUpdateItem => ({
  kind: 'app', key: 'app', fromVersion: '1', toVersion, releaseNotes: '', releaseUrl: '',
  mode: 'in-app', selected: true, status,
});
const mod = (key: string, toVersion: string): ModuleUpdateItem => ({
  kind: 'module', key, installedModuleId: 1, name: key, abbreviation: key, moduleType: 'bible',
  fromVersion: '1', toVersion, sizeBytes: 1, selected: true, status: 'available',
});

beforeEach(() => useUpdateBannerStore.setState({ visible: false, count: 0, pending: [], dismissed: [] }));

describe('update banner store', () => {
  it('lists pending ids, skipping applied, running and restart-pending updates', () => {
    expect(pendingUpdateIds({ app: app('2', 'updated'), modules: [mod('m', '3')] })).toEqual(['m@3']);
    expect(pendingUpdateIds({ app: app('2', 'ready-to-restart'), modules: [] })).toEqual([]);
    expect(pendingUpdateIds({ app: app('2', 'downloading'), modules: [] })).toEqual([]);
  });

  it('shows for app and module updates alike, with the count', () => {
    expect(useUpdateBannerStore.getState().announce({ app: app('2'), modules: [mod('m', '3')] })).toBe(true);
    expect(useUpdateBannerStore.getState()).toMatchObject({ visible: true, count: 2 });
    expect(useUpdateBannerStore.getState().announce({ app: null, modules: [mod('m', '3')] })).toBe(true);
  });

  it('stays hidden when nothing is pending', () => {
    expect(useUpdateBannerStore.getState().announce({ app: null, modules: [] })).toBe(false);
    expect(useUpdateBannerStore.getState().visible).toBe(false);
  });

  it('dismiss hides it, and the same versions do not show it again', () => {
    const s = { app: app('2'), modules: [mod('m', '3')] };
    useUpdateBannerStore.getState().announce(s);
    useUpdateBannerStore.getState().dismiss();
    expect(useUpdateBannerStore.getState().visible).toBe(false);
    expect(useUpdateBannerStore.getState().announce(s)).toBe(false);
    expect(useUpdateBannerStore.getState().visible).toBe(false);
  });

  it('re-shows after dismissal when a newer version (or a new item) is found', () => {
    useUpdateBannerStore.getState().announce({ app: app('2'), modules: [] });
    useUpdateBannerStore.getState().dismiss();
    expect(useUpdateBannerStore.getState().announce({ app: app('3'), modules: [] })).toBe(true);
    useUpdateBannerStore.getState().dismiss();
    expect(useUpdateBannerStore.getState().announce({ app: app('3'), modules: [mod('n', '1')] })).toBe(true);
  });

  it('hide() closes without remembering', () => {
    const s = { app: app('2'), modules: [] };
    useUpdateBannerStore.getState().announce(s);
    useUpdateBannerStore.getState().hide();
    expect(useUpdateBannerStore.getState().visible).toBe(false);
    expect(useUpdateBannerStore.getState().announce(s)).toBe(true);
  });
});

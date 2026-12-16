import { describe, it, expect, beforeEach, vi } from 'vitest';
import { runStartupUpdateCheck } from './startupUpdateCheck';
import { useNetworkStore } from '../stores/useNetworkStore';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import { useToastStore } from '../stores/useToastStore';
import { useUpdateBannerStore } from '../stores/useUpdateBannerStore';
import { useUpdatesStore, type AppUpdateItem } from '../stores/useUpdatesStore';

const checkAll = vi.fn();
const download = vi.fn();
const install = vi.fn();

const app: AppUpdateItem = {
  kind: 'app', key: 'app', fromVersion: '1', toVersion: '2', releaseNotes: '', releaseUrl: '',
  mode: 'in-app', selected: true, status: 'available',
};

beforeEach(() => {
  checkAll.mockReset().mockResolvedValue(undefined);
  download.mockReset();
  install.mockReset();
  useNetworkStore.setState({ allowWebRequests: true, loaded: true, load: vi.fn().mockResolvedValue(undefined) });
  usePreferencesStore.setState({ checkUpdatesAtStartup: true });
  useToastStore.setState({ toasts: [] });
  useUpdateBannerStore.setState({ visible: false, count: 0, pending: [], dismissed: [] });
  useUpdatesStore.setState({ app: null, modules: [], appCheckError: null, catalogError: null, checkAll });
  (window as unknown as { electron: unknown }).electron = { updates: { download, install } };
});

describe('runStartupUpdateCheck', () => {
  it('does nothing unless the user opted in (default off)', async () => {
    usePreferencesStore.setState({ checkUpdatesAtStartup: false });
    expect(await runStartupUpdateCheck()).toBe('disabled');
    expect(checkAll).not.toHaveBeenCalled();
  });

  it('respects Allow web requests', async () => {
    useNetworkStore.setState({ allowWebRequests: false });
    expect(await runStartupUpdateCheck()).toBe('offline');
    expect(checkAll).not.toHaveBeenCalled();
  });

  it('only checks: raises the banner, never downloads or installs', async () => {
    checkAll.mockImplementation(async () => { useUpdatesStore.setState({ app }); });
    expect(await runStartupUpdateCheck()).toBe('update-available');
    expect(checkAll).toHaveBeenCalledWith({ startup: true }); // the extension blocklist is never fetched at launch
    expect(download).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(useUpdateBannerStore.getState().visible).toBe(true);
    expect(useUpdateBannerStore.getState().count).toBe(1);
    expect(useToastStore.getState().toasts).toEqual([]); // no toast any more
  });

  it('stays silent when up to date or on error', async () => {
    expect(await runStartupUpdateCheck()).toBe('up-to-date');
    checkAll.mockRejectedValue(new Error('boom'));
    expect(await runStartupUpdateCheck()).toBe('error');
    useUpdatesStore.setState({ appCheckError: 'a', catalogError: 'b' });
    checkAll.mockResolvedValue(undefined);
    expect(await runStartupUpdateCheck()).toBe('error');
    expect(useUpdateBannerStore.getState().visible).toBe(false);
  });

  it('does not nag again for a version the user dismissed', async () => {
    checkAll.mockImplementation(async () => { useUpdatesStore.setState({ app }); });
    await runStartupUpdateCheck();
    useUpdateBannerStore.getState().dismiss();
    await runStartupUpdateCheck();
    expect(useUpdateBannerStore.getState().visible).toBe(false);
  });
});

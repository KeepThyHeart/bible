import { describe, it, expect, beforeEach, vi } from 'vitest';
import { runStartupUpdateCheck } from './startupUpdateCheck';
import { useNetworkStore } from '../stores/useNetworkStore';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import { useToastStore } from '../stores/useToastStore';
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
  useUpdatesStore.setState({ app: null, modules: [], appCheckError: null, catalogError: null, checkAll });
  (window as unknown as { electron: unknown }).electron = { updates: { download, install } };
});

describe('runStartupUpdateCheck', () => {
  it('does nothing unless the user opted in (default off)', async () => {
    usePreferencesStore.setState({ checkUpdatesAtStartup: false });
    expect(await runStartupUpdateCheck(String)).toBe('disabled');
    expect(checkAll).not.toHaveBeenCalled();
  });

  it('respects Allow web requests', async () => {
    useNetworkStore.setState({ allowWebRequests: false });
    expect(await runStartupUpdateCheck(String)).toBe('offline');
    expect(checkAll).not.toHaveBeenCalled();
  });

  it('only checks: toasts the count, never downloads or installs', async () => {
    checkAll.mockImplementation(async () => { useUpdatesStore.setState({ app }); });
    expect(await runStartupUpdateCheck((n) => `found ${n}`)).toBe('update-available');
    expect(checkAll).toHaveBeenCalledWith({ startup: true }); // the extension blocklist is never fetched at launch
    expect(download).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual(['found 1']);
  });

  it('stays silent when up to date or on error', async () => {
    expect(await runStartupUpdateCheck(String)).toBe('up-to-date');
    checkAll.mockRejectedValue(new Error('boom'));
    expect(await runStartupUpdateCheck(String)).toBe('error');
    useUpdatesStore.setState({ appCheckError: 'a', catalogError: 'b' });
    checkAll.mockResolvedValue(undefined);
    expect(await runStartupUpdateCheck(String)).toBe('error');
    expect(useToastStore.getState().toasts).toEqual([]);
  });
});

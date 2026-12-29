import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runStartupUpdateCheck, recheckWhenStale, STARTUP_RETRY_DELAYS_MS, STALE_AFTER_MS } from './startupUpdateCheck';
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
    expect(await runStartupUpdateCheck({ retryDelaysMs: [] })).toBe('error');
    useUpdatesStore.setState({ appCheckError: 'a', catalogError: 'b' });
    checkAll.mockResolvedValue(undefined);
    expect(await runStartupUpdateCheck({ retryDelaysMs: [] })).toBe('error');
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

describe('a failed startup check (task 0286 round 6.3)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('does not report up-to-date or hide the banner when only the app check failed', async () => {
    useUpdateBannerStore.setState({ visible: true, count: 1, pending: [], dismissed: [] });
    checkAll.mockImplementation(async () => { useUpdatesStore.setState({ appCheckError: 'HTTP 403' }); });
    const result = await runStartupUpdateCheck({ retryDelaysMs: [] });
    expect(result).toBe('error');
    expect(useUpdateBannerStore.getState().visible).toBe(true);
  });

  it('does not report up-to-date while another check is still running', async () => {
    useUpdatesStore.setState({ phase: 'checking' });
    useUpdateBannerStore.setState({ visible: true, count: 1, pending: [], dismissed: [] });
    checkAll.mockImplementation(async () => {});
    const result = await runStartupUpdateCheck({ retryDelaysMs: [] });
    expect(result).toBe('error');
    expect(useUpdateBannerStore.getState().visible).toBe(true);
    useUpdatesStore.setState({ phase: 'idle' });
  });

  it('retries a failed check with increasing waits and stops once one succeeds', async () => {
    vi.useFakeTimers();
    let calls = 0;
    checkAll.mockImplementation(async () => {
      calls += 1;
      useUpdatesStore.setState(calls < 3 ? { appCheckError: 'offline at login' } : { appCheckError: null, app });
    });
    const done = runStartupUpdateCheck();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(STARTUP_RETRY_DELAYS_MS[0]);
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(STARTUP_RETRY_DELAYS_MS[1]);
    expect(await done).toBe('update-available');
    expect(calls).toBe(3);
    expect(STARTUP_RETRY_DELAYS_MS[1]).toBeGreaterThan(STARTUP_RETRY_DELAYS_MS[0]);
  });

  it('gives up after the last wait and says error', async () => {
    vi.useFakeTimers();
    checkAll.mockImplementation(async () => { useUpdatesStore.setState({ appCheckError: 'x' }); });
    const done = runStartupUpdateCheck();
    await vi.advanceTimersByTimeAsync(STARTUP_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0));
    expect(await done).toBe('error');
    expect(checkAll).toHaveBeenCalledTimes(STARTUP_RETRY_DELAYS_MS.length + 1);
  });

  it('does not retry once Allow web requests was turned off meanwhile', async () => {
    vi.useFakeTimers();
    checkAll.mockImplementation(async () => { useUpdatesStore.setState({ appCheckError: 'x' }); });
    const done = runStartupUpdateCheck();
    await vi.advanceTimersByTimeAsync(0);
    useNetworkStore.setState({ allowWebRequests: false });
    await vi.advanceTimersByTimeAsync(STARTUP_RETRY_DELAYS_MS[0]);
    expect(await done).toBe('offline');
    expect(checkAll).toHaveBeenCalledTimes(1);
  });
});

describe('recheckWhenStale (opening the Updates view)', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  beforeEach(() => { useUpdatesStore.setState({ phase: 'ready', checkedAt: null }); });

  it('checks when nothing was checked this session', async () => {
    expect(await recheckWhenStale(now)).toBe(true);
    expect(checkAll).toHaveBeenCalledWith({ startup: true });
  });

  it('checks when the last result is older than the limit or failed', async () => {
    useUpdatesStore.setState({ checkedAt: new Date(now - STALE_AFTER_MS - 1000).toISOString() });
    expect(await recheckWhenStale(now)).toBe(true);
    checkAll.mockClear();
    useUpdatesStore.setState({ checkedAt: new Date(now - 1000).toISOString(), appCheckError: 'x' });
    expect(await recheckWhenStale(now)).toBe(true);
  });

  it('leaves a fresh, successful result alone', async () => {
    useUpdatesStore.setState({ checkedAt: new Date(now - 1000).toISOString() });
    expect(await recheckWhenStale(now)).toBe(false);
    expect(checkAll).not.toHaveBeenCalled();
  });

  it('never checks without the opt-in or with web requests off', async () => {
    usePreferencesStore.setState({ checkUpdatesAtStartup: false });
    expect(await recheckWhenStale(now)).toBe(false);
    usePreferencesStore.setState({ checkUpdatesAtStartup: true });
    useNetworkStore.setState({ allowWebRequests: false });
    expect(await recheckWhenStale(now)).toBe(false);
    expect(checkAll).not.toHaveBeenCalled();
  });
});

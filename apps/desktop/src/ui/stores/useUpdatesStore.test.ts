import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const api = vi.hoisted(() => ({
  refreshAllCatalogs: vi.fn(),
  getUpdates: vi.fn(),
  startUpdate: vi.fn(),
  getInstallJobs: vi.fn(),
  dismissInstall: vi.fn(),
}));
vi.mock('./module/moduleAPI', () => ({ moduleAPI: api }));

import {
  useUpdatesStore,
  selectPendingCount,
  selectRunProgress,
  type ModuleUpdateItem,
  type AppUpdateItem,
} from './useUpdatesStore';
import { useNetworkStore } from './useNetworkStore';
import { IpcResultError } from '../services/ipcResult';
import { useModuleStore } from './module/useModuleStore';

const ok = <T,>(value: T) => ({ ok: true as const, value });

const updates = {
  canInstall: vi.fn(),
  getInfo: vi.fn(),
  check: vi.fn(),
  download: vi.fn(),
  install: vi.fn(),
  onDownloadProgress: vi.fn(),
};

const candidate = (id: number, abbreviation: string) => ({
  installedModuleId: id,
  moduleUuid: `uuid-${id}`,
  moduleType: 'bible',
  name: abbreviation,
  abbreviation,
  installedVersion: '1.0',
  availableVersion: '1.1',
  catalogModuleId: abbreviation.toLowerCase(),
  downloadSizeBytes: 100,
});

const moduleItem = (id: number, abbreviation: string): ModuleUpdateItem => ({
  kind: 'module', key: `module:uuid-${id}`, installedModuleId: id, name: abbreviation, abbreviation,
  moduleType: 'bible', fromVersion: '1.0', toVersion: '1.1', sizeBytes: 100, selected: true, status: 'available',
});

const appItem = (overrides?: Partial<AppUpdateItem>): AppUpdateItem => ({
  kind: 'app', key: 'app', fromVersion: '1', toVersion: '2', releaseNotes: '', releaseUrl: '',
  mode: 'in-app', selected: true, status: 'available', ...overrides,
});

const initial = useUpdatesStore.getState();

beforeEach(() => {
  vi.useFakeTimers();
  Object.values(api).forEach((f) => f.mockReset());
  Object.values(updates).forEach((f) => f.mockReset());
  api.refreshAllCatalogs.mockResolvedValue([]);
  api.getUpdates.mockResolvedValue([]);
  api.dismissInstall.mockResolvedValue(undefined);
  updates.canInstall.mockResolvedValue(ok({ supported: true }));
  updates.getInfo.mockResolvedValue(ok({ host: 'updates.example.com', currentVersion: '1', configured: true, offline: false }));
  updates.check.mockResolvedValue(ok({ status: 'up-to-date', currentVersion: '1', latestVersion: '1' }));
  updates.onDownloadProgress.mockReturnValue(() => undefined);
  (window as unknown as { electron: unknown }).electron = { updates };
  useNetworkStore.setState({ allowWebRequests: true, loaded: true, load: vi.fn().mockResolvedValue(undefined) });
  useModuleStore.setState({ loadInstalledModules: vi.fn().mockResolvedValue(undefined) } as never);
  useUpdatesStore.setState({ ...initial, modules: [], app: null }, true);
});

afterEach(() => {
  vi.useRealTimers();
});

/** Run a store action whose polling uses timers to completion. */
async function runWithTimers(action: () => Promise<void>) {
  const done = action();
  await vi.runAllTimersAsync();
  await done;
}

describe('checkAll', () => {
  it('makes no network calls and flags offline when web requests are off', async () => {
    useNetworkStore.setState({ allowWebRequests: false });
    await useUpdatesStore.getState().checkAll();
    expect(useUpdatesStore.getState().offline).toBe(true);
    expect(api.refreshAllCatalogs).not.toHaveBeenCalled();
    expect(updates.check).not.toHaveBeenCalled();
    expect(useUpdatesStore.getState().phase).toBe('idle');
  });

  it('lists the app row and the module rows', async () => {
    api.getUpdates.mockResolvedValue([candidate(1, 'KJV'), candidate(2, 'ESV')]);
    updates.check.mockResolvedValue(ok({
      status: 'update-available', currentVersion: '1', latestVersion: '2', releaseNotes: 'n', releaseUrl: 'u',
    }));
    await useUpdatesStore.getState().checkAll();
    const s = useUpdatesStore.getState();
    expect(s.phase).toBe('ready');
    expect(s.offline).toBe(false);
    expect(s.app).toMatchObject({ toVersion: '2', mode: 'in-app', selected: true, status: 'available' });
    expect(s.modules.map((m) => m.abbreviation)).toEqual(['KJV', 'ESV']);
    expect(api.refreshAllCatalogs).toHaveBeenCalledTimes(1);
    expect(selectPendingCount(s)).toBe(3);
  });

  it('a store package has no app row and the app host is never asked', async () => {
    updates.canInstall.mockResolvedValue(ok({ supported: false, reason: 'store-package' }));
    api.getUpdates.mockResolvedValue([candidate(1, 'KJV')]);
    await useUpdatesStore.getState().checkAll();
    const s = useUpdatesStore.getState();
    expect(s.appMode).toBe('store');
    expect(s.app).toBeNull();
    expect(updates.check).not.toHaveBeenCalled();
    expect(s.modules).toHaveLength(1);
  });

  it('a download-page install lists the app but does not select it', async () => {
    updates.canInstall.mockResolvedValue(ok({ supported: false, reason: 'deb' }));
    updates.check.mockResolvedValue(ok({
      status: 'update-available', currentVersion: '1', latestVersion: '2', releaseNotes: '', releaseUrl: 'u',
    }));
    await useUpdatesStore.getState().checkAll();
    expect(useUpdatesStore.getState().app).toMatchObject({ mode: 'download-page', selected: false });
  });

  it('an app check error does not hide module updates', async () => {
    api.getUpdates.mockResolvedValue([candidate(1, 'KJV')]);
    updates.check.mockResolvedValue(ok({ status: 'error', message: 'host down' }));
    await useUpdatesStore.getState().checkAll();
    const s = useUpdatesStore.getState();
    expect(s.appCheckError).toBe('host down');
    expect(s.modules).toHaveLength(1);
    expect(s.phase).toBe('ready');
  });

  it('a thrown app check is recorded and modules still show', async () => {
    api.getUpdates.mockResolvedValue([candidate(1, 'KJV')]);
    updates.check.mockRejectedValue(new Error('ipc broke'));
    await useUpdatesStore.getState().checkAll();
    expect(useUpdatesStore.getState().appCheckError).toBe('ipc broke');
    expect(useUpdatesStore.getState().modules).toHaveLength(1);
  });

  it('a failed catalog refresh is recorded but cached updates are still listed', async () => {
    api.refreshAllCatalogs.mockRejectedValue(new Error('offline catalog'));
    api.getUpdates.mockResolvedValue([candidate(1, 'KJV')]);
    await useUpdatesStore.getState().checkAll();
    const s = useUpdatesStore.getState();
    expect(s.catalogError).toBe('offline catalog');
    expect(s.modules).toHaveLength(1);
  });

  it('the startup check skips the blocklist', async () => {
    await useUpdatesStore.getState().checkAll({ startup: true });
    expect(updates.check).toHaveBeenCalledWith({ skipBlocklist: true });
  });
});

describe('installSelected', () => {
  /** Jobs: module id -> final job outcome. */
  function mockJobs(outcomes: Record<number, { stage: 'done' } | { stage: 'failed'; error: string }>) {
    api.startUpdate.mockImplementation(async (id: number) => ({ jobId: 100 + id, stage: 'queued', percent: 0 }));
    api.getInstallJobs.mockImplementation(async () =>
      Object.entries(outcomes).map(([id, o]) => ({ jobId: 100 + Number(id), percent: 100, ...o }))
    );
  }

  it('runs module jobs before the app download, and a failed module does not stop the rest', async () => {
    const order: string[] = [];
    api.startUpdate.mockImplementation(async (id: number) => {
      order.push(`start:${id}`);
      return { jobId: 100 + id, stage: 'queued', percent: 0 };
    });
    api.getInstallJobs.mockResolvedValue([
      { jobId: 101, stage: 'failed', error: 'checksum mismatch' },
      { jobId: 102, stage: 'done' },
    ]);
    updates.download.mockImplementation(async () => {
      order.push('app-download');
      return ok({ status: 'downloaded', version: '2' });
    });
    useUpdatesStore.setState({ modules: [moduleItem(1, 'KJV'), moduleItem(2, 'ESV')], app: appItem() });

    await runWithTimers(() => useUpdatesStore.getState().installSelected());

    expect(order).toEqual(['start:1', 'start:2', 'app-download']);
    const s = useUpdatesStore.getState();
    expect(s.phase).toBe('finished');
    expect(s.modules.find((m) => m.installedModuleId === 1)).toMatchObject({ status: 'failed', error: 'checksum mismatch', errorKind: 'other' });
    expect(s.modules.find((m) => m.installedModuleId === 2)).toMatchObject({ status: 'updated' });
    expect(s.app).toMatchObject({ status: 'ready-to-restart', percent: 100 });
    expect(selectRunProgress(s)).toBe(100);
  });

  it('a module whose start throws fails on its own', async () => {
    api.startUpdate.mockImplementation(async (id: number) => {
      if (id === 1) throw new Error('cannot start');
      return { jobId: 102, stage: 'queued', percent: 0 };
    });
    api.getInstallJobs.mockResolvedValue([{ jobId: 102, stage: 'done' }]);
    useUpdatesStore.setState({ modules: [moduleItem(1, 'KJV'), moduleItem(2, 'ESV')] });

    await runWithTimers(() => useUpdatesStore.getState().installSelected());

    const { modules } = useUpdatesStore.getState();
    expect(modules[0]).toMatchObject({ status: 'failed', error: 'cannot start' });
    expect(modules[1]).toMatchObject({ status: 'updated' });
  });

  it('a cancelled job gets the cancelled kind', async () => {
    api.startUpdate.mockResolvedValue({ jobId: 101, stage: 'queued', percent: 0 });
    api.getInstallJobs.mockResolvedValue([{ jobId: 101, stage: 'cancelled' }]);
    useUpdatesStore.setState({ modules: [moduleItem(1, 'KJV')] });
    await runWithTimers(() => useUpdatesStore.getState().installSelected());
    expect(useUpdatesStore.getState().modules[0]).toMatchObject({ status: 'failed', errorKind: 'cancelled' });
  });

  it('a blocked app download is a blocked failure; modules still updated', async () => {
    mockJobs({ 1: { stage: 'done' } });
    updates.download.mockResolvedValue(ok({ status: 'blocked' }));
    useUpdatesStore.setState({ modules: [moduleItem(1, 'KJV')], app: appItem() });

    await runWithTimers(() => useUpdatesStore.getState().installSelected());

    const s = useUpdatesStore.getState();
    expect(s.app).toMatchObject({ status: 'failed', errorKind: 'blocked' });
    expect(s.modules[0]!.status).toBe('updated');
  });

  it('an app download error carries its reason and message', async () => {
    updates.download.mockResolvedValue(ok({ status: 'error', reason: 'network', message: 'host down' }));
    useUpdatesStore.setState({ app: appItem() });
    await runWithTimers(() => useUpdatesStore.getState().installSelected());
    expect(useUpdatesStore.getState().app).toMatchObject({ status: 'failed', errorKind: 'network', error: 'host down' });
  });

  it('does not install unticked items', async () => {
    mockJobs({ 2: { stage: 'done' } });
    updates.download.mockResolvedValue(ok({ status: 'downloaded', version: '2' }));
    useUpdatesStore.setState({
      modules: [{ ...moduleItem(1, 'KJV'), selected: false }, moduleItem(2, 'ESV')],
      app: appItem({ selected: false }),
    });

    await runWithTimers(() => useUpdatesStore.getState().installSelected());

    expect(api.startUpdate).toHaveBeenCalledTimes(1);
    expect(api.startUpdate).toHaveBeenCalledWith(2);
    expect(updates.download).not.toHaveBeenCalled();
    const s = useUpdatesStore.getState();
    expect(s.modules[0]).toMatchObject({ status: 'available', inRun: false });
    expect(s.app).toMatchObject({ status: 'available' });
  });

  it('does nothing when nothing is selected', async () => {
    useUpdatesStore.setState({ modules: [{ ...moduleItem(1, 'KJV'), selected: false }] });
    await useUpdatesStore.getState().installSelected();
    expect(useUpdatesStore.getState().phase).toBe('idle');
    expect(api.startUpdate).not.toHaveBeenCalled();
  });

  it('does not install, and flags offline, when web requests are off', async () => {
    useNetworkStore.setState({ allowWebRequests: false });
    useUpdatesStore.setState({ modules: [moduleItem(1, 'KJV')], app: appItem() });
    await useUpdatesStore.getState().installSelected();
    const s = useUpdatesStore.getState();
    expect(s.offline).toBe(true);
    expect(s.phase).toBe('idle');
    expect(api.startUpdate).not.toHaveBeenCalled();
    expect(updates.download).not.toHaveBeenCalled();
    expect(s.modules[0]!.status).toBe('available');
  });

  it('a module with no update any more (not_found on start) counts as updated', async () => {
    api.startUpdate.mockImplementation(async (id: number) => {
      if (id === 1) throw new IpcResultError('not_found', 'No update');
      return { jobId: 102, stage: 'queued', percent: 0 };
    });
    api.getInstallJobs.mockResolvedValue([{ jobId: 102, stage: 'done' }]);
    useUpdatesStore.setState({ modules: [moduleItem(1, 'KJV'), moduleItem(2, 'ESV')] });

    await runWithTimers(() => useUpdatesStore.getState().installSelected());

    const { modules } = useUpdatesStore.getState();
    expect(modules[0]).toMatchObject({ status: 'updated' });
    expect(modules[0]!.error).toBeUndefined();
    expect(modules[1]).toMatchObject({ status: 'updated' });
  });

  it('stops polling after 10 failed job lists in a row and settles from the catalogs', async () => {
    api.startUpdate.mockResolvedValue({ jobId: 101, stage: 'queued', percent: 0 });
    api.getInstallJobs.mockRejectedValue(new Error('ipc down'));
    api.getUpdates.mockResolvedValue([]); // no longer offered: it was installed
    useUpdatesStore.setState({ modules: [moduleItem(1, 'KJV')] });

    await runWithTimers(() => useUpdatesStore.getState().installSelected());

    expect(api.getInstallJobs).toHaveBeenCalledTimes(10);
    expect(useUpdatesStore.getState().modules[0]).toMatchObject({ status: 'updated' });
    expect(useUpdatesStore.getState().phase).toBe('finished');
  });

  it('a failed poll in between does not count towards the limit', async () => {
    api.startUpdate.mockResolvedValue({ jobId: 101, stage: 'queued', percent: 0 });
    let calls = 0;
    api.getInstallJobs.mockImplementation(async () => {
      calls += 1;
      if (calls < 20 && calls % 2 === 1) throw new Error('blip');
      return [{ jobId: 101, stage: calls < 20 ? 'downloading' : 'done', percent: 50 }];
    });
    useUpdatesStore.setState({ modules: [moduleItem(1, 'KJV')] });

    await runWithTimers(() => useUpdatesStore.getState().installSelected());

    expect(api.getUpdates).not.toHaveBeenCalled();
    expect(useUpdatesStore.getState().modules[0]).toMatchObject({ status: 'updated' });
  });

  it('stops polling a run that has gone on for over 30 minutes', async () => {
    api.startUpdate.mockResolvedValue({ jobId: 101, stage: 'queued', percent: 0 });
    api.getInstallJobs.mockResolvedValue([{ jobId: 101, stage: 'downloading', percent: 1 }]);
    api.getUpdates.mockResolvedValue([{ installedModuleId: 1 }]); // still offered: not installed
    useUpdatesStore.setState({ modules: [moduleItem(1, 'KJV')] });

    await runWithTimers(() => useUpdatesStore.getState().installSelected());

    expect(api.getUpdates).toHaveBeenCalled();
    expect(useUpdatesStore.getState().modules[0]).toMatchObject({ status: 'failed' });
    expect(useUpdatesStore.getState().phase).toBe('finished');
  });

  it('never installs a download-page app row', async () => {
    useUpdatesStore.setState({ app: appItem({ mode: 'download-page', selected: true }) });
    await useUpdatesStore.getState().installSelected();
    expect(updates.download).not.toHaveBeenCalled();
  });
});

describe('selectors', () => {
  it('selectPendingCount ignores updated items', () => {
    expect(selectPendingCount({
      app: appItem({ status: 'updated' }),
      modules: [moduleItem(1, 'A'), { ...moduleItem(2, 'B'), status: 'updated' }],
    })).toBe(1);
    expect(selectPendingCount({ app: null, modules: [] })).toBe(0);
  });

  it('selectRunProgress is null with no run, and averages the run items', () => {
    expect(selectRunProgress({ app: null, modules: [moduleItem(1, 'A')] })).toBeNull();
    expect(selectRunProgress({
      app: null,
      modules: [
        { ...moduleItem(1, 'A'), inRun: true, status: 'updated' },
        { ...moduleItem(2, 'B'), inRun: true, status: 'queued' },
      ],
    })).toBe(50);
  });
});

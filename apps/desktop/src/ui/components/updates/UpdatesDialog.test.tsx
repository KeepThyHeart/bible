import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import UpdatesDialog from './UpdatesDialog';
import { useUpdatesStore, type AppUpdateItem, type ModuleUpdateItem } from '../../stores/useUpdatesStore';
import { useNetworkStore } from '../../stores/useNetworkStore';

vi.mock('../../contexts/useI18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  }),
}));

const loadInfo = vi.fn().mockResolvedValue(undefined);
const checkAll = vi.fn().mockResolvedValue(undefined);
const installSelected = vi.fn().mockResolvedValue(undefined);
const restartToUpdate = vi.fn();

function mod(abbreviation: string, over: Partial<ModuleUpdateItem> = {}): ModuleUpdateItem {
  return {
    kind: 'module', key: `module:${abbreviation}`, installedModuleId: 1, name: `Module ${abbreviation}`,
    abbreviation, moduleType: 'bible', fromVersion: '1.0', toVersion: '1.1', sizeBytes: 2048,
    selected: true, status: 'available', ...over,
  };
}

function appItem(over: Partial<AppUpdateItem> = {}): AppUpdateItem {
  return {
    kind: 'app', key: 'app', fromVersion: '1.0.0', toVersion: '1.1.0', releaseNotes: '', releaseUrl: 'https://x.example/r',
    mode: 'in-app', selected: true, status: 'available', ...over,
  };
}

function setStore(over: Record<string, unknown>) {
  useUpdatesStore.setState({
    phase: 'ready', checkedAt: '2026-12-01T10:00:00Z', offline: false, appCheckError: null, catalogError: null,
    appHost: 'updates.example', currentVersion: '1.0.0', appMode: 'in-app', app: null, modules: [],
    loadInfo, checkAll, installSelected, restartToUpdate, ...over,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useNetworkStore.setState({ allowWebRequests: true, loaded: true, requestAllow: vi.fn().mockResolvedValue(true) });
});

describe('UpdatesDialog', () => {
  it('shows the up-to-date state after a check with nothing to update', () => {
    setStore({});
    render(<UpdatesDialog onClose={() => undefined} />);
    expect(screen.getByTestId('updates-up-to-date')).toHaveTextContent('updates.upToDate');
    expect(loadInfo).toHaveBeenCalled();
  });

  it.each([['appCheckError'], ['catalogError']])('never says up to date next to a failed check (%s)', (field) => {
    setStore({ [field]: 'HTTP 403' });
    render(<UpdatesDialog onClose={() => undefined} />);
    expect(screen.queryByTestId('updates-up-to-date')).toBeNull();
  });

  it('shows the date of a check that was not today, and only the time for one from today', () => {
    setStore({ checkedAt: new Date(Date.now() - 3 * 86400000).toISOString() });
    const { unmount } = render(<UpdatesDialog onClose={() => undefined} />);
    const old = screen.getByText(/updates\.lastChecked/).textContent ?? '';
    unmount();
    setStore({ checkedAt: new Date().toISOString() });
    render(<UpdatesDialog onClose={() => undefined} />);
    const fresh = screen.getByText(/updates\.lastChecked/).textContent ?? '';
    expect(old.length).toBeGreaterThan(fresh.length);
  });

  it('lists the app and module rows with their versions', () => {
    setStore({ app: appItem(), modules: [mod('KJV'), mod('ESV')] });
    render(<UpdatesDialog onClose={() => undefined} />);
    expect(screen.getByTestId('updates-item-app')).toHaveTextContent('"version":"1.1.0"');
    expect(screen.getByTestId('updates-item-KJV')).toHaveTextContent('"from":"1.0","to":"1.1"');
    expect(screen.getByTestId('updates-item-ESV')).toBeInTheDocument();
  });

  it('says Update all when all are ticked and Install selected when one is not, and installs on click', async () => {
    setStore({ modules: [mod('KJV'), mod('ESV')] });
    render(<UpdatesDialog onClose={() => undefined} />);
    expect(screen.getByTestId('updates-install')).toHaveTextContent('updates.updateAll');
    act(() => useUpdatesStore.setState({ modules: [mod('KJV'), mod('ESV', { selected: false })] }));
    expect(await screen.findByText(/updates\.installSelected/)).toHaveTextContent('"count":1');
    await userEvent.click(screen.getByTestId('updates-install'));
    expect(installSelected).toHaveBeenCalled();
  });

  it('shows a failed row with its message beside an updated row', () => {
    setStore({
      phase: 'finished',
      modules: [
        mod('KJV', { status: 'updated', inRun: true }),
        mod('ESV', { status: 'failed', error: 'disk full', errorKind: 'other', inRun: true }),
      ],
    });
    render(<UpdatesDialog onClose={() => undefined} />);
    expect(screen.getByTestId('updates-status-KJV')).toHaveAttribute('data-status', 'updated');
    expect(screen.getByTestId('updates-status-ESV')).toHaveTextContent('disk full');
    expect(screen.getByTestId('updates-finished')).toHaveTextContent('updates.finishedSomeFailed');
  });

  it.each([
    ['unavailable', 'updates.errorUnavailable'],
    ['network', 'updates.errorNetwork'],
    ['other', 'updates.errorDownload'],
  ] as const)('shows a plain sentence, not the technical error, for a failed app update (%s)', (errorKind, key) => {
    setStore({ phase: 'finished', app: appItem({ status: 'failed', error: 'HttpError: 404 Headers: {', errorKind, inRun: true }) });
    render(<UpdatesDialog onClose={() => undefined} />);
    expect(screen.getByTestId('updates-status-app')).toHaveTextContent(new RegExp(`^${key}$`));
  });

  it('gives a download-page app row no checkbox and a download button', () => {
    setStore({ app: appItem({ mode: 'download-page' }) });
    render(<UpdatesDialog onClose={() => undefined} />);
    const row = screen.getByTestId('updates-item-app');
    expect(row.querySelector('input[type="checkbox"]')).toBeNull();
    expect(screen.getByTestId('updates-open-download')).toBeInTheDocument();
  });

  it('keeps a checkbox-wide spacer on the download-page app row so its text lines up', () => {
    setStore({ app: appItem({ mode: 'download-page' }), modules: [mod('KJV')] });
    render(<UpdatesDialog onClose={() => undefined} />);
    expect(screen.getByTestId('updates-checkbox-spacer')).toBeInTheDocument();
  });

  it('labels the progress bar and keeps the progress out of the live region', () => {
    setStore({ phase: 'installing', modules: [mod('KJV', { inRun: true, status: 'downloading', percent: 40 })] });
    render(<UpdatesDialog onClose={() => undefined} />);
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-label', 'updates.title');
    expect(bar.closest('[aria-live]')).toBeNull();
  });

  it('announces the finished message in the live region', () => {
    setStore({ phase: 'finished', modules: [mod('KJV', { inRun: true, status: 'updated' })] });
    render(<UpdatesDialog onClose={() => undefined} />);
    expect(screen.getByTestId('updates-finished').closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('offers Restart now and Later when the app update is downloaded', async () => {
    setStore({ phase: 'finished', app: appItem({ status: 'ready-to-restart', inRun: true }) });
    render(<UpdatesDialog onClose={() => undefined} />);
    expect(screen.getByTestId('updates-restart-note')).toBeInTheDocument();
    expect(screen.getByTestId('updates-close')).toHaveTextContent('updates.later');
    await userEvent.click(screen.getByTestId('updates-restart'));
    expect(restartToUpdate).toHaveBeenCalled();
  });

  it('shows the offline note with a Turn on button that rechecks', async () => {
    setStore({ offline: true, phase: 'idle' });
    render(<UpdatesDialog onClose={() => undefined} />);
    expect(screen.getByTestId('updates-offline')).toBeInTheDocument();
    await userEvent.click(screen.getByText('moduleManagerDialog.turnOnNetwork'));
    expect(useNetworkStore.getState().requestAllow).toHaveBeenCalledWith(true);
    expect(checkAll).toHaveBeenCalled();
  });
});

describe('UpdatesDialog opening re-check (task 0286 round 6.3)', () => {
  it('re-checks a failed or old result on open when automatic checks are on', async () => {
    const { usePreferencesStore } = await import('../../stores/usePreferencesStore');
    usePreferencesStore.setState({ checkUpdatesAtStartup: true });
    useNetworkStore.setState({ load: vi.fn().mockResolvedValue(undefined) });
    setStore({ checkedAt: '2026-12-01T10:00:00Z' });
    render(<UpdatesDialog onClose={() => undefined} />);
    await vi.waitFor(() => expect(checkAll).toHaveBeenCalledWith({ startup: true }));
    usePreferencesStore.setState({ checkUpdatesAtStartup: false });
  });
});

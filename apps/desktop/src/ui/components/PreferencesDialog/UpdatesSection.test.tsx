import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { UpdatesSection } from './UpdatesSection';
import { useNetworkStore } from '../../stores/useNetworkStore';
import { usePreferencesStore } from '../../stores/usePreferencesStore';

vi.mock('../../contexts/useI18n', () => ({
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key) }),
}));

const ok = <T,>(value: T) => Promise.resolve({ ok: true, value });
const getInfo = vi.fn();
const canInstall = vi.fn();
const setChannel = vi.fn();
const info = (over: Record<string, unknown> = {}) =>
  ({ host: 'api.github.com', manifestUrl: 'x', currentVersion: '1.0.0-beta.3', offline: false, configured: true, channel: 'beta', selectedChannel: 'beta', buildId: 'abc1234', ...over });

beforeEach(() => {
  getInfo.mockReset().mockImplementation(() => ok(info()));
  setChannel.mockReset().mockImplementation((c: string) => ok(info({ selectedChannel: c })));
  canInstall.mockReset().mockImplementation(() => ok({ supported: true }));
  useNetworkStore.setState({ allowWebRequests: true, loaded: true, load: vi.fn().mockResolvedValue(undefined) });
  usePreferencesStore.setState({ checkUpdatesAtStartup: false });
  (window as unknown as { electron: unknown }).electron = { updates: { getInfo, canInstall, setChannel } };
});

describe('UpdatesSection', () => {
  it('shows version, build and channel without contacting any host', async () => {
    render(<UpdatesSection />);
    await waitFor(() => expect(screen.getByTestId('updates-version')).toHaveTextContent('1.0.0-beta.3'));
    expect(screen.getByTestId('updates-build')).toHaveTextContent('abc1234');
    expect(screen.getByTestId('updates-channel-beta')).toBeChecked();
    expect(screen.getByTestId('updates-channel-description')).toHaveTextContent('updatesChannelBetaDescription');
    expect(screen.queryByTestId('updates-unsupported-note')).toBeNull();
    expect(setChannel).not.toHaveBeenCalled();
  });

  it('selects Stable for a release without a pre-release tag', async () => {
    getInfo.mockImplementation(() => ok(info({ currentVersion: '1.0.0', channel: null, selectedChannel: 'stable', buildId: '' })));
    render(<UpdatesSection />);
    await waitFor(() => expect(screen.getByTestId('updates-channel-stable')).toBeChecked());
    expect(screen.getByTestId('updates-channel-description')).toHaveTextContent('updatesChannelStableDescription');
    expect(screen.queryByTestId('updates-build')).toBeNull();
  });

  it('offers Stable, Beta and Alpha; picking one saves it and explains it', async () => {
    render(<UpdatesSection />);
    await userEvent.click(await screen.findByTestId('updates-channel-alpha'));
    expect(setChannel).toHaveBeenCalledWith('alpha');
    await waitFor(() => expect(screen.getByTestId('updates-channel-alpha')).toBeChecked());
    expect(screen.getByTestId('updates-channel-description')).toHaveTextContent('updatesChannelAlphaDescription');
    expect(screen.queryByTestId('updates-channel-no-downgrade')).toBeNull();
  });

  it('says a beta build stays put after switching to Stable (no downgrade)', async () => {
    render(<UpdatesSection />);
    await userEvent.click(await screen.findByTestId('updates-channel-stable'));
    expect(await screen.findByTestId('updates-channel-no-downgrade')).toHaveTextContent('1.0.0-beta.3');
  });

  it('the button opens the existing Check for Updates flow', async () => {
    const seen = vi.fn();
    window.addEventListener('command:app:checkForUpdates', seen);
    render(<UpdatesSection />);
    await userEvent.click(screen.getByTestId('updates-check-button'));
    expect(seen).toHaveBeenCalledTimes(1);
    window.removeEventListener('command:app:checkForUpdates', seen);
  });

  it('startup check is off by default and opt-in only', async () => {
    render(<UpdatesSection />);
    const box = screen.getByTestId('updates-check-at-startup');
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    expect(usePreferencesStore.getState().checkUpdatesAtStartup).toBe(true);
    await userEvent.click(box);
    expect(usePreferencesStore.getState().checkUpdatesAtStartup).toBe(false);
  });

  it.each([
    ['linux-package-manager', 'updatesNoteLinuxPackage'],
    ['macos-unsigned', 'updatesNoteMacUnsigned'],
    ['store-package', 'updatesNoteStorePackage'],
  ])('explains an unsupported install (%s)', async (reason, key) => {
    canInstall.mockImplementation(() => ok({ supported: false, reason }));
    render(<UpdatesSection />);
    await waitFor(() => expect(screen.getByTestId('updates-unsupported-note')).toHaveTextContent(key));
  });

  it('turning the startup check on with web requests off explains where to enable them', async () => {
    useNetworkStore.setState({ allowWebRequests: false });
    const seen = vi.fn();
    window.addEventListener('open-preferences-section', seen);
    render(<UpdatesSection />);
    await userEvent.click(screen.getByTestId('updates-check-at-startup'));
    expect(usePreferencesStore.getState().checkUpdatesAtStartup).toBe(true);
    expect(await screen.findByText('preferencesDialog.updatesStartupNeedsWebMessage')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'preferencesDialog.updatesStartupNeedsWebOpenPrivacy' }));
    expect((seen.mock.calls[0]![0] as CustomEvent).detail).toBe('privacy');
    expect(screen.queryByText('preferencesDialog.updatesStartupNeedsWebMessage')).toBeNull();
    window.removeEventListener('open-preferences-section', seen);
  });

  it('no notice when web requests are already on', async () => {
    render(<UpdatesSection />);
    await userEvent.click(screen.getByTestId('updates-check-at-startup'));
    expect(screen.queryByText('preferencesDialog.updatesStartupNeedsWebMessage')).toBeNull();
  });

  it('mentions Allow web requests when it is off', async () => {
    useNetworkStore.setState({ allowWebRequests: false });
    render(<UpdatesSection />);
    expect(screen.getByTestId('updates-offline-note')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('updates-version')).toHaveTextContent('1.0.0-beta.3'));
  });
});

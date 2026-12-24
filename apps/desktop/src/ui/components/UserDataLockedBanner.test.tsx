import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UserDataLockedBanner from './UserDataLockedBanner';
import { ContextProvider, type AppServices } from '../contexts/ContextProvider';

const services = {
  registry: {}, whenContext: {}, keybindings: {},
  i18n: {
    t: (k: string) => `[${k}]`, currentLocale: 'en', currentDirection: 'ltr',
    onDidChangeLocale: () => ({ dispose: vi.fn() }), resolve: String, loadCatalog: vi.fn(), setLocale: vi.fn(),
  },
} as unknown as AppServices;

function setup(value: unknown) {
  const invoke = vi.fn(async (ch: string) => (ch === 'userData:get-status' ? { ok: true, value } : { ok: true, value: undefined }));
  (window as unknown as { electron: unknown }).electron = { ipcRenderer: { invoke } };
  render(<ContextProvider services={services}><UserDataLockedBanner /></ContextProvider>);
  return invoke;
}

afterEach(() => { cleanup(); (window as unknown as { electron?: unknown }).electron = undefined; });

describe('UserDataLockedBanner', () => {
  it('shows the reason and restarts the app when locked', async () => {
    const invoke = setup({ state: 'locked', reason: 'keyring_unavailable' });
    expect(await screen.findByTestId('user-data-locked-banner')).toBeTruthy();
    expect(screen.getByTestId('user-data-locked-message').textContent).toBe('[userData.locked.keyring_unavailable]');
    await userEvent.click(screen.getByTestId('user-data-locked-restart'));
    expect(invoke).toHaveBeenCalledWith('userData:relaunch');
  });

  it('renders nothing when the database is ok', async () => {
    const invoke = setup({ state: 'ok', protection: 'os' });
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(screen.queryByTestId('user-data-locked-banner')).toBeNull();
  });
});

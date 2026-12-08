import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UpdateBanner from './UpdateBanner';
import { ContextProvider, type AppServices } from '../contexts/ContextProvider';
import { useUpdateBannerStore } from '../stores/useUpdateBannerStore';

function createMockServices(): AppServices {
  return {
    registry: {} as AppServices['registry'],
    whenContext: {} as AppServices['whenContext'],
    keybindings: {} as AppServices['keybindings'],
    i18n: {
      t: (key: string) => `[${key}]`,
      currentLocale: 'en' as const,
      currentDirection: 'ltr' as const,
      onDidChangeLocale: () => ({ dispose: vi.fn() }),
      resolve: (v: unknown) => String(v),
      loadCatalog: vi.fn(),
      setLocale: vi.fn(),
    } as unknown as AppServices['i18n'],
  };
}

function renderBar() {
  return render(
    <ContextProvider services={createMockServices()}>
      <UpdateBanner />
    </ContextProvider>
  );
}

beforeEach(() => useUpdateBannerStore.setState({ visible: false, count: 0, pending: [], dismissed: [] }));

describe('UpdateBanner', () => {
  it('renders nothing while hidden', () => {
    renderBar();
    expect(screen.queryByTestId('update-banner')).toBeNull();
  });

  it('shows a labelled region with a status message and a focusable close button', () => {
    useUpdateBannerStore.setState({ visible: true, count: 2 });
    renderBar();
    expect(screen.getByRole('region', { name: '[updates.bannerRegionLabel]' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('[updates.bannerMessage]');
    const close = screen.getByRole('button', { name: '[updates.bannerDismiss]' });
    close.focus();
    expect(document.activeElement).toBe(close);
  });

  it('close hides it', async () => {
    useUpdateBannerStore.setState({ visible: true, count: 1, pending: ['app@2'] });
    renderBar();
    await userEvent.click(screen.getByTestId('update-banner-dismiss'));
    expect(screen.queryByTestId('update-banner')).toBeNull();
    expect(useUpdateBannerStore.getState().dismissed).toEqual(['app@2']);
  });

  it('View updates opens the updates dialog and hides the banner', async () => {
    const handler = vi.fn();
    window.addEventListener('command:app:checkForUpdates', handler);
    useUpdateBannerStore.setState({ visible: true, count: 1 });
    renderBar();
    await userEvent.click(screen.getByTestId('update-banner-view'));
    window.removeEventListener('command:app:checkForUpdates', handler);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('update-banner')).toBeNull();
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UpdateBanner from './UpdateBanner';
import { ContextProvider, type AppServices } from '../contexts/ContextProvider';
import { useUpdateBannerStore } from '../stores/useUpdateBannerStore';
import { useUpdatesStore, type AppUpdateItem } from '../stores/useUpdatesStore';

const appItem = (status: AppUpdateItem['status'] = 'available'): AppUpdateItem => ({
  kind: 'app', key: 'app', fromVersion: '1', toVersion: '2', releaseNotes: '', releaseUrl: '',
  mode: 'in-app', selected: true, status,
});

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

beforeEach(() => {
  useUpdateBannerStore.setState({ visible: false, count: 0, pending: [], dismissed: [] });
  useUpdatesStore.setState({ app: appItem(), modules: [] });
});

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

  it('hides once the updates are installed, by any route', () => {
    useUpdateBannerStore.setState({ visible: true, count: 1, pending: ['app@2'] });
    renderBar();
    expect(screen.getByTestId('update-banner')).toBeTruthy();
    act(() => useUpdatesStore.setState({ app: appItem('updated') }));
    expect(screen.queryByTestId('update-banner')).toBeNull();
  });

  it('does not count an app update that only awaits a restart', () => {
    useUpdatesStore.setState({ app: appItem('ready-to-restart') });
    useUpdateBannerStore.setState({ visible: true, count: 1, pending: ['app@2'] });
    renderBar();
    expect(screen.queryByTestId('update-banner')).toBeNull();
  });

  it('opening the updates dialog by another route hides it', () => {
    useUpdateBannerStore.setState({ visible: true, count: 1 });
    renderBar();
    act(() => { window.dispatchEvent(new CustomEvent('command:app:checkForUpdates')); });
    expect(screen.queryByTestId('update-banner')).toBeNull();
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

  it('shows an icon so it stands apart from the tour hint', () => {
    useUpdateBannerStore.getState().announce(useUpdatesStore.getState());
    renderBar();
    expect(screen.getByTestId('update-banner-icon')).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('UpdateBanner strings', () => {
  const keys = ['updates.bannerMessage', 'updates.bannerView', 'updates.bannerDismiss', 'updates.bannerRegionLabel'];
  const load = (l: string) => JSON.parse(readFileSync(resolve(__dirname, `../../../locales/${l}/ui.json`), 'utf8')) as Record<string, string>;
  const en = load('en');
  it.each(['ar', 'es', 'fa-IR', 'he-IL', 'hi', 'pt-BR', 'ru', 'zh-Hans'])('%s is translated, keeps {count}', (l) => {
    const t = load(l);
    for (const k of keys) expect(t[k], `${l} ${k}`).not.toBe(en[k]);
    expect(t['updates.bannerMessage']).toContain('{count}');
  });
});

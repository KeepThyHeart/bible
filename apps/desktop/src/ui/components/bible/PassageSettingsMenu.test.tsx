import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import PassageSettingsMenu from './PassageSettingsMenu';
import { enT } from '../../testing/enCatalog';
import { usePreferencesStore } from '../../stores/usePreferencesStore';
import { useTextSettingsStore } from '../../stores/useTextSettingsStore';

vi.mock('../../contexts/useI18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => enT(key, params),
    locale: 'en',
    localizer: { formatNumber: (n: number) => String(n) },
  }),
}));

describe('PassageSettingsMenu', () => {
  beforeEach(() => {
    usePreferencesStore.getState().resetTypography();
    useTextSettingsStore.getState().resetSettings('commentary');
  });

  it('opens a text size panel instead of going straight to Preferences', () => {
    render(<PassageSettingsMenu paneKey="commentary" appearance="compact" />);
    fireEvent.click(screen.getByTestId('passage-settings'));
    expect(screen.getByTestId('pane-text-settings-panel')).toBeInTheDocument();
  });

  it('A+ and A− change the size shown and the text', () => {
    render(<PassageSettingsMenu paneKey="commentary" />);
    fireEvent.click(screen.getByTestId('passage-settings'));
    const before = useTextSettingsStore.getState().getSettings('commentary').fontSize;
    fireEvent.click(screen.getByTestId('pane-text-larger'));
    fireEvent.click(screen.getByTestId('pane-text-larger'));
    expect(useTextSettingsStore.getState().getSettings('commentary').fontSize).toBe(before + 2);
    fireEvent.click(screen.getByTestId('pane-text-smaller'));
    expect(useTextSettingsStore.getState().getSettings('commentary').fontSize).toBe(before + 1);
    expect(screen.getByTestId('pane-text-size').textContent).toContain(String(before + 1));
  });

  it('still reaches the full font settings', () => {
    let detail: unknown = null;
    const onOpen = (e: Event) => { detail = (e as CustomEvent).detail; };
    window.addEventListener('open-preferences-fonts', onOpen);
    render(<PassageSettingsMenu paneKey="dictionary" />);
    fireEvent.click(screen.getByTestId('passage-settings'));
    fireEvent.click(screen.getByTestId('pane-text-all-settings'));
    window.removeEventListener('open-preferences-fonts', onOpen);
    expect(detail).toBe('dictionary');
  });
});

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TypographySection } from './TypographySection';
import { useTextSettingsStore } from '../../stores/useTextSettingsStore';

vi.mock('../../contexts/useI18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    localizer: { formatNumber: (n: number) => String(n) },
  }),
}));

const NOT_CUSTOMIZED = { bible: false, commentary: false, book: false, dictionary: false };

beforeEach(() => {
  useTextSettingsStore.setState({ customized: { ...NOT_CUSTOMIZED } });
});

describe('TypographySection pane override notes', () => {
  it('says nothing while every pane follows the global settings', () => {
    render(<TypographySection />);
    expect(screen.queryByTestId('typography-override-bible')).toBeNull();
    expect(screen.queryByTestId('typography-override-commentary')).toBeNull();
  });

  it('says the global Bible font does not reach a customized Bible pane, and can make it follow again', async () => {
    useTextSettingsStore.setState((s) => ({
      customized: { ...NOT_CUSTOMIZED, bible: true },
      settings: { ...s.settings, bible: { ...s.settings.bible, fontFamily: 'Courier', showRedLetter: false } },
    }));
    render(<TypographySection />);
    const note = screen.getByTestId('typography-override-bible');
    expect(note).toHaveTextContent('preferencesDialog.paneOverrideNote');
    await userEvent.click(screen.getByRole('button', { name: 'preferencesDialog.paneOverrideFollow' }));
    const st = useTextSettingsStore.getState();
    expect(st.customized.bible).toBe(false);
    expect(st.settings.bible.fontFamily).not.toBe('Courier');
    expect(st.settings.bible.showRedLetter).toBe(false); // not a font setting: kept
    expect(screen.queryByTestId('typography-override-bible')).toBeNull();
  });

  it('lists customized study-tier panes under the Study font', () => {
    useTextSettingsStore.setState({ customized: { ...NOT_CUSTOMIZED, commentary: true } });
    render(<TypographySection />);
    expect(screen.getByTestId('typography-override-commentary')).toBeInTheDocument();
    expect(screen.queryByTestId('typography-override-bible')).toBeNull();
  });
});

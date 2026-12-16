import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ReadingControls from './ReadingControls';
import { usePreferencesStore } from '../../stores/usePreferencesStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useReadingControlsStore, READING_CONTROLS_OPEN_KEY } from '../../stores/useReadingControlsStore';

vi.mock('../../contexts/useI18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en', i18n: {} }),
}));

describe('ReadingControls', () => {
  beforeEach(() => {
    usePreferencesStore.getState().resetTypography();
    useReadingControlsStore.getState().setOpen(false);
  });

  it('starts collapsed to its heading, and remembers being opened', () => {
    render(<ReadingControls panelId="bible-1" />);
    const toggle = screen.getByTestId('reading-controls-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('reading-verse-numbers')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(window.localStorage.getItem(READING_CONTROLS_OPEN_KEY)).toBe('1');
  });

  it('shows the current settings and writes each one', () => {
    useReadingControlsStore.getState().setOpen(true);
    render(<ReadingControls panelId="bible-1" />);
    expect(screen.getByTestId('reading-layout-prose')).toBeChecked();
    expect(screen.getByTestId('reading-paragraph-style-space')).toBeChecked();
    expect(screen.getByTestId('reading-hides-study-pane')).toBeChecked();

    fireEvent.click(screen.getByTestId('reading-layout-verses'));
    fireEvent.click(screen.getByTestId('reading-paragraph-style-indent'));
    fireEvent.click(screen.getByTestId('reading-verse-numbers'));
    fireEvent.click(screen.getByTestId('reading-hides-study-pane'));

    const t = usePreferencesStore.getState().typography;
    expect([t.readingLayout, t.readingParagraphStyle, t.readingVerseNumbers, t.readingHidesStudyPane])
      .toEqual(['verses', 'indent', true, false]);
    expect(screen.queryByTestId('reading-paragraph-source')).toBeNull();
  });

  it('acts on "Hide the study pane" right away: ticking hides it, unticking brings it back', () => {
    const collapse = vi.fn<(panelId: string) => boolean>(() => true);
    const restore = vi.fn<() => void>();
    useLayoutStore.setState({ collapseStudySideForReading: collapse, restoreStudySideAfterReading: restore });
    useReadingControlsStore.getState().setOpen(true);
    render(<ReadingControls panelId="bible-1" />);
    const box = screen.getByTestId('reading-hides-study-pane');
    fireEvent.click(box);
    expect(restore).toHaveBeenCalledTimes(1);
    expect(collapse).not.toHaveBeenCalled();
    fireEvent.click(box);
    expect(collapse).toHaveBeenCalledWith('bible-1');
  });

  it('"Reset to defaults" puts back the Reading settings and hides the study pane again', () => {
    const collapse = vi.fn<(panelId: string) => boolean>(() => true);
    useLayoutStore.setState({ collapseStudySideForReading: collapse, restoreStudySideAfterReading: vi.fn<() => void>() });
    usePreferencesStore.getState().setTypography({
      readingLayout: 'verses', readingParagraphStyle: 'indent', readingVerseNumbers: true, readingHidesStudyPane: false, bibleLineHeight: 2.2,
    });
    useReadingControlsStore.getState().setOpen(true);
    render(<ReadingControls panelId="bible-1" />);
    fireEvent.click(screen.getByTestId('reading-controls-reset'));
    const t = usePreferencesStore.getState().typography;
    expect([t.readingLayout, t.readingParagraphStyle, t.readingVerseNumbers, t.readingHidesStudyPane])
      .toEqual(['prose', 'space', false, true]);
    expect(collapse).toHaveBeenCalledWith('bible-1');
    // Leaves other typography (here line height) alone.
    expect(t.bibleLineHeight).toBe(2.2);
  });
});

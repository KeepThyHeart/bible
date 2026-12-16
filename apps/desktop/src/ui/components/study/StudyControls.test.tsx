import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StudyControls from './StudyControls';
import { ContextProvider, type AppServices } from '../../contexts/ContextProvider';
import { DEFAULT_STUDY_OPTIONS } from '../../stores/bible/types';
import { STUDY_CONTROLS_OPEN_KEY, useStudyControlsStore } from '../../stores/useStudyControlsStore';

function services(): AppServices {
  return {
    registry: {} as AppServices['registry'],
    whenContext: {} as AppServices['whenContext'],
    keybindings: {} as AppServices['keybindings'],
    i18n: {
      t: (key: string) => key,
      currentLocale: 'en' as const,
      onDidChangeLocale: () => ({ dispose: vi.fn() }),
      resolve: (v: unknown) => String(v),
      loadCatalog: vi.fn(),
      setLocale: vi.fn(),
    } as unknown as AppServices['i18n'],
  };
}

function renderControls(options = { ...DEFAULT_STUDY_OPTIONS, showInterlinear: true }, onOptionsChange = vi.fn()) {
  render(
    <ContextProvider services={services()}>
      <StudyControls options={options} hasInterlinearData interlinearCheckComplete onOptionsChange={onOptionsChange} />
    </ContextProvider>
  );
  return onOptionsChange;
}

describe('DEFAULT_STUDY_OPTIONS', () => {
  it('opens a new pane with only stacked interlinear on (interlinear itself is seeded by entering Study mode)', () => {
    expect(DEFAULT_STUDY_OPTIONS).toEqual({
      showFootnotes: false,
      showCrossReferences: false,
      showInterlinear: false,
      interlinearLayout: 'stacked',
      showUserCrossRefs: false,
      showCommentaryLinks: false,
      showStrongsNumbers: false,
    });
  });
});

describe('StudyControls disclosure', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useStudyControlsStore.setState({ open: false });
  });

  it('is one closed button by default, with no option checkboxes in the DOM', () => {
    renderControls();
    const toggle = screen.getByTestId('study-controls-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('interlinear-checkbox')).not.toBeInTheDocument();
    expect(screen.queryByTestId('commentary-links-checkbox')).not.toBeInTheDocument();
  });

  it('expands to the options, and remembers it globally (not per pane)', async () => {
    renderControls();
    await userEvent.click(screen.getByTestId('study-controls-toggle'));
    expect(screen.getByTestId('study-controls-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('interlinear-checkbox')).toBeInTheDocument();
    expect(window.localStorage.getItem(STUDY_CONTROLS_OPEN_KEY)).toBe('1');

    await userEvent.click(screen.getByTestId('study-controls-toggle'));
    expect(screen.queryByTestId('interlinear-checkbox')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(STUDY_CONTROLS_OPEN_KEY)).toBe('0');
  });

  it('offers "Show Strong\'s numbers" under the interlinear, unchecked by default, and reports changes', async () => {
    useStudyControlsStore.setState({ open: true });
    const onChange = renderControls();
    const box = screen.getByTestId('strongs-numbers-checkbox');
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    expect(onChange).toHaveBeenCalledWith({ showStrongsNumbers: true });
  });

  it('hides the Strong\'s option when interlinear is off', () => {
    useStudyControlsStore.setState({ open: true });
    renderControls({ ...DEFAULT_STUDY_OPTIONS, showInterlinear: false });
    expect(screen.queryByTestId('strongs-numbers-checkbox')).not.toBeInTheDocument();
  });
});

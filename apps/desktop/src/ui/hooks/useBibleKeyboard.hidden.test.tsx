import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useBibleKeyboard } from './useBibleKeyboard';
import { useLayoutStore } from '../stores/useLayoutStore';

/** Another app (Memory, Plans...) is on screen: the hidden Bible pane must not answer its keys. */
const outside = vi.hoisted(() => ({ value: false }));
vi.mock('../apps/appHost', () => ({
  isOutsideStudy: () => outside.value,
  showStudy: vi.fn(async () => {}),
}));
vi.mock('../stores/useHighlightStore', () => ({
  useHighlightStore: () => ({ createHighlight: vi.fn(), lastUsedColor: 'yellow' }),
}));
vi.mock('../stores/useNotesStore', () => ({
  useNotesStore: { getState: () => ({ syncAllPanelsWithVerse: vi.fn(), createNote: vi.fn(async () => {}) }) },
}));
vi.mock('../stores/useFindStore', () => ({
  useFindStore: () => ({ isOpen: false, matches: [], setMatches: vi.fn(), close: vi.fn() }),
}));
const toggle = vi.fn(async () => {});
vi.mock('../stores/useBookmarkStore', () => ({
  useBookmarkStore: { getState: () => ({ toggleVerseBookmark: toggle }) },
}));

function mount() {
  const back = vi.fn();
  const forward = vi.fn();
  const setCopyOptionsDialog = vi.fn();
  renderHook(() =>
    useBibleKeyboard({
      panelId: 'bible_a',
      currentBook: 43,
      currentChapter: 3,
      currentVerses: [{ verse_id: 43003016, book_number: 43, chapter: 3, verse: 16, text: 'x' }] as never,
      selectedVerseId: 43003016,
      selectionEndVerseId: null,
      activeTab: undefined,
      canGoBack: () => true,
      goBackWithScroll: back,
      canGoForward: () => true,
      goForwardWithScroll: forward,
      handlePreviousChapter: vi.fn(),
      handleNextChapter: vi.fn(),
      setCopyOptionsDialog,
      buildSelectionFromDOM: () => null,
      dismissFloatingToolbar: vi.fn(),
      highlightRepository: {} as never,
      loadChapter: vi.fn(),
    }),
  );
  return { back, forward };
}

const press = (init: KeyboardEventInit) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));

describe('useBibleKeyboard while another app is shown', () => {
  beforeEach(() => {
    toggle.mockClear();
    useLayoutStore.setState({ lastActiveBiblePanelId: 'bible_a' });
  });

  it('answers Alt+Left/Right and Ctrl+D when the Bible is showing', () => {
    outside.value = false;
    const { back, forward } = mount();
    press({ key: 'ArrowLeft', altKey: true });
    press({ key: 'ArrowRight', altKey: true });
    press({ key: 'd', ctrlKey: true });
    expect(back).toHaveBeenCalled();
    expect(forward).toHaveBeenCalled();
    expect(toggle).toHaveBeenCalled();
  });

  it('ignores Alt+Left/Right and Ctrl+D while another app is shown', () => {
    outside.value = true;
    const { back, forward } = mount();
    press({ key: 'ArrowLeft', altKey: true });
    press({ key: 'ArrowRight', altKey: true });
    press({ key: 'd', ctrlKey: true });
    expect(back).not.toHaveBeenCalled();
    expect(forward).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
  });
});

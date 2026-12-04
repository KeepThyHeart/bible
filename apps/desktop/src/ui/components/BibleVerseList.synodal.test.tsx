/**
 * Display numbering in the Bible pane (SPEC 0244, E2): a pane whose Bible declares
 * `display_versification: "synodal"` shows Synodal chapter and verse numbers for KJV-stored
 * verses (KJV Ps 23 is chapter 22; KJV Ps 51:1 is verse 3), while a KJV pane next to it,
 * given the same stored verses, is unchanged. Ids stay KJV.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import BibleVerseList from './BibleVerseList';
import { BiblePaneProvider, BiblePaneContextValue } from './BiblePaneContext';
import { useSessionStore } from '../stores/useSessionStore';
import { setReferenceNumberingForTests } from '../services/referenceNumbering';

vi.mock('../contexts/useI18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en', i18n: {} }),
}));

// The click guard lives in `utils/selectionUtils`, not here, so a plain
// default-only mock is safe again.
vi.mock('./study/StudyModeView', () => ({ default: () => <div data-testid="study-mode-view" /> }));
vi.mock('./ParallelBibleView', () => ({ default: () => <div data-testid="parallel-view" /> }));
vi.mock('./SearchResultsPane', () => ({ default: () => <div data-testid="search-results" /> }));
vi.mock('./onboarding/PaneEmptyState', () => ({
  default: ({ testId, title, description, actions }: any) => (
    <div data-testid={testId}>
      <h3>{title}</h3>
      <p>{description}</p>
      {actions?.map((action: any) => (
        <button key={action.label} onClick={action.onClick} data-testid={action.testId}>
          {action.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('../utils/openModuleManager', () => ({
  openModuleManager: vi.fn(),
}));

const handleVerseClick = vi.fn();
const handleVerseContextMenu = vi.fn();

const KJV_ABBR = 'KJV';

function makeVerse(overrides: Record<string, unknown> = {}) {
  return {
    verse_id: 19003001,
    book_number: 19,
    chapter: 3,
    verse: 1,
    text: 'Lord, how are they increased that trouble me!',
    text_html: 'Lord, how are they increased that trouble me!',
    is_paragraph_start: true,
    ...overrides,
  };
}

function makeContext(overrides: Partial<BiblePaneContextValue> = {}): BiblePaneContextValue {
  const activeTab = {
    tabId: 'tab-1',
    abbreviation: KJV_ABBR,
    name: 'King James Version',
    book: 19,
    bookName: 'Psalms',
    chapter: 3,
    moduleId: 1,
    displayMode: 'standard',
  };
  return {
    panelId: 'panel-1',
    isDetached: false,
    availableBibles: [{ abbreviation: KJV_ABBR, name: 'King James Version' }],
    loadingBibles: false,
    initialLoadComplete: true,
    openTabs: [activeTab],
    activeTab,
    activeTabIndex: 0,
    isParallelViewMode: false,
    currentBook: 19,
    currentChapter: 3,
    currentBookName: 'Psalms',
    selectedVerseId: null,
    currentVerses: [makeVerse()],
    isLoading: false,
    error: null,
    displayMode: 'standard',
    scrollTrigger: 0,
    scrollMode: 'nearest',
    loadInitialData: vi.fn(),
    openBible: vi.fn(),
    closeBible: vi.fn(),
    setDisplayMode: vi.fn(),
    toggleParallelView: vi.fn(),
    changeTabVersion: vi.fn(),
    openPassageInNewPanel: vi.fn(),
    loadChapter: vi.fn(),
    setSelectedVerse: vi.fn(),
    canGoBack: () => false,
    canGoForward: () => false,
    goBack: vi.fn(),
    goForward: vi.fn(),
    getHistory: () => [],
    navigateToHistoryEntry: vi.fn(),
    saveScrollPosition: vi.fn(),
    bibleTextRef: { current: null },
    selectedVerseRef: { current: null },
    highlightRepository: {} as BiblePaneContextValue['highlightRepository'],
    highlightMenu: { visible: false, position: { x: 0, y: 0 }, selection: null },
    setHighlightMenu: vi.fn(),
    handleSelectHighlight: vi.fn(),
    handleCancelHighlightMenu: vi.fn(),
    handleRemoveHighlight: vi.fn(),
    handleShowHighlightMenu: vi.fn(),
    floatingToolbar: { visible: false, selection: null, hasExistingMarkup: false },
    handleFloatingHighlight: vi.fn(),
    handleFloatingUnderline: vi.fn(),
    handleFloatingRemoveFormatting: vi.fn(),
    dismissFloatingToolbar: vi.fn(),
    showFloatingToolbar: vi.fn(),
    buildSelectionFromDOM: vi.fn(),
    contextMenu: null,
    setContextMenu: vi.fn(),
    copyOptionsDialog: null,
    setCopyOptionsDialog: vi.fn(),
    noteTooltip: { visible: false, verseId: 0, position: { x: 0, y: 0 } },
    setNoteTooltip: vi.fn(),
    handleNoteTooltipClose: vi.fn(),
    handleNoteTooltipEnter: vi.fn(),
    handlePreviousChapter: vi.fn(),
    handleNextChapter: vi.fn(),
    goBackWithScroll: vi.fn(),
    goForwardWithScroll: vi.fn(),
    navigateToHistoryEntryWithScroll: vi.fn(),
    handleVerseClick,
    handleStrongsClick: vi.fn(),
    handleVerseContextMenu,
    handleNoteIndicatorClick: vi.fn(),
    handleNoteIndicatorHover: vi.fn(),
    handleNoteIndicatorLeave: vi.fn(),
    versesWithNotes: new Set<number>(),
    showSelector: false,
    setShowSelector: vi.fn(),
    showHistoryDropdown: false,
    setShowHistoryDropdown: vi.fn(),
    showBookPicker: false,
    setShowBookPicker: vi.fn(),
    versionSelectorTabId: null,
    setVersionSelectorTabId: vi.fn(),
    showParallelPicker: false,
    setShowParallelPicker: vi.fn(),
    parallelSelections: [],
    setParallelSelections: vi.fn(),
    syncAllNotesPanelsWithVerse: vi.fn(),
    setStudyPaneActiveTab: vi.fn(),
    handleMouseUpWithToolbar: vi.fn(),
    handleSetDisplayMode: vi.fn(),
    handleDetachPane: vi.fn(),
    ...overrides,
  } as BiblePaneContextValue;
}



const SYN = 'SYN';
const PLACEHOLDER = 'Synthetic placeholder text';

/** `bible` is which module the pane shows: SYN is flagged Synodal, KJV is not. The numbering comes from the UI. */
function psalmContext(bible: 'syn' | 'kjv', chapter: number, verse: number): BiblePaneContextValue {
  const abbr = bible === 'syn' ? SYN : KJV_ABBR;
  const base = makeContext();
  const activeTab = { ...base.activeTab!, abbreviation: abbr, chapter };
  return makeContext({
    availableBibles: [
      { abbreviation: KJV_ABBR, name: 'King James Version' },
      { abbreviation: SYN, name: 'Synthetic Synodal', display_versification: 'synodal' },
    ],
    openTabs: [activeTab],
    activeTab,
    currentChapter: chapter,
    currentVerses: [
      makeVerse({ verse_id: 19000000 + chapter * 1000 + verse, chapter, verse, text: PLACEHOLDER, text_html: PLACEHOLDER }),
    ],
  });
}

function renderPane(ctx: BiblePaneContextValue) {
  return render(
    <BiblePaneProvider value={ctx}>
      <BibleVerseList />
    </BiblePaneProvider>,
  );
}

describe('App-wide display numbering in the pane', () => {
  beforeEach(() => {
    (global as unknown as { ResizeObserver: unknown }).ResizeObserver =
      (global as unknown as { ResizeObserver?: unknown }).ResizeObserver ??
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    useSessionStore.setState({ isSessionLoaded: true });
  });
  afterEach(() => setReferenceNumberingForTests(null));

  it('a Russian UI shows an ordinary KJV-flagged Bible in Synodal numbers (KJV Ps 23:1 is chapter 22)', () => {
    setReferenceNumberingForTests('synodal');
    renderPane(psalmContext('kjv', 23, 1));
    expect(screen.getByTestId('bible-chapter-heading').textContent).toContain('Psalms 22');
    expect(document.querySelector('[data-verse-label]')?.textContent).toBe('1');
  });

  it('shows KJV Ps 51:1 as verse 3 of chapter 50 in a Russian UI', () => {
    setReferenceNumberingForTests('synodal');
    renderPane(psalmContext('kjv', 51, 1));
    expect(screen.getByTestId('bible-chapter-heading').textContent).toContain('Psalms 50');
    expect(document.querySelector('[data-verse-label]')?.textContent).toBe('3');
    expect(document.querySelector('[data-verse-id]')?.getAttribute('data-verse-id')).toBe('19051001');
  });

  it('an English UI shows a Synodal-flagged Bible in KJV numbers', () => {
    setReferenceNumberingForTests('kjv');
    renderPane(psalmContext('syn', 51, 1));
    expect(screen.getByTestId('bible-chapter-heading').textContent).toContain('Psalms 51');
    expect(document.querySelector('[data-verse-label]')?.textContent).toBe('1');
  });

  it('heads KJV Ps 116 (Synodal 114 and 115) with the range in a Russian UI', () => {
    setReferenceNumberingForTests('synodal');
    renderPane(psalmContext('kjv', 116, 1));
    expect(screen.getByTestId('bible-chapter-heading').textContent).toContain('Psalms 114-115');
  });
});

/**
 * Component tests for BookChapterPicker.
 *
 * Pattern: Store-connected modal component with internal state.
 * bibleStore and searchStore are mocked. SearchResultItem is mocked to prevent
 * its own dependency chain. Utility functions (bookNames, constants) are mocked
 * to return deterministic data for a small set of books.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/preact';
import type { SearchResultData } from '../../types';

// ---- i18n ----------------------------------------------------------------
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => enString(key),
    i18n: { language: 'en' },
  }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));

// ---- Mock SearchResultItem -----------------------------------------------
vi.mock('../Search/SearchResultItem', () => ({
  SearchResultItem: ({ result, onClick }: { result: SearchResultData; onClick: (r: SearchResultData) => void }) => (
    <div
      data-testid="search-result-item"
      data-verse-id={result.verseId}
      onClick={() => onClick(result)}
    >
      {result.reference}
    </div>
  ),
}));

// ---- Mock utilities -------------------------------------------------------
vi.mock('../../utils/bookNames', () => ({
  getAllBookNames: () => ({
    1: 'Genesis',
    2: 'Exodus',
    19: 'Psalms',
    40: 'Matthew',
    43: 'John',
  }),
  getLocalizedBookName: (n: number) => {
    const names: Record<number, string> = { 1: 'Genesis', 2: 'Exodus', 19: 'Psalms', 40: 'Matthew', 43: 'John' };
    return names[n] ?? `Book ${n}`;
  },
}));

vi.mock('../../constants', () => ({
  BOOK_ALIASES: {},
  // Mirrors the real fallback shape (English aliases merged with a locale's
  // own table); this fixture has none, so parsing/filtering falls back to
  // the mocked i18n book names above, same as before this hook existed.
  localizedBookAliases: () => ({}),
  // MAX_CHAPTERS keys are strings when accessed via bracket notation on a plain object
  MAX_CHAPTERS: {
    1: 50,   // Genesis
    2: 40,   // Exodus
    40: 28,  // Matthew
    43: 21,  // John
    57: 1,   // Philemon (single-chapter)
    63: 1,   // 2 John
    64: 1,   // 3 John
    65: 1,   // Jude
    31: 1,   // Obadiah
  } as Record<number, number>,
}));

vi.mock('@bible/core/browser', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@bible/core/browser')>();
  return {
    ...actual,
    getBibleSection: () => 'nt',
  };
});

vi.mock('../../utils/verseId', () => ({
  parseVerseId: (verseId: number) => ({
    bookNumber: Math.floor(verseId / 1000000),
    chapter: Math.floor((verseId % 1000000) / 1000),
    verse: verseId % 1000,
  }),
}));

// ---- Store state ---------------------------------------------------------
let mockSearchResults: SearchResultData[] = [];
let mockSearchLoading = false;
let mockSearchQuery = '';

vi.mock('../../hooks/useStore', () => ({
  useStore: (_store: unknown, selector: () => unknown) => selector(),
}));

const mockPerformSearch = vi.fn();
vi.mock('../../stores/searchStore', () => ({
  searchStore: {
    get results() { return mockSearchResults; },
    get loading() { return mockSearchLoading; },
    get query() { return mockSearchQuery; },
    performSearch: (q: string, _opts?: unknown, _modules?: unknown) => mockPerformSearch(q),
  },
}));

const mockGetActiveTab = vi.fn(() => ({ moduleAbbr: 'KJV' }));
const mockGetBookTopics = vi.fn().mockResolvedValue({ topics: [] });

vi.mock('../../stores/bibleStore', () => ({
  bibleStore: {
    getActiveTab: () => mockGetActiveTab(),
    getBookTopics: (n: number) => mockGetBookTopics(n),
  },
}));

import { BookChapterPicker } from './BookChapterPicker';
import { webSettings } from '../../stores/settingsRegistry';
import { setReferenceNumberingForTests } from '../../utils/referenceNumbering';
import { enString } from '../../testing/enCatalog';

const defaultProps = {
  isOpen: true,
  onClose: vi.fn(),
  onSelect: vi.fn(),
  currentBook: 43,
  currentChapter: 3,
};

describe('BookChapterPicker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchResults = [];
    mockSearchLoading = false;
    mockSearchQuery = '';
    mockGetActiveTab.mockReturnValue({ moduleAbbr: 'KJV' });
    mockGetBookTopics.mockResolvedValue({ topics: [] });
  });

  // ------------------------------------------------------------------
  // Closed state
  // ------------------------------------------------------------------
  it('renders nothing when isOpen is false', () => {
    const { container } = render(<BookChapterPicker {...defaultProps} isOpen={false} />);
    expect(container.querySelector('.book-chapter-picker__overlay')).toBeNull();
  });

  // ------------------------------------------------------------------
  // Open state — book list
  // ------------------------------------------------------------------
  it('renders the overlay when isOpen is true', () => {
    const { container } = render(<BookChapterPicker {...defaultProps} />);
    expect(container.querySelector('.book-chapter-picker__overlay')).toBeTruthy();
  });

  it('renders "Go to Passage" heading on book list view', () => {
    render(<BookChapterPicker {...defaultProps} />);
    expect(screen.getByText('Go to Passage')).toBeTruthy();
  });

  it('renders Old Testament section label', () => {
    render(<BookChapterPicker {...defaultProps} />);
    expect(screen.getByText('Old Testament')).toBeTruthy();
  });

  it('renders New Testament section label', () => {
    render(<BookChapterPicker {...defaultProps} />);
    expect(screen.getByText('New Testament')).toBeTruthy();
  });

  it('renders a book button for each book', () => {
    const { container } = render(<BookChapterPicker {...defaultProps} />);
    // We mock 4 books: 2 OT + 2 NT, but filterBooks may return all 66 book slots
    // At minimum verify we have book buttons rendered
    const btns = container.querySelectorAll('.kth-picker__cell--book');
    expect(btns.length).toBeGreaterThan(0);
  });

  it('applies current-book class to the currently active book', () => {
    const { container } = render(<BookChapterPicker {...defaultProps} currentBook={43} />);
    const currentBtn = container.querySelector('.kth-picker__cell--active');
    expect(currentBtn).toBeTruthy();
  });

  it('calls onClose when the close button is clicked', () => {
    const onClose = vi.fn();
    const { container } = render(<BookChapterPicker {...defaultProps} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('calls onClose when the overlay backdrop is clicked', () => {
    const onClose = vi.fn();
    const { container } = render(<BookChapterPicker {...defaultProps} onClose={onClose} />);
    fireEvent.click(container.querySelector('.book-chapter-picker__overlay')!);
    expect(onClose).toHaveBeenCalled();
  });

  it('does not close when clicking inside the picker panel', () => {
    const onClose = vi.fn();
    const { container } = render(<BookChapterPicker {...defaultProps} onClose={onClose} />);
    fireEvent.click(container.querySelector('.book-chapter-picker')!);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('moves focus into the chapter grid after a book is picked', async () => {
    const { container } = render(<BookChapterPicker {...defaultProps} currentBook={43} currentChapter={3} />);
    await act(async () => { await new Promise(r => setTimeout(r, 60)); }); // let the input's autofocus land first
    const genesis = Array.from(container.querySelectorAll<HTMLButtonElement>('.kth-picker__cell--book'))
      .find(b => b.title === 'Genesis')!;
    genesis.focus();
    await act(async () => { fireEvent.click(genesis); });
    await act(async () => { await new Promise(r => setTimeout(r, 60)); });
    const chapters = container.querySelectorAll('.kth-picker__cell--chapter');
    expect(chapters.length).toBeGreaterThan(0);
    expect(document.activeElement).toBe(chapters[0]);
  });

  // ------------------------------------------------------------------
  // Reference input and submission
  // ------------------------------------------------------------------
  it('renders the reference input', () => {
    const { container } = render(<BookChapterPicker {...defaultProps} />);
    expect(container.querySelector('.kth-picker__input')).toBeTruthy();
  });

  it('calls onSelect with parsed reference on valid submission', () => {
    const onSelect = vi.fn();
    const { container } = render(<BookChapterPicker {...defaultProps} onSelect={onSelect} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'John 3:16' } });
    const form = container.querySelector('form')!;
    fireEvent.submit(form);
    expect(onSelect).toHaveBeenCalledWith(43, 3, 16, undefined);
  });

  it('shows search offer link when typing text without numbers', () => {
    const { container } = render(<BookChapterPicker {...defaultProps} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'grace' } });
    expect(container.querySelector('.kth-picker__offer')).toBeTruthy();
  });

  it('does not show search offer link when typing a reference with numbers', () => {
    const { container } = render(<BookChapterPicker {...defaultProps} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'John 3' } });
    expect(container.querySelector('.kth-picker__offer')).toBeNull();
  });

  it('runs search when search offer link is clicked', () => {
    const { container } = render(<BookChapterPicker {...defaultProps} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'grace' } });
    const offerBtn = container.querySelector<HTMLButtonElement>('.kth-picker__offer-link')!;
    fireEvent.click(offerBtn);
    expect(mockPerformSearch).toHaveBeenCalledWith('grace');
  });

  it('runs search on submit when input is unrecognized text', () => {
    const { container } = render(<BookChapterPicker {...defaultProps} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'faith and grace' } });
    const form = container.querySelector('form')!;
    fireEvent.submit(form);
    expect(mockPerformSearch).toHaveBeenCalledWith('faith and grace');
  });

  // ------------------------------------------------------------------
  // Chapter grid
  // ------------------------------------------------------------------
  it('shows chapter grid after selecting a multi-chapter book', async () => {
    const { container } = render(<BookChapterPicker {...defaultProps} currentBook={43} />);
    // Find and click John button
    const johnBtn = Array.from(container.querySelectorAll<HTMLElement>('.kth-picker__cell--book'))
      .find(b => b.title === 'John');
    expect(johnBtn).toBeTruthy();
    await act(async () => {
      fireEvent.click(johnBtn!);
    });
    expect(container.querySelector('.kth-picker__chapters')).toBeTruthy();
  });

  it('calls onSelect with book and chapter when chapter button is clicked', async () => {
    const onSelect = vi.fn();
    const { container } = render(<BookChapterPicker {...defaultProps} onSelect={onSelect} currentBook={43} />);
    const johnBtn = Array.from(container.querySelectorAll<HTMLElement>('.kth-picker__cell--book'))
      .find(b => b.title === 'John');
    await act(async () => {
      fireEvent.click(johnBtn!);
    });
    const chapterBtns = container.querySelectorAll<HTMLElement>('.kth-picker__cell--chapter');
    expect(chapterBtns.length).toBeGreaterThan(0);
    // With the verse step off (the default) a chapter goes straight there.
    await act(async () => {
      fireEvent.click(chapterBtns[2]); // chapter 3
    });
    expect(onSelect).toHaveBeenCalledWith(43, 3);
  });

  it('offers the verse step behind "Also choose a verse", stored for this device', async () => {
    try {
      const onSelect = vi.fn();
      const { container } = render(<BookChapterPicker {...defaultProps} onSelect={onSelect} currentBook={43} />);
      await act(async () => {
        fireEvent.click(container.querySelector<HTMLElement>('.kth-picker__cell--book')!);
      });
      const box = container.querySelector<HTMLInputElement>('[data-testid="picker-verse-step"]')!;
      expect(box.checked).toBe(false);
      await act(async () => {
        fireEvent.click(box);
      });
      expect(webSettings.get<boolean>('pickerVerseStep')).toBe(true);
      await act(async () => {
        fireEvent.click(container.querySelector<HTMLElement>('.kth-picker__cell--chapter')!);
      });
      expect(onSelect).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="picker-go-chapter"]')).not.toBeNull();
    } finally {
      webSettings.set('pickerVerseStep', false);
    }
  });

  it('shows back button when chapter grid is visible', async () => {
    const { container } = render(<BookChapterPicker {...defaultProps} currentBook={43} />);
    const johnBtn = Array.from(container.querySelectorAll<HTMLElement>('.kth-picker__cell--book'))
      .find(b => b.title === 'John');
    await act(async () => {
      fireEvent.click(johnBtn!);
    });
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
  });

  it('navigates back to book list when back button is clicked', async () => {
    const { container } = render(<BookChapterPicker {...defaultProps} currentBook={43} />);
    const johnBtn = Array.from(container.querySelectorAll<HTMLElement>('.kth-picker__cell--book'))
      .find(b => b.title === 'John');
    await act(async () => {
      fireEvent.click(johnBtn!);
    });
    expect(container.querySelector('.kth-picker__chapters')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(container.querySelector('.kth-picker__chapters')).toBeNull();
    expect(screen.getByText('Go to Passage')).toBeTruthy();
  });

  // ------------------------------------------------------------------
  // Search results
  // ------------------------------------------------------------------
  it('shows loading indicator when searching', async () => {
    mockSearchLoading = true;
    mockSearchQuery = 'grace';
    const { container } = render(<BookChapterPicker {...defaultProps} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'grace' } });
    // Trigger search mode
    const form = container.querySelector('form')!;
    fireEvent.submit(form);
    expect(container.querySelector('.book-chapter-picker__search-loading')).toBeTruthy();
  });

  it('shows search results when available', async () => {
    const result: SearchResultData = {
      verseId: 43003016,
      reference: 'John 3:16',
      text: 'For God so loved the world',
      module: 'KJV',
      type: 'exact',
    };
    mockSearchResults = [result];
    mockSearchLoading = false;
    mockSearchQuery = 'love';
    const { container } = render(<BookChapterPicker {...defaultProps} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'love' } });
    const form = container.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(container.querySelectorAll('[data-testid="search-result-item"]').length).toBeGreaterThan(0);
  });

  it('calls onSelect when a search result is clicked', async () => {
    const onSelect = vi.fn();
    const result: SearchResultData = {
      verseId: 43003016,
      reference: 'John 3:16',
      text: 'For God so loved the world',
      module: 'KJV',
      type: 'exact',
    };
    mockSearchResults = [result];
    mockSearchLoading = false;
    mockSearchQuery = 'love';
    const { container } = render(<BookChapterPicker {...defaultProps} onSelect={onSelect} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'love' } });
    await act(async () => {
      fireEvent.submit(container.querySelector('form')!);
    });
    const resultItem = container.querySelector('[data-testid="search-result-item"]')!;
    fireEvent.click(resultItem);
    expect(onSelect).toHaveBeenCalledWith(43, 3, 16);
  });

  it('shows empty message when search returns no results', async () => {
    mockSearchResults = [];
    mockSearchLoading = false;
    mockSearchQuery = 'xyznotfound';
    const { container } = render(<BookChapterPicker {...defaultProps} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'xyznotfound' } });
    await act(async () => {
      fireEvent.submit(container.querySelector('form')!);
    });
    expect(container.querySelector('.book-chapter-picker__search-empty')).toBeTruthy();
  });

  // ------------------------------------------------------------------
  // Web-specific behaviour layered on the shared picker (@bible/ui)
  // ------------------------------------------------------------------
  it('reads a typed reference as Synodal in a Russian UI and stores KJV', () => {
    setReferenceNumberingForTests('synodal');
    try {
      const onSelect = vi.fn();
      const { container } = render(<BookChapterPicker {...defaultProps} onSelect={onSelect} />);
      const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
      fireEvent.input(input, { target: { value: 'Psalms 22:1' } });
      fireEvent.submit(container.querySelector('form')!);
      expect(onSelect).toHaveBeenLastCalledWith(19, 23, 1, undefined); // KJV 19023001
    } finally {
      setReferenceNumberingForTests(null);
    }
  });

  it('accepts verse ranges (extended reference syntax; the single-chapter rules are tested in @bible/ui)', () => {
    const onSelect = vi.fn();
    const { container } = render(<BookChapterPicker {...defaultProps} onSelect={onSelect} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'John 3:16-18' } });
    fireEvent.submit(container.querySelector('form')!);
    expect(onSelect).toHaveBeenLastCalledWith(43, 3, 16, 18);
  });

  it('lists the topics of the chosen book under its chapters and opens the topic verse', async () => {
    mockGetBookTopics.mockResolvedValue({
      topics: [{ title: 'The Word became flesh', chapter: 1, verse: 1, endChapter: 1, endVerse: 18 }],
    });
    const onSelect = vi.fn();
    const { container } = render(<BookChapterPicker {...defaultProps} onSelect={onSelect} />);
    const johnBtn = Array.from(container.querySelectorAll<HTMLElement>('.kth-picker__cell--book')).find(b => b.title === 'John')!;
    await act(async () => { fireEvent.click(johnBtn); });
    expect(mockGetBookTopics).toHaveBeenCalledWith(43);
    const topic = await screen.findByText('The Word became flesh');
    expect(screen.getByText('1:1–18')).toBeTruthy();
    fireEvent.click(topic.closest('button')!);
    expect(onSelect).toHaveBeenCalledWith(43, 1, 1);
  });

  it('shows the translation the passage will open in, and a change link only with onChangeTranslation', () => {
    const { container, rerender } = render(<BookChapterPicker {...defaultProps} moduleAbbr="KJV" />);
    expect(container.querySelector('.book-chapter-picker__translation-abbr')?.textContent).toBe('KJV');
    expect(container.querySelector('.book-chapter-picker__translation-link')).toBeNull();
    rerender(<BookChapterPicker {...defaultProps} moduleAbbr="KJV" onChangeTranslation={vi.fn()} />);
    expect(container.querySelector('.book-chapter-picker__translation-link')).toBeTruthy();
  });

  it('Escape steps back from the chapter grid to the book list, then closes', async () => {
    const onClose = vi.fn();
    const { container } = render(<BookChapterPicker {...defaultProps} onClose={onClose} />);
    const johnBtn = Array.from(container.querySelectorAll<HTMLElement>('.kth-picker__cell--book')).find(b => b.title === 'John')!;
    await act(async () => { fireEvent.click(johnBtn); });
    expect(container.querySelector('.kth-picker__chapters')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(container.querySelector('.kth-picker__chapters')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('starts on the book list with an empty box every time it is reopened', () => {
    const { container, rerender } = render(<BookChapterPicker {...defaultProps} />);
    const input = container.querySelector<HTMLInputElement>('.kth-picker__input')!;
    fireEvent.input(input, { target: { value: 'gen' } });
    rerender(<BookChapterPicker {...defaultProps} isOpen={false} />);
    rerender(<BookChapterPicker {...defaultProps} />);
    expect(container.querySelector<HTMLInputElement>('.kth-picker__input')!.value).toBe('');
  });

  // B-156: closing the picker returns focus to what opened it.
  it('returns focus to the opener when it closes', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const { rerender } = render(<BookChapterPicker {...defaultProps} />);
    await new Promise((r) => setTimeout(r, 50));
    rerender(<BookChapterPicker {...defaultProps} isOpen={false} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  // U-083: at phone width the opener is the non-focusable chapter heading; picking a passage must
  // not drop focus to <body>.
  it('moves focus to the reader heading after a pick when the opener cannot take focus', async () => {
    const pane = document.createElement('div');
    pane.className = 'bible-pane';
    const h1 = document.createElement('h1');
    pane.appendChild(h1);
    const opener = document.createElement('h2'); // not focusable, like the chapter heading
    pane.appendChild(opener);
    document.body.appendChild(pane);
    const onSelect = vi.fn();
    const { container, rerender } = render(<BookChapterPicker {...defaultProps} onSelect={onSelect} />);
    await new Promise((r) => setTimeout(r, 50));
    fireEvent.click(container.querySelector('.kth-picker__cell--book')!);
    await new Promise((r) => setTimeout(r, 20));
    fireEvent.click(container.querySelector('.kth-picker__cell--chapter')!);
    expect(onSelect).toHaveBeenCalled();
    (document.activeElement as HTMLElement | null)?.blur();
    rerender(<BookChapterPicker {...defaultProps} onSelect={onSelect} isOpen={false} />);
    await new Promise((r) => setTimeout(r, 80));
    expect(document.activeElement).toBe(h1);
    expect(h1.getAttribute('tabindex')).toBe('-1');
    pane.remove();
  });
});

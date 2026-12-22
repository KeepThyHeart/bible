import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import SearchResultsPane from './SearchResultsPane';
import { ContextProvider, type AppServices } from '../contexts/ContextProvider';
import { IntlMessageFormat } from 'intl-messageformat';
import enUi from '../../../locales/en/ui.json';
import { useNetworkStore } from '../stores/useNetworkStore';

// Mock stores
const mockSearchStore: Record<string, any> = {};
vi.mock('../stores/useSearchStore', async () => {
  const actual = await vi.importActual<typeof import('../stores/useSearchStore')>('../stores/useSearchStore');
  return {
    // Real identity helpers - the component compares their output against
    // `lastClickedId`, so the fake IDs in these tests need the real format.
    searchResultId: actual.searchResultId,
    semanticResultId: actual.semanticResultId,
    selectSessionView: actual.selectSessionView,
    isIdeasSelectable: actual.isIdeasSelectable,
    useSearchStore: (selector?: (s: any) => any) => (selector ? selector(mockSearchStore) : mockSearchStore),
  };
});

// Empty by default so the retry-in-translation affordance stays hidden unless
// a test opts in via mockBiblePanels.set(...).
let mockBiblePanels = new Map<string, any>();
// One stable spy rather than a fresh `vi.fn()` per selector call, so a test can
// assert that something did *not* navigate.
const mockNavigateToVerse = vi.fn().mockResolvedValue(undefined);
vi.mock('../stores/useBibleStore', () => ({
  DEFAULT_PANEL_ID: 'default',
  useBibleStore: (selector: (s: any) => any) =>
    selector({
      navigateToVerseInPrimary: mockNavigateToVerse,
      panels: mockBiblePanels,
    }),
}));

const mockCopySearchResults = vi.fn().mockResolvedValue(true);
const mockFetchResultPassages = vi.fn().mockResolvedValue({ passages: [], module: 'KJV' });
vi.mock('../services/searchResultCopy', () => ({
  copySearchResults: (...args: unknown[]) => mockCopySearchResults(...args),
  fetchResultVerses: vi.fn().mockResolvedValue({ verses: [], module: 'KJV' }),
  fetchResultPassages: (...args: unknown[]) => mockFetchResultPassages(...args),
}));

vi.mock('../utils/sanitize', () => ({
  sanitizeHtml: (html: string) => html,
}));

// The full-entry affordance routes through the shared dictionary navigation,
// which reaches the layout store and dockview. The pane's contract is that it
// calls it with the right number, not what dockview then does.
const mockOpenStrongsInDictionary = vi.fn();
vi.mock('./bible/openStrongsInDictionary', () => ({
  openStrongsInDictionary: (strongsNumber: string) => mockOpenStrongsInDictionary(strongsNumber),
}));

// The result-count summaries are ICU plurals owned by the catalog, so the stub
// resolves against the real `en` catalog and formats it - a stub that echoed the
// key back would silently accept a component that never passed `count` at all.
const catalog = enUi as Record<string, string>;

function stubT(key: string, params?: Record<string, unknown>): string {
  const message = catalog[key];
  if (message === undefined) return `[${key}]`;
  if (!message.includes('{')) return message;
  return String(new IntlMessageFormat(message, 'en').format(params ?? {}));
}

function createMockServices(): AppServices {
  return {
    registry: {} as AppServices['registry'],
    whenContext: {} as AppServices['whenContext'],
    keybindings: {} as AppServices['keybindings'],
    i18n: { t: stubT, currentLocale: 'en' as const, onDidChangeLocale: () => ({ dispose: vi.fn() }), resolve: (v: unknown) => String(v), loadCatalog: vi.fn(), setLocale: vi.fn() } as unknown as AppServices['i18n'],
  };
}

function renderWithProviders(ui: React.ReactElement) {
  return render(<ContextProvider services={createMockServices()}>{ui}</ContextProvider>);
}

const defaultSearchState = {
  resultsForQuery: '',
  searchResults: [],
  isSearching: false,
  error: null,
  clearResults: vi.fn(),
  setQuery: vi.fn(),
  keywordResultLimit: 200,
  isShowingAllKeywordResults: false,
  showAllKeywordResults: vi.fn(),
  keywordIndexNotice: null,
  semanticVisibleCount: 30,
  showMoreSemanticResults: vi.fn(),
  isSemanticMode: false,
  semanticResults: [],
  isSemanticSearching: false,
  semanticAvailable: false,
  toggleSemanticMode: vi.fn(),
  setSemanticMode: vi.fn(),
  remoteSemanticStatus: null,
  retriedModules: [],
  retrySearchInModule: vi.fn(),
  lastClickedId: null,
  setLastClickedId: vi.fn(),
};

describe('SearchResultsPane', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(mockSearchStore, { ...defaultSearchState });
    mockBiblePanels = new Map();
  });

  it('renders the search results pane', () => {
    Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'love' });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByText(/Search Results for/)).toBeInTheDocument();
  });

  it('does not double the quotes in the heading of a phrase query', () => {
    Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: '"love one" -hate' });
    renderWithProviders(<SearchResultsPane />);
    const heading = screen.getByText(/Search Results for/);
    expect(heading.textContent).not.toContain('""');
    expect(heading.textContent).toBe('Search Results for: "\u201Clove one\u201D -hate"');
  });

  // The panel is part of the saved layout, so it comes back on the next launch
  // with no query behind it. That state must not read as "0 results for ''".
  it('names the translation the results were run in once the reader switches (B-005)', () => {
    const panel = (abbr: string) => ({ openTabs: [{ abbreviation: abbr }], activeTabIndex: 0 });
    Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'love', searchedModules: ['KJV'] });
    mockBiblePanels = new Map([['default', panel('ASV')]]);
    const { unmount } = renderWithProviders(<SearchResultsPane />);
    expect(screen.getByTestId('search-results-translation-note').textContent).toBe('Results from KJV');
    unmount();
    // Same translation as the reader's: no note.
    mockBiblePanels = new Map([['default', panel('KJV')]]);
    renderWithProviders(<SearchResultsPane />);
    expect(screen.queryByTestId('search-results-translation-note')).toBeNull();
  });

  it('shows an idle prompt, not a zero-result heading, when no search has run', () => {
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByTestId('search-results-idle')).toBeInTheDocument();
    expect(screen.queryByText(/Search Results for/)).not.toBeInTheDocument();
    expect(screen.queryByText('0 results found')).not.toBeInTheDocument();
  });

  it('shows loading spinner when searching', () => {
    Object.assign(mockSearchStore, { ...defaultSearchState, isSearching: true });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByText('Searching...')).toBeInTheDocument();
  });

  it('shows semantic searching message', () => {
    Object.assign(mockSearchStore, { ...defaultSearchState, isSemanticSearching: true, isSemanticMode: true });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByText('Searching semantically...')).toBeInTheDocument();
  });

  it('shows error state', () => {
    Object.assign(mockSearchStore, { ...defaultSearchState, error: 'Something went wrong' });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
  });

  it('shows empty state for keyword search with no results', () => {
    Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'test query', searchResults: [] });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByText('No results found')).toBeInTheDocument();
  });

  it('announces zero results through an always-mounted live region', () => {
    Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'test query', searchResults: [] });
    renderWithProviders(<SearchResultsPane />);
    const live = screen.getAllByRole('status').find((el) => el.classList.contains('sr-only'));
    expect(live).toBeDefined();
    expect(live).toHaveTextContent(/0 results/);
  });

  it('renders keyword search results', () => {
    Object.assign(mockSearchStore, {
      ...defaultSearchState,
      resultsForQuery: 'love',
      searchResults: [
        { verseId: 43003016, reference: 'John 3:16', text: 'For God so loved the world', type: 'exact', module: 'KJV' },
        { verseId: 46013004, reference: '1 Cor 13:4', text: 'Love is patient, love is kind', type: 'exact', module: 'KJV' },
      ],
    });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByText('2 results found')).toBeInTheDocument();
    expect(screen.getByText('John 3:16')).toBeInTheDocument();
    expect(screen.getByText('1 Cor 13:4')).toBeInTheDocument();
  });

  it('shows the pending keyword-index note when set', () => {
    Object.assign(mockSearchStore, {
      ...defaultSearchState,
      resultsForQuery: 'love',
      searchResults: [
        { verseId: 43003016, reference: 'John 3:16', text: 'For God so loved the world', type: 'exact', module: 'KJV' },
      ],
      keywordIndexNotice: { pending: 1, total: 2 },
    });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByTestId('keyword-index-pending-notice')).toHaveTextContent(
      "1 of 2 modules searched have a keyword index that isn't ready yet"
    );
  });

  it('shows no pending-index note when every module involved is ready', () => {
    Object.assign(mockSearchStore, {
      ...defaultSearchState,
      resultsForQuery: 'love',
      searchResults: [
        { verseId: 43003016, reference: 'John 3:16', text: 'For God so loved the world', type: 'exact', module: 'KJV' },
      ],
      keywordIndexNotice: null,
    });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.queryByTestId('keyword-index-pending-notice')).not.toBeInTheDocument();
  });

  it('shows result count as singular', () => {
    Object.assign(mockSearchStore, {
      ...defaultSearchState,
      resultsForQuery: 'love',
      searchResults: [
        { verseId: 43003016, reference: 'John 3:16', text: 'For God so loved the world', type: 'exact', module: 'KJV' },
      ],
    });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByText('1 result found')).toBeInTheDocument();
  });

  it('shows fuzzy match badge for fuzzy results', () => {
    Object.assign(mockSearchStore, {
      ...defaultSearchState,
      resultsForQuery: 'lov',
      searchResults: [
        { verseId: 43003016, reference: 'John 3:16', text: 'For God so loved the world', type: 'fuzzy', module: 'KJV' },
      ],
    });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByText('Fuzzy')).toBeInTheDocument();
  });

  it('shows the Ideas Search toggle when semantic is available', () => {
    Object.assign(mockSearchStore, {
      ...defaultSearchState,
      resultsForQuery: 'love',
      searchResults: [{ verseId: 43003016, reference: 'John 3:16', text: 'Text', type: 'exact', module: 'KJV' }],
      semanticAvailable: true,
    });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getAllByText(/Ideas Search/).length).toBeGreaterThan(0);
  });

  it('renders semantic results when in semantic mode', () => {
    Object.assign(mockSearchStore, {
      ...defaultSearchState,
      resultsForQuery: 'God loves humanity',
      isSemanticMode: true,
      semanticResults: [
        { id: '1', reference: 'John 3:16', text: 'For God so loved the world', startVerseId: 43003016, similarity: 0.92, level: 'verse', textPreview: '' },
      ],
    });
    renderWithProviders(<SearchResultsPane />);
    expect(screen.getByText('1 semantic match found')).toBeInTheDocument();
    expect(screen.getByText('92% match')).toBeInTheDocument();
  });

  // Not `setResultsVisible(false)`: hiding the pane left `searchResults`
  // populated, and the search bar's count badge is derived from that array, so
  // closing the results left a badge advertising results nothing could show.
  it('clears the results when the close button is clicked', async () => {
    const user = userEvent.setup();
    const mockClearResults = vi.fn();
    Object.assign(mockSearchStore, { ...defaultSearchState, clearResults: mockClearResults });
    renderWithProviders(<SearchResultsPane />);
    const closeBtn = screen.getByTitle('Close Search Results');
    await user.click(closeBtn);
    expect(mockClearResults).toHaveBeenCalled();
  });

  it('also empties the header search box when closed (U-176)', async () => {
    const user = userEvent.setup();
    const mockSetQuery = vi.fn();
    Object.assign(mockSearchStore, { ...defaultSearchState, setQuery: mockSetQuery });
    renderWithProviders(<SearchResultsPane />);
    await user.click(screen.getByTitle('Close Search Results'));
    expect(mockSetQuery).toHaveBeenCalledWith('');
  });

  describe('Ideas -> Keyword suggestion (task 0216)', () => {
    const ideasState = {
      ...defaultSearchState,
      isSemanticMode: true,
      semanticAvailable: true,
      resultsForQuery: 'God so loved',
      semanticResults: [
        { id: '1', reference: 'John 3:16', text: 'Text', startVerseId: 43003016, similarity: 0.85, level: 'verse', textPreview: '' },
      ],
    };

    it('shows the link only when the exact phrase matches, and switches only on click', async () => {
      const user = userEvent.setup();
      const toggle = vi.fn();
      Object.assign(mockSearchStore, { ...ideasState, toggleSemanticMode: toggle, hasExactPhraseMatch: vi.fn().mockResolvedValue(true) });
      renderWithProviders(<SearchResultsPane />);
      const link = await screen.findByTestId('suggest-keyword-link');
      expect(toggle).not.toHaveBeenCalled();
      await user.click(link);
      expect(toggle).toHaveBeenCalledTimes(1);
    });

    it('shows nothing when there is no exact phrase match', async () => {
      const probe = vi.fn().mockResolvedValue(false);
      Object.assign(mockSearchStore, { ...ideasState, hasExactPhraseMatch: probe });
      renderWithProviders(<SearchResultsPane />);
      await vi.waitFor(() => expect(probe).toHaveBeenCalledWith('God so loved'));
      expect(screen.queryByTestId('suggest-keyword')).toBeNull();
    });

    it('does not probe in a keyword search', () => {
      const probe = vi.fn().mockResolvedValue(true);
      Object.assign(mockSearchStore, { ...ideasState, isSemanticMode: false, hasExactPhraseMatch: probe });
      renderWithProviders(<SearchResultsPane />);
      expect(probe).not.toHaveBeenCalled();
      expect(screen.queryByTestId('suggest-keyword')).toBeNull();
    });
  });

  describe('Ideas search suggestion (opt-in, never automatic)', () => {
    const hit = (n: number) => ({ verseId: 43003016 + n, reference: `John 3:${16 + n}`, text: 'Text', type: 'exact', module: 'KJV' });

    it('zero keyword hits: suggests Ideas search with an explanation; clicking switches and runs it', async () => {
      const requestIdeasMode = vi.fn();
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'how do I forgive', semanticAvailable: true, requestIdeasMode });
      renderWithProviders(<SearchResultsPane />);
      const suggestion = screen.getByTestId('ideas-suggestion');
      expect(suggestion).toHaveAttribute('data-variant', 'none');
      expect(suggestion).toHaveTextContent('No verses contain these words. Try Ideas Search?');
      expect(suggestion).toHaveTextContent(/similar meaning/);
      expect(requestIdeasMode).not.toHaveBeenCalled();
      await userEvent.click(screen.getByTestId('try-ideas-search'));
      expect(requestIdeasMode).toHaveBeenCalled();
    });

    it('a few keyword hits: a one-line banner above the list', () => {
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'agape', semanticAvailable: true, searchResults: [hit(0), hit(1)] });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('ideas-suggestion')).toHaveAttribute('data-variant', 'few');
    });

    it('not offered for many hits, for a Strong\'s search, or when Ideas search cannot be chosen', () => {
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'love', semanticAvailable: true, searchResults: [0, 1, 2, 3].map(hit) });
      const { unmount } = renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('ideas-suggestion')).toBeNull();
      unmount();

      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'G26', semanticAvailable: true });
      const second = renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('ideas-suggestion')).toBeNull();
      second.unmount();

      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'nothing', semanticAvailable: false, remoteSemanticStatus: null });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('ideas-suggestion')).toBeNull();
    });

    it('still offered after "Don\'t use the online service" with no local pack', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'nothing',
        semanticAvailable: false,
        remoteSemanticStatus: { configured: true, consent: 'declined', noticeVersion: 1, source: 'offline' },
      });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('ideas-suggestion')).toBeInTheDocument();
    });

    it('declined with nothing local: says what Ideas search needs and offers the pack', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'love',
        searchResults: [hit(0)],
        semanticNotice: { kind: 'declined' },
        semanticSource: null,
      });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('semantic-note')).toHaveTextContent('needs the online service or the local meaning pack');
      expect(screen.getByTestId('semantic-note-get-pack')).toBeInTheDocument();
    });
  });

  // ==========================================================================
  // Task 1: retry the search in another open translation on zero results
  // ==========================================================================

  describe('retry in other open translation (zero keyword results)', () => {
    function panelWith(abbreviation: string, tabId = abbreviation): any {
      return { openTabs: [{ tabId, abbreviation }], activeTabIndex: 0 };
    }

    it('offers the other open translations, excluding the active one', () => {
      mockBiblePanels = new Map([
        ['default', panelWith('KJV')],
        ['panel-2', panelWith('ESV')],
        ['panel-3', panelWith('NIV')],
      ]);
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'agape' });
      renderWithProviders(<SearchResultsPane />);

      expect(screen.getByText('Try in ESV')).toBeInTheDocument();
      expect(screen.getByText('Try in NIV')).toBeInTheDocument();
      expect(screen.queryByText('Try in KJV')).not.toBeInTheDocument();
    });

    it('renders nothing extra when no other translation is open', () => {
      mockBiblePanels = new Map([['default', panelWith('KJV')]]);
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'agape' });
      renderWithProviders(<SearchResultsPane />);

      expect(screen.queryByTestId('retry-other-translations')).not.toBeInTheDocument();
    });

    it('renders nothing extra when no Bible panel is open at all', () => {
      mockBiblePanels = new Map();
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'agape' });
      renderWithProviders(<SearchResultsPane />);

      expect(screen.queryByTestId('retry-other-translations')).not.toBeInTheDocument();
    });

    it('calls retrySearchInModule with the clicked translation', async () => {
      const user = userEvent.setup();
      mockBiblePanels = new Map([
        ['default', panelWith('KJV')],
        ['panel-2', panelWith('ESV')],
      ]);
      const mockRetry = vi.fn();
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'agape', retrySearchInModule: mockRetry });
      renderWithProviders(<SearchResultsPane />);

      await user.click(screen.getByText('Try in ESV'));
      expect(mockRetry).toHaveBeenCalledWith('ESV');
    });

    it('excludes translations already retried for this query', () => {
      mockBiblePanels = new Map([
        ['default', panelWith('KJV')],
        ['panel-2', panelWith('ESV')],
        ['panel-3', panelWith('NIV')],
      ]);
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'agape', retriedModules: ['ESV'] });
      renderWithProviders(<SearchResultsPane />);

      expect(screen.getByText('Try in NIV')).toBeInTheDocument();
      expect(screen.queryByText('Try in ESV')).not.toBeInTheDocument();
    });

    it('does not offer a retry for a duplicate translation open in two panels', () => {
      mockBiblePanels = new Map([
        ['default', panelWith('KJV')],
        ['panel-2', panelWith('ESV')],
        ['panel-3', panelWith('ESV', 'tab-esv-2')],
      ]);
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'agape' });
      renderWithProviders(<SearchResultsPane />);

      expect(screen.getAllByText('Try in ESV')).toHaveLength(1);
    });
  });

  // ==========================================================================
  // Task 2: mark the last-clicked search result
  // ==========================================================================

  describe('last-clicked result marker', () => {
    const keywordResults = [
      { verseId: 43003016, reference: 'John 3:16', text: 'For God so loved the world', type: 'exact', module: 'KJV' },
      { verseId: 46013004, reference: '1 Cor 13:4', text: 'Love is patient, love is kind', type: 'exact', module: 'KJV' },
    ];

    const semanticResultsFixture = [
      { id: '1', reference: 'John 3:16', text: 'For God so loved the world', startVerseId: 43003016, similarity: 0.92, level: 'verse', textPreview: '' },
      { id: '2', reference: 'Rom 5:8', text: 'God commendeth his love', startVerseId: 45005008, similarity: 0.8, level: 'verse', textPreview: '' },
    ];

    it('does not mark any keyword result when nothing has been clicked', () => {
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'love', searchResults: keywordResults });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('last-clicked-marker')).not.toBeInTheDocument();
    });

    it('marks only the previously-clicked keyword result', () => {
      // Must match the real `searchResultId` format: keyword|module|type|verseId|endId
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'love',
        searchResults: keywordResults,
        lastClickedId: 'keyword|KJV|exact|43003016|43003016',
      });
      renderWithProviders(<SearchResultsPane />);

      const rows = screen.getAllByTestId('search-result');
      expect(rows[0]).toHaveAttribute('data-last-clicked', 'true');
      expect(rows[1]).not.toHaveAttribute('data-last-clicked');
      expect(screen.getByTestId('last-clicked-marker')).toBeInTheDocument();
    });

    it('calls setLastClickedId with the clicked keyword result id', async () => {
      const user = userEvent.setup();
      const mockSetLastClickedId = vi.fn();
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'love',
        searchResults: keywordResults,
        setLastClickedId: mockSetLastClickedId,
      });
      renderWithProviders(<SearchResultsPane />);

      await user.click(screen.getAllByTestId('search-result')[1]);
      expect(mockSetLastClickedId).toHaveBeenCalledWith('keyword|KJV|exact|46013004|46013004');
    });

    it('marks only the previously-clicked semantic result', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        isSemanticMode: true,
        resultsForQuery: 'love',
        semanticResults: semanticResultsFixture,
        lastClickedId: 'semantic|2',
      });
      renderWithProviders(<SearchResultsPane />);

      const rows = screen.getAllByTestId('semantic-result');
      expect(rows[0]).not.toHaveAttribute('data-last-clicked');
      expect(rows[1]).toHaveAttribute('data-last-clicked', 'true');
    });

    it('calls setLastClickedId with the clicked semantic result id', async () => {
      const user = userEvent.setup();
      const mockSetLastClickedId = vi.fn();
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        isSemanticMode: true,
        resultsForQuery: 'love',
        semanticResults: semanticResultsFixture,
        setLastClickedId: mockSetLastClickedId,
      });
      renderWithProviders(<SearchResultsPane />);

      await user.click(screen.getAllByTestId('semantic-result')[0]);
      expect(mockSetLastClickedId).toHaveBeenCalledWith('semantic|1');
    });
  });

  // ==========================================================================
  // Truncated result sets: "Show All Matches" / "Show N More"
  // ==========================================================================
  //
  // The two modes know different things about their own completeness, and the
  // affordances differ accordingly - keyword search has no server-side total
  // (a full page is the only evidence of truncation, so the label carries no
  // number), while the semantic page is held in the store and its remaining
  // count is exact.
  describe('show-more affordance', () => {
    function keywordResults(count: number, offset = 0) {
      return Array.from({ length: count }, (_, i) => ({
        verseId: 43003000 + offset + i,
        reference: `John 3:${offset + i + 1}`,
        text: 'For God so loved the world',
        type: 'exact',
        module: 'KJV',
      }));
    }

    function semanticResults(count: number) {
      return Array.from({ length: count }, (_, i) => ({
        id: String(i + 1),
        reference: `John 3:${i + 1}`,
        text: 'For God so loved the world',
        startVerseId: 43003001 + i,
        similarity: 0.9,
        level: 'verse',
        textPreview: '',
      }));
    }

    function rerenderPane(view: ReturnType<typeof renderWithProviders>) {
      view.rerender(
        <ContextProvider services={createMockServices()}>
          <SearchResultsPane />
        </ContextProvider>,
      );
    }

    it('does not offer "Show All Matches" for a complete keyword result set', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'love',
        searchResults: keywordResults(5),
        keywordResultLimit: 200,
      });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('show-all-matches')).not.toBeInTheDocument();
    });

    it('offers "Show All Matches" once the keyword result set comes back full', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'love',
        searchResults: keywordResults(10),
        keywordResultLimit: 10,
      });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('show-all-matches')).toHaveTextContent('Show All Matches');
    });

    it('does not re-offer "Show All Matches" after the uncapped re-fetch', () => {
      // Even a query that fills the show-all ceiling: a button that cannot
      // produce anything further is worse than quietly capping.
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'the',
        searchResults: keywordResults(10),
        keywordResultLimit: 10,
        isShowingAllKeywordResults: true,
      });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('show-all-matches')).not.toBeInTheDocument();
    });

    it('loads and appends the rest of the keyword results when clicked', async () => {
      const user = userEvent.setup();
      const showAll = vi.fn();
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'love',
        searchResults: keywordResults(10),
        keywordResultLimit: 10,
        showAllKeywordResults: showAll,
      });
      const view = renderWithProviders(<SearchResultsPane />);
      expect(screen.getAllByTestId('search-result')).toHaveLength(10);

      await user.click(screen.getByTestId('show-all-matches'));
      expect(showAll).toHaveBeenCalledTimes(1);

      // What the store does in response, replayed by hand: the mocked store is
      // not reactive, so the test supplies the fuller set the real action fetches.
      Object.assign(mockSearchStore, {
        searchResults: keywordResults(24),
        keywordResultLimit: 5000,
        isShowingAllKeywordResults: true,
      });
      rerenderPane(view);

      expect(screen.getAllByTestId('search-result')).toHaveLength(24);
      expect(screen.queryByTestId('show-all-matches')).not.toBeInTheDocument();
      // Twice: the visible header summary, and the sr-only live region that
      // tells a screen-reader user the list grew under them.
      expect(screen.getAllByText('24 results found')).toHaveLength(2);
    });

    it('does not offer "Show N More" when every semantic result is shown', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'God loves the world',
        isSemanticMode: true,
        semanticResults: semanticResults(4),
        semanticVisibleCount: 30,
      });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('show-more-semantic-results')).not.toBeInTheDocument();
    });

    it('offers "Show N More" with the real remaining semantic count', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'God loves the world',
        isSemanticMode: true,
        semanticResults: semanticResults(11),
        semanticVisibleCount: 4,
      });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getAllByTestId('semantic-result')).toHaveLength(4);
      expect(screen.getByTestId('show-more-semantic-results')).toHaveTextContent('Show 7 More');
    });

    it('appends the remaining semantic results when clicked', async () => {
      const user = userEvent.setup();
      const showMore = vi.fn();
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'God loves the world',
        isSemanticMode: true,
        semanticResults: semanticResults(11),
        semanticVisibleCount: 4,
        showMoreSemanticResults: showMore,
      });
      const view = renderWithProviders(<SearchResultsPane />);

      await user.click(screen.getByTestId('show-more-semantic-results'));
      expect(showMore).toHaveBeenCalledTimes(1);

      Object.assign(mockSearchStore, { semanticVisibleCount: 11 });
      rerenderPane(view);

      expect(screen.getAllByTestId('semantic-result')).toHaveLength(11);
      expect(screen.queryByTestId('show-more-semantic-results')).not.toBeInTheDocument();
    });

    it('announces the new list length after expanding', async () => {
      const user = userEvent.setup();
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'God loves the world',
        isSemanticMode: true,
        semanticResults: semanticResults(11),
        semanticVisibleCount: 4,
      });
      const view = renderWithProviders(<SearchResultsPane />);

      // The always-mounted live region starts empty: the list has not changed
      // under the user yet, and an announcement here would be noise.
      const live = view.container.querySelector('.sr-only[role="status"]');
      expect(live).toHaveTextContent('');

      await user.click(screen.getByTestId('show-more-semantic-results'));
      Object.assign(mockSearchStore, { semanticVisibleCount: 11 });
      rerenderPane(view);

      expect(view.container.querySelector('.sr-only[role="status"]'))
        .toHaveTextContent('11 semantic matches found');
    });
  });

  // A Strong's gloss is the KJV usage list parsed out of the lexicon entry.
  // It is a few words for most entries and 564 characters for G1722 (ev), so a
  // header that printed it whole turned into a paragraph.
  describe("Strong's word-family header", () => {
    const LONG_GLOSS =
      'about, after, against, + almost, X altogether, among, X as, at, before, ' +
      'between, (here-)by (+ all means), for (... sake of), + give self wholly to, ' +
      '(here-)in(-to, -wardly), X mightily, (because) of, (up-)on, (open-)ly';

    function strongsState(gloss: string, strongsNumber = 'G1722') {
      return {
        ...defaultSearchState,
        resultsForQuery: strongsNumber,
        searchResults: [],
        strongsMeta: {
          strongsNumber,
          entry: { word: 'εν', transliteration: 'en', gloss },
          family: [{ strongsNumber, word: 'εν', transliteration: 'en', gloss, relationship: 'self' }],
          groupedCounts: {},
        },
        includeRelatedWords: false,
        toggleIncludeRelatedWords: vi.fn(),
        searchStrongsNumber: vi.fn(),
      };
    }

    it('shows a short gloss in full, with no full-entry link', () => {
      Object.assign(mockSearchStore, strongsState('(be-)love(-ed). Compare 5368', 'G25'));
      renderWithProviders(<SearchResultsPane />);

      expect(screen.getByTestId('strongs-gloss')).toHaveTextContent('(be-)love(-ed). Compare 5368');
      expect(screen.queryByTestId('strongs-full-entry')).not.toBeInTheDocument();
    });

    it('truncates a long gloss at a word boundary and offers the full entry', () => {
      Object.assign(mockSearchStore, strongsState(LONG_GLOSS));
      renderWithProviders(<SearchResultsPane />);

      const rendered = screen.getByTestId('strongs-gloss').textContent ?? '';
      expect(rendered).toContain('about, after, against');
      expect(rendered).toContain('…');
      // Nothing near the end of the gloss survives the cut, and no word is split.
      expect(rendered).not.toContain('(open-)ly');
      expect(rendered.length).toBeLessThan(LONG_GLOSS.length);
      expect(screen.getByTestId('strongs-full-entry')).toBeInTheDocument();
    });

    it('opens the truncated entry in the Dictionary pane', async () => {
      const user = userEvent.setup();
      Object.assign(mockSearchStore, strongsState(LONG_GLOSS));
      renderWithProviders(<SearchResultsPane />);

      await user.click(screen.getByTestId('strongs-full-entry'));
      expect(mockOpenStrongsInDictionary).toHaveBeenCalledWith('G1722');
    });
  });

  // ==========================================================================
  // Distribution sparkline + the approximate-match boundary
  // ==========================================================================

  describe('result distribution and the approximate-match boundary', () => {
    const kw = (verseId: number, reference: string, type: 'exact' | 'fuzzy' | 'stem' = 'exact') => ({
      verseId,
      reference,
      text: 'text',
      type,
      module: 'KJV',
      matches: [],
      score: 1,
    });

    it('mounts the distribution chart above the keyword results', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'love',
        searchResults: [kw(43003016, 'John 3:16'), kw(1001001, 'Gen 1:1')],
      });
      renderWithProviders(<SearchResultsPane />);

      const chart = screen.getByTestId('search-distribution');
      expect(chart).toBeInTheDocument();
      expect(screen.getAllByTestId('distribution-bar')).toHaveLength(66);
      // First thing in the scroll area, so it scrolls away with the results
      // rather than being pinned above them.
      expect(
        chart.compareDocumentPosition(screen.getByTestId('search-results')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('mounts the chart over the semantic results too', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'God loves the world',
        isSemanticMode: true,
        semanticResults: [
          { id: '1', reference: 'John 3:16', text: 'text', startVerseId: 43003016, similarity: 0.9, level: 'verse', textPreview: '' },
        ],
      });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('search-distribution')).toBeInTheDocument();
    });

    it('inserts exactly one labelled divider before the approximate matches', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'lov',
        searchResults: [
          kw(43003016, 'John 3:16'),
          kw(1001001, 'Gen 1:1', 'fuzzy'),
          kw(2001001, 'Exod 1:1', 'fuzzy'),
        ],
      });
      renderWithProviders(<SearchResultsPane />);

      expect(screen.getAllByTestId('fuzzy-divider')).toHaveLength(1);
      expect(screen.getByTestId('fuzzy-divider')).toHaveTextContent('Approximate matches');
      expect(screen.getByTestId('fuzzy-divider')).toHaveTextContent('not counted in the chart above');

      // The two fuzzy rows are below it, styled apart; the exact one is not.
      const rows = screen.getAllByTestId('search-result');
      expect(rows).toHaveLength(3);
      expect(rows.filter(r => r.dataset.approximate === 'true')).toHaveLength(2);
      // The per-row badge stays - it names which word matched.
      expect(screen.getAllByText('Fuzzy')).toHaveLength(2);
    });

    it('groups the fuzzy rows even when the ranker interleaves them with stem rows', () => {
      // `rankResults` sorts exact-vs-not-exact, so `stem` and `fuzzy` share the
      // second tier and interleave there by verse ID. The pane must not trust
      // that ordering to be the boundary.
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'lov',
        searchResults: [
          kw(43003016, 'John 3:16'),
          kw(1001001, 'Gen 1:1', 'fuzzy'),
          kw(2001001, 'Exod 1:1', 'stem'),
          kw(3001001, 'Lev 1:1', 'fuzzy'),
        ],
      });
      renderWithProviders(<SearchResultsPane />);

      expect(screen.getAllByTestId('fuzzy-divider')).toHaveLength(1);
      const order = screen.getAllByTestId('search-result').map(r => r.dataset.approximate ?? 'false');
      expect(order).toEqual(['false', 'false', 'true', 'true']);
    });

    it('shows no divider when nothing was approximate', () => {
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'love',
        searchResults: [kw(43003016, 'John 3:16')],
      });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('fuzzy-divider')).not.toBeInTheDocument();
    });

    it("selects and scrolls to a book's first match when its bar is clicked, without navigating", async () => {
      const user = userEvent.setup();
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;

      const setLastClickedId = vi.fn();
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'love',
        searchResults: [
          kw(1001001, 'Gen 1:1'),
          kw(43003016, 'John 3:16'),
          kw(43003017, 'John 3:17'),
        ],
        setLastClickedId,
      });
      renderWithProviders(<SearchResultsPane />);

      const john = screen
        .getAllByTestId('distribution-bar')
        .find(el => el.dataset.book === '43')!;
      await user.click(john);

      // The *first* John row, not the last, and by the same ID the last-clicked
      // marker uses.
      expect(setLastClickedId).toHaveBeenCalledWith('keyword|KJV|exact|43003016|43003016');
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      // A bar must never move the Bible pane: a mis-click costs nothing.
      expect(mockNavigateToVerse).not.toHaveBeenCalled();
    });
  });

  describe('semantic note (task 0190)', () => {
    const semanticState = (extra: Record<string, unknown>) =>
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'love',
        isSemanticMode: true,
        semanticAvailable: true,
        ...extra,
      });

    it('shows no note without a notice', () => {
      semanticState({ semanticNotice: null, semanticSource: 'remote' });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('semantic-note')).toBeNull();
    });

    it('declined: hints at Preferences > Search', () => {
      semanticState({ semanticNotice: { kind: 'declined' }, semanticSource: 'local' });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('semantic-note')).toHaveTextContent('Preferences > Search');
    });

    it('degraded: keyword results note', () => {
      semanticState({ semanticNotice: { kind: 'degraded' }, semanticSource: 'remote' });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('semantic-note')).toHaveTextContent('Showing keyword results');
    });

    it('quota: reset time, and installed pack wording when source is local', () => {
      semanticState({ semanticNotice: { kind: 'quota', resetAtMs: Date.UTC(2026, 9, 21, 0, 0) }, semanticSource: 'local' });
      renderWithProviders(<SearchResultsPane />);
      const note = screen.getByTestId('semantic-note');
      expect(note).toHaveTextContent('Daily limit for meaning search reached');
      expect(note).toHaveTextContent('It resets at');
      expect(note).toHaveTextContent('installed pack');
    });

    it('B-159: unavailable with web requests off names the cause and offers Turn on', async () => {
      const requestAllow = vi.fn().mockResolvedValue(true);
      const performSemanticSearch = vi.fn();
      useNetworkStore.setState({ allowWebRequests: false, loaded: true, requestAllow });
      semanticState({ semanticNotice: { kind: 'unavailable' }, semanticSource: null, isSemanticMode: false, performSemanticSearch });
      renderWithProviders(<SearchResultsPane />);
      const note = screen.getByTestId('semantic-note');
      expect(note).toHaveTextContent('which are off');
      expect(note).not.toHaveTextContent('unavailable right now');
      await userEvent.click(screen.getByTestId('semantic-note-turn-on'));
      expect(requestAllow).toHaveBeenCalledWith(true);
      expect(performSemanticSearch).toHaveBeenCalledWith('love');
    });

    it('unavailable with web requests on keeps the generic note and no Turn on', () => {
      useNetworkStore.setState({ allowWebRequests: true, loaded: true });
      semanticState({ semanticNotice: { kind: 'unavailable' }, semanticSource: null });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('semantic-note')).toHaveTextContent('unavailable right now');
      expect(screen.queryByTestId('semantic-note-turn-on')).toBeNull();
    });

    it('webBlocked: replaces the results with a prominent state; both buttons work', async () => {
      const requestIdeasMode = vi.fn();
      const setSemanticMode = vi.fn();
      semanticState({ semanticNotice: { kind: 'webBlocked' }, semanticSource: null, requestIdeasMode, setSemanticMode });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('ideas-web-blocked')).toHaveTextContent('Ideas search needs web requests, which are turned off');
      expect(screen.queryByTestId('semantic-note')).toBeNull();
      expect(screen.queryByText('No matches')).toBeNull();
      await userEvent.click(screen.getByTestId('ideas-web-blocked-turn-on'));
      expect(requestIdeasMode).toHaveBeenCalled();
      await userEvent.click(screen.getByTestId('ideas-web-blocked-keyword'));
      expect(setSemanticMode).toHaveBeenCalledWith(false);
    });

    it('unavailable and rephrase have notes', () => {
      semanticState({ semanticNotice: { kind: 'rephrase' }, semanticSource: 'local' });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('semantic-note')).toHaveTextContent('longer or different phrase');
    });
  });
  describe('offline Ideas search is English only (task 0244 D2)', () => {
    const semanticState = (extra: Record<string, unknown>) =>
      Object.assign(mockSearchStore, {
        ...defaultSearchState,
        resultsForQuery: 'перестань бояться',
        isSemanticMode: true,
        semanticAvailable: true,
        semanticNotice: null,
        ...extra,
      });

    it('shows the English-only notice when the installed pack answered a non-English query', () => {
      semanticState({ semanticSource: 'local', remoteSemanticStatus: { configured: true } });
      renderWithProviders(<SearchResultsPane />);
      // The catalog entries are merged by the coordinator; until then the key itself is rendered.
      expect(screen.getByTestId('semantic-note-english-only').textContent).toBe('Offline Ideas search understands English only; switch to online in Preferences > Search, or search in English.');
    });

    it('drops the "switch to online" part when this build has no online service', () => {
      semanticState({ semanticSource: 'local', remoteSemanticStatus: { configured: false } });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.getByTestId('semantic-note-english-only').textContent).toBe('Offline Ideas search understands English only. Search in English.');
    });

    it('stays silent for an English query, and for online answers', () => {
      semanticState({ semanticSource: 'local', resultsForQuery: 'forgiving those who wrong you' });
      const { unmount } = renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('semantic-note-english-only')).toBeNull();
      unmount();
      semanticState({ semanticSource: 'remote' });
      renderWithProviders(<SearchResultsPane />);
      expect(screen.queryByTestId('semantic-note-english-only')).toBeNull();
    });
  });

  describe('copying a result', () => {
    const result = { verseId: 43003016, reference: 'John 3:16', text: 'For God so loved the world', type: 'exact', module: 'KJV' };

    beforeEach(() => {
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'love', searchResults: [result] });
    });

    it('copies from the right-click menu without navigating the Bible pane', async () => {
      const user = userEvent.setup();
      renderWithProviders(<SearchResultsPane />);
      await user.pointer({ keys: '[MouseRight]', target: screen.getByTestId('search-result') });
      await user.click(await screen.findByTestId('search-result-copy'));
      expect(mockCopySearchResults).toHaveBeenCalledTimes(1);
      expect(mockCopySearchResults.mock.calls[0][0]).toEqual([result]);
      expect(mockNavigateToVerse).not.toHaveBeenCalled();
    });

    it('opens Copy with options on Ctrl+C from the focused row, again without navigating', async () => {
      const user = userEvent.setup();
      renderWithProviders(<SearchResultsPane />);
      screen.getByTestId('search-result').focus();
      await user.keyboard('{Control>}c{/Control}');
      expect(mockFetchResultPassages).toHaveBeenCalledTimes(1);
      expect(mockCopySearchResults).not.toHaveBeenCalled();
      expect(mockNavigateToVerse).not.toHaveBeenCalled();
    });
  });

  describe('selecting several results (task 0239)', () => {
    const mk = (n: number, book = 43, ref = 'John 3') => ({
      verseId: book * 1000000 + 3000 + n, reference: `${ref}:${n}`, text: `Text ${n}`, type: 'exact', module: 'KJV',
    });
    const rows = [mk(16), mk(17), { ...mk(28, 45, 'Romans 8'), verseId: 45008028 }];

    beforeEach(() => {
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'love', searchResults: rows });
    });

    it('Ctrl+Click toggles without navigating; a plain click still navigates and clears the selection', async () => {
      const user = userEvent.setup();
      renderWithProviders(<SearchResultsPane />);
      const items = screen.getAllByTestId('search-result');
      await user.keyboard('{Control>}');
      await user.click(items[0]);
      await user.click(items[2]);
      await user.keyboard('{/Control}');
      expect(mockNavigateToVerse).not.toHaveBeenCalled();
      expect(items[0]).toHaveAttribute('data-selected', 'true');
      expect(items[1]).not.toHaveAttribute('data-selected');
      expect(items[2]).toHaveAttribute('data-selected', 'true');
      await user.click(items[1]);
      expect(mockNavigateToVerse).toHaveBeenCalledTimes(1);
      expect(screen.getAllByTestId('search-result').filter(i => i.dataset.selected)).toHaveLength(0);
    });

    it('Shift+Click selects the displayed range from the anchor', async () => {
      const user = userEvent.setup();
      renderWithProviders(<SearchResultsPane />);
      const items = screen.getAllByTestId('search-result');
      await user.click(items[0]); // plain click: navigates, sets the anchor
      mockNavigateToVerse.mockClear();
      await user.keyboard('{Shift>}');
      await user.click(items[2]);
      await user.keyboard('{/Shift}');
      expect(mockNavigateToVerse).not.toHaveBeenCalled();
      expect(screen.getAllByTestId('search-result').map(i => i.dataset.selected)).toEqual(['true', 'true', 'true']);
    });

    it('Ctrl+C opens Copy with options for every selected result in displayed order; Escape clears', async () => {
      const user = userEvent.setup();
      renderWithProviders(<SearchResultsPane />);
      const items = screen.getAllByTestId('search-result');
      await user.keyboard('{Control>}');
      await user.click(items[2]);
      await user.click(items[0]);
      await user.keyboard('c{/Control}');
      expect(mockFetchResultPassages).toHaveBeenCalledTimes(1);
      expect(mockFetchResultPassages.mock.calls[0][0]).toEqual([rows[0], rows[2]]);
      await user.keyboard('{Escape}');
      expect(screen.getAllByTestId('search-result').filter(i => i.dataset.selected)).toHaveLength(0);
    });

    it('right-click on a selected row offers Copy N results for the selection; on an unselected row, just that row', async () => {
      const user = userEvent.setup();
      renderWithProviders(<SearchResultsPane />);
      const items = screen.getAllByTestId('search-result');
      await user.keyboard('{Control>}');
      await user.click(items[0]);
      await user.click(items[1]);
      await user.keyboard('{/Control}');
      await user.pointer({ keys: '[MouseRight]', target: items[1] });
      expect(await screen.findByTestId('search-result-copy')).toHaveTextContent('Copy 2 results');
      await user.click(screen.getByTestId('search-result-copy'));
      expect(mockCopySearchResults.mock.calls[0][0]).toEqual([rows[0], rows[1]]);
      mockCopySearchResults.mockClear();
      await user.pointer({ keys: '[MouseRight]', target: items[2] });
      expect(await screen.findByTestId('search-result-copy')).toHaveTextContent('Copy verse');
      await user.click(screen.getByTestId('search-result-copy'));
      expect(mockCopySearchResults.mock.calls[0][0]).toEqual([rows[2]]);
    });

    it('Ctrl+A in the list selects every result', async () => {
      const user = userEvent.setup();
      renderWithProviders(<SearchResultsPane />);
      screen.getAllByTestId('search-result')[0].focus();
      await user.keyboard('{Control>}a{/Control}');
      expect(screen.getAllByTestId('search-result').every(i => i.dataset.selected === 'true')).toBe(true);
    });

    it('works for Ideas results too', async () => {
      const sem = (n: number) => ({ id: `s${n}`, level: 'verse', startVerseId: 43003000 + n, endVerseId: 43003000 + n, reference: `John 3:${n}`, text: `T${n}`, textPreview: `T${n}`, similarity: 0.9 });
      Object.assign(mockSearchStore, { ...defaultSearchState, resultsForQuery: 'love', isSemanticMode: true, semanticAvailable: true, semanticResults: [sem(16), sem(17)], semanticVisibleCount: 30 });
      const user = userEvent.setup();
      renderWithProviders(<SearchResultsPane />);
      const items = screen.getAllByTestId('semantic-result');
      await user.keyboard('{Control>}');
      await user.click(items[0]);
      await user.click(items[1]);
      await user.keyboard('c{/Control}');
      expect(mockNavigateToVerse).not.toHaveBeenCalled();
      expect(mockFetchResultPassages.mock.calls[0][0]).toEqual([
        { verseId: 43003016, endVerseId: 43003016 },
        { verseId: 43003017, endVerseId: 43003017 },
      ]);
    });
  });
});

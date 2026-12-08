/** Typed references are read in the display numbering and navigate to KJV ids (task 0244 r2). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setReferenceNumberingForTests } from '../services/referenceNumbering';
import { render, screen, fireEvent } from '@testing-library/react';
import TopSearchBar from './TopSearchBar';
import { ContextProvider, type AppServices } from '../contexts/ContextProvider';

// The real ReferenceParser / ReferenceClassifier are used deliberately: the bug
// is about *when* the classification runs, so stubbing the classifier would
// test nothing.

const navigateToVerse = vi.fn().mockResolvedValue(undefined);
const performSearch = vi.fn().mockResolvedValue(undefined);
const performLiveSearch = vi.fn().mockResolvedValue(undefined);
const clearSearch = vi.fn();

const mockSearchState: Record<string, unknown> = {};

vi.mock('../stores/useSearchStore', async () => {
  const actual = await vi.importActual<typeof import('../stores/useSearchStore')>('../stores/useSearchStore');
  return {
    // Real exports (selectors, helpers) so a new one used by TopSearchBar
    // does not break this mock; only the store hook is replaced.
    ...actual,
    useSearchStore: Object.assign(
      (selector?: (s: Record<string, unknown>) => unknown) =>
        selector ? selector(mockSearchState) : mockSearchState,
      { getState: () => mockSearchState, setState: (p: Record<string, unknown>) => { Object.assign(mockSearchState, p); } },
    ),
  };
});

vi.mock('../stores/useBibleStore', () => ({
  useBibleStore: Object.assign(
    (selector: (s: Record<string, unknown>) => unknown) =>
      selector({ navigateToVerseInPrimary: navigateToVerse }),
    { getState: () => ({ getPanelState: () => ({ navigationHistory: [] }) }) },
  ),
}));

vi.mock('../contexts/useCommands', () => ({
  useCommands: () => ({ query: vi.fn().mockReturnValue([]), execute: vi.fn() }),
}));

vi.mock('../contexts/useWhenContext', () => ({
  useWhenContext: () => ({ snapshot: {} }),
}));

vi.mock('./TopSearchBarDropdown', () => ({ default: () => <div data-testid="search-dropdown" /> }));
vi.mock('./LiveSearchSuggestions', () => ({ default: () => <div data-testid="live-suggestions" /> }));

function createMockServices(): AppServices {
  return {
    registry: { query: vi.fn().mockReturnValue([]), execute: vi.fn() } as unknown as AppServices['registry'],
    whenContext: { snapshot: {} } as unknown as AppServices['whenContext'],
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


function setup() {
  const view = render(
    <ContextProvider services={createMockServices()}>
      <TopSearchBar />
    </ContextProvider>,
  );
  const input = screen.getByTestId('search-input') as HTMLInputElement;
  /** Types `value` AND lets React commit the render for it. */
  const commit = (value: string) => {
    fireEvent.change(input, { target: { value } });
    view.rerender(
      <ContextProvider services={createMockServices()}>
        <TopSearchBar />
      </ContextProvider>,
    );
  };
  /**
   * Types `value` without letting a render commit - the DOM input and the
   * Zustand store hold it, the memoized `mode`/`query` of the mounted component
   * do not. That is precisely the state React is in when Enter arrives in the
   * same batch as the last keystrokes.
   *
   * The store is set directly rather than through `fireEvent.change` because
   * React *restores* a controlled input's DOM value after a change event that
   * is not followed by a re-render - which would undo the very thing being
   * simulated. Zustand's setter is synchronous in the real component too, so
   * the store being fresh while the render is stale is not an artifact.
   */
  const typeWithoutCommit = (value: string) => {
    input.value = value;
    (mockSearchState.setQuery as (q: string) => void)(value);
  };
  return { input, commit, typeWithoutCommit };
}

describe('TopSearchBar typed references and numbering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(mockSearchState)) delete mockSearchState[key];
    Object.assign(mockSearchState, {
      query: '',
      setQuery: (q: string) => { mockSearchState.query = q; },
      performSearch, clearSearch, isSearching: false, searchResults: [], error: null,
      clearError: vi.fn(), openAdvancedDialog: vi.fn(), liveSuggestions: [],
      isLiveSearching: false, liveSearchQuery: '', performLiveSearch,
    });
  });
  afterEach(() => setReferenceNumberingForTests(null));

  function enter(text: string) {
    const { typeWithoutCommit, input } = setup();
    typeWithoutCommit(text);
    fireEvent.keyDown(input, { key: 'Enter' });
  }

  it('English UI: Ps 23 -> 19023001 unchanged', async () => {
    setReferenceNumberingForTests('kjv');
    enter('ps 23');
    await vi.waitFor(() => expect(navigateToVerse).toHaveBeenCalledWith(19023001, undefined));
  });

  it('Synodal: Ps 22 -> KJV 19023001', async () => {
    setReferenceNumberingForTests('synodal');
    enter('ps 22');
    await vi.waitFor(() => expect(navigateToVerse).toHaveBeenCalledWith(19023001, undefined));
  });

  it('Synodal: Rom 14:24 -> KJV 45016025', async () => {
    setReferenceNumberingForTests('synodal');
    enter('rom 14:24');
    await vi.waitFor(() => expect(navigateToVerse).toHaveBeenCalledWith(45016025, undefined));
  });

  it('Synodal: Ps 151 reports a problem and does not navigate', async () => {
    setReferenceNumberingForTests('synodal');
    enter('ps 151');
    await new Promise((r) => setTimeout(r, 20));
    expect(navigateToVerse).not.toHaveBeenCalled();
    expect(mockSearchState.error).toBeTruthy();
  });

  it('KJV: "John 3-5" selects 3:1-5 as before', async () => {
    setReferenceNumberingForTests('kjv');
    enter('john 3-5');
    await vi.waitFor(() => expect(navigateToVerse).toHaveBeenCalledWith(43003001, 43003005));
  });
});

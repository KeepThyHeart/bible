import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useSearchStore, SemanticResult, StrongsSearchMeta, searchResultId, semanticResultId, selectSessionView, isIdeasSelectable } from '../stores/useSearchStore';
import { useBibleStore, DEFAULT_PANEL_ID } from '../stores/useBibleStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useTextSettingsStore } from '../stores/useTextSettingsStore';
import { syncPanesWithVerse } from '../stores/syncPanesWithVerse';
import { SearchResult, StrongsNumberHelper, truncateAtWordBoundary, VerseIdHelper, RemoteSemantic } from '@bible/core';
import { Bdi } from '@bible/ui';
import { announce } from '../services/announcer';
import { useNetworkStore } from '../stores/useNetworkStore';
import { useI18n } from '../contexts/useI18n';
import { useBibleModuleLanguage } from '../hooks/useBibleModuleLanguage';
import { contentDirAttrs } from '../utils/contentDirection';
import { sanitizeHtml } from '../utils/sanitize';
import { openStrongsInDictionary } from './bible/openStrongsInDictionary';
import SearchDistributionGraph from './SearchDistributionGraph';
import { LightbulbIcon } from './SearchTypeSelector';
import { openModuleManager } from '../utils/openModuleManager';
import PointerMenu from './shared/PointerMenu';
import CopyOptionsDialog from './CopyOptionsDialog';
import { copySearchResults, fetchResultPassages, type CopyableResult } from '../services/searchResultCopy';
import { buildVerseContext } from '../services/verseExpansionService';
import type { CachedVerse } from '../services/verseFetchCache';
import { useToastStore } from '../stores/useToastStore';
import { relabelKjvReference } from '../utils/referenceLabels';
import { useReferenceNumbering } from '../services/referenceNumbering';

/**
 * How much of a Strong's gloss the search header shows before it is cut.
 *
 * The gloss is the KJV usage list parsed out of the lexicon entry. It is
 * normally a few words - the median across Strong's Greek is 11 characters -
 * but it is not bounded: `G1722` (ἐν) runs to 564 and the longest entry to 765.
 * A header is a one-line summary, so a long one is truncated and the reader is
 * pointed at the full entry in the Dictionary pane instead.
 */
const GLOSS_PREVIEW_LENGTH = 120;

/**
 * Moves focus to the previous/next result row.
 *
 * Each row is a `<button>` inside its own `role="listitem"` wrapper (so the
 * surrounding `role="list"` keeps valid children), which is why this walks up
 * one level before stepping sideways.
 */
function moveResultFocus(from: HTMLElement, direction: 1 | -1): void {
  const item = from.closest('[role="listitem"]');
  const sibling =
    direction === 1 ? item?.nextElementSibling : item?.previousElementSibling;
  sibling?.querySelector<HTMLElement>('button')?.focus();
}

/**
 * The subset of dockview's panel API this pane needs. Structural rather than
 * dockview's own type so the pane stays renderable (and testable) outside a
 * dockview host - it is still mounted directly in the detached-window and test
 * paths, where no panel API exists.
 */
interface SearchPanelApi {
  close: () => void;
  isVisible?: boolean;
  onDidVisibilityChange?: (cb: (event: { isVisible: boolean }) => void) => { dispose: () => void };
}

interface SearchResultsPaneProps {
  /** Supplied by `PanelContentRenderer` when this is a dockview panel. */
  dockviewPanelApi?: SearchPanelApi;
  /**
   * The dockview panel id, which is also this tab's search session id (task
   * 0210). Absent in the detached-window and test paths, which show the
   * active search.
   */
  panelId?: string;
}

/**
 * SearchResultsPane Component
 *
 * Displays search results in their own dockview panel (opened below the active
 * Bible pane by default; draggable anywhere from there).
 * Features:
 * - Title bar with query and close button
 * - Scrollable results list
 * - Single-verse results: full verse with highlighted matches
 * - Multi-verse results: verse range + snippet with ellipses
 * - Click to navigate to verse
 * - Fuzzy match indicators
 * - Semantic search toggle link
 * - Empty/loading/error states
 */
const SearchResultsPane: React.FC<SearchResultsPaneProps> = ({ dockviewPanelApi, panelId }) => {
  const numbering = useReferenceNumbering();
  const { t, localizer, locale } = useI18n();
  // This tab's own search session (task 0210): several search tabs can be on
  // screen at once, so the pane must not simply show "the" search.
  const {
    resultsForQuery,
    searchResults,
    isSearching,
    error,
    // Result paging ("Show All Matches" / "Show N More")
    keywordResultLimit,
    isShowingAllKeywordResults,
    // Keyword-index status note (F8 follow-up, task 0033)
    keywordIndexNotice,
    semanticVisibleCount,
    // Semantic search
    isSemanticMode,
    semanticResults,
    isSemanticSearching,
    semanticSource,
    semanticNotice,
    // Strong's word family
    strongsMeta,
    includeRelatedWords,
    // Result interaction (retry-in-translation, last-clicked marker)
    retriedModules,
    searchedModules,
    lastClickedId,
    pendingRerun,
    query,
  } = useSearchStore(s => selectSessionView(s, panelId));
  // Actions act on the active session; interacting with this pane makes it the
  // active one first (see `activateThisTab` below).
  const clearResults = useSearchStore(s => s.clearResults);
  const setQuery = useSearchStore(s => s.setQuery);
  const showAllKeywordResults = useSearchStore(s => s.showAllKeywordResults);
  const showMoreSemanticResults = useSearchStore(s => s.showMoreSemanticResults);
  const semanticAvailable = useSearchStore(isIdeasSelectable);
  const toggleSemanticMode = useSearchStore(s => s.toggleSemanticMode);
  const hasExactPhraseMatch = useSearchStore(s => s.hasExactPhraseMatch);
  const setSemanticMode = useSearchStore(s => s.setSemanticMode);
  const requestIdeasMode = useSearchStore(s => s.requestIdeasMode);
  const toggleIncludeRelatedWords = useSearchStore(s => s.toggleIncludeRelatedWords);
  const searchStrongsNumber = useSearchStore(s => s.searchStrongsNumber);
  const retrySearchInModule = useSearchStore(s => s.retrySearchInModule);
  const setLastClickedId = useSearchStore(s => s.setLastClickedId);
  const activateSession = useSearchStore(s => s.activateSession);
  const runPendingRerun = useSearchStore(s => s.runPendingRerun);
  const openSessionInNewTab = useSearchStore(s => s.openSessionInNewTab);
  const headingId = `search-results-heading-${useId().replace(/:/g, '')}`;

  /**
   * Make this tab's session the active search before acting on it. Clicking a
   * dockview tab already does this; this covers a pointer or keyboard focus
   * landing straight in the pane's content while another search tab is active.
   */
  const activateThisTab = () => {
    if (panelId) activateSession(panelId);
  };

  // A tab restored after a restart holds only its query: re-run it the first
  // time the tab is actually on screen (not while it sits behind another tab).
  useEffect(() => {
    if (!panelId || !pendingRerun) return;
    const api = dockviewPanelApi;
    if (!api || api.isVisible !== false) {
      void runPendingRerun(panelId);
      return;
    }
    const sub = api.onDidVisibilityChange?.((event) => {
      if (event.isVisible) void runPendingRerun(panelId);
    });
    return () => sub?.dispose();
  }, [panelId, pendingRerun, dockviewPanelApi, runPendingRerun]);

  const allowWebRequests = useNetworkStore(s => s.allowWebRequests);
  const networkLoaded = useNetworkStore(s => s.loaded);
  const requestAllow = useNetworkStore(s => s.requestAllow);
  const performSemanticSearch = useSearchStore(s => s.performSemanticSearch);

  const navigateToVerse = useBibleStore(s => s.navigateToVerseInPrimary);
  const biblePanels = useBibleStore(s => s.panels);

  // The translation the reader is viewing in the primary Bible panel.
  const primaryAbbr = useMemo(() => {
    const primaryPanel = biblePanels.get(DEFAULT_PANEL_ID) ?? biblePanels.values().next().value;
    return primaryPanel?.openTabs[primaryPanel.activeTabIndex]?.abbreviation;
  }, [biblePanels]);

  // Bible translations currently open across all Bible panels, minus whichever
  // one the user is actively viewing (the de facto "just searched" module -
  // desktop's keyword search always runs against it) and minus any module the
  // user has already retried for this query. Feeds the zero-results retry
  // affordance below; read-only against useBibleStore, which this component
  // does not own.
  const otherOpenTranslations = useMemo(() => {
    const seen = new Set<string>();
    const allOpen: string[] = [];
    biblePanels.forEach(panelState => {
      panelState.openTabs.forEach(tab => {
        if (!seen.has(tab.abbreviation)) {
          seen.add(tab.abbreviation);
          allOpen.push(tab.abbreviation);
        }
      });
    });
    return allOpen.filter(abbr => abbr !== primaryAbbr && !retriedModules.includes(abbr));
  }, [biblePanels, primaryAbbr, retriedModules]);

  // ---- Truncation / paging -------------------------------------------------
  //
  // Keyword and semantic searches know different things about their own
  // completeness, so the two affordances are deliberately not symmetrical:
  //
  //  - Keyword results come back as a bare capped array with no total, so all
  //    that can be said honestly is "there may be more" - hence a generic
  //    "Show All Matches" and no number. A full page is the only evidence of
  //    truncation there is.
  //  - Semantic results arrive as one ranked page held in the store, so the
  //    remaining count is exact and the label can state it.
  const hasMoreKeywordResults =
    !isShowingAllKeywordResults &&
    searchResults.length > 0 &&
    searchResults.length >= keywordResultLimit;

  /**
   * Whether the keyword result set is a page of the matches rather than all of
   * them - the same evidence "Show All Matches" runs on, minus the
   * already-expanded guard.
   *
   * `search:performSearch` returns a bare array capped at
   * `SearchOptions.maxResults`; there is no server-side total. A full page is
   * therefore the only honest signal, and it stays a truthful signal after the
   * "Show All Matches" re-fetch: 5000 results out of a 5000 cap is still a
   * page. The distribution chart caption says so rather than implying it
   * counted the whole Bible. It can only over-warn (a query with exactly 200
   * matches reads as capped), never under-warn.
   */
  const isKeywordResultSetCapped =
    searchResults.length > 0 && searchResults.length >= keywordResultLimit;

  /**
   * Keyword results split into occurrences and approximations.
   *
   * `BibleSearchService.rankResults` does sort exact before everything else,
   * but its tiers are `exact` vs *not* exact - `stem` and `fuzzy` share the
   * second tier and interleave there by verse ID. So "exact before fuzzy" is
   * not the boundary the UI needs, and trusting the sort would scatter fuzzy
   * rows through the stem ones under a single divider. This partitions
   * explicitly instead; each group keeps the order the ranker gave it.
   */
  const [exactAndStemResults, fuzzyResults] = useMemo(() => {
    const primary: SearchResult[] = [];
    const approximate: SearchResult[] = [];
    for (const result of searchResults) {
      (result.type === 'fuzzy' ? approximate : primary).push(result);
    }
    return [primary, approximate] as const;
  }, [searchResults]);

  // Words of Christ follow the Bible pane's red-letter preference (same `.christ-words` / `--theme-christ` tokens).
  const showRedLetter = useTextSettingsStore((state) => state.getSettings('bible').showRedLetter);

  const visibleSemanticResults = useMemo(
    () => semanticResults.slice(0, semanticVisibleCount),
    [semanticResults, semanticVisibleCount],
  );
  const remainingSemanticResults = Math.max(0, semanticResults.length - semanticVisibleCount);

  // How many result rows are actually on screen right now.
  const renderedRowCount = isSemanticMode ? visibleSemanticResults.length : searchResults.length;

  // The header's own live region unmounts while `isSearching` is true (the
  // "Show All Matches" re-fetch does exactly that), and an aria-live region
  // that is not in the DOM at the moment its text changes announces nothing.
  // This one is always mounted, so expanding the list is always spoken - the
  // list growing under the user must not be silent.
  const [expandAnnouncement, setExpandAnnouncement] = useState('');
  const awaitingExpandRef = useRef(false);

  // Where the button was: focus follows the first newly-revealed result,
  // because the control the user just activated is gone from the DOM and focus
  // would otherwise fall back to <body>.
  const listRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusIndexRef = useRef<number | null>(null);

  useEffect(() => {
    if (!awaitingExpandRef.current || isSearching) return;
    awaitingExpandRef.current = false;
    setExpandAnnouncement(
      isSemanticMode
        ? t('searchResultsPane.semanticMatchCount', { count: renderedRowCount })
        : t('searchResultsPane.resultCount', { count: renderedRowCount }),
    );
    const index = pendingFocusIndexRef.current;
    pendingFocusIndexRef.current = null;
    if (index !== null) {
      const rows = listRef.current?.querySelectorAll<HTMLElement>('[role="listitem"] button');
      rows?.[index]?.focus();
    }
  }, [renderedRowCount, isSearching, isSemanticMode, t]);

  const handleShowAllKeywordResults = () => {
    awaitingExpandRef.current = true;
    pendingFocusIndexRef.current = searchResults.length;
    void showAllKeywordResults();
  };

  const handleShowMoreSemanticResults = () => {
    awaitingExpandRef.current = true;
    pendingFocusIndexRef.current = semanticVisibleCount;
    showMoreSemanticResults();
  };

  // ---- Selecting and copying results --------------------------------------
  //
  // A plain click navigates. Ctrl/Cmd+Click toggles a row and Shift+Click selects the range from the
  // anchor, both without navigating, so several results can be copied together (Ctrl+C opens Copy with
  // options; the right-click menu also offers a one-step Copy). Rows are identified by their result id; "displayed order" is the order of
  // `displayedRows`. The selection is cleared by a new search, a mode switch, Escape or a plain click.
  interface ResultRow { id: string; reference: string; copy: CopyableResult }
  const displayedRows = useMemo<ResultRow[]>(() => {
    if (isSemanticMode) {
      return visibleSemanticResults.map(r => ({
        id: semanticResultId(r),
        reference: relabelKjvReference(r.reference, r.startVerseId, r.endVerseId, numbering),
        copy: { verseId: r.startVerseId, endVerseId: r.endVerseId },
      }));
    }
    return [...exactAndStemResults, ...fuzzyResults].map(r => ({ id: searchResultId(r), reference: relabelKjvReference(r.reference, r.verseId, undefined, numbering), copy: r }));
  }, [isSemanticMode, visibleSemanticResults, exactAndStemResults, fuzzyResults, numbering]);

  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const selectionAnchorRef = useRef<string | null>(null);
  const clearSelection = useCallback(() => {
    selectionAnchorRef.current = null;
    setSelectedIds(prev => (prev.size === 0 ? prev : new Set()));
  }, []);
  useEffect(() => { clearSelection(); }, [resultsForQuery, isSemanticMode, searchResults, semanticResults, clearSelection]);

  const announceSelection = (count: number) => {
    announce(count > 0 ? t('searchResultsPane.selectedAnnounce', { count }) : t('searchResultsPane.selectionCleared'));
  };

  /** Ctrl/Cmd+Click toggles, Shift+Click selects a range; both return true (no navigation). */
  const handleSelectionClick = (id: string, e: React.MouseEvent): boolean => {
    const toggle = e.ctrlKey || e.metaKey;
    if (!toggle && !e.shiftKey) {
      if (selectedIds.size > 0) clearSelection();
      selectionAnchorRef.current = id;
      return false;
    }
    let next: Set<string>;
    if (e.shiftKey) {
      const ids = displayedRows.map(r => r.id);
      const anchor = selectionAnchorRef.current ?? (lastClickedId && ids.includes(lastClickedId) ? lastClickedId : id);
      const a = ids.indexOf(anchor);
      const b = ids.indexOf(id);
      const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
      next = new Set(toggle ? [...selectedIds, ...range] : range);
      selectionAnchorRef.current = anchor;
    } else {
      next = new Set(selectedIds);
      if (next.has(id)) next.delete(id); else next.add(id);
      selectionAnchorRef.current = id;
    }
    setSelectedIds(next);
    announceSelection(next.size);
    return true;
  };

  /** Escape clears the selection; Ctrl/Cmd+A (focus in the list) selects every displayed row. */
  const handleSelectionKey = (e: React.KeyboardEvent): boolean => {
    if (e.key === 'Escape' && selectedIds.size > 0) {
      e.preventDefault();
      e.stopPropagation();
      clearSelection();
      announceSelection(0);
      return true;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a' && !window.getSelection()?.toString()) {
      e.preventDefault();
      setSelectedIds(new Set(displayedRows.map(r => r.id)));
      announceSelection(displayedRows.length);
      return true;
    }
    return false;
  };

  /** The rows a copy acts on: the whole selection (displayed order) when `row` is part of it, else just `row`. */
  const rowsToCopy = (row: ResultRow, forceSelection = false): ResultRow[] =>
    selectedIds.size > 0 && (forceSelection || selectedIds.has(row.id))
      ? displayedRows.filter(r => selectedIds.has(r.id))
      : [row];

  // Right-click / Ctrl+C on a result copies it (or the selection) without navigating or touching the Bible pane.
  // Ctrl+C opens Copy with options, as it does in the Bible pane; the menu's Copy skips the dialog.
  const [resultMenu, setResultMenu] = useState<{ x: number; y: number; rows: ResultRow[] } | null>(null);
  const [copyDialogPassages, setCopyDialogPassages] = useState<CachedVerse[][] | null>(null);
  const [copyDialogModule, setCopyDialogModule] = useState('');
  // The templates keep their `{verse}` / `{reference}` placeholders for the renderer to fill.
  const copyLabels = () => ({
    verseHeading: t('ui.passageInsert.verseHeading', { verse: '{verse}', chapter: '{chapter}' }),
    commentPlaceholder: t('ui.passageInsert.commentPlaceholderText', { reference: '{reference}' }),
  });

  const openResultMenu = (x: number, y: number, row: ResultRow | undefined) => {
    if (row) setResultMenu({ x, y, rows: rowsToCopy(row) });
  };

  const handleCopyRows = async (rows: ResultRow[]) => {
    try {
      const ok = await copySearchResults(rows.map(r => r.copy), primaryAbbr ?? '', copyLabels());
      if (ok) useToastStore.getState().addToast(t('passageDialog.copiedToast'), 'info', 2500); // allow-getstate: event handler
      else useToastStore.getState().addToast(t('exportUtility.copyFailed'), 'error', 4000); // allow-getstate: event handler
    } catch (error) {
      console.error('Error copying search results:', error, rows);
    }
  };

  const handleCopyRowsWithOptions = async (rows: ResultRow[]) => {
    try {
      const { passages, module } = await fetchResultPassages(rows.map(r => r.copy), primaryAbbr ?? '');
      if (passages.length > 0) {
        setCopyDialogPassages(passages);
        setCopyDialogModule(module);
      }
    } catch (error) {
      console.error('Error loading search results for copy:', error, rows);
    }
  };

  // Handle result click - navigate to verse.
  // `syncPanesWithVerse` because picking a search result is the reader choosing
  // a verse, so the study panes should follow it just as they follow a click in
  // the Bible text.
  const handleResultClick = async (result: SearchResult) => {
    setLastClickedId(searchResultId(result));
    try {
      await navigateToVerse(result.verseId);
      syncPanesWithVerse(result.verseId);
      announce(t('a11y.announce.resultOpened', { reference: relabelKjvReference(result.reference, result.verseId, undefined, numbering) }));
    } catch (error) {
      console.error('Error navigating to verse:', error, result);
    }
  };

  /**
   * A bar in the distribution chart was clicked: select that book's first
   * match in the list and bring it into view.
   *
   * Deliberately *not* a navigation. The bars are a few pixels wide, and a
   * mis-click that moved the Bible pane out from under the reader would make
   * the chart something to be careful around. Selecting reuses the pane's own
   * last-clicked marker, so the gesture costs nothing to undo - click a
   * different bar, or ignore it.
   */
  const handleSelectBook = (bookNumber: number) => {
    const bookOf = (verseId: number) => VerseIdHelper.parse(verseId).bookNumber;

    let id: string | null = null;
    if (isSemanticMode) {
      const hit = visibleSemanticResults.find(r => bookOf(r.startVerseId) === bookNumber);
      id = hit ? semanticResultId(hit) : null;
    } else {
      // Fuzzy rows are excluded from the chart, so they must not be what a bar
      // scrolls to either.
      const hit = exactAndStemResults.find(r => bookOf(r.verseId) === bookNumber);
      id = hit ? searchResultId(hit) : null;
    }
    if (!id) return;

    setLastClickedId(id);
    // Matched against `dataset` rather than interpolated into a selector: the
    // ID contains the module abbreviation, which is module-supplied text.
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-result-id]');
    Array.from(rows ?? [])
      .find(row => row.dataset.resultId === id)
      ?.scrollIntoView({ block: 'nearest' });
  };

  // Handle semantic result click - navigate to start verse
  const handleSemanticResultClick = async (result: SemanticResult) => {
    setLastClickedId(semanticResultId(result));
    try {
      await navigateToVerse(result.startVerseId);
      syncPanesWithVerse(result.startVerseId);
    } catch (error) {
      console.error('Error navigating to verse:', error, result);
    }
  };

  // Handle close button. Closing the dockview panel too (when there is one) is
  // what makes the X mean "close the results", not "empty the tab and leave it
  // sitting there". Harmless either way: the next search re-creates the panel
  // at its default position.
  //
  // `clearResults` rather than `setResultsVisible(false)`: hiding the pane used
  // to leave `searchResults` populated, and the search bar's count badge is
  // derived from that array - so closing the results left a badge advertising
  // results nothing on screen could show.
  //
  // With search tabs (task 0210) closing the dockview panel is enough: the
  // panel's disposal drops this tab's session (panelDisposal.ts). Clearing the
  // active results first would empty whichever tab happens to be active.
  const handleClose = () => {
    if (dockviewPanelApi) {
      dockviewPanelApi.close();
      return;
    }
    clearResults();
    setQuery('');
  };

  const handleOpenInNewTab = async () => {
    if (!panelId) return;
    await openSessionInNewTab(panelId);
    // The button that was clicked is now in a hidden tab, and losing focus
    // there lets the region rescue hand it to the Bible pane. Make the new
    // tab the active panel and put focus in its pane once it has rendered.
    const id = useSearchStore.getState().activeSessionId; // allow-getstate: event handler
    if (!id || id === panelId) return;
    // A sub-tab of the right pane's Search tab has no panel of its own: its host is the panel.
    const panelOfSession = useSearchStore.getState().sessionMeta[id]?.hostPanelId ?? id; // allow-getstate: event handler
    const settle = (attempt = 0): void => {
      useLayoutStore.getState().dockviewApi?.getPanel(panelOfSession)?.api.setActive(); // allow-getstate: event handler
      const target = document.querySelector<HTMLElement>(`[data-search-session="${id}"] [data-pane-focus]`);
      if (target) target.focus();
      else if (attempt < 20) window.setTimeout(() => settle(attempt + 1), 50);
    };
    settle();
  };

  const isLoading = isSearching || isSemanticSearching || pendingRerun;

  // Ideas search whose exact phrase also occurs in a verse: suggest Keyword
  // search (task 0216). One local, single-hit phrase probe; nothing switches
  // until the user clicks the link.
  const [exactPhraseQuery, setExactPhraseQuery] = useState<string | null>(null);
  useEffect(() => {
    if (!isSemanticMode || isLoading || !resultsForQuery || typeof hasExactPhraseMatch !== 'function') {
      setExactPhraseQuery(null);
      return;
    }
    let cancelled = false;
    void hasExactPhraseMatch(resultsForQuery).then((found) => {
      if (!cancelled) setExactPhraseQuery(found ? resultsForQuery : null);
    });
    return () => { cancelled = true; };
  }, [isSemanticMode, isLoading, resultsForQuery, hasExactPhraseMatch]);
  const showKeywordSuggestion = isSemanticMode && exactPhraseQuery !== null && exactPhraseQuery === resultsForQuery;

  // Offline banner's "Turn on": same confirmation-gated path as the Module Manager
  // banner; once confirmed, retry the meaning search that just failed.
  const semanticOffline = semanticNotice?.kind === 'unavailable' && networkLoaded && !allowWebRequests;
  const handleTurnOnNetwork = async () => {
    if (await requestAllow(true) && resultsForQuery) void performSemanticSearch(resultsForQuery);
  };

  // Ideas search is offered, never started, by a keyword search: zero or few
  // hits show a suggestion the user has to click (Strong's numbers excluded -
  // a meaning search for "G26" means nothing).
  const offerIdeas = semanticAvailable && !!resultsForQuery && !StrongsNumberHelper.isStrongsNumber(resultsForQuery.trim());
  // Same as picking Ideas in the search-type menu: switches this tab and runs
  // the query (through the consent dialog when it is needed).
  const tryIdeasSearch = () => { void requestIdeasMode(); };
  const webBlocked = isSemanticMode && semanticNotice?.kind === 'webBlocked';
  // D2: the installed pack understands English only. When it answered a query that is not English, say so
  // (the search is never blocked). Online answers (source 'remote') need no note.
  const onlineConfigured = useSearchStore(s => s.remoteSemanticStatus?.configured ?? false);
  const englishOnlyNote = isSemanticMode && semanticSource === 'local' && resultsForQuery.trim().length > 0
    && RemoteSemantic.isLikelyNonEnglishQuery(resultsForQuery, locale)
    ? t(onlineConfigured ? 'searchResultsPane.semanticNote.englishOnly' : 'searchResultsPane.semanticNote.englishOnlyNoOnline')
    : null;

  const semanticNote = (() => {
    if (!semanticNotice || semanticNotice.kind === 'webBlocked') return null;
    const source = semanticSource === 'local' ? 'local' : 'keyword';
    const resetAtMs = 'resetAtMs' in semanticNotice ? semanticNotice.resetAtMs : undefined;
    const time = resetAtMs ? localizer.formatDate(new Date(resetAtMs), { timeStyle: 'short' }) : '';
    const reset = resetAtMs ? 'yes' : 'no';
    switch (semanticNotice.kind) {
      // Without the local pack nothing answered: say what Ideas search needs.
      case 'declined': return semanticSource === 'local'
        ? t('searchResultsPane.semanticNote.declined')
        : t('searchResultsPane.semanticNote.declinedNoPack');
      case 'degraded': return t('searchResultsPane.semanticNote.degraded');
      case 'quota': return t('searchResultsPane.semanticNote.quota', { reset, time, source });
      case 'paused': return t('searchResultsPane.semanticNote.paused', { reset, time, source });
      case 'unavailable':
        // B-159: with the master switch off the reason is known; say it instead of "unavailable right now".
        return networkLoaded && !allowWebRequests
          ? t('searchResultsPane.semanticNote.offline', { source })
          : t('searchResultsPane.semanticNote.unavailable', { source });
      case 'rephrase': return t('searchResultsPane.semanticNote.rephrase', { source });
      default: return null;
    }
  })();


  // One whole message per announcement - never a count spliced onto a noun at
  // render time. Both keys are real ICU `{count, plural, ...}` messages in every
  // catalog, so `t()` owns the plural rules; `tf()` must not be used here
  // because its fallback path cannot render a plural at all.
  // Counts what is on screen, not what is held in the store: with a page of
  // semantic results fetched but only some shown, a header claiming 150 above
  // a list of 30 would be a lie the "Show 120 More" button then contradicts.
  //
  // Keyword mode headlines the EXACT matches only (B-017): approximate (fuzzy)
  // rows sit under their own divider and are not in the chart's count, so
  // folding them in made "faith hope charity" read "60 results" for 1 verse.
  const countSummary = isSemanticMode
    ? t('searchResultsPane.semanticMatchCount', { count: renderedRowCount })
    : fuzzyResults.length > 0
      ? t('searchResultsPane.resultCountWithApproximate', {
          count: exactAndStemResults.length,
          approximate: fuzzyResults.length,
        })
      : t('searchResultsPane.resultCount', { count: renderedRowCount });

  // A search panel outlives the search that opened it: it is part of the saved
  // layout, so it comes back on the next launch with no query behind it.
  // Heading and body both have to read sensibly in that state rather than
  // announcing results for `""`.
  const hasQuery = resultsForQuery.trim().length > 0;

  // A restored tab names its query while the re-run is on its way.
  // Zero results: the header's count region only mounts together with its text
  // (and not at all while loading), so a search that finds nothing is never
  // announced. Speak it through the always-mounted region below. Cleared when
  // the next search starts, so an identical repeat is spoken again.
  const zeroAnnouncedRef = useRef(false);
  useEffect(() => {
    if (isLoading) {
      if (zeroAnnouncedRef.current) {
        zeroAnnouncedRef.current = false;
        setExpandAnnouncement('');
      }
      return;
    }
    if (!error && hasQuery && renderedRowCount === 0 && !isSearching) {
      zeroAnnouncedRef.current = true;
      setExpandAnnouncement(countSummary);
    }
  }, [isLoading, isSearching, error, hasQuery, renderedRowCount, countSummary]);

  // The heading template already wraps the query in straight quotes, so a query
  // of its own quotes (a phrase search) would read `""love one" -hate"`. Show
  // the query's own quotes as typographic pairs instead.
  const rawHeadingQuery = hasQuery ? resultsForQuery : (pendingRerun ? query.trim() : '');
  const headingQuery = (() => {
    let open = true;
    return rawHeadingQuery.replace(/"/g, () => {
      const mark = open ? '\u201C' : '\u201D';
      open = !open;
      return mark;
    });
  })();
  const headingText = !headingQuery
    ? t('paneName.search')
    : isSemanticMode
      ? t('searchResultsPane.semanticHeading', { query: headingQuery, })
      : t('searchResultsPane.heading', { query: headingQuery, });

  return (
    <section
      data-testid="search-results-pane"
      data-search-session={panelId}
      className={`h-full flex flex-col${showRedLetter === false ? ' no-red-letter' : ''}`}
      style={{ backgroundColor: 'var(--theme-bg-primary)' }}
      aria-labelledby={headingId}
      onPointerDownCapture={activateThisTab}
      onFocusCapture={activateThisTab}
      onKeyDown={(e) => {
        // Escape closes the results panel so it cannot linger and take half the Bible pane.
        if (e.key === 'Escape' && !e.defaultPrevented) handleClose();
      }}
    >
      {/* Title Bar */}
      <div className="pane-header justify-between px-md py-sm">
        <div className="flex items-center gap-md flex-1 min-w-0">
          {/* Search Icon */}
          <svg className="pane-header-icon" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>

          {/* Query Display */}
          <div className="flex-1 min-w-0">
            <h2 id={headingId} tabIndex={-1} data-pane-focus className="pane-header-title truncate">
              {headingText}
            </h2>
            {!isLoading && !error && hasQuery && (
              <div className="pane-header-subtitle flex items-center gap-2">
                {/*
                  Results arriving is the one search event worth speaking, and
                  the visible count is the thing to speak - no sr-only copy, so
                  there is exactly one source of truth. Polite, never assertive:
                  it must not interrupt the verse being read.
                */}
                <span role="status" aria-live="polite" aria-atomic="true">
                  {countSummary}
                </span>
                {/* The results stay when the translation changes (B-005): say which one they came from. */}
                {!isSemanticMode && searchedModules && searchedModules.length > 0 && primaryAbbr && !searchedModules.includes(primaryAbbr) && (
                  <span data-testid="search-results-translation-note" className="text-text-secondary">
                    {t('searchResultsPane.resultsFrom', { modules: searchedModules.join(', ') })}
                  </span>
                )}
                {/* Semantic Search Toggle Link */}
                {semanticAvailable && (
                  <button
                    type="button"
                    onClick={toggleSemanticMode}
                    className="text-xs text-accent-strong hover:text-accent-strong hover:underline cursor-pointer ms-2"
                  >
                    {isSemanticMode
                      ? t('searchResultsPane.backToKeyword')
                      : t('searchResultsPane.trySemantic')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 flex-shrink-0">
          {/* Open this search in a new search tab (task 0210) */}
          {panelId && hasQuery && (
            <button
              type="button"
              onClick={handleOpenInNewTab}
              className="pane-header-btn p-1.5"
              title={t('searchTabs.openInNewTabTitle')}
              aria-label={t('searchTabs.openInNewTabTitle')}
              data-testid="search-open-in-new-tab"
            >
              <svg className="w-4 h-4" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 4h11a1 1 0 011 1v11M4 8h11a1 1 0 011 1v10a1 1 0 01-1 1H5a1 1 0 01-1-1V9a1 1 0 011-1z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 11v6M7 14h6" />
              </svg>
            </button>
          )}
          {/* Close Button */}
          <button
            type="button"
            onClick={handleClose}
            className="pane-header-btn p-1.5"
            title={t('searchResultsPane.closeTitle')}
            aria-label={t('searchResultsPane.closeTitle')}
          >
            <svg className="w-4 h-4" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {/* Word Family Bar (Strong's search only) */}
      {!error && strongsMeta && strongsMeta.family.length > 0 && (
        <WordFamilyBar
          meta={strongsMeta}
          includeRelated={includeRelatedWords}
          onToggleIncludeRelated={toggleIncludeRelatedWords}
          onSelectMember={(strongsNumber) => searchStrongsNumber(strongsNumber)}
        />
      )}

      {/* Results Content */}
      <div className="flex-1 overflow-y-auto">
        {/* Loading State */}
        {isLoading && (
          <div className="flex flex-col items-center justify-center h-full text-text-secondary">
            <div aria-hidden="true" className="animate-spin h-8 w-8 border-4 border-accent border-t-transparent rounded-full mb-md"></div>
            <div className="text-sm" role="status" aria-live="polite">
              {isSemanticSearching
                ? t('searchResultsPane.searchingSemantically')
                : t('searchResultsPane.searching')}
            </div>
          </div>
        )}

        {/* Error State */}
        {/* A failed search is a genuine error, so this one is assertive. */}
        {error && !isLoading && (
          <div className="flex flex-col items-center justify-center h-full p-lg" role="alert">
            <svg className="w-12 h-12 text-danger mb-md" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="text-danger font-semibold mb-sm">{error}</div>
            <div className="text-sm text-text-secondary text-center max-w-md">
              {t('searchResultsPane.errorHint')}
            </div>
          </div>
        )}

        {/* Idle state - panel restored from the saved layout, no search yet */}
        {!isLoading && !error && !hasQuery && (
          <div
            className="flex flex-col items-center justify-center h-full p-lg text-text-secondary"
            data-testid="search-results-idle"
          >
            <svg className="w-16 h-16 mb-md text-text-muted" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <div className="text-sm text-center max-w-md">
              {t('searchResultsPane.idleHint')}
            </div>
          </div>
        )}

        {/* Online meaning search note (task 0190); renders only when a notice came back. */}
        {!isLoading && !error && hasQuery && (isSemanticMode || semanticNotice) && semanticNote && !webBlocked && (
          <div
            className="px-md py-sm border-b border-accent-soft text-sm text-text-secondary"
            data-testid="semantic-note"
            role="status"
          >
            {semanticNote}
            {semanticOffline && (
              <button
                type="button"
                onClick={() => void handleTurnOnNetwork()}
                data-testid="semantic-note-turn-on"
                className="ms-2 text-accent-strong hover:text-accent-strong underline cursor-pointer"
              >
                {t('searchResultsPane.semanticNote.turnOn')}
              </button>
            )}
            {semanticNotice?.kind === 'declined' && semanticSource !== 'local' && (
              <button
                type="button"
                onClick={() => openModuleManager('features')}
                data-testid="semantic-note-get-pack"
                className="ms-2 text-accent-strong hover:text-accent-strong underline cursor-pointer"
              >
                {t('remoteConsent.getPack')}
              </button>
            )}
          </div>
        )}

        {!isLoading && !error && englishOnlyNote && !webBlocked && (
          <div
            className="px-md py-sm border-b border-accent-soft text-sm text-text-secondary"
            data-testid="semantic-note-english-only"
            role="status"
          >
            {englishOnlyNote}
          </div>
        )}

        {/* Exact phrase found: suggest Keyword search (click to switch; never automatic) */}
        {!isLoading && !error && showKeywordSuggestion && (
          <div
            className="px-md py-sm bg-accent-light border-b border-accent-soft text-sm text-accent-strong"
            data-testid="suggest-keyword"
          >
            {t('searchResultsPane.suggestKeywordNotice')}
            <button
              type="button"
              onClick={toggleSemanticMode}
              data-testid="suggest-keyword-link"
              className="ms-2 text-accent-strong hover:text-accent-strong underline cursor-pointer"
            >
              {t('searchResultsPane.suggestKeywordLink')}
            </button>
          </div>
        )}

        {/* Semantic Results */}
        {!isLoading && !error && isSemanticMode && (
          <>
            {webBlocked && (
              <div
                className="flex flex-col items-center justify-center h-full p-lg text-text-secondary"
                data-testid="ideas-web-blocked"
                role="alert"
              >
                <LightbulbIcon className="w-16 h-16 mb-md text-text-muted" />
                <div className="text-lg font-semibold mb-sm text-text-primary">{t('searchResultsPane.webBlocked.title')}</div>
                <div className="text-sm text-center max-w-md mb-md">{t('searchResultsPane.webBlocked.hint')}</div>
                <div className="flex flex-wrap gap-sm justify-center">
                  <button
                    type="button"
                    onClick={() => void requestIdeasMode()}
                    data-testid="ideas-web-blocked-turn-on"
                    className="px-md py-xs rounded bg-accent text-white cursor-pointer hover:opacity-90"
                  >
                    {t('searchResultsPane.webBlocked.turnOn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSemanticMode(false)}
                    data-testid="ideas-web-blocked-keyword"
                    className="px-md py-xs rounded border border-border cursor-pointer hover:bg-background-active"
                  >
                    {t('searchResultsPane.webBlocked.useKeyword')}
                  </button>
                </div>
              </div>
            )}

            {!webBlocked && semanticResults.length === 0 && resultsForQuery && (
              <div className="flex flex-col items-center justify-center h-full p-lg text-text-secondary">
                <svg className="w-16 h-16 mb-md text-text-muted" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <div className="text-lg font-semibold mb-sm">{t('searchResultsPane.noSemanticMatches')}</div>
                <div className="text-sm text-center max-w-md">
                  {t('searchResultsPane.noSemanticMatchesHint')}
                </div>
              </div>
            )}

            {!webBlocked && semanticResults.length > 0 && (
              <>
                <div ref={isSemanticMode ? listRef : undefined}>
                  {/*
                    Over the rows actually on screen, not the whole fetched
                    page: every bar has to correspond to a row the click can
                    scroll to, and this is the same set the header counts.
                  */}
                  <SearchDistributionGraph
                    mode="semantic"
                    results={visibleSemanticResults}
                    onSelectBook={handleSelectBook}
                  />
                  <div
                    className="divide-y divide-border"
                    data-testid="semantic-search-results"
                    role="list"
                    aria-label={countSummary}
                  >
                    {visibleSemanticResults.map((result, index) => (
                      <SemanticResultItem
                        key={`${result.id}-${index}`}
                        result={result}
                        onClick={(e) => { if (!handleSelectionClick(semanticResultId(result), e)) void handleSemanticResultClick(result); }}
                        onContextMenu={(x, y) => openResultMenu(x, y, displayedRows[index])}
                        onCopy={() => void handleCopyRowsWithOptions(rowsToCopy(displayedRows[index]))}
                        onSelectionKey={handleSelectionKey}
                        selected={selectedIds.has(semanticResultId(result))}
                        lastClicked={lastClickedId === semanticResultId(result)}
                      />
                    ))}
                  </div>
                </div>

                {remainingSemanticResults > 0 && (
                  <ShowMoreBar
                    label={t('searchResultsPane.showMoreMatches', {
                      count: remainingSemanticResults,
                    })}
                    testId="show-more-semantic-results"
                    onClick={handleShowMoreSemanticResults}
                  />
                )}
              </>
            )}
          </>
        )}

        {/* Keyword Results (non-semantic mode) */}
        {!isLoading && !error && !isSemanticMode && (
          <>
            {/* Empty State */}
            {searchResults.length === 0 && resultsForQuery && (
              <div className="flex flex-col items-center justify-center h-full p-lg text-text-secondary">
                <svg className="w-16 h-16 mb-md text-text-muted" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <div className="text-lg font-semibold mb-sm">{t('searchResultsPane.noResults')}</div>
                <div className="text-sm text-center max-w-md">
                  {t('searchResultsPane.noResultsHint')}
                </div>
                {otherOpenTranslations.length > 0 && (
                  <div className="mt-md flex flex-col items-center gap-xs" data-testid="retry-other-translations">
                    <div className="text-sm text-text-secondary">
                      {t('searchResultsPane.tryOtherTranslations')}
                    </div>
                    <div className="flex flex-wrap justify-center gap-2">
                      {otherOpenTranslations.map(mod => (
                        <button
                          key={mod}
                          type="button"
                          onClick={() => retrySearchInModule(mod)}
                          className="text-xs px-2 py-1 rounded border border-border text-accent-strong hover:bg-accent-light hover:border-accent cursor-pointer transition-colors"
                          data-testid="retry-in-module-btn"
                        >
                          {t('searchResultsPane.tryInModule', { module: mod })}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {offerIdeas && (
                  <IdeasSuggestion variant="none" onTry={tryIdeasSearch} />
                )}
              </div>
            )}

            {/* Only a few keyword hits: offer Ideas search too (never run it unasked). */}
            {offerIdeas && exactAndStemResults.length > 0 && exactAndStemResults.length <= FEW_KEYWORD_RESULTS && (
              <IdeasSuggestion variant="few" onTry={tryIdeasSearch} />
            )}

            {/* Results List */}
            {searchResults.length > 0 && (
              <>
                {/*
                  Lightweight, best-effort note: some of the modules that hit
                  above have a keyword index that isn't ready (F8 follow-up,
                  task 0033). Informational only - it never blocks or slows
                  the results themselves, which already came back above.
                */}
                {keywordIndexNotice && (
                  <div
                    className="px-md py-xs text-xs text-text-tertiary bg-surface-secondary border-b border-border"
                    data-testid="keyword-index-pending-notice"
                  >
                    {t('searchResultsPane.keywordIndexPending', {
                      pending: keywordIndexNotice.pending,
                      total: keywordIndexNotice.total,
                    })}
                  </div>
                )}
                <div ref={isSemanticMode ? undefined : listRef}>
                  <SearchDistributionGraph
                    mode="keyword"
                    results={searchResults}
                    isCapped={isKeywordResultSetCapped}
                    onSelectBook={handleSelectBook}
                  />
                  <div
                    className="divide-y divide-border"
                    data-testid="search-results"
                    role="list"
                    aria-label={countSummary}
                  >
                    {exactAndStemResults.map((result, index) => (
                      <SearchResultItem
                        key={`${result.verseId}-${index}`}
                        result={result}
                        currentModule={primaryAbbr}
                        onClick={(e) => { if (!handleSelectionClick(searchResultId(result), e)) void handleResultClick(result); }}
                        onContextMenu={(x, y) => openResultMenu(x, y, displayedRows[index])}
                        onCopy={() => void handleCopyRowsWithOptions(rowsToCopy(displayedRows[index]))}
                        onSelectionKey={handleSelectionKey}
                        selected={selectedIds.has(searchResultId(result))}
                        lastClicked={lastClickedId === searchResultId(result)}
                      />
                    ))}
                  </div>

                  {/*
                    One labelled boundary instead of an amber "~" on each row.
                    The badge stays - it names which word matched - but the
                    thing a reader needs first is "everything below here is a
                    different word that looks like yours", and a per-row badge
                    never says that.
                  */}
                  {fuzzyResults.length > 0 && (
                    <>
                      <div
                        className="px-md py-sm bg-background-tertiary border-y border-border"
                        data-testid="fuzzy-divider"
                      >
                        <div className="text-sm font-semibold text-text-secondary">
                          {t('searchResultsPane.approximateHeading')}
                        </div>
                        <div className="text-xs text-text-muted mt-0.5">
                          {t('searchResultsPane.approximateHint')}
                        </div>
                      </div>
                      <div
                        className="divide-y divide-border bg-background-tertiary"
                        data-testid="search-results-approximate"
                        role="list"
                        aria-label={t('searchResultsPane.approximateHeading')}
                      >
                        {fuzzyResults.map((result, index) => (
                          <SearchResultItem
                            key={`fuzzy-${result.verseId}-${index}`}
                            result={result}
                            currentModule={primaryAbbr}
                            onClick={(e) => { if (!handleSelectionClick(searchResultId(result), e)) void handleResultClick(result); }}
                            onContextMenu={(x, y) => openResultMenu(x, y, displayedRows[exactAndStemResults.length + index])}
                            onCopy={() => void handleCopyRowsWithOptions(rowsToCopy(displayedRows[exactAndStemResults.length + index]))}
                            onSelectionKey={handleSelectionKey}
                            selected={selectedIds.has(searchResultId(result))}
                            lastClicked={lastClickedId === searchResultId(result)}
                            approximate
                          />
                        ))}
                      </div>
                    </>
                  )}
                </div>

                {hasMoreKeywordResults && (
                  <ShowMoreBar
                    label={t('searchResultsPane.showAllMatches')}
                    testId="show-all-matches"
                    onClick={handleShowAllKeywordResults}
                  />
                )}
              </>
            )}
          </>
        )}
      </div>

      {/*
        Always mounted, so it is in the DOM at the moment its text changes -
        an aria-live region added and populated in the same commit is not
        reliably announced. Empty until the user expands the list.
      */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {expandAnnouncement}
      </div>
      {resultMenu && (
        <SearchResultMenu
          x={resultMenu.x}
          y={resultMenu.y}
          reference={resultMenu.rows[0]?.reference ?? ''}
          count={resultMenu.rows.length}
          onClose={() => setResultMenu(null)}
          onCopy={() => void handleCopyRows(resultMenu.rows)}
          onCopyWithOptions={() => void handleCopyRowsWithOptions(resultMenu.rows)}
        />
      )}
      {copyDialogPassages && (
        <CopyOptionsDialog
          verses={copyDialogPassages.flat()}
          passages={copyDialogPassages}
          context={buildVerseContext(copyDialogPassages[0], copyDialogModule)}
          bibleAbbreviation={copyDialogModule}
          onClose={() => setCopyDialogPassages(null)}
        />
      )}
    </section>
  );
};

// ============================================================================
// ShowMoreBar Component (truncated-result-set affordance)
// ============================================================================

interface ShowMoreBarProps {
  label: string;
  testId: string;
  onClick: () => void;
}

/**
 * The footer control shown only when the visible list is not the whole set.
 *
 * A plain `<button>`, so it is reachable by Tab and activated by Enter/Space
 * with no extra key handling - the result rows' own Arrow-key navigation stops
 * at the last row and does not swallow it.
 */
const ShowMoreBar: React.FC<ShowMoreBarProps> = ({ label, testId, onClick }) => (
  <div className="p-md flex justify-center border-t border-border">
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="text-sm px-3 py-1.5 rounded border border-border text-accent-strong hover:bg-accent-light hover:border-accent cursor-pointer transition-colors"
    >
      {label}
    </button>
  </div>
);

// ============================================================================
// IdeasSuggestion Component (offer Ideas search after a thin keyword search)
// ============================================================================

/** At or under this many exact keyword hits, Ideas search is suggested too. */
export const FEW_KEYWORD_RESULTS = 3;

/**
 * "Try Ideas Search?" - the only way a keyword search leads to an Ideas
 * search: the user clicks it. `none` sits in the empty state; `few` is a
 * one-line banner above a short result list.
 */
const IdeasSuggestion: React.FC<{ variant: 'none' | 'few'; onTry: () => void }> = ({ variant, onTry }) => {
  const { t } = useI18n();
  const button = (
    <button
      type="button"
      onClick={onTry}
      data-testid="try-ideas-search"
      className="inline-flex items-center gap-1 text-sm px-3 py-1.5 rounded border border-accent text-accent-strong hover:bg-accent-light cursor-pointer transition-colors"
    >
      <LightbulbIcon className="w-4 h-4" />
      {t('searchResultsPane.ideasSuggestion.button')}
    </button>
  );
  if (variant === 'few') {
    return (
      <div
        className="px-md py-sm flex flex-wrap items-center gap-2 border-b border-border text-sm text-text-secondary"
        data-testid="ideas-suggestion"
        data-variant="few"
      >
        <span className="flex-1 min-w-[12rem]">{t('searchResultsPane.ideasSuggestion.few')}</span>
        {button}
      </div>
    );
  }
  return (
    <div
      className="mt-lg flex flex-col items-center gap-sm max-w-md text-center"
      data-testid="ideas-suggestion"
      data-variant="none"
    >
      <div className="text-sm font-semibold text-text-primary">{t('searchResultsPane.ideasSuggestion.none')}</div>
      <div className="text-xs text-text-secondary">{t('searchResultsPane.ideasSuggestion.explain')}</div>
      {button}
    </div>
  );
};

// ============================================================================
// SearchResultItem Component (keyword search)
// ============================================================================

interface SearchResultItemProps {
  result: SearchResult;
  onClick: (e: React.MouseEvent) => void;
  /** Right-click on the row, at the pointer position. */
  onContextMenu?: (x: number, y: number) => void;
  /** Ctrl/Cmd+C on the focused row. */
  onCopy?: () => void;
  /** Escape / Ctrl+A for the list's selection; returns true when it handled the key. */
  onSelectionKey?: (e: React.KeyboardEvent) => boolean;
  /** Part of the multi-result selection (highlighted, and spoken). */
  selected?: boolean;
  /**
   * The translation the reader is viewing. A result from any other one is
   * badged with its module; unknown (no passage open) badges every result.
   */
  currentModule?: string;
  /** Marks this as the result the user most recently clicked, so they can see
   * where they were when they return to the list. Purely decorative - it does
   * not affect focus, `aria-current`, or the arrow-key navigation below. */
  lastClicked?: boolean;
  /**
   * Renders the row below the "Approximate matches" divider: sunk background
   * and a quieter reference colour, so the two groups read apart at a glance
   * without re-reading the badges.
   */
  approximate?: boolean;
}

const SearchResultItem: React.FC<SearchResultItemProps> = ({ result, onClick, onContextMenu, onCopy, onSelectionKey, selected, currentModule, lastClicked, approximate }) => {
  const numbering = useReferenceNumbering();
  const { t } = useI18n();
  // The verse text follows its module's language, not the UI's.
  const resultLanguage = useBibleModuleLanguage(result?.module ?? currentModule);
  const isMultiVerse = result.verseIds && result.verseIds.length > 1;

  // Safety check for result data
  if (!result || !result.verseId || !result.text) {
    console.error('Invalid search result:', result);
    return null;
  }

  // Prefer snippet (which is centered on matched text) over full text
  let displayText = result.snippet || result.text;
  try {
    if (typeof displayText !== 'string') {
      console.error('Result text is not a string:', displayText, result);
      displayText = String(displayText);
    }
  } catch (error) {
    console.error('Error processing result text:', error, result);
    displayText = '[Error displaying text]';
  }

  return (
    <div
      role="listitem"
      data-result-id={searchResultId(result)}
      onContextMenu={onContextMenu ? (e) => { e.preventDefault(); onContextMenu(e.clientX, e.clientY); } : undefined}
    >
    <button
      type="button"
      className={`w-full text-start px-md py-sm hover:bg-accent-light cursor-pointer transition-colors group${
        lastClicked ? ' bg-background-warm border-s-3 border-s-accent ps-3' : ''
      }${selected ? ' bg-accent-soft outline outline-2 -outline-offset-2 outline-accent' : ''}`}
      onClick={onClick}
      onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
      data-testid="search-result"
      data-selected={selected ? 'true' : undefined}
      data-approximate={approximate ? 'true' : undefined}
      data-last-clicked={lastClicked ? 'true' : undefined}
      /*
       * Deliberately unlabelled: the button's own content is the reference plus
       * the verse text, which is exactly what a reader wants read aloud. An
       * aria-label here would replace Scripture with "Go to John 3:16". The
       * last-clicked marker below is plain content (not an aria-label), so it
       * layers onto that reading rather than replacing it.
       */
      onKeyDown={(e) => {
        if (onSelectionKey?.(e)) return;
        if (onCopy && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c' && !window.getSelection()?.toString()) {
          e.preventDefault();
          onCopy();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          moveResultFocus(e.currentTarget, 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          moveResultFocus(e.currentTarget, -1);
        }
      }}
    >
      <div className="flex items-start justify-between gap-md">
        {/* Left Side: Reference and Text */}
        <div className="flex-1 min-w-0">
          {/* Reference */}
          <div className="flex items-center gap-2 mb-xs">
            {lastClicked && (
              <span
                className="inline-block w-1.5 h-1.5 rounded-full bg-accent flex-shrink-0"
                aria-hidden="true"
                data-testid="last-clicked-marker"
              />
            )}
            {lastClicked && <span className="sr-only">{t('searchResultsPane.lastClickedSrLabel')}</span>}
            {selected && <span className="sr-only">{t('searchResultsPane.selectedSrLabel')}</span>}
            <span
              className={`text-sm font-bold group-hover:text-accent-strong ${
                approximate ? 'text-text-secondary' : 'text-accent-strong'
              }`}
            >
              <Bdi>{relabelKjvReference(result.reference, result.verseId, undefined, numbering)}</Bdi>
            </span>

            {/* Module Badge (if not current module) */}
            {result.module && result.module !== currentModule && (
              <span className="text-xs bg-background-tertiary text-text-secondary px-1.5 py-0.5 rounded" data-testid="search-result-module">
                <Bdi>{result.module}</Bdi>
              </span>
            )}

            {/* Fuzzy Match Badge */}
            {result.type === 'fuzzy' && (
              <span className="text-xs bg-warning-soft text-warning-text px-1.5 py-0.5 rounded flex items-center gap-1">
                <span aria-hidden="true">~</span>
                <span>{t('searchResultsPane.fuzzyBadge')}</span>
              </span>
            )}

            {/* Stem Match Badge */}
            {result.type === 'stem' && (
              <span className="text-xs bg-success-soft text-success-text px-1.5 py-0.5 rounded">
                {t('searchResultsPane.stemBadge')}
              </span>
            )}
          </div>

          {/* Verse Text */}
          <div
            className={`text-sm leading-relaxed ${
              isMultiVerse ? 'text-text-secondary' : 'text-text-body'
            }`}
            {...contentDirAttrs(resultLanguage)}
            dangerouslySetInnerHTML={{
              __html: sanitizeHtml(displayText)
            }}
          />
        </div>

        {/* Right Side: Navigate Icon */}
        <div className="flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
          <svg className="w-5 h-5 text-accent-strong rtl-mirror" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </div>
      </div>
    </button>
    </div>
  );
};

// ============================================================================
// SemanticResultItem Component
// ============================================================================

interface SemanticResultItemProps {
  result: SemanticResult;
  onClick: (e: React.MouseEvent) => void;
  onContextMenu?: (x: number, y: number) => void;
  onCopy?: () => void;
  onSelectionKey?: (e: React.KeyboardEvent) => boolean;
  selected?: boolean;
  /** Marks this as the result the user most recently clicked, so they can see
   * where they were when they return to the list. Purely decorative - it does
   * not affect focus, `aria-current`, or the arrow-key navigation below. */
  lastClicked?: boolean;
}

const SemanticResultItem: React.FC<SemanticResultItemProps> = ({ result, onClick, onContextMenu, onCopy, onSelectionKey, selected, lastClicked }) => {
  const numbering = useReferenceNumbering();
  const { t } = useI18n();
  // Format similarity as percentage
  const similarityPercent = Math.round(result.similarity * 100);

  return (
    <div
      role="listitem"
      data-result-id={semanticResultId(result)}
      onContextMenu={onContextMenu ? (e) => { e.preventDefault(); onContextMenu(e.clientX, e.clientY); } : undefined}
    >
    <button
      type="button"
      className={`w-full text-start px-md py-sm hover:bg-accent-light cursor-pointer transition-colors group${
        lastClicked ? ' bg-background-warm border-s-3 border-s-accent ps-3' : ''
      }${selected ? ' bg-accent-soft outline outline-2 -outline-offset-2 outline-accent' : ''}`}
      onClick={onClick}
      onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
      data-testid="semantic-result"
      data-selected={selected ? 'true' : undefined}
      data-last-clicked={lastClicked ? 'true' : undefined}
      onKeyDown={(e) => {
        if (onSelectionKey?.(e)) return;
        if (onCopy && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c' && !window.getSelection()?.toString()) {
          e.preventDefault();
          onCopy();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          moveResultFocus(e.currentTarget, 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          moveResultFocus(e.currentTarget, -1);
        }
      }}
    >
      <div className="flex items-start justify-between gap-md">
        {/* Left Side: Reference and Text */}
        <div className="flex-1 min-w-0">
          {/* Reference */}
          <div className="flex items-center gap-2 mb-xs">
            {lastClicked && (
              <span
                className="inline-block w-1.5 h-1.5 rounded-full bg-accent flex-shrink-0"
                aria-hidden="true"
                data-testid="last-clicked-marker"
              />
            )}
            {lastClicked && <span className="sr-only">{t('searchResultsPane.lastClickedSrLabel')}</span>}
            {selected && <span className="sr-only">{t('searchResultsPane.selectedSrLabel')}</span>}
            <span className="text-sm font-bold text-accent-strong group-hover:text-accent-strong">
              <Bdi>{relabelKjvReference(result.reference, result.startVerseId, result.endVerseId, numbering)}</Bdi>
            </span>

            {/* Level Badge */}
            {result.level !== 'verse' && (
              <span className="text-xs bg-accent-soft text-accent-strong px-1.5 py-0.5 rounded capitalize">
                {result.level}
              </span>
            )}

            {/* Similarity Score */}
            <span className="text-xs bg-accent-light text-accent-strong px-1.5 py-0.5 rounded">
              {t('searchResultsPane.similarityBadge', { percent: similarityPercent, })}
            </span>
          </div>

          {/* Text (no highlighting for semantic results) */}
          <div
            className="text-sm leading-relaxed text-text-body"
            dir="auto"
            dangerouslySetInnerHTML={{
              __html: sanitizeHtml(result.text || result.textPreview)
            }}
          />
        </div>

        {/* Right Side: Navigate Icon */}
        <div className="flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
          <svg className="w-5 h-5 text-accent-strong rtl-mirror" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </div>
      </div>
    </button>
    </div>
  );
};

// ============================================================================
// WordFamilyBar Component (Strong's search word-family pills + toggle)
// ============================================================================

interface WordFamilyBarProps {
  meta: StrongsSearchMeta;
  includeRelated: boolean;
  onToggleIncludeRelated: () => void;
  onSelectMember: (strongsNumber: string) => void;
}

const WordFamilyBar: React.FC<WordFamilyBarProps> = ({
  meta,
  includeRelated,
  onToggleIncludeRelated,
  onSelectMember,
}) => {
  const { t } = useI18n();
  const { entry, family } = meta;
  const gloss = truncateAtWordBoundary(entry?.gloss ?? '', GLOSS_PREVIEW_LENGTH);

  return (
    <div
      className="border-b border-border bg-accent-light px-md py-sm"
      data-testid="word-family-bar"
    >
      {/* Primary entry summary */}
      <div className="flex items-center gap-2 flex-wrap text-sm mb-xs">
        <span className="font-bold text-accent-strong">{meta.strongsNumber}</span>
        {entry?.word && <span className="text-lg" lang="grc">{entry.word}</span>}
        {entry?.transliteration && (
          <span className="italic text-text-secondary">({entry.transliteration})</span>
        )}
        {gloss.text && (
          <span className="text-text-body" data-testid="strongs-gloss" title={gloss.truncated ? entry?.gloss : undefined}>
            &ldquo;{gloss.text}&rdquo;
          </span>
        )}
        {/* The full entry is always one click away, but only advertised when
            there is more of it to see than the header is showing. */}
        {gloss.truncated && (
          <button
            type="button"
            onClick={() => { void openStrongsInDictionary(meta.strongsNumber); }}
            className="text-xs underline text-accent-strong hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent rounded"
            data-testid="strongs-full-entry"
            title={t('searchResultsPane.strongsFullEntryTitle', { number: meta.strongsNumber })}
          >
            {t('searchResultsPane.strongsFullEntry')}
          </button>
        )}
      </div>

      {/* Word family pills */}
      {family.length > 1 && (
        <div className="flex items-start gap-2 flex-wrap mb-xs">
          <span id="word-family-label" className="text-xs font-semibold text-text-secondary mt-1">
            {t('searchResultsPane.wordFamilyLabel')}
          </span>
          <div className="flex flex-wrap gap-1" data-testid="word-family-pills" role="group" aria-labelledby="word-family-label">
            {family.map(m => (
              <button
                key={m.strongsNumber}
                type="button"
                onClick={() => onSelectMember(m.strongsNumber)}
                className={`text-xs px-2 py-1 rounded border transition-colors ${
                  m.relationship === 'self'
                    ? 'bg-accent text-text-on-accent border-accent'
                    : 'bg-surface text-accent-strong border-accent-soft hover:bg-accent-soft'
                }`}
                title={m.gloss ? `${m.word ?? ''} - ${m.gloss}` : m.strongsNumber}
                aria-current={m.relationship === 'self' ? 'true' : undefined}
                data-testid="word-family-pill"
              >
                <span className="font-semibold">{m.strongsNumber}</span>
                {m.transliteration && (
                  <span className="ms-1 italic opacity-80">{m.transliteration}</span>
                )}
                {typeof m.occurrenceCount === 'number' && (
                  <span className="ms-1 opacity-70">({m.occurrenceCount})</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Include-related toggle */}
      {family.length > 1 && (
        <label className="inline-flex items-center gap-2 text-xs text-text-body cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeRelated}
            onChange={onToggleIncludeRelated}
            data-testid="include-related-toggle"
            className="h-3.5 w-3.5"
          />
          {t('searchResultsPane.includeRelatedWords')}
        </label>
      )}
    </div>
  );
};

export default SearchResultsPane;

// ============================================================================
// SearchResultMenu: right-click menu on a keyword result
// ============================================================================

interface SearchResultMenuProps {
  x: number;
  y: number;
  reference: string;
  /** How many results the copy covers (more than one: the whole selection). */
  count: number;
  onClose: () => void;
  onCopy: () => void;
  onCopyWithOptions: () => void;
}

const SearchResultMenu: React.FC<SearchResultMenuProps> = ({ x, y, reference, count, onClose, onCopy, onCopyWithOptions }) => {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onClose = () => onCloseRef.current();
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const item = (label: string, onSelect: () => void, testId: string) => (
    <button
      type="button"
      role="menuitem"
      data-testid={testId}
      onClick={() => { onClose(); onSelect(); }}
      className="w-full px-4 py-2 text-start text-sm hover:bg-background-hover transition-colors cursor-pointer"
    >
      {label}
    </button>
  );

  return (
    <PointerMenu
      ref={menuRef}
      x={x}
      y={y}
      estimatedWidth={200}
      zIndex={9999}
      role="menu"
      aria-label={t('searchResultsPane.resultMenuLabel')}
      className="bg-surface border border-border-secondary rounded-md shadow-lg min-w-[200px] py-1"
    >
      <div className="px-4 py-1 text-xs text-text-secondary bidi-isolate">{count > 1 ? t('searchResultsPane.selectedCount', { count }) : reference}</div>
      <div className="border-t border-border my-1" />
      {item(count > 1 ? t('searchResultsPane.copyResults', { count }) : t('searchResultsPane.copyVerse'), onCopy, 'search-result-copy')}
      {item(t('searchResultsPane.copyWithOptions'), onCopyWithOptions, 'search-result-copy-options')}
    </PointerMenu>
  );
};

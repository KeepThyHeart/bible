import React, { useState, useRef, useEffect, useMemo, useCallback, useImperativeHandle, forwardRef } from 'react';
import { stripBidiControls } from '@bible/core/browser';
import { useI18n } from '../contexts/useI18n';
import { describeReferenceProblem, checkChapterVerse, type ReferenceProblem } from '../services/referenceProblem';
import { getReferenceNumbering, kjvSpanForNavigation } from '../services/referenceNumbering';
import { displayVerseCount } from '@bible/core/browser';
import { useSearchStore, normalizeSearchQuery, isIdeasSelectable } from '../stores/useSearchStore';
import { useBibleStore } from '../stores/useBibleStore';
import { syncPanesWithVerse } from '../stores/syncPanesWithVerse';
import { useCommands } from '../contexts/useCommands';
import { useWhenContext } from '../contexts/useWhenContext';
import type { ParsedReference, SearchResult } from '@bible/core';
import { DEFAULT_PANEL_ID } from '../stores/helpers/panelStateHelpers';
import { tElements } from '../utils/tElements';
import { ReferenceClassifier } from '../services/ReferenceClassifier';
import { getLocalizedReferenceParser, normalizeSpacedReference } from '../services/localizedReferenceParser';
import type { SearchBarMode } from '../types/SearchBarMode';
import type { CommandQueryResult } from '../types/Command';
import TopSearchBarDropdown from './TopSearchBarDropdown';
import LiveSearchSuggestions from './LiveSearchSuggestions';
import SearchTypeSelector from './SearchTypeSelector';
import { focusRegion } from '../services/regionNavigation';
import { useLayoutStore } from '../stores/useLayoutStore';
import { currentOs } from '../utils/platformLabels';
import { isOutsideStudy, showStudy } from '../apps/appHost';

/**
 * Focus-return rule (B-113, see services/regionNavigation.ts): leaving the
 * search box never drops focus to <body>. After the new UI renders, focus goes
 * to the heading of what replaced it, else the Bible pane region.
 */
export function focusAfterSearch(kind: 'bible' | 'results' | 'back', verseId?: number): void {
  // One chain at a time: a newer call (or the search bar going away) cancels the older one,
  // so an old retry can never steal focus after a newer search or navigation.
  cancelFocusAfterSearch();
  const generation = focusChain.generation;
  const run = (attempt = 0): void => {
    if (generation !== focusChain.generation || typeof document === 'undefined') return;
    const active = document.activeElement;
    // The action already put focus somewhere real (a dialog, another pane): leave it.
    // (Focus the region-rescue code parked on a pane while the results pane was still opening is not "real".)
    if (active && active !== document.body && !active.closest('header') && !active.closest('[data-kth-region="pane"]')) return;
    let target: HTMLElement | null = null;
    if (kind === 'results') {
      // The active search tab's own pane first: with several search tabs, more than one can be on screen.
      const sessionId = useSearchStore.getState().activeSessionId; // allow-getstate: focus helper outside render
      target =
        (sessionId && document.querySelector<HTMLElement>(`[data-search-session="${sessionId}"] [data-pane-focus]`)) ||
        document.querySelector<HTMLElement>('[data-tour-pane="search"] [data-pane-focus]');
      // The results panel opens a moment after the search resolves.
      if (!target && attempt < 30) {
        focusChain.timer = window.setTimeout(() => run(attempt + 1), 100);
        return;
      }
    }
    if (!target) {
      const id = useLayoutStore.getState().lastActiveBiblePanelId; // allow-getstate: focus helper outside render
      target =
        (id && document.querySelector<HTMLElement>(`[data-panel-id="${id}"] [data-pane-focus]`)) ||
        document.querySelector<HTMLElement>('[data-tour-pane="bible"] [data-pane-focus]');
    }
    if (target && kind === 'bible' && verseId !== undefined) {
      // A verse was the navigation target: focus its row (not the chapter heading, which would
      // show a focus ring instead of the verse), without scrolling away from the centred verse.
      const pane = target.closest<HTMLElement>('[data-panel-id]') ?? document;
      const row = pane.querySelector<HTMLElement>(`[data-verse-id="${verseId}"]`);
      if (row) {
        if (!row.hasAttribute('tabindex')) row.tabIndex = -1;
        row.focus({ preventScroll: true });
        return;
      }
    }
    if (target) {
      // Landing on a Bible verse: the pane heading sits above verse 1, so focusing it with the
      // default scroll would undo the centring of a typed "John 3:16" and snap back to the top.
      target.focus(kind === 'results' ? undefined : { preventScroll: true });
      return;
    }
    const region = document.querySelector<HTMLElement>('[data-kth-region="pane"]');
    if (region) focusRegion(region, kind !== 'results');
  };
  focusChain.frame = requestAnimationFrame(() => {
    focusChain.frame = requestAnimationFrame(() => run());
  });
}

/** The one running focus-return chain (see `focusAfterSearch`). */
const focusChain: { generation: number; timer?: number; frame?: number } = { generation: 0 };

/** Stops the running focus-return chain, if any. */
export function cancelFocusAfterSearch(): void {
  focusChain.generation++;
  if (focusChain.timer !== undefined && typeof window !== 'undefined') window.clearTimeout(focusChain.timer);
  if (focusChain.frame !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(focusChain.frame);
  focusChain.timer = undefined;
  focusChain.frame = undefined;
}

// ============================================================================
// Module-level singleton - avoids re-creating the classifier on every render.
// ============================================================================

/**
 * How the focus shortcut is written on the badge in the box.
 *
 * Same platform test `CommandRegistry` uses for its own shortcut labels, so the
 * badge and the command palette never disagree about which modifier this is.
 */
const FOCUS_SHORTCUT_LABEL =
  typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '⌘L' : 'Ctrl+L';

const classifierInstance = new ReferenceClassifier();

// ============================================================================
// Mode detection
// ============================================================================

function determineMode(input: string): SearchBarMode {
  const trimmed = stripBidiControls(input).trimStart();
  if (trimmed === '') return 'empty';
  // `/regex/` is a regular-expression search, not a command (B-019): a command
  // title never ends in a slash.
  if (/^\/.+\/$/.test(trimmed.trimEnd())) return 'search';
  if (trimmed.startsWith('/')) return 'command';
  if (trimmed.startsWith('?')) return 'search';
  if (classifierInstance.looksLikeReference(trimmed)) return 'reference';
  return 'search';
}

/**
 * Parses `input` as a Bible reference, or returns undefined if it is not one.
 *
 * Deliberately a free function rather than only a `useMemo`: Enter has to be
 * able to re-parse the *live* input value, which - while the user is typing
 * fast - can be several keystrokes ahead of the `query` the last committed
 * render memoized from. See `resolveLiveQuery` below.
 */
function parseReference(input: string): ParsedReference | undefined {
  const parsed = getLocalizedReferenceParser().parse(normalizeSpacedReference(stripBidiControls(input).trim()));
  if (!parsed.isValid || !parsed.book || !parsed.chapter) return undefined;
  return parsed;
}

/** How long typing pauses before live suggestions are fetched. */
const LIVE_SEARCH_DEBOUNCE_MS = 300;

// ============================================================================
// Public imperative handle
// ============================================================================

export interface TopSearchBarHandle {
  focus(): void;
  setInput(value: string): void;
}

// ============================================================================
// TopSearchBar Component
// ============================================================================

/**
 * Unified search bar replacing the original SearchBar.
 *
 * Modes:
 * - **empty** -- show keyboard hints
 * - **search** -- live search with debounced suggestions (default for text)
 * - **reference** -- Bible reference detected, show navigation hint
 * - **command** -- `/` prefix, query the command registry
 */
const TopSearchBar = forwardRef<TopSearchBarHandle>(function TopSearchBar(_props, ref) {
  const { t } = useI18n();
  const {
    query,
    setQuery,
    performSearch,
    clearSearch,
    isSearching,
    searchResults,
    resultsForQuery,
    isResultsVisible,
    isSemanticMode,
    semanticResults,
    error,
    clearError,
    openAdvancedDialog,
    liveSuggestions,
    isLiveSearching,
    liveSearchQuery,
    performLiveSearch,
  } = useSearchStore();

  const navigateToVerse = useBibleStore(s => s.navigateToVerseInPrimary);
  const registry = useCommands();
  const { snapshot: whenSnapshot } = useWhenContext();

  const [isFocused, setIsFocused] = useState(false);
  // While the Search / Ideas menu is open, the popups under the box (live
  // suggestions, hints, command/reference list) stay hidden: they occupy the
  // same space just below the input, and the menu is what the user is using.
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const popupsShown = isFocused && !typeMenuOpen;
  const ideasSelectable = useSearchStore(isIdeasSelectable);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const hasUserInteracted = useRef(false);

  // Expose imperative handle
  useImperativeHandle(ref, () => ({
    focus() {
      hasUserInteracted.current = true;
      inputRef.current?.focus();
      inputRef.current?.select();
    },
    setInput(value: string) {
      setQuery(value);
    },
  }));

  // Derived state
  const mode = useMemo(() => determineMode(query), [query]);

  // --------------------------------------------------------------------------
  // Command mode: query registry whenever prefix changes
  // --------------------------------------------------------------------------
  const commandPrefix = useMemo(() => {
    if (mode !== 'command') return '';
    return query.trimStart().slice(1); // strip leading '/'
  }, [mode, query]);

  const matchedCommands: CommandQueryResult[] = useMemo(() => {
    if (mode !== 'command') return [];
    return registry.query(commandPrefix, whenSnapshot);
  }, [mode, commandPrefix, registry, whenSnapshot]);

  // --------------------------------------------------------------------------
  // Reference mode: parse the reference
  // --------------------------------------------------------------------------
  const parsedReference = useMemo(() => {
    if (mode !== 'reference') return undefined;
    return parseReference(query);
  }, [mode, query]);

  const referenceText = useMemo(() => {
    if (!parsedReference) return undefined;
    return getLocalizedReferenceParser().format(parsedReference);
  }, [parsedReference]);

  const referenceTarget = useMemo(() => {
    if (!parsedReference) return undefined;
    const bookName = getLocalizedReferenceParser().getBookName(parsedReference.book!);
    if (parsedReference.verse) {
      return `${bookName} ${parsedReference.chapter}:${parsedReference.verse}`;
    }
    return `${bookName} ${parsedReference.chapter}`;
  }, [parsedReference]);

  // --------------------------------------------------------------------------
  // The live input value
  //
  // `query` (and therefore `mode`, `parsedReference`, ...) is only as fresh as
  // the last *committed* render. A fast typist can finish "john 3:16" and press
  // Enter before React has committed the renders for the final keystrokes, and
  // the handler that runs is the one closed over a prefix - "john " or
  // "john 3:", both of which fail the anchored reference regex and so read as
  // `mode === 'search'`. Running a full-text search from that stale branch,
  // with the *complete* reference as payload (performSearch re-reads the
  // store), reproduces the reported "typing john 3:16 fast searches instead
  // of navigating" bug: stale branch, fresh payload, zero results.
  //
  // The DOM input is never stale - it holds every keystroke the moment it is
  // typed - so Enter re-derives everything from it.
  // --------------------------------------------------------------------------
  const resolveLiveQuery = useCallback(
    () => inputRef.current?.value ?? useSearchStore.getState().query, // allow-getstate: event handler - read latest state without re-subscribing
    [],
  );

  // --------------------------------------------------------------------------
  // Search mode: debounced live search
  //
  // A hand-rolled timer rather than `debounce()` from utils because this one
  // has to be *cancellable*: a timer armed while the string was still a search
  // prefix ("john") would otherwise fire 300 ms later and repopulate
  // `liveSuggestions` for a query the user has already turned into a reference.
  // --------------------------------------------------------------------------
  const liveSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelLiveSearch = useCallback(() => {
    if (liveSearchTimerRef.current !== null) {
      clearTimeout(liveSearchTimerRef.current);
      liveSearchTimerRef.current = null;
    }
  }, []);

  // The search bar going away ends any focus-return chain it started.
  useEffect(() => cancelFocusAfterSearch, []);

  useEffect(() => {
    if (mode === 'search' && query.trim().length >= 3) {
      const clean = stripBidiControls(query);
      const stripped = clean.startsWith('?') ? clean.slice(1).trim() : clean.trim();
      if (stripped.length >= 3) {
        liveSearchTimerRef.current = setTimeout(() => {
          liveSearchTimerRef.current = null;
          performLiveSearch(stripped);
        }, LIVE_SEARCH_DEBOUNCE_MS);
      }
    }
    setSelectedIndex(-1);
    // Cleanup on every query/mode change is what makes this a debounce, and is
    // also what disarms a pending fetch the moment the input becomes a reference.
    return cancelLiveSearch;
  }, [query, mode, performLiveSearch, cancelLiveSearch]);

  useEffect(() => {
    setSelectedIndex(-1);
  }, [liveSuggestions, matchedCommands]);

  // --------------------------------------------------------------------------
  // Global keyboard shortcuts (Ctrl+L / Ctrl+K; F6 is region navigation, see services/regionNavigation.ts)
  //
  // Ctrl+L is the desktop app's own shortcut and the one the badge above
  // advertises. Ctrl+K is kept bound as an alias because the web app uses it
  // (see `useAppShared.ts`) and nothing else in this app claims it.
  // --------------------------------------------------------------------------
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (((e.ctrlKey || e.metaKey) && (e.key === 'l' || e.key === 'k'))) {
        e.preventDefault();
        hasUserInteracted.current = true;
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // --------------------------------------------------------------------------
  // Command-registry entry points
  //
  // `searchBarCommands.ts` dispatches these two events and its own doc comment
  // says "TopSearchBar listens for" them - but nothing did, so `app.focusSearchBar`
  // (Ctrl+L) worked only through the raw keydown listener above, and
  // `app.openCommandMode` (Ctrl+Shift+P / F1) did nothing at all. That left the
  // command palette unreachable from the keyboard, which is the one route a
  // keyboard-only or screen-reader user needs most.
  // --------------------------------------------------------------------------
  useEffect(() => {
    const focusInput = () => {
      hasUserInteracted.current = true;
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    const openCommandMode = () => {
      hasUserInteracted.current = true;
      // `/` is the command prefix (see determineMode above); prefilling it is
      // what turns the search bar into the command palette.
      setQuery('/');
      inputRef.current?.focus();
      // Caret after the prefix rather than selecting it, so the next keystroke
      // extends the command instead of replacing the prefix.
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) el.setSelectionRange(el.value.length, el.value.length);
      });
    };
    window.addEventListener('command:app:focusSearchBar', focusInput);
    window.addEventListener('command:app:openCommandMode', openCommandMode);
    return () => {
      window.removeEventListener('command:app:focusSearchBar', focusInput);
      window.removeEventListener('command:app:openCommandMode', openCommandMode);
    };
  }, [setQuery]);

  // --------------------------------------------------------------------------
  // Reference navigation helper
  // --------------------------------------------------------------------------
  // `reference` is passed explicitly by the Enter handler, which re-parses the
  // live input; the dropdown's click path has no race and falls back to the
  // memoized value.
  const reportReferenceProblem = useCallback((problem: ReferenceProblem) => {
    // Isolate the book name (FSI..PDI) so an Arabic name inside an English-order
    // sentence, or the reverse, does not scramble the punctuation (B-109).
    const params: Record<string, unknown> = { ...problem.params };
    if (typeof params.book === 'string') params.book = `\u2068${params.book}\u2069`;
    useSearchStore.setState({ error: t(problem.key, params) });
  }, [t]);

  const handleReferenceNavigation = useCallback(async (reference?: ParsedReference) => {
    const target = reference ?? parsedReference;
    if (!target) return;

    let navigatedVerseId: number | undefined;
    const problem = checkChapterVerse(target.book!, target.chapter!, target.verse);
    if (problem) {
      reportReferenceProblem(problem);
      return;
    }

    const validationError = getLocalizedReferenceParser().validate(target);
    if (validationError) {
      console.error('Reference validation failed:', validationError);
      return;
    }

    // What was typed is in the display numbering (Synodal in a Russian UI);
    // navigation takes KJV ids. This is the one conversion point.
    const span = kjvSpanForNavigation({
      book: target.book!,
      bookName: target.bookName ?? '',
      startChapter: target.chapter,
      startVerse: target.verse,
      endChapter: target.endChapter,
      endVerse: target.endVerse,
      isWholeBook: false,
      isWholeChapter: target.verse === undefined,
      originalText: target.originalText,
    });
    if (!span) {
      // Names nothing navigable (a verse the numbering has no KJV home for).
      const v = getReferenceNumbering();
      reportReferenceProblem({
        key: 'searchBar.reference.noVerse',
        params: {
          book: getLocalizedReferenceParser().getBookName(target.book!),
          chapter: target.chapter!,
          count: displayVerseCount(target.book!, target.chapter!, v),
          verse: target.verse ?? 1,
        },
      });
      return;
    }

    try {
      let verseId = span.startId;

      // The legacy parser reads "John 3-5" as chapter 3 + endVerse 5 (verses 1-5).
      const legacyVerseRange = target.verse === undefined && target.endVerse !== undefined && target.endChapter === undefined;
      if (target.verse === undefined && (span.endId === undefined || legacyVerseRange) && span.startId % 1000 === 1) {
        const ps = useBibleStore.getState().getPanelState(DEFAULT_PANEL_ID); // allow-getstate: event handler - read latest state without re-subscribing
        const kjvChapter = Math.floor(span.startId / 1000) % 1000;
        const historyMatch = ps.navigationHistory.find(
          h => h.bookNumber === target.book && h.chapter === kjvChapter,
        );
        if (historyMatch) verseId = Math.floor(span.startId / 1000) * 1000 + (historyMatch.verseId % 1000);
      }

      // A typed range selects the whole span, exactly as clicking the first
      // verse and shift-clicking the last does ("John 3:16-17", and the
      // cross-chapter "John 3:16-4:2"). A typed whole chapter has no end.
      const endVerseId = span.endId !== undefined && (target.verse !== undefined || legacyVerseRange) ? span.endId : undefined;

      navigatedVerseId = verseId;
      if (isOutsideStudy()) await showStudy();
      await navigateToVerse(verseId, endVerseId);
      // Typing a reference is the reader choosing a verse, exactly as a click
      // is. Without this the Bible pane moved on its own and the study panes
      // stayed on the previous verse, so the reference looked like it had not
      // really been selected until the user clicked the verse already showing.
      syncPanesWithVerse(verseId);
    } catch (err) {
      console.error('Error navigating to reference:', err, target);
    }

    // Jumping to a typed reference ends the active tab's search; the empty-pane
    // invariant (searchPanelInvariant.ts) then closes that tab, and only that
    // one - other search tabs keep their results (task 0210).
    clearSearch();
    setIsFocused(false);
    inputRef.current?.blur();
    focusAfterSearch('bible', navigatedVerseId);
  }, [parsedReference, navigateToVerse, clearSearch]);

  // --------------------------------------------------------------------------
  // Command execution helper
  // --------------------------------------------------------------------------
  const handleExecuteCommand = useCallback(async (commandId: string) => {
    try {
      await registry.execute(commandId);
    } catch (err) {
      console.error('Error executing command:', err);
    }
    // These two commands exist to put the caret in the box: ending the command by clearing and
    // blurring it undid them and left focus on <body> (B-072).
    if (commandId === 'app.focusSearchBar' || commandId === 'app.openCommandMode') {
      if (commandId === 'app.focusSearchBar') clearSearch();
      return;
    }
    clearSearch();
    setIsFocused(false);
    inputRef.current?.blur();
    focusAfterSearch('back');
  }, [registry, clearSearch]);

  // --------------------------------------------------------------------------
  // Search submission (search mode)
  // --------------------------------------------------------------------------
  // `rawQuery` defaults to the memoized store query for non-Enter callers; the
  // Enter handler passes the live input value. The stripped text is handed to
  // `performSearch` explicitly rather than letting it re-read the store, so
  // the text that was classified is the text that is searched - re-reading
  // the store would classify a `?`-prefixed query stripped but search it with
  // the `?` still on.
  // `newTab` (Ctrl+Enter, Cmd+Enter on macOS) opens the results in a new search
  // tab; plain Enter replaces the active tab's search (task 0210).
  const handleSearch = useCallback(async (rawQuery?: string, newTab = false) => {
    const source = stripBidiControls(rawQuery ?? query);
    const stripped = source.startsWith('?') ? source.slice(1).trim() : source.trim();
    if (!stripped) return;

    if (isOutsideStudy()) await showStudy();
    if (newTab) await performSearch(stripped, { newTab: true });
    else await performSearch(stripped);
    setIsFocused(false);
    inputRef.current?.blur();
    focusAfterSearch('results');
  }, [query, performSearch]);

  // --------------------------------------------------------------------------
  // Suggestion selection (search mode)
  // --------------------------------------------------------------------------
  const handleSelectSuggestion = useCallback(async (result: SearchResult) => {
    try {
      if (isOutsideStudy()) await showStudy();
      await navigateToVerse(result.verseId);
      syncPanesWithVerse(result.verseId);
      clearSearch();
      setIsFocused(false);
      inputRef.current?.blur();
      focusAfterSearch('bible', result.verseId);
    } catch (err) {
      console.error('Error navigating to suggestion:', err, result);
    }
  }, [navigateToVerse, clearSearch]);

  // --------------------------------------------------------------------------
  // Tab auto-complete for command mode
  // --------------------------------------------------------------------------
  const handleTabAutocomplete = useCallback(() => {
    if (mode !== 'command' || matchedCommands.length === 0) return;

    // Find longest common prefix among matched command titles
    const titles = matchedCommands.map(c => c.title.toLowerCase());
    let lcp = titles[0];
    for (let i = 1; i < titles.length; i++) {
      while (!titles[i].startsWith(lcp)) {
        lcp = lcp.slice(0, -1);
        if (lcp === '') break;
      }
    }

    if (lcp.length > commandPrefix.length) {
      setQuery('/' + lcp);
    } else if (matchedCommands.length === 1) {
      // Single match: fill in the full title
      setQuery('/' + matchedCommands[0].title);
    }
  }, [mode, matchedCommands, commandPrefix, setQuery]);

  // --------------------------------------------------------------------------
  // Determine what's visible in the dropdown
  // --------------------------------------------------------------------------
  const showingSearchSuggestions = popupsShown && mode === 'search' && query.trim().length >= 3 && liveSuggestions.length > 0;
  const showingDropdown = popupsShown && (mode === 'command' || mode === 'reference');

  // Effective item count for arrow-key navigation
  const itemCount = useMemo(() => {
    if (mode === 'command') return matchedCommands.length;
    // The reference hint only renders for text that parses; "Zzz 99" is
    // classified as a reference attempt but has no option to offer.
    if (mode === 'reference') return referenceText && referenceTarget ? 1 : 0;
    if (showingSearchSuggestions) return liveSuggestions.length;
    return 0;
  }, [mode, matchedCommands.length, showingSearchSuggestions, liveSuggestions.length, referenceText, referenceTarget]);

  // The listbox is in the DOM only when the dropdown is up and no error panel
  // replaced it (see the render below); combobox state must match that.
  const listboxVisible = !error && itemCount > 0 && (
    (showingDropdown && (mode !== 'command' || matchedCommands.length > 0)) || showingSearchSuggestions
  );

  // --------------------------------------------------------------------------
  // Keyboard handler
  // --------------------------------------------------------------------------
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // Re-derive from the live input, not from the memoized `mode`/`query` of
      // the last committed render - see `resolveLiveQuery`.
      const liveQuery = resolveLiveQuery();
      const liveMode = determineMode(liveQuery);
      if (liveMode === 'command') {
        const target = selectedIndex >= 0 && selectedIndex < matchedCommands.length
          ? matchedCommands[selectedIndex]
          : matchedCommands[0];
        if (target) {
          handleExecuteCommand(target.id);
        } else {
          // Nothing to run ("/" with no extensions installed, or a prefix nothing matches):
          // say so rather than leaving Enter silent.
          useSearchStore.setState({ error: t('searchBar.commandMode.empty') });
        }
      } else if (liveMode === 'reference') {
        // A suggestion fetch may have been armed while the string was still a
        // search prefix ("john"); it must not land after we navigate away.
        cancelLiveSearch();
        // Parsed from the live text too - falling back to the memoized
        // `parsedReference` here could navigate to a *previous* reference.
        const liveReference = parseReference(liveQuery);
        if (liveReference) handleReferenceNavigation(liveReference);
        else {
          const problem = describeReferenceProblem(liveQuery);
          if (problem) reportReferenceProblem(problem);
          else {
            // Looks like "<name> <number>" but names no book ("Zzz 99"): say so
            // instead of silently doing nothing.
            useSearchStore.setState({
              error: t('liveSearchSuggestions.noResults', { query: liveQuery.trim() }),
            });
          }
        }
      } else if (showingSearchSuggestions && selectedIndex >= 0 && selectedIndex < liveSuggestions.length) {
        handleSelectSuggestion(liveSuggestions[selectedIndex]);
      } else {
        const problem = describeReferenceProblem(liveQuery);
        if (problem) {
          cancelLiveSearch();
          reportReferenceProblem(problem);
        } else {
          handleSearch(liveQuery, e.ctrlKey || e.metaKey);
        }
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      // With search tabs, Esc over a draft gives the box back the active
      // tab's query instead of closing that tab; Esc again (box matching the
      // tab) ends its search as before (task 0210).
      if (
        resultsForQuery.trim() &&
        normalizeSearchQuery(resolveLiveQuery()) !== normalizeSearchQuery(resultsForQuery)
      ) {
        setQuery(resultsForQuery);
      } else {
        clearSearch();
      }
      inputRef.current?.blur();
      // B-047: blur alone drops focus to <body>. Give it back to where it was
      // (or, failing that, the selected tab) so keyboard users keep their place.
      const back = returnFocusRef.current;
      const target =
        back && back.isConnected
          ? back
          : document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      target?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (itemCount > 0) {
        setSelectedIndex(prev => (prev < itemCount - 1 ? prev + 1 : prev));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (itemCount > 0) {
        setSelectedIndex(prev => (prev > 0 ? prev - 1 : -1));
      }
    } else if (e.key === 'Tab' && mode === 'command') {
      e.preventDefault();
      handleTabAutocomplete();
    }
  }, [
    mode, selectedIndex, matchedCommands, liveSuggestions, itemCount,
    showingSearchSuggestions, handleExecuteCommand, handleReferenceNavigation,
    handleSelectSuggestion, handleSearch, handleTabAutocomplete, clearSearch, setQuery, resultsForQuery,
    resolveLiveQuery, cancelLiveSearch, reportReferenceProblem, t,
  ]);

  // --------------------------------------------------------------------------
  // Input / focus handlers
  // --------------------------------------------------------------------------
  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(e.target.value);
    if (error) clearError();
  }, [setQuery, error, clearError]);

  const returnFocusRef = useRef<HTMLElement | null>(null);

  const handleFocus = useCallback((e: React.FocusEvent<HTMLInputElement>) => {
    // B-047: remember where focus came from so Escape can hand it back.
    const from = e.relatedTarget;
    if (from instanceof HTMLElement && !e.currentTarget.contains(from)) {
      returnFocusRef.current = from;
    }
    if (hasUserInteracted.current) {
      setIsFocused(true);
    }
  }, []);

  // The timer is cleared on unmount so a blur just before the bar goes away
  // never updates an unmounted component.
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (blurTimerRef.current !== null) clearTimeout(blurTimerRef.current);
  }, []);
  const handleBlur = useCallback(() => {
    if (blurTimerRef.current !== null) clearTimeout(blurTimerRef.current);
    blurTimerRef.current = setTimeout(() => {
      blurTimerRef.current = null;
      setIsFocused(false);
    }, 200);
  }, []);

  // --------------------------------------------------------------------------
  // Mode-specific icon
  // --------------------------------------------------------------------------
  const modeIcon = useMemo(() => {
    if (mode === 'reference') {
      return (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
        </svg>
      );
    }
    if (mode === 'command') {
      return (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      );
    }
    // search / empty: the icon is also the Search / Ideas selector
    return <SearchTypeSelector onChosen={() => inputRef.current?.focus()} onOpenChange={setTypeMenuOpen} />;
  }, [mode]);

  // --------------------------------------------------------------------------
  // Mode CSS class for tinting
  // --------------------------------------------------------------------------
  const modeClass = `mode-${mode}`;

  // Accent ring color per mode
  const ringClass = useMemo(() => {
    if (!isFocused) return '';
    if (mode === 'reference') return 'border-accent ring-2 ring-accent/30';
    if (mode === 'command') return 'border-indigo-500 ring-2 ring-indigo-200';
    return 'border-accent ring-2 ring-accent/30';
  }, [isFocused, mode]);

  // --------------------------------------------------------------------------
  // Effective search query (strip ? prefix for display purposes)
  // --------------------------------------------------------------------------
  const effectiveSearchQuery = useMemo(() => {
    const clean = stripBidiControls(query);
    if (mode === 'search' && clean.startsWith('?')) return clean.slice(1).trim();
    return clean.trim();
  }, [mode, query]);

  // --------------------------------------------------------------------------
  // Result count badge
  //
  // The badge is a confirmation of the search that just ran, so it may only be
  // on screen while that search is still the one the user is looking at.
  // Deriving it from `searchResults.length` alone would outlive all three of
  // the things that end a search: closing the results pane (by its own X or
  // by its dockview tab), and editing the text in the box. It would also
  // report keyword hits while the pane was showing semantic ones.
  //
  // Counting what the pane counts - `semanticResults` in semantic mode - is
  // what keeps the two numbers from contradicting each other.
  // --------------------------------------------------------------------------
  // Keyword mode counts exact matches only; approximate (fuzzy) hits are shown
  // apart in the pane and not counted (B-017). If every hit is approximate the
  // badge falls back to the total so it does not vanish with results on screen.
  const exactKeywordCount = searchResults.filter(r => r.type !== 'fuzzy').length;
  const badgeCount = isSemanticMode
    ? semanticResults.length
    : (exactKeywordCount > 0 ? exactKeywordCount : searchResults.length);

  const showResultCountBadge =
    isResultsVisible &&
    !isSearching &&
    badgeCount > 0 &&
    normalizeSearchQuery(query) === normalizeSearchQuery(resultsForQuery);

  // --------------------------------------------------------------------------
  // Render
  // --------------------------------------------------------------------------
  return (
    <div className={`flex-1 min-w-[14rem] max-w-2xl relative ${modeClass}`}>
      {/* Search Input Container */}
      <div className="relative">
        {/* Mode Icon. The wrapper is transformed, so it is its own stacking
            context: anything rendered inside it can never rise above the
            later z-50 popups below the box. That is why the Search / Ideas
            menu is portalled to <body> (see SearchTypeSelector). */}
        <div className="absolute start-3 top-1/2 transform -translate-y-1/2 text-text-muted z-50">
          {modeIcon}
        </div>

        {/*
          Input Field.

          Deliberately NOT `disabled` while searching: a disabled input is
          blurred by the browser and swallows every keystroke, so a search the
          user did not mean to start (see the stale-mode race above) also cost
          them their place and the characters they typed next. The spinner and
          the tinted background still say "busy"; `aria-busy` says it to
          assistive tech.
        */}
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onMouseDown={() => {
            hasUserInteracted.current = true;
          }}
          placeholder={t('searchBar.unifiedPlaceholder')}
          data-testid="search-input"
          className={`w-full ${ideasSelectable ? 'ps-14' : 'ps-10'} ${showResultCountBadge ? 'pe-36' : 'pe-28'} py-2 text-sm border rounded-lg transition-colors ${
            ringClass || (error ? 'border-danger' : 'border-border')
          } ${isSearching ? 'bg-surface-secondary' : 'bg-surface'}`}
          aria-busy={isSearching}
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={listboxVisible}
          aria-controls={listboxVisible ? 'search-listbox' : undefined}
          aria-activedescendant={listboxVisible && selectedIndex >= 0 && selectedIndex < itemCount ? `search-option-${selectedIndex}` : undefined}
        />

        {/* Right Side Icons */}
        <div className="absolute end-2 top-1/2 transform -translate-y-1/2 flex items-center gap-2">
          {/* Loading Spinner */}
          {isSearching && (
            <div className="animate-spin h-4 w-4 border-2 border-accent border-t-transparent rounded-full" />
          )}

          {/* Result Count Badge */}
          {showResultCountBadge && (
            <div
              className="bg-accent text-text-on-accent text-xs font-semibold px-2 py-1 rounded"
              data-testid="search-result-count-badge"
              role="status"
              aria-label={t('searchBar.resultCountLabel', { count: badgeCount })}
            >
              {badgeCount}
            </div>
          )}

          {/* Clear Button */}
          {query && !isSearching && (
            <button
              onClick={(e) => {
                e.preventDefault();
                clearSearch();
                const input = inputRef.current;
                input?.focus();
                // The button unmounts with the text. If anything (the focus
                // rescue, a re-render) moves focus off the box in the meantime,
                // put it back - "Clear" should leave the caret where typing
                // continues, never on an unrelated header button.
                requestAnimationFrame(() => {
                  if (input && input.isConnected && document.activeElement !== input) input.focus();
                });
              }}
              className="p-1 hover:bg-background-active rounded transition-colors"
              title={t('searchBar.clearTitle')}
              aria-label={t('searchBar.clearTitle')}
            >
              <svg className="w-4 h-4 text-text-secondary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}

          {/* The shortcut, shown where the shortcut takes you. Only while the
              box is idle and unfocused: once the user is typing it is noise,
              and it would sit where the clear button appears. */}
          {!query && !isFocused && !isSearching && (
            <kbd
              dir="ltr"
              aria-hidden="true"
              className="hidden sm:inline-block px-1.5 py-0.5 bg-surface border border-border rounded text-xs font-mono text-text-secondary select-none"
              data-testid="search-shortcut-hint"
            >
              {FOCUS_SHORTCUT_LABEL}
            </kbd>
          )}

          {/* Advanced Search Button */}
          <button
            onClick={openAdvancedDialog}
            className="p-1.5 hover:bg-background-active rounded transition-colors"
            title={t('searchBar.advancedTitle')}
            aria-label={t('searchBar.advancedTitle')}
            data-testid="search-options-button"
            disabled={isSearching}
          >
            <svg className="w-4 h-4 text-text-secondary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </button>
        </div>
      </div>

      {/* Error Message */}
      {/* These three drop-out panels - error, "type at least 3", and the
          shortcut hint - used `bg-accent-light` / `bg-danger-soft`, which are
          the accent and danger colours at 12% and 22% alpha (see
          tailwind.config.cjs). Absolutely positioned over the panes below,
          that let the Bible text read straight through them. They now use the
          same opaque `bg-surface-elevated` + `shadow-lg` + `z-50` as the
          dropdown and the live-search suggestions, which drop from this very
          input and never had the problem. */}
      {error && (
        <div role="alert" className="absolute top-full mt-1 w-full bg-surface-elevated border border-danger-border text-danger-text shadow-lg z-50 px-3 py-2 rounded text-sm">
          {error}
        </div>
      )}

      {/* Dropdowns - only when focused and no error */}
      {!error && popupsShown && (
        <>
          {/* Command / Reference dropdown */}
          {showingDropdown && (
            <TopSearchBarDropdown
              mode={mode}
              commands={matchedCommands}
              referenceText={referenceText}
              referenceTarget={referenceTarget}
              selectedIndex={selectedIndex}
              onSelectCommand={handleExecuteCommand}
              onSelectReference={handleReferenceNavigation}
            />
          )}

          {/* Live Search Suggestions (search mode, 3+ chars) */}
          {mode === 'search' && effectiveSearchQuery.length >= 3 && (
            <LiveSearchSuggestions
              suggestions={liveSuggestions}
              isLoading={isLiveSearching}
              query={liveSearchQuery}
              selectedIndex={selectedIndex}
              onSelectSuggestion={handleSelectSuggestion}
            />
          )}

          {/* Helper message when 1-2 characters typed (search mode) */}
          {mode === 'search' && effectiveSearchQuery.length > 0 && effectiveSearchQuery.length < 3 && (
            <div className="absolute top-full mt-1 w-full bg-surface-elevated border border-border shadow-lg z-50 px-3 py-2 rounded text-xs text-accent-strong">
              {t('searchBar.typeAtLeast3')}
            </div>
          )}

          {/* Keyboard Shortcuts Hint (empty mode) */}
          {mode === 'empty' && (
            <div className="absolute top-full mt-1 w-full bg-surface-elevated border border-border shadow-lg z-50 px-3 py-2 rounded text-xs text-accent-strong">
              <div className="flex items-center gap-4">
                <span>
                  {tElements(t, 'searchBar.hintSearch', {
                    key: <kbd dir="ltr" className="px-1.5 py-0.5 bg-surface border border-accent-soft rounded text-xs font-mono">{t('searchBar.enterKey')}</kbd>,
                  })}
                </span>
                <span>
                  {tElements(t, 'searchBar.hintNewTab', {
                    key: <kbd dir="ltr" className="px-1.5 py-0.5 bg-surface border border-accent-soft rounded text-xs font-mono">{t(currentOs() === 'mac' ? 'searchBar.newTabKeyMac' : 'searchBar.newTabKey')}</kbd>,
                  })}
                </span>
                <span>
                  {tElements(t, 'searchBar.hintCommands', {
                    key: <kbd dir="ltr" className="px-1.5 py-0.5 bg-surface border border-accent-soft rounded text-xs font-mono">/</kbd>,
                  })}
                </span>
                <span>
                  {tElements(t, 'searchBar.hintClear', {
                    key: <kbd dir="ltr" className="px-1.5 py-0.5 bg-surface border border-accent-soft rounded text-xs font-mono">{t('searchBar.escKey')}</kbd>,
                  })}
                </span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
});

export default TopSearchBar;

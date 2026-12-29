import { isOutsideStudy, showStudy } from '../apps/appHost';
import { announceKey } from '../services/announcer';
import { useEffect } from 'react';
import { useNotesStore } from '../stores/useNotesStore';
import { hasTextSelection, copyToClipboard } from '../services/verseCopyService';
import { MarkupType, UserTextMarkup } from '@bible/core';
import { WordSelection, BibleTabInfo, CopyOptionsDialogState } from '../components/BiblePaneContext';
import { IPCHighlightRepository } from '../services/highlightsAPI';
import { useHighlightStore } from '../stores/useHighlightStore';
import { extractWordsWithFormatting } from '@bible/core/browser';
import { useFindStore, FindMatch } from '../stores/useFindStore';
import { computeSelectedRange } from '../stores/bible/internals/verseRange';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useBookmarkStore } from '../stores/useBookmarkStore';
import { getBookmarkRange } from '../services/verseCopyService';

/**
 * Is this node inside a Bible pane's text? Walks up looking for the markers
 * every rendered verse row and pane body carries.
 */
function isInsideBibleText(node: Node | null): boolean {
  let current: Node | null = node;
  while (current && current !== document.body) {
    if (current instanceof Element) {
      if (
        current.classList?.contains('bible-text') ||
        current.classList?.contains('pane-content-bible') ||
        current.hasAttribute('data-verse-id')
      ) {
        return true;
      }
    }
    current = current.parentNode;
  }
  return false;
}

/**
 * Is focus somewhere the user types? A note editor, the search box or any
 * other field owns its own Ctrl+C, and must never have it stolen to open the
 * Bible pane's copy dialog.
 */
function isEditableTarget(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  const tag = element.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

interface UseBibleKeyboardParams {
  panelId: string;
  currentBook: number;
  currentChapter: number;
  currentVerses: any[];
  selectedVerseId: number | null;
  /** Far end of a shift-click passage selection, or null. */
  selectionEndVerseId: number | null;
  activeTab: BibleTabInfo | undefined;
  canGoBack: () => boolean;
  goBackWithScroll: () => void;
  canGoForward?: () => boolean;
  goForwardWithScroll?: () => void;
  handlePreviousChapter: () => void;
  handleNextChapter: () => void;
  setCopyOptionsDialog: React.Dispatch<React.SetStateAction<CopyOptionsDialogState | null>>;
  buildSelectionFromDOM: () => (WordSelection & { hasExistingMarkup: boolean }) | null;
  dismissFloatingToolbar: () => void;
  highlightRepository: IPCHighlightRepository;
  loadChapter: (book: number, chapter: number) => void;
  /** Opens the book/chapter/verse picker of this pane (Ctrl+G). */
  setShowBookPicker?: (open: boolean) => void;
  /** Ctrl+Shift+X: remove the marks under the selected words, or on the selected verse(s). */
  clearSelectionMarks?: (selectedVerseId: number | null, selectionEndVerseId?: number | null) => Promise<void>;
}

/**
 * Handles all keyboard shortcuts for the Bible pane:
 * - Ctrl+C: copy selected text / open copy dialog
 * - Alt+Left: navigation history (back)
 * - Alt+Up/Down: chapter navigation
 * - Ctrl+G: open the go-to-passage picker of the pane the reader was last in
 * - Ctrl+D: bookmark the selected verse (or remove its bookmark)
 * - Ctrl+Shift+N: add note on selected verse
 * - Ctrl+Shift+H: apply highlight with last-used color
 * - Ctrl+Shift+X: remove highlights and underlines from the selection
 * - Ctrl+U: apply underline
 */
export function useBibleKeyboard({
  panelId,
  currentBook,
  currentChapter,
  currentVerses,
  selectedVerseId,
  selectionEndVerseId,
  activeTab,
  canGoBack,
  goBackWithScroll,
  canGoForward,
  goForwardWithScroll,
  handlePreviousChapter,
  handleNextChapter,
  setCopyOptionsDialog,
  buildSelectionFromDOM,
  dismissFloatingToolbar,
  highlightRepository,
  loadChapter: _loadChapter,
  setShowBookPicker,
  clearSelectionMarks,
}: UseBibleKeyboardParams) {
  const { createHighlight } = useHighlightStore();
  const { lastUsedColor } = useHighlightStore();

  // Ctrl+C handler
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // This pane stays mounted behind Memory, Plans and the other apps; it must not answer their keys.
      if (isOutsideStudy()) return;
      if (!((e.ctrlKey || e.metaKey) && e.key === 'c')) return;
      // Another widget already answered this Ctrl+C (a search result row copies itself).
      if (e.defaultPrevented) return;

      // Where is the caret? A DOM text selection inside the Bible pane means
      // the reader wants those words; one outside it means they are copying
      // something else entirely and this pane must keep its hands off.
      const selection = window.getSelection();
      const caretIsInBiblePane = selection !== null
        && selection.rangeCount > 0
        && isInsideBibleText(selection.getRangeAt(0).commonAncestorContainer);

      if (caretIsInBiblePane && hasTextSelection()) {
        e.preventDefault();
        e.stopPropagation();
        const selectedText = selection?.toString() || '';
        const normalized = selectedText
          .replace(/\s+/g, ' ')
          .replace(/\u00B6/g, '')
          .trim();
        copyToClipboard(normalized);
        return;
      }

      // No Bible-pane caret. The pane can still own this Ctrl+C - a verse
      // selection is a selection even when the DOM holds no caret - but only
      // once we are sure the keystroke was not meant for something else.
      //
      // This is the gap the reader can hit: Ctrl+L, "John 3:16", Enter leaves
      // the caret in the search box (which then blurs, planting no caret in
      // the pane), and shift+click deliberately preventDefaults its mousedown
      // so it leaves no DOM selection either. A gate that asks only where the
      // caret is would show verses 16-17 as selected with Ctrl+C doing
      // nothing - clicking a verse first would "fix" it purely by planting
      // one.
      if (isEditableTarget(document.activeElement)) return;

      // A text selection somewhere else on screen is that widget's to copy.
      if (!caretIsInBiblePane && hasTextSelection()) return;

      // With several Bible panes open, only the one the reader was last in
      // should answer - every pane installs this same window listener. Matches
      // how `navigateToVerseInPrimary` picks its target pane.
      const lastActiveBibleId = useLayoutStore.getState().lastActiveBiblePanelId; // allow-getstate: event handler - reads latest focus tracking, not a render
      if (lastActiveBibleId && lastActiveBibleId !== panelId) return;

      if (selectedVerseId) {
        e.preventDefault();
        e.stopPropagation();
        // Shift-click can have widened the selection past the anchor, and the
        // copy dialog takes an array - so hand it the whole passage. With no
        // extension the range is the anchor alone and this is the single-verse
        // copy it always was.
        const range = computeSelectedRange(selectedVerseId, selectionEndVerseId);
        const verses = range
          ? currentVerses.filter(v => v.verse_id >= range.start && v.verse_id <= range.end)
          : [];
        if (verses.length > 0) {
          setCopyOptionsDialog({ visible: true, verses });
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentVerses, selectedVerseId, selectionEndVerseId, setCopyOptionsDialog, panelId]);

  // Ctrl+P: print the selected verse or passage, when this Bible pane has focus. Listens in the capture
  // phase and stops the event there, so the notes editor's own window-level Ctrl+P (print the note)
  // never also fires. With focus anywhere else, or no verse selected, the key is left alone.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // This pane stays mounted behind Memory, Plans and the other apps; it must not answer their keys.
      if (isOutsideStudy()) return;
      if (!((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p')) return;
      if (isEditableTarget(document.activeElement)) return;
      if (useLayoutStore.getState().activePanelId !== panelId) return; // allow-getstate: event handler - reads latest focus tracking, not a render
      if (!selectedVerseId) return;
      const range = computeSelectedRange(selectedVerseId, selectionEndVerseId);
      const verses = range
        ? currentVerses.filter(v => v.verse_id >= range.start && v.verse_id <= range.end)
        : [];
      if (verses.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      setCopyOptionsDialog({ visible: true, verses, print: true });
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [currentVerses, selectedVerseId, selectionEndVerseId, setCopyOptionsDialog, panelId]);

  // Alt+Left / Alt+Right: the toolbar's Back and Forward buttons.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // This pane stays mounted behind Memory, Plans and the other apps; it must not answer their keys.
      if (isOutsideStudy()) return;
      if (e.altKey && e.key === 'ArrowLeft' && canGoBack()) {
        e.preventDefault();
        goBackWithScroll();
      } else if (e.altKey && e.key === 'ArrowRight' && canGoForward?.() && goForwardWithScroll) {
        e.preventDefault();
        goForwardWithScroll();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canGoBack, goBackWithScroll, canGoForward, goForwardWithScroll]);

  // Alt+Up/Down for chapter navigation, Ctrl+G, Ctrl+Shift+N
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // This pane stays mounted behind Memory, Plans and the other apps; it must not answer their keys.
      if (isOutsideStudy() && !((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'g')) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowUp') {
        e.preventDefault();
        handlePreviousChapter();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowDown') {
        e.preventDefault();
        handleNextChapter();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (setShowBookPicker) {
          // Every pane installs this window listener; only the one the reader was last in answers.
          const lastActive = useLayoutStore.getState().lastActiveBiblePanelId; // allow-getstate: event handler - reads latest focus tracking, not a render
          if (lastActive && lastActive !== panelId) return;
          // Study stays mounted behind other apps: show it, or the picker opens unseen.
          if (isOutsideStudy()) void showStudy().then(() => setShowBookPicker(true));
          else setShowBookPicker(true);
          return;
        }
        const searchInput = document.querySelector<HTMLInputElement>('[data-testid="search-input"]');
        if (searchInput) {
          searchInput.focus();
          searchInput.select();
        }
        return;
      }
      // Ctrl+D: the fast path. Adds the selection without asking for a name
      // - naming happens in the manager, so the shortcut never blocks. A
      // second press on a bookmarked verse removes it, which is what the
      // toolbar menu's Remove Bookmark does too.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'd') {
        if (isEditableTarget(document.activeElement)) return;
        e.preventDefault();
        if (selectedVerseId) {
          const range = getBookmarkRange(selectedVerseId, selectionEndVerseId);
          useBookmarkStore
            .getState()
            .toggleVerseBookmark(range?.start ?? selectedVerseId, range?.end, activeTab?.moduleId)
            .catch(error => {
              console.error('[BiblePane] Failed to toggle bookmark via shortcut:', error);
            });
        }
        return;
      }

      // Ctrl+Shift+X: clear the marks on the selected words, or on the selected verse(s).
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'x') {
        if (isEditableTarget(document.activeElement)) return;
        const lastActive = useLayoutStore.getState().lastActiveBiblePanelId; // allow-getstate: event handler - reads latest focus tracking, not a render
        // Destructive: only the pane the reader was last in may act (null = unknown = nobody).
        if (lastActive !== panelId) return;
        e.preventDefault();
        void clearSelectionMarks?.(selectedVerseId, selectionEndVerseId);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        if (selectedVerseId) {
          const notesStore = useNotesStore.getState();
          notesStore.createNote({
            title: `Note on verse ${selectedVerseId}`,
            content: '',
            contentFormat: 'html',
            noteType: 'verse_note',
            visibility: 'private',
            tags: [],
            verseIdStart: selectedVerseId,
            verseIdEnd: selectedVerseId,
          }).catch(error => {
            console.error('[BiblePane] Failed to create note via shortcut:', error);
          });
        }
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    currentBook,
    currentChapter,
    selectedVerseId,
    selectionEndVerseId,
    activeTab,
    handlePreviousChapter,
    handleNextChapter,
    setShowBookPicker,
    clearSelectionMarks,
    panelId,
  ]);

  // Ctrl+Shift+H: highlight, Ctrl+U: underline
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // This pane stays mounted behind Memory, Plans and the other apps; it must not answer their keys.
      if (isOutsideStudy()) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        e.stopPropagation();

        // Word selection first; otherwise a selected verse (or shift-click
        // passage) is highlighted whole, exactly as the verse context menu's
        // Highlight does when no words are selected. That fallback is gated
        // like Ctrl+C: never from a text field, and only the pane the reader
        // was last in answers (every pane installs this window listener).
        const lastActiveBibleId = useLayoutStore.getState().lastActiveBiblePanelId; // allow-getstate: event handler - reads latest focus tracking, not a render
        const verseFallbackAllowed =
          !isEditableTarget(document.activeElement) &&
          !(lastActiveBibleId && lastActiveBibleId !== panelId);
        const selectionData: Pick<WordSelection, 'startVerseId' | 'startWordIndex' | 'endVerseId' | 'endWordIndex'> | null =
          buildSelectionFromDOM() ??
          (selectedVerseId && verseFallbackAllowed
            ? {
                startVerseId: selectedVerseId,
                startWordIndex: 0,
                endVerseId:
                  selectionEndVerseId !== null && selectionEndVerseId !== selectedVerseId
                    ? selectionEndVerseId
                    : undefined,
                endWordIndex: undefined,
              }
            : null);
        if (!selectionData || !activeTab?.moduleId) return;

        const { startVerseId, startWordIndex, endVerseId, endWordIndex } = selectionData;
        const markup = new UserTextMarkup({
          moduleId: activeTab.moduleId,
          verseIdStart: startVerseId,
          verseIdEnd: endVerseId,
          textStart: startWordIndex,
          textEnd: endWordIndex,
          color: lastUsedColor,
          metadata: { markupType: 'highlight' as MarkupType, version: 1 }
        });

        createHighlight(markup as any, highlightRepository)
          .then(() => {
            announceKey('a11y.announce.highlightApplied');
            window.getSelection()?.removeAllRanges();
            dismissFloatingToolbar();
          })
          .catch(error => console.error('[BiblePane] Failed to apply highlight via shortcut:', error));
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'u') {
        e.preventDefault();
        e.stopPropagation();

        const selectionData = buildSelectionFromDOM();
        if (!selectionData || !activeTab?.moduleId) return;

        const { startVerseId, startWordIndex, endVerseId, endWordIndex } = selectionData;
        const underlineColor = useHighlightStore.getState().lastUnderlineColor; // allow-getstate: event handler
        const markup = new UserTextMarkup({
          moduleId: activeTab.moduleId,
          verseIdStart: startVerseId,
          verseIdEnd: endVerseId,
          textStart: startWordIndex,
          textEnd: endWordIndex,
          color: underlineColor,
          metadata: {
            markupType: 'underline' as MarkupType,
            underlineStyle: 'solid',
            underlineColor: underlineColor,
            version: 1
          }
        });

        createHighlight(markup as any, highlightRepository)
          .then(() => {
            announceKey('a11y.announce.underlineApplied');
            window.getSelection()?.removeAllRanges();
            dismissFloatingToolbar();
          })
          .catch(error => console.error('[BiblePane] Failed to apply underline via shortcut:', error));
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, lastUsedColor, createHighlight, highlightRepository, buildSelectionFromDOM, dismissFloatingToolbar, selectedVerseId, selectionEndVerseId, panelId]);
}

/**
 * Manages find-in-page (Ctrl+F) match highlighting and navigation.
 * Separated from the main keyboard hook because it has its own state lifecycle.
 */
export function useBibleFind(
  bibleTextRef: React.RefObject<HTMLDivElement | null>,
  currentVerses: any[],
) {
  const {
    isVisible: isFindVisible,
    query: findQuery,
    matches: findMatches,
    currentMatchIndex,
    isCaseSensitive,
    setMatches: setFindMatches
  } = useFindStore();

  const prevMatchesLengthRef = { current: 0 };

  // Find matches when query or verses change
  useEffect(() => {
    if (!isFindVisible || !findQuery || findQuery.length === 0) {
      if (prevMatchesLengthRef.current > 0) {
        setFindMatches([]);
        prevMatchesLengthRef.current = 0;
      }
      return;
    }

    const newMatches: FindMatch[] = [];
    const searchQuery = isCaseSensitive ? findQuery : findQuery.toLowerCase();

    for (const verse of currentVerses) {
      // Task 0036 (P0.1a, amendment A1): match against the SAME source the
      // renderer tokenizes (`text_html || text`), not plain `text`. Matching
      // plaintext while the renderer walks HTML meant a markup-adjacent word
      // could land at a different index than the one `renderVerseWords`
      // paints - harmless before, but decorations arriving now re-render a
      // verse and rebuild its find classes from this same index, so the two
      // tokenizations must agree.
      const verseText = verse.text_html || verse.text || '';
      const wordsInfo = extractWordsWithFormatting(verseText);

      wordsInfo.forEach((wordInfo, wordIndex) => {
        const wordToSearch = isCaseSensitive ? wordInfo.text : wordInfo.text.toLowerCase();
        if (wordToSearch.includes(searchQuery)) {
          newMatches.push({ verseId: verse.verse_id, wordIndex });
        }
      });
    }

    setFindMatches(newMatches);
    prevMatchesLengthRef.current = newMatches.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findQuery, currentVerses, isFindVisible, isCaseSensitive]);

  // Scroll to the current match. The `find-match`/`find-match-current`
  // classes themselves are no longer applied imperatively here (task 0036,
  // P0.1a, amendment A1) - `renderVerseWords`/`wordRenderAttrs` now render
  // them directly from `useFindStore`, the same as any other word paint.
  // That is what makes them survive a verse re-render: an imperative
  // classList add here was wiped out every time a decoration arrived (or a
  // highlight was edited) and the verse's HTML was regenerated: this needed
  // fixing regardless of decorations, since highlight edits already caused
  // it. Only the one side effect that can't be expressed as render output -
  // scrolling - stays imperative.
  useEffect(() => {
    if (!bibleTextRef.current) return;
    if (!isFindVisible || findMatches.length === 0) return;
    const current = bibleTextRef.current.querySelector('.find-match-current');
    current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [findMatches, currentMatchIndex, isFindVisible, bibleTextRef]);
}

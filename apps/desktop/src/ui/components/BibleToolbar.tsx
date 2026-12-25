import { Bdi } from '@bible/ui';
import React from 'react';
import { adjacentChapter } from './bible/adjacentChapter';
import { useI18n } from '../contexts/useI18n';
import { useBiblePaneContext } from './BiblePaneContext';
import { useBibleStore } from '../stores/useBibleStore';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import { parallelStart } from './bible/parallelStart';
import BibleSettingsMenu from './bible/BibleSettingsMenu';
import BookmarkMenu from './bible/BookmarkMenu';
import ToolbarPopover from './bible/ToolbarPopover';
import { useOverlayDismissal } from '../hooks/useOverlayDismissal';
import { openModuleManager } from '../utils/openModuleManager';
import { ReaderToolbarItems } from '../modules/host/slots';
import { usePaneNumbering } from './bible/usePaneNumbering';
import { paneChapterLabel } from '../utils/paneNumbering';
import { computeToolbarOverflow, type ToolbarItemMeasure } from './bible/toolbarOverflow';

/** Control ids and how long each stays in the bar as the pane narrows (higher = later). `pinned` never moves. */
const ITEMS: Array<Omit<ToolbarItemMeasure, 'width'>> = [
  // Word labels shrink to icon-only first (compactWidth); then the least
  // important controls move into More. Display mode and audio (extras) are
  // the last movable controls to go.
  // labelRank: how useful the word is; least useful words go first.
  { id: 'back', priority: 3, compactWidth: 40, labelRank: 3 },
  { id: 'forward', priority: 2, compactWidth: 40, labelRank: 2 },
  { id: 'history', priority: 4, compactWidth: 40, labelRank: 4 },
  { id: 'bookmarks', priority: 0, pinned: true, compactWidth: 56, labelRank: 5, keepLabel: true },
  { id: 'reference', priority: 5, late: true },
  { id: 'version', priority: 0, pinned: true },
  { id: 'display', priority: 6, late: true },
  { id: 'parallel', priority: 1 },
  // Feature modules' buttons: the ones marked `overflowEarly` (Keywords) make
  // room as early as History; the rest (Listen) are among the last to go.
  { id: 'marks', priority: 4 },
  { id: 'extras', priority: 7, late: true },
  { id: 'settings', priority: 0, pinned: true, compactWidth: 40, labelRank: 6, keepLabel: true },
  { id: 'prev', priority: 4, late: true, compactWidth: 40, labelRank: 1 },
  { id: 'next', priority: 4, late: true, compactWidth: 40, labelRank: 1 },
];
const MORE_WIDTH_FALLBACK = 84;

const WordLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="ms-1.5 text-xs font-medium whitespace-nowrap">{children}</span>
);

/** One shared empty list, so the history selector returns a stable value for a panel without one. */
const NO_HISTORY: never[] = [];

/**
 * The Bible pane's single control band.
 *
 * Contains: back (visit stack), history dropdown, the current-reference button (opens the book/chapter picker), the bookmark menu (jump
 * list, with saving inside it), version selector, display mode dropdown, parallel view toggle,
 * the Interlinear/Notes chapter toggles, the passage settings menu, and
 * chapter navigation.
 *
 * This is deliberately the *only* persistent chrome the pane owns. The passage
 * itself is a dockview tab (so there is no second tab strip), and the
 * Interlinear/Notes toggles live here rather than in a strip of their own.
 * Anything new and rarely-used belongs in the settings panel, not in another
 * row.
 */
const BibleToolbar: React.FC = () => {
  const { t } = useI18n();
  const ctx = useBiblePaneContext();
  const numbering = usePaneNumbering();

  const {
    panelId,
    activeTab,
    openTabs,
    availableBibles,
    isParallelViewMode,
    isLoading,
    currentBook,
    currentChapter,
    currentBookName,
    setShowBookPicker,
    displayMode,
    showHistoryDropdown,
    setShowHistoryDropdown,
    goBackWithScroll,
    goForwardWithScroll,
    navigateToHistoryEntryWithScroll,
    setVersionSelectorTabId,
    setShowSelector,
    handleSetDisplayMode,
    toggleParallelView,
    setShowParallelPicker,
    setParallelSelections,
    handlePreviousChapter,
    handleNextChapter,
  } = ctx;

  // The history menu hangs off this button but is portalled out of the
  // toolbar's overflow clip - see ToolbarPopover.
  const historyAnchorRef = React.useRef<HTMLDivElement>(null);
  const closeHistory = React.useCallback(
    () => setShowHistoryDropdown(false),
    [setShowHistoryDropdown],
  );
  useOverlayDismissal(showHistoryDropdown, closeHistory);

  // The history list and the cursor into it, read as state rather than through
  // getState() so the open menu re-renders when a click navigates.
  const history = useBibleStore(s => s.panels.get(panelId)?.navigationHistory ?? NO_HISTORY);
  const historyIndex = useBibleStore(s => s.panels.get(panelId)?.historyIndex ?? -1);
  // Subscribed, not called through the context's canGoBack(), so the buttons
  // enable and disable the moment either stack changes.
  const canBack = useBibleStore(s => (s.panels.get(panelId)?.visitStack?.length ?? 0) > 1);
  const canForward = useBibleStore(s => (s.panels.get(panelId)?.forwardStack?.length ?? 0) > 0);

  // ---- Priority overflow -------------------------------------------------
  // The bar never wraps. Each control sits in a measured wrapper; when the pane
  // is too narrow the least important ones move into the "More" menu. Widths
  // are remembered from when a control was last visible, so a control in the
  // menu can come back as soon as there is room.
  const barRef = React.useRef<HTMLDivElement>(null);
  const moreAnchorRef = React.useRef<HTMLDivElement>(null);
  const widthsRef = React.useRef<Record<string, number>>({});
  const [overflowIds, setOverflowIds] = React.useState<string[]>([]);
  const compactWidthsRef = React.useRef<Record<string, number>>({});
  const [compactIds, setCompactIds] = React.useState<string[]>([]);
  const compactIdsRef = React.useRef<string[]>([]);
  const [showMore, setShowMore] = React.useState(false);
  const closeMore = React.useCallback(() => setShowMore(false), []);
  useOverlayDismissal(showMore, closeMore);

  const recomputeOverflow = React.useCallback(() => {
    const bar = barRef.current;
    if (!bar) return;
    bar.querySelectorAll<HTMLElement>('[data-tb-id]').forEach(el => {
      // Full and icon-only widths are remembered separately, each from
      // whenever the item last showed that way.
      const w = el.offsetWidth;
      if (w <= 0) return;
      const id = el.dataset.tbId as string;
      if (el.dataset.tbCompact) compactWidthsRef.current[id] = w;
      else widthsRef.current[id] = w;
    });
    const moreEl = moreAnchorRef.current;
    const moreWidth = moreEl && moreEl.offsetWidth > 0 ? moreEl.offsetWidth : MORE_WIDTH_FALLBACK;
    const measures: ToolbarItemMeasure[] = ITEMS.map(i => ({
      ...i,
      width: widthsRef.current[i.id] ?? 0,
      compactWidth: i.compactWidth === undefined ? undefined : compactWidthsRef.current[i.id] ?? i.compactWidth,
    }));
    const { overflow, compactIds: nextCompact } = computeToolbarOverflow(measures, bar.clientWidth, moreWidth);
    compactIdsRef.current = nextCompact;
    setCompactIds(prev =>
      prev.length === nextCompact.length && prev.every((id, n) => id === nextCompact[n]) ? prev : nextCompact,
    );
    setOverflowIds(prev =>
      prev.length === overflow.length && prev.every((id, n) => id === overflow[n]) ? prev : overflow,
    );
  }, []);

  // Re-measure after every render (labels and the current reference change width),
  // and whenever the pane or a control is resized: a module's button (Listen,
  // Keywords) can appear or grow without the toolbar rendering again.
  const observerRef = React.useRef<ResizeObserver | null>(null);
  React.useLayoutEffect(() => {
    recomputeOverflow();
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    observerRef.current ??= new ResizeObserver(() => recomputeOverflow());
    // Observing an element already observed does nothing.
    observerRef.current.observe(bar);
    bar.querySelectorAll('[data-tb-id]').forEach(el => observerRef.current?.observe(el));
  });
  React.useEffect(() => () => {
    observerRef.current?.disconnect();
    observerRef.current = null;
  }, []);

  if (!activeTab || openTabs.length === 0) return null;

  const inMore = (id: string) => overflowIds.includes(id);
  const showItem = (id: string) => !inMore(id);
  const isCompact = (id: string) => compactIds.includes(id);
  const compactAttr = (id: string) => (isCompact(id) ? '1' : undefined);

  /** Parallel view: same behaviour from the bar button and the More menu. */
  const handleParallel = () => {
    const canCompareNow = isParallelViewMode || availableBibles.length >= 2;
    if (isParallelViewMode) {
      toggleParallelView();
    } else if (!canCompareNow) {
      // No second translation installed - send the user to where
      // they can add one instead of showing a broken picker.
      openModuleManager('bible');
    } else {
      const start = parallelStart(
        activeTab.abbreviation,
        // allow-getstate: event handler - reads the pane's last comparison
        useBibleStore.getState().getPanelState(panelId).parallelVersions,
        // allow-getstate: event handler - reads the last comparison anywhere
        usePreferencesStore.getState().lastParallelVersions,
        availableBibles.map(b => b.abbreviation),
      );
      if (start.direct) {
        // This pane has compared before: straight back to that comparison.
        useBibleStore.getState().setParallelVersions(panelId, start.versions); // allow-getstate: event handler
        toggleParallelView();
      } else {
        setParallelSelections(start.versions);
        setShowParallelPicker(true);
      }
    }
  };

  const itemClass = 'flex items-stretch flex-shrink-0';
  const arrowBtn = 'flex items-center gap-0 px-2.5 hover:bg-background-active disabled:opacity-30 disabled:cursor-not-allowed transition-colors';
  const canCompare = isParallelViewMode || availableBibles.length >= 2;
  const moreItem = 'w-full text-start px-3 py-2 text-sm hover:bg-background-hover disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2';
  const displayModes: Array<{ value: 'standard' | 'reading' | 'study'; label: string }> = [
    { value: 'standard', label: t('biblePane.displayModeStandard') },
    { value: 'reading', label: t('biblePane.displayModeReading') },
    { value: 'study', label: t('biblePane.displayModeStudy') },
  ];

  return (
    <div
      ref={barRef}
      // No wrapping, ever: what does not fit moves into the "More" menu.
      className="flex flex-nowrap items-stretch justify-between border-b border-border flex-shrink-0 min-w-0 overflow-hidden"
      style={{ background: 'var(--theme-bg-secondary)', padding: 0 }}
      role="toolbar"
      aria-label={t('biblePane.toolbarLabel')}
    >
      {/* Left: History + Display mode + Parallel */}
      <div className="flex flex-nowrap items-stretch min-w-0 flex-1">
        {/* Back / Forward: browser-style, off the visit stack rather than the
            history cursor. See stores/bible/internals/visitStack.ts. Plain
            arrows (rtl-flipped), not chevrons, so they don't read as the
            previous/next chapter controls. */}
        {showItem('back') && (
          <div className={itemClass} data-tb-id="back" data-tb-compact={compactAttr('back')}>
            <button
              onClick={() => goBackWithScroll()}
              disabled={!canBack}
              className={arrowBtn}
              style={{ borderInlineEnd: '1px solid var(--theme-border-primary)', borderRadius: 0 }}
              title={t('biblePane.goBackTitle')}
              aria-label={t('biblePane.goBackTitle')}
              data-testid="bible-nav-back"
            >
              <svg className="w-4 h-4 rtl-mirror" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
              {!isCompact('back') && <WordLabel>{t('biblePane.toolbar.back')}</WordLabel>}
            </button>
          </div>
        )}
        {showItem('forward') && (
          <div className={itemClass} data-tb-id="forward" data-tb-compact={compactAttr('forward')}>
            <button
              onClick={() => goForwardWithScroll()}
              disabled={!canForward}
              className={arrowBtn}
              style={{ borderInlineEnd: '1px solid var(--theme-border-primary)', borderRadius: 0 }}
              title={t('biblePane.goForwardTitle')}
              aria-label={t('biblePane.goForwardTitle')}
              data-testid="bible-nav-forward"
            >
              <svg className="w-4 h-4 rtl-mirror" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
              </svg>
              {!isCompact('forward') && <WordLabel>{t('biblePane.toolbar.forward')}</WordLabel>}
            </button>
          </div>
        )}
        {/* History dropdown (its menu is rendered once, below, so it can hang
            from either this button or the More button) */}
        {showItem('history') && (
          <div className={`relative ${itemClass}`} ref={historyAnchorRef} data-tb-id="history" data-tb-compact={compactAttr('history')}>
            <button
              onClick={() => setShowHistoryDropdown(!showHistoryDropdown)}
              // Keep the document-level dismissal from closing the menu a beat
              // before this button's own click would toggle it back open.
              onMouseDown={(e) => e.stopPropagation()}
              className="flex items-center px-2.5 hover:bg-background-active transition-colors"
              style={{ borderInlineEnd: '2px solid var(--theme-border-primary)', borderRadius: 0 }}
              title={t('biblePane.navHistoryTitle')}
              aria-label={t('biblePane.navHistoryTitle')}
              aria-expanded={showHistoryDropdown}
              aria-haspopup="menu"
              data-testid="history-dropdown-toggle"
            >
              <svg className="w-4 h-4" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              {!isCompact('history') && <WordLabel>{t('biblePane.toolbar.history')}</WordLabel>}
            </button>
          </div>
        )}
        {showHistoryDropdown && (
          <ToolbarPopover
            anchorRef={inMore('history') ? moreAnchorRef : historyAnchorRef}
            align="start"
            aria-label={t('biblePane.navHistoryHeading')}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="px-3 py-1.5 text-xs font-semibold text-text-secondary border-b border-border bg-surface-secondary">
              {t('biblePane.navHistoryHeading')}
            </div>
            {history.length === 0 ? (
              <div className="px-3 py-2 text-sm text-text-secondary">{t('biblePane.noHistory')}</div>
            ) : (
              history.map((entry, index) => ({ entry, originalIndex: index }))
                // Most recent first: the entry a reader wants is almost
                // always the one they just came from.
                .reverse()
                .map(({ entry, originalIndex }) => {
                  const isCurrent = originalIndex === historyIndex;
                  return (
                    <button
                      key={originalIndex}
                      role="menuitem"
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => {
                        navigateToHistoryEntryWithScroll(originalIndex);
                        setShowHistoryDropdown(false);
                      }}
                      className={`w-full text-start px-3 py-2 text-sm hover:bg-background-hover flex items-center gap-2 ${
                        isCurrent ? 'bg-accent-light' : ''
                      }`}
                    >
                      <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                        isCurrent ? 'bg-accent' : 'bg-transparent'
                      }`} />
                      <span className={isCurrent ? 'font-medium' : ''}>
                        {entry.bookName} {entry.chapter}:{entry.verseId % 1000}
                      </span>
                    </button>
                  );
                })
            )}
          </ToolbarPopover>
        )}

        {/* Bookmarks: the ribbon menu - jump list, with saving inside it. */}
        <div className={itemClass} data-tb-id="bookmarks" data-tb-compact={compactAttr('bookmarks')}>
          <BookmarkMenu compact={isCompact('bookmarks')} />
        </div>

        {/* Current reference: always visible, so the reader can jump elsewhere
            without scrolling back up to the in-content heading. Opens the same
            book/chapter picker (portalled by BiblePaneOverlays, so the toolbar's
            overflow clip does not hide it). */}
        {showItem('reference') && (
        <div className={itemClass} data-tb-id="reference">
          <button
            onClick={() => setShowBookPicker(true)}
            className="flex items-center gap-1 text-xs font-semibold cursor-pointer text-text-primary hover:bg-background-active transition-colors min-w-0"
            style={{
              background: 'none',
              border: 'none',
              borderInlineEnd: '2px solid var(--theme-border-primary)',
              borderRadius: 0,
              padding: '8px 12px',
            }}
            title={t('biblePane.goToBookChapterTitle')}
            aria-label={t('biblePane.currentReferenceLabel', { reference: paneChapterLabel(currentBookName, currentBook, currentChapter, numbering) })}
            aria-haspopup="dialog"
            data-testid="toolbar-reference"
          >
            <Bdi className="truncate">{paneChapterLabel(currentBookName, currentBook, currentChapter, numbering)}</Bdi>
            <svg className="w-3 h-3 flex-shrink-0" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>
        )}

        {/* Version selector button */}
        <div className={itemClass} data-tb-id="version">
          <button
            onClick={() => {
              setVersionSelectorTabId(activeTab.tabId);
              setShowSelector(true);
            }}
            className="flex items-center gap-1 text-xs font-semibold cursor-pointer text-text-primary hover:bg-background-active transition-colors"
            style={{
              background: 'none',
              border: 'none',
              borderInlineEnd: '2px solid var(--theme-border-primary)',
              borderRadius: 0,
              padding: '8px 12px',
            }}
            title={t('biblePane.changeVersionTitle')}
            aria-label={t('biblePane.changeVersionLabel', { version: activeTab.abbreviation, })}
            aria-haspopup="dialog"
          >
            <Bdi>{activeTab.abbreviation}</Bdi>
            <svg className="w-3 h-3" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>

        {/* Display mode dropdown */}
        {showItem('display') && (
          <div className={itemClass} data-tb-id="display">
            <select
              value={displayMode}
              onChange={(e) => handleSetDisplayMode(e.target.value as any)}
              aria-label={t('biblePane.displayModeLabel')}
              title={t('biblePane.displayModeTooltip')}
              className="text-xs font-medium cursor-pointer text-text-primary outline-none hover:bg-background-active transition-colors"
              style={{
                background: 'none',
                border: 'none',
                borderInlineEnd: '2px solid var(--theme-border-primary)',
                borderRadius: 0,
                padding: '8px 12px',
              }}
              data-testid="display-mode-select"
            >
              {displayModes.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </div>
        )}

        {/* Parallel View Toggle.
            D1a: v1 ships only KJV, so there is often no second translation to
            compare against. Rather than opening an empty second pane or doing
            nothing, when fewer than two translations are installed the control
            explains what is missing and routes to the Module Manager (filtered
            to Bibles) to get one. */}
        {showItem('parallel') && (
          <div className={itemClass} data-tb-id="parallel">
            <button
              onClick={handleParallel}
              className={`flex items-center text-xs font-medium transition-colors ${
                isParallelViewMode
                  ? 'bg-accent text-text-on-accent'
                  : canCompare
                    ? 'text-text-secondary hover:bg-background-active'
                    : 'text-text-muted hover:bg-background-active opacity-70'
              }`}
              style={{
                borderInlineEnd: '2px solid var(--theme-border-primary)',
                borderRadius: 0,
                padding: '8px 12px',
              }}
              title={canCompare
                ? t('biblePane.toggleParallelTitle')
                : t('biblePane.parallelNeedsTranslation')}
              aria-pressed={isParallelViewMode}
              data-testid="parallel-toggle"
            >
              <span aria-hidden="true" className="me-1">&#x2AF4;</span>
              {t('biblePane.parallelLabel')}
            </button>
          </div>
        )}

        {/* Buttons feature modules add to the reader toolbar. */}
        {showItem('marks') && (
          <div className={itemClass} data-tb-id="marks">
            <ReaderToolbarItems tabId={activeTab.tabId} early />
          </div>
        )}
        {showItem('extras') && (
          <div className={itemClass} data-tb-id="extras">
            <ReaderToolbarItems tabId={activeTab.tabId} early={false} />
          </div>
        )}

        {/* More: what did not fit. Never shown when everything fits. */}
        {overflowIds.length > 0 && (
          <div className={`relative ${itemClass}`} ref={moreAnchorRef} data-testid="toolbar-more-wrap">
            <button
              onClick={() => setShowMore(open => !open)}
              onMouseDown={(e) => e.stopPropagation()}
              className="flex items-center px-2.5 hover:bg-background-active transition-colors"
              style={{ borderRadius: 0 }}
              title={t('biblePane.toolbar.moreTitle')}
              aria-label={t('biblePane.toolbar.moreTitle')}
              aria-expanded={showMore}
              aria-haspopup="menu"
              data-testid="toolbar-more"
            >
              <svg className="w-4 h-4" aria-hidden="true" focusable="false" fill="currentColor" viewBox="0 0 24 24">
                <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
              </svg>
              <WordLabel>{t('biblePane.toolbar.more')}</WordLabel>
            </button>
            {showMore && (
              <ToolbarPopover
                anchorRef={moreAnchorRef}
                align="start"
                aria-label={t('biblePane.toolbar.moreTitle')}
                onMouseDown={(e) => e.stopPropagation()}
              >
                {inMore('back') && (
                  <button role="menuitem" className={moreItem} disabled={!canBack}
                    onClick={() => { goBackWithScroll(); setShowMore(false); }} data-testid="more-back">
                    {t('biblePane.goBackTitle')}
                  </button>
                )}
                {inMore('forward') && (
                  <button role="menuitem" className={moreItem} disabled={!canForward}
                    onClick={() => { goForwardWithScroll(); setShowMore(false); }} data-testid="more-forward">
                    {t('biblePane.goForwardTitle')}
                  </button>
                )}
                {inMore('history') && (
                  <button role="menuitem" className={moreItem} aria-haspopup="menu"
                    onClick={() => { setShowMore(false); setShowHistoryDropdown(true); }} data-testid="more-history">
                    {t('biblePane.navHistoryTitle')}
                  </button>
                )}
                {inMore('parallel') && (
                  <button role="menuitem" className={moreItem} aria-pressed={isParallelViewMode}
                    onClick={() => { handleParallel(); setShowMore(false); }} data-testid="more-parallel">
                    {t('biblePane.parallelLabel')}
                  </button>
                )}
                {inMore('reference') && (
                  <button role="menuitem" className={moreItem} aria-haspopup="dialog"
                    onClick={() => { setShowMore(false); setShowBookPicker(true); }} data-testid="more-reference">
                    {t('biblePane.goToBookChapterTitle')}
                  </button>
                )}
                {inMore('prev') && (
                  <button role="menuitem" className={moreItem}
                    disabled={isLoading || !adjacentChapter(currentBook, currentChapter, 'prev')}
                    onClick={() => { handlePreviousChapter(); setShowMore(false); }} data-testid="more-prev">
                    {t('biblePane.previousChapterTitle')}
                  </button>
                )}
                {inMore('next') && (
                  <button role="menuitem" className={moreItem}
                    disabled={isLoading || !adjacentChapter(currentBook, currentChapter, 'next')}
                    onClick={() => { handleNextChapter(); setShowMore(false); }} data-testid="more-next">
                    {t('biblePane.nextChapterTitle')}
                  </button>
                )}
                {inMore('marks') && (
                  <div className="flex flex-wrap items-stretch border-t border-border" data-testid="more-marks">
                    <ReaderToolbarItems tabId={activeTab.tabId} early />
                  </div>
                )}
                {inMore('extras') && (
                  <div className="flex flex-wrap items-stretch border-t border-border" data-testid="more-extras">
                    <ReaderToolbarItems tabId={activeTab.tabId} early={false} />
                  </div>
                )}
                {inMore('display') && (
                  <>
                    <div className="px-3 py-1.5 text-xs font-semibold text-text-secondary border-t border-border">
                      {t('biblePane.displayModeLabel')}
                    </div>
                    {displayModes.map(m => (
                      <button key={m.value} role="menuitemradio" aria-checked={displayMode === m.value} className={moreItem}
                        onClick={() => { handleSetDisplayMode(m.value as any); setShowMore(false); }}
                        data-testid={`more-display-${m.value}`}>
                        <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${displayMode === m.value ? 'bg-accent' : 'bg-transparent'}`} />
                        {m.label}
                      </button>
                    ))}
                  </>
                )}
              </ToolbarPopover>
            )}
          </div>
        )}
      </div>

      {/* Right: settings + chapter navigation */}
      <div className="flex flex-nowrap items-stretch flex-shrink-0">
        {/* Interlinear and Footnotes are deliberately not offered here as a
            pair of toggle buttons. They would duplicate the checkbox strip at
            the top of the chapter (`study/StudyControls.tsx`) - which is the
            richer control, since it also carries cross-references and the
            interlinear layout choice - and the two surfaces disagree, because
            the strip writes only to `studyOptionsByTab` while toolbar buttons
            write to the passage record as well. One control, at the top of the
            passage it governs, is enough. */}

        {/* Gear - the Bible pane's settings panel, with a link to Preferences. */}
        <div className={itemClass} data-tb-id="settings" data-tb-compact={compactAttr('settings')}>
          <BibleSettingsMenu compact={isCompact('settings')} />
        </div>

        {/* Previous Chapter */}
        {showItem('prev') && (
        <div className={itemClass} data-tb-id="prev" data-tb-compact={compactAttr('prev')}>
          <button
            onClick={handlePreviousChapter}
            disabled={isLoading || !adjacentChapter(currentBook, currentChapter, 'prev')}
            className="flex items-center px-2.5 hover:bg-background-active disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            style={{ borderInlineStart: '2px solid var(--theme-border-primary)', borderRadius: 0 }}
            title={t('biblePane.previousChapterTitle')}
            aria-label={t('biblePane.previousChapterTitle')}
            data-testid="prev-chapter"
          >
            <svg className="w-4 h-4 rtl-mirror" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            {!isCompact('prev') && <WordLabel>{t('biblePane.toolbar.previous')}</WordLabel>}
          </button>
        </div>
        )}
        {/* Next Chapter */}
        {showItem('next') && (
        <div className={itemClass} data-tb-id="next" data-tb-compact={compactAttr('next')}>
          <button
            onClick={handleNextChapter}
            disabled={isLoading || !adjacentChapter(currentBook, currentChapter, 'next')}
            className="flex items-center px-2.5 hover:bg-background-active disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            style={{ borderInlineStart: '2px solid var(--theme-border-primary)', borderRadius: 0 }}
            title={t('biblePane.nextChapterTitle')}
            aria-label={t('biblePane.nextChapterTitle')}
            data-testid="next-chapter"
          >
            {!isCompact('next') && <WordLabel>{t('biblePane.toolbar.next')}</WordLabel>}
            <svg className={`w-4 h-4 rtl-mirror ${isCompact('next') ? '' : 'ms-1'}`} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
        )}
      </div>
    </div>
  );
};

export default BibleToolbar;

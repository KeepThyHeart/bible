import React from 'react';
import { useBibleStore } from '../stores/useBibleStore';
import { useI18n } from '../contexts/useI18n';
import { useBiblePaneContext } from './BiblePaneContext';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import { verseGutterClass } from '../utils/verseLabel';
import { paneVerseLabel, paneVerseNumbers } from '../utils/paneNumbering';
import { usePaneNumbering } from './bible/usePaneNumbering';
import { useTextSettingsStore, getFontFamilyCSS } from '../stores/useTextSettingsStore';
import { useSessionStore } from '../stores/useSessionStore';
import { Panel, PanelGroup } from 'react-resizable-panels';
import ParallelBibleView from './ParallelBibleView';
import StudyModeView from './study/StudyModeView';
import { isTextSelectionActive } from '../utils/selectionUtils';
import { HighlightSelector } from './highlights/HighlightSelector';
import { HighlightedVerse } from './highlights/HighlightRenderer';
import BibleHeader from './BibleHeader';
import ChapterEndLinks from './bible/ChapterEndLinks';
import ReadingControls from './bible/ReadingControls';
import { directionForLanguage, resolveVerseDecorations, resolveThemeColor } from '@bible/core/browser';
import { isPrefaceVerse, getSectionHeading, SectionHeadingBlock, PrefaceLinkedText, prefaceHasLinks, PREFACE_TEXT_CLASSNAME } from './bible/SectionHeading';
import PaneLoadingSkeleton from './onboarding/PaneLoadingSkeleton';
import PaneEmptyState from './onboarding/PaneEmptyState';
import { useCtrlWheelBibleSize } from '../hooks/useCtrlWheelBibleSize';
import { useVerseLabelWidth } from '../hooks/useVerseLabelWidth';
import { useDeferredLoading } from '../hooks/useDeferredLoading';
import { useParagraphStarts } from '../hooks/useParagraphStarts';
import { isInSelectedRange } from '../stores/bible/internals/verseRange';
import { useBookmarkStore } from '../stores/useBookmarkStore';
import { BookmarkIcon, BOOKMARK_COLOR } from './shared/icons/BookmarkIcon';
import { openModuleManager } from '../utils/openModuleManager';
import { VerseIdHelper } from '@bible/core';
import { useVerseDecorationStore } from '../extensions/verseDecorationStore';
import { VerseGutter, useHasEnabledDecoratorLayers } from '../extensions/VerseGutterLane';
import { useVerseHoverTrigger } from '../extensions/useVerseHoverTrigger';
import { ReaderChapterEnd, ReaderPaintControllers, ReaderVerseBlocks } from '../modules/host/slots';

/**
 * The main content area of the Bible pane: renders verses in reading/standard/study
 * mode, and delegates to ParallelBibleView when parallel mode is active.
 *
 * Search results are not hosted here. They are a dockview panel in their own
 * right, which is what lets the user drag them into the study pane (and back)
 * and have that stick.
 */
const BibleVerseList: React.FC = () => {
  const { t, locale, localizer } = useI18n();
  const verseLabelMode = usePreferencesStore(st => st.typography.verseLabelMode);
  const readingLayout = usePreferencesStore(st => st.typography.readingLayout);
  const readingVerseNumbers = usePreferencesStore(st => st.typography.readingVerseNumbers);
  const readingParagraphStyle = usePreferencesStore(st => st.typography.readingParagraphStyle);
  const ctx = useBiblePaneContext();
  // Marked in the text so a reader can see what they saved without opening
  // anything. A passage is marked at its opening verse - see `markedVerses`.
  const bookmarkedVerses = useBookmarkStore(s => s.bookmarkedVerses);
  const textSettings = useTextSettingsStore(state => state.getSettings('bible'));
  const isSessionLoaded = useSessionStore(state => state.isSessionLoaded);

  const {
    panelId,
    activeTab,
    openTabs,
    isParallelViewMode,
    currentBook,
    currentChapter,
    currentBookName,
    currentVerses,
    isLoading: rawIsLoading,
    error,
    displayMode,
    selectedVerseId,
    selectionEndVerseId,
    previewVerseId,
    previewVerseEndId,
    scrollTrigger,
    scrollMode,
    bibleTextRef,
    selectedVerseRef,
    handleMouseUpWithToolbar,
    setShowSelector,
    handleVerseClick,
    handlePreviousChapter,
    handleNextChapter,
    handleStrongsClick,
    handleVerseContextMenu: openVerseContextMenu,
    handleNoteIndicatorClick,
    handleNoteIndicatorHover,
    handleNoteIndicatorLeave,
    handleShowHighlightMenu,
    highlightRepository,
    versesWithNotes,
    availableBibles,
  } = ctx;

  // Ctrl + mouse wheel over the text changes the Bible text size (not the window zoom).
  useCtrlWheelBibleSize(bibleTextRef as React.RefObject<HTMLElement | null>);
  useVerseLabelWidth(bibleTextRef as React.RefObject<HTMLElement | null>, verseLabelMode);

  // Brief chapter loads (cache hit, fast query) shouldn't flicker a loading
  // UI in at all - only fetches still running past 80ms show it.
  const isLoading = useDeferredLoading(rawIsLoading);

  // Paragraph starts under the reader's Paragraph breaks setting (translation,
  // shared set, or the translation with the shared set filling its gaps).
  const paragraphStarts = useParagraphStarts(currentVerses);

  // Task 0036 (P0.1a): ask for this chapter's decorations as soon as we know
  // which chapter and module we're on. Verse text never waits on this - it
  // is a fire-and-forget cache-fill (`ensureRange` dedupes and no-ops when
  // nothing is registered/stale), and decorations paint whenever they
  // arrive via each verse's own store subscription.
  const moduleId = activeTab?.moduleId ?? 0;
  const moduleAbbrev = activeTab?.abbreviation;
  React.useEffect(() => {
    if (isParallelViewMode || !moduleAbbrev || !currentBook || !currentChapter) return;
    const range = VerseIdHelper.getChapterRange(currentBook, currentChapter);
    useVerseDecorationStore.getState().ensureRange({
      moduleId,
      moduleAbbrev,
      startVerseId: range.startVerseId,
      endVerseId: range.endVerseId ?? range.startVerseId,
    });
  }, [isParallelViewMode, moduleId, moduleAbbrev, currentBook, currentChapter]);
  const hasGutterLane = useHasEnabledDecoratorLayers();

  // Task 0036 (P0.1c): word/verse hover popups. `surface` matches whichever
  // of Reading/Standard is actually rendered below - `displayMode` never
  // holds 'study' in this branch (StudyModeView owns that mode entirely).
  const hoverSurface: 'standard' | 'reading' = displayMode === 'reading' ? 'reading' : 'standard';
  const hoverTrigger = useVerseHoverTrigger(moduleId, moduleAbbrev, hoverSurface);
  /**
   * Verse-level hover content, resolved lazily on the row's own
   * `mouseenter` rather than via a hook (there is no per-verse component to
   * hang one off - `VerseGutter` gets to be its own component; a whole verse
   * row does not). `resolveVerseDecorations` is a pure function and
   * `getDecorationsForVerse` a plain store read, so calling both imperatively
   * here is correct, not a rules-of-hooks violation.
   */
  const handleVerseRowMouseEnter = React.useCallback(
    (verseId: number) => (event: React.MouseEvent) => {
      const layers = useVerseDecorationStore.getState().getDecorationsForVerse(verseId, moduleId); // allow-getstate: imperative read at hover time
      const verseHovers =
        layers.length === 0
          ? []
          : resolveVerseDecorations({ verseId, wordCount: 0, layers, surface: hoverSurface, resolveColor: resolveThemeColor }).verseHovers;
      hoverTrigger.onVerseMouseEnter(verseId, verseHovers, event);
    },
    [moduleId, hoverSurface, hoverTrigger],
  );

  /**
   * Is this verse part of the passage being previewed?
   *
   * A preview is a verse the reader followed a link to, not one they chose,
   * so it is marked but does not take the selection styling - and a real
   * selection wins if somehow both land on the same verse. See
   * `stores/bible/slices/previewSlice.ts`.
   */
  const isPreviewed = React.useCallback((verseId: number): boolean => {
    if (previewVerseId === null) return false;
    if (verseId === selectedVerseId) return false;
    const end = previewVerseEndId ?? previewVerseId;
    return verseId >= previewVerseId && verseId <= end;
  }, [previewVerseId, previewVerseEndId, selectedVerseId]);

  // Scripture follows the MODULE's writing direction, not the UI's. Someone
  // running an Arabic interface may have the KJV open (and vice versa), so the
  // text container carries its own `dir`/`lang`; everything inside - verse
  // numbers, alignment, the reading-mode indent - then resolves against the
  // content rather than the chrome. `data-content-dir` also gets
  // `unicode-bidi: isolate` from globals.css so a differing content direction
  // cannot reorder the surrounding UI.
  const activeBible = activeTab
    ? availableBibles.find((b) => b.abbreviation === activeTab.abbreviation)
    : undefined;
  const contentLang = activeBible?.language_code;
  const numbering = usePaneNumbering();
  const contentDir = directionForLanguage(contentLang);

  /**
   * Open the verse context menu, remembering which verse's "Select <ref>"
   * button it was opened from. A right-click focuses nothing, so the menu
   * (and the dialogs it opens) cannot otherwise find their way back to the
   * verse; VerseContextMenu returns focus to the element carrying
   * `data-verse-menu-opener` when it closes. Modes with no per-verse button
   * (Reading) just fall back to the menu's own opener logic.
   */
  const handleVerseContextMenu = (e: React.MouseEvent, verse: any) => {
    document.querySelectorAll('[data-verse-menu-opener]').forEach((el) => el.removeAttribute('data-verse-menu-opener'));
    const row = (e.currentTarget as HTMLElement | null)?.closest?.('[data-verse-id]');
    row?.querySelector('[data-verse-select]')?.setAttribute('data-verse-menu-opener', 'true');
    openVerseContextMenu(e, verse);
  };

  /**
   * Click-to-select that yields to a text drag.
   *
   * Dragging across the text in Standard mode must produce an ordinary text
   * selection for highlight/underline instead of being swallowed by verse
   * selection. That is enforced here rather than by omitting the handler: a
   * click that merely *ends* a non-collapsed selection is ignored
   * (`isTextSelectionActive`), while a plain click selects the verse, which is
   * what the web app does and what the user asked for.
   */
  const handleVerseBodyClick = (verseId: number, extend: boolean) => {
    // The drag-select guard must not swallow a shift-click. A shift-click's
    // mousedown is preventDefault-ed (see `handleVerseMouseDown`), so it never
    // creates a selection of its own - but one left over from an earlier drag
    // can still be sitting there, and bailing on it would make shift-click
    // silently do nothing.
    if (!extend && isTextSelectionActive()) return;
    handleVerseClick(verseId, extend);
  };

  /**
   * Shift-click must not also start a native text selection.
   *
   * Chromium treats shift+mousedown as "extend the caret selection to here",
   * which sweeps the intervening text: that fights the range wash visually
   * and, worse, leaves `window.getSelection()` non-empty, so Ctrl+C would
   * perform a plain text copy instead of opening the copy dialog. A plain
   * click is left completely alone, so dragging out a phrase still works.
   */
  const handleVerseMouseDown = (e: React.MouseEvent) => {
    if (e.shiftKey) e.preventDefault();
  };

  // Note indicator element shared between reading and standard modes
  const renderNoteIndicator = (verseId: number, sizeClass: string, mlClass: string) => (
    // A real <button>: this opens the note for the verse, and until now it was
    // a <span onClick> that no keyboard could reach.
    <button
      type="button"
      className="note-indicator inline cursor-pointer text-accent hover:text-accent-strong"
      aria-label={t('biblePane.openVerseNote')}
      onClick={(e) => handleNoteIndicatorClick(e, verseId)}
      onMouseEnter={(e) => handleNoteIndicatorHover(e, verseId)}
      onMouseLeave={handleNoteIndicatorLeave}
      /*
        No focus-triggered preview: the hover handler needs pointer
        coordinates to place the tooltip. Activating the button opens the note
        itself, which is the outcome the preview is a shortcut to.
      */
    >
      <svg className={`inline ${sizeClass} ${mlClass}`} aria-hidden="true" focusable="false" viewBox="0 0 512 512" fill="currentColor">
        <path d="M0 64C0 28.7 28.7 0 64 0H448c35.3 0 64 28.7 64 64V352c0 35.3-28.7 64-64 64H309.3L185.6 508.8c-4.8 3.6-11.3 4.2-16.8 1.5s-8.8-8.2-8.8-14.3V416H64c-35.3 0-64-28.7-64-64V64z" />
      </svg>
    </button>
  );

  /*
    Not a button. The ribbon reports state; every way to *change* that state is
    one gesture away already (the toolbar menu, Ctrl+D, the right-click menu),
    and a third click target in the text - inline with the words, next to the
    note indicator that does open something - would be a coin flip as to what
    it did.
  */
  const renderBookmarkIndicator = (sizeClass: string, mlClass: string) => (
    <span
      role="img"
      aria-label={t('biblePane.verseBookmarked')}
      title={t('biblePane.verseBookmarked')}
      className="bookmark-indicator inline"
      style={{ color: BOOKMARK_COLOR }}
    >
      <BookmarkIcon marked className={`inline ${sizeClass} ${mlClass}`} />
    </span>
  );

  /**
   * The trailing indicators for a verse, or undefined when it has none.
   *
   * `HighlightedVerse` takes a single `suffix`, so note and bookmark markers
   * are composed here rather than each fighting for the slot.
   */
  const renderVerseIndicators = (verseId: number, sizeClass: string, mlClass: string) => {
    const hasNote = versesWithNotes.has(verseId);
    const hasBookmark = bookmarkedVerses.has(verseId);
    if (!hasNote && !hasBookmark) return undefined;
    return (
      <>
        {hasNote && renderNoteIndicator(verseId, sizeClass, mlClass)}
        {hasBookmark && renderBookmarkIndicator(sizeClass, mlClass)}
      </>
    );
  };

  return (
    <div className="flex-1 overflow-hidden">
      <PanelGroup direction="vertical" className="h-full" id={`bible-split-${panelId}`}>
        {/* Bible text panel - the only panel in this group. Search results are
            a dockview panel of their own (see
            useLayoutStore.openSearchResultsPanel), which is what lets the user
            drag them into the study pane and back. */}
        <Panel
          defaultSize={100}
          minSize={100}
          className="flex flex-col"
        >
          {/* Content Area */}
          <div
            ref={bibleTextRef as React.RefObject<HTMLDivElement>}
            dir={contentDir}
            lang={contentLang}
            data-content-dir={contentDir}
            className={`flex-1 overflow-auto pane-content-bible relative ${textSettings.showRedLetter === false ? 'no-red-letter' : ''}`}
            style={{
              '--pane-font-family-bible': getFontFamilyCSS(textSettings.fontFamily),
              '--pane-font-size-bible': `${textSettings.fontSize}px`,
              '--pane-line-height-bible': textSettings.lineHeight
            } as React.CSSProperties}
            onMouseUp={handleMouseUpWithToolbar}
          >
            {isParallelViewMode ? (
              <ParallelBibleView
                panelId={panelId}
                onChangeVersions={() => {
                  // allow-getstate: event handler - reads the versions on screen
                  ctx.setParallelSelections([...useBibleStore.getState().getPanelState(panelId).parallelVersions]);
                  ctx.setShowParallelPicker(true);
                }}
              />
            ) : openTabs.length === 0 ? (
              // Session restore hasn't resolved yet: we don't yet know whether
              // this panel will end up with a tab, so show a neutral skeleton
              // instead of "no translation open" (which would otherwise flash
              // on every startup, between first paint and session restore).
              !isSessionLoaded ? (
                <PaneLoadingSkeleton testId="bible-loading-skeleton" />
              ) : (
                <PaneEmptyState
                  icon="📖"
                  testId="bible-empty-state"
                  title={availableBibles.length === 0 ? t('onboarding.empty.bible.noneTitle') : t('onboarding.empty.bible.title')}
                  description={availableBibles.length === 0 ? t('onboarding.empty.bible.noneDescription') : t('onboarding.empty.bible.description')}
                  actions={[
                    availableBibles.length === 0
                      ? {
                          label: t('onboarding.empty.bible.install'),
                          onClick: () => openModuleManager('bible'),
                          primary: true,
                          testId: 'bible-empty-install',
                        }
                      : {
                          label: t('biblePane.selectTranslation'),
                          onClick: () => setShowSelector(true),
                          primary: true,
                          testId: 'bible-empty-choose',
                        },
                  ]}
                />
              )
            ) : isLoading && currentVerses.length === 0 ? (
              // First-ever load for this tab (session restore, or a brand-new
              // tab whose chapter fetch hasn't resolved yet): loadingByTab is
              // now seeded true at the same moment openTabs is published (see
              // sessionSlice.restorePanelFromSession), so this branch - not
              // the currentVerses.length === 0 empty state below - is what
              // catches that window. Reuses the same skeleton shown above for
              // "session restore hasn't resolved" so the two indistinguishable
              // loading gaps look identical instead of one flashing empty text.
              <PaneLoadingSkeleton testId="bible-loading-skeleton" />
            ) : isLoading ? (
              <div className="flex items-center justify-center h-full">
                <div className="text-text-secondary">{t('biblePane.loadingBibleText')}</div>
              </div>
            ) : error ? (
              <div className="flex flex-col items-center justify-center h-full" role="alert">
                <div className="text-danger mb-md">{error}</div>
                <div className="text-sm text-text-secondary">
                  {t('biblePane.errorHint')}
                </div>
              </div>
            ) : currentVerses.length === 0 ? (
              <div className="flex items-center justify-center h-full">
                <div className="text-text-secondary">{t('biblePane.noVersesLoaded')}</div>
              </div>
            ) : displayMode === 'study' ? (
              // Study mode needs the same HighlightSelector wrapper as
              // Standard/Reading. Without it the drag-select handler never
              // mounts over these verses, so selecting text in Study mode
              // produced no floating toolbar and existing highlights never
              // rendered - highlighting appeared completely broken in this mode
              // while working fine in the other two.
              <HighlightSelector
                moduleId={activeTab!.moduleId ?? 0}
                repository={highlightRepository}
                onShowMenu={handleShowHighlightMenu}
              >
                <StudyModeView
                  verses={currentVerses}
                  panelId={panelId}
                  tabId={activeTab!.tabId}
                  currentBookNumber={currentBook}
                  currentBookName={currentBookName}
                  currentChapter={currentChapter}
                  selectedVerseId={selectedVerseId}
                  selectionEndVerseId={selectionEndVerseId}
                  previewVerseId={previewVerseId}
                  previewVerseEndId={previewVerseEndId}
                  onVerseClick={handleVerseClick}
                  onVerseContextMenu={handleVerseContextMenu}
                  onStrongsClick={handleStrongsClick}
                  showRedLetter={textSettings.showRedLetter}
                  moduleId={activeTab!.moduleId ?? 0}
                  selectedVerseRef={selectedVerseRef}
                  scrollTrigger={scrollTrigger}
                  scrollMode={scrollMode}
                />
                <ReaderChapterEnd book={currentBook} chapter={currentChapter} displayMode="study" onNext={handleNextChapter} />
              </HighlightSelector>
            ) : (
              // Standard/Reading modes with highlighting support
              <>
                <div className="px-xl py-lg">
                {/* Each mode has its own width cap (Typography > Reading layout > Text width). */}
                <div className={`${displayMode === 'reading' ? 'bible-reading-column' : 'bible-standard-column'} bible-text`}>
                  {/* Chapter Heading */}
                  <BibleHeader />

                  {/* Reading mode's options strip, like Study mode's controls. */}
                  {displayMode === 'reading' && <ReadingControls panelId={panelId} />}

                  {/* Verses wrapped in HighlightSelector for drag-to-highlight */}
                  <HighlightSelector
                    moduleId={activeTab!.moduleId ?? 0}
                    repository={highlightRepository}
                    onShowMenu={handleShowHighlightMenu}
                  >
                    {displayMode === 'reading' ? (
                      // Reading mode: book-like text with no per-verse borders/boxes.
                      // By default continuous prose without verse numbers, paragraphs
                      // indented; Typography > Reading layout (also in the toolbar's Aa panel)
                      // can add small raised verse numbers, put each verse on its own
                      // line, and separate paragraphs with a blank line instead.
                      // Paragraph starts come from `paragraphStarts` (useParagraphStarts).
                      <div
                        className={`reading-mode reading-layout-${readingLayout}`}
                        // No line-height of its own: it inherits the Bible pane's
                        // (Typography / the Aa panel's Line height). A fixed
                        // 1.8 here used to override that setting in this mode.
                        style={{ textAlign: readingLayout === 'prose' ? 'justify' : 'start' }}
                      >
                        {(() => {
                          // Group consecutive verses into paragraphs. The first verse of
                          // the chapter always starts a paragraph; subsequent verses do so
                          // whenever they are in `paragraphStarts`.
                          const paragraphs: (typeof currentVerses)[] = [];
                          currentVerses.forEach((verse, i) => {
                            if (i === 0 || paragraphStarts.has(verse.verse_id)) {
                              paragraphs.push([verse]);
                            } else {
                              paragraphs[paragraphs.length - 1].push(verse);
                            }
                          });

                          return paragraphs.map((para, pi) => {
                            // Section headings (Psalm superscriptions, "The Beatitudes", etc.)
                            // ride on the paragraph's first verse (verse.formatting.sectionHeading,
                            // sourced from Module Format v2's formatting.block.heading) rather than
                            // as a separate verse, so render it as a block above the paragraph.
                            const headingText = para[0] ? getSectionHeading(para[0]) : undefined;
                            const indentParagraph = readingParagraphStyle === 'indent';
                            return (
                              <React.Fragment key={pi}>
                                {headingText && (
                                  <SectionHeadingBlock text={headingText} className="mt-lg mb-xs first:mt-0" />
                                )}
                                <p
                                  // 'space': a full blank line (1lh) between paragraphs, no indent;
                                  // 'indent': only an indented first line, no gap. One verse per
                                  // line indents the paragraph's first verse row instead (below),
                                  // since each row is its own block.
                                  className="reading-paragraph"
                                  style={{
                                    textIndent: indentParagraph && readingLayout === 'prose' ? '1.5em' : 0,
                                    marginBlockStart: 0,
                                    marginBlockEnd: readingParagraphStyle === 'space' ? '1lh' : 0,
                                  }}
                                >
                                  {para.map((verse, vi) => {
                                    const isSelected = verse.verse_id === selectedVerseId;
                                    // Swept in by a shift-click, but not the anchor: rendered
                                    // as a washed-out version of the selection fill.
                                    const isInRange = isInSelectedRange(verse.verse_id, selectedVerseId, selectionEndVerseId);
                                    const isPreview = isPreviewed(verse.verse_id);
                                    // verse.verse === 0: a chapter preface/superscription stored
                                    // as a literal verse 0 (legacy v1-style data). Style it as
                                    // secondary/italic like a heading rather than body text.
                                    const isPreface = isPrefaceVerse(verse);
                                    const allIdx = currentVerses.indexOf(verse);
                                    const prevId = allIdx > 0 ? currentVerses[allIdx - 1].verse_id : null;
                                    const nextId = allIdx < currentVerses.length - 1 ? currentVerses[allIdx + 1].verse_id : null;
                                    return (
                                      <React.Fragment key={verse.verse_id}>
                                        <ReaderVerseBlocks verseId={verse.verse_id} prevVerseId={prevId} nextVerseId={nextId} position="before" inParagraph />
                                        <span
                                          ref={isSelected ? selectedVerseRef as any : null}
                                          className={`verse-row ${isSelected ? 'verse-selected' : ''} ${isInRange ? 'verse-in-range' : ''} ${isPreview ? 'verse-preview' : ''} ${isPreface ? PREFACE_TEXT_CLASSNAME : ''}`}
                                          data-verse-id={verse.verse_id}
                                          data-testid={`verse-${verse.verse}`}
                                          style={indentParagraph && readingLayout === 'verses' && vi === 0 ? { textIndent: '1.5em' } : undefined}
                                          onMouseDown={handleVerseMouseDown}
                                          onClick={(e) => handleVerseBodyClick(verse.verse_id, e.shiftKey)}
                                          onContextMenu={(e) => handleVerseContextMenu(e, verse)}
                                          onMouseEnter={handleVerseRowMouseEnter(verse.verse_id)}
                                          onMouseLeave={hoverTrigger.onVerseMouseLeave}
                                        >
                                          {readingVerseNumbers && !isPreface && (
                                            // Outside HighlightedVerse, so highlight word
                                            // indexes are unaffected. <bdi> keeps the numeral
                                            // in place in right-to-left scripture.
                                            <bdi
                                              aria-hidden="true"
                                              data-reading-verse-number=""
                                              className="reading-verse-number"
                                            >
                                              {verse.verse}
                                            </bdi>
                                          )}
                                          {isPreface && prefaceHasLinks(verse.text_html || verse.text)
                                            ? <>{<PrefaceLinkedText html={verse.text_html || verse.text} />}{renderVerseIndicators(verse.verse_id, 'w-3 h-3', 'ms-0.5')}</>
                                            : <HighlightedVerse
                                            verseId={verse.verse_id}
                                            verseHTML={verse.text_html || verse.text}
                                            moduleId={activeTab!.moduleId ?? 0}
                                            layerTabId={activeTab!.tabId}
                                            surface="reading"
                                            suffix={renderVerseIndicators(verse.verse_id, 'w-3 h-3', 'ms-0.5')}
                                            onWordMouseEnter={hoverTrigger.onWordMouseEnter}
                                            onWordMouseLeave={hoverTrigger.onWordMouseLeave}
                                          />}
                                        </span>
                                        <ReaderVerseBlocks verseId={verse.verse_id} prevVerseId={prevId} nextVerseId={nextId} position="after" inParagraph />
                                        {readingLayout === 'prose' && vi < para.length - 1 && ' '}
                                      </React.Fragment>
                                    );
                                  })}
                                </p>
                              </React.Fragment>
                            );
                          });
                        })()}
                      </div>
                    ) : (
                      // Standard mode: verse numbers on left, each verse on new line
                      // `space-y-1`, not `space-y-2`: every row carries 2px of
                      // its own vertical padding (see `.verse-row`), so the gap
                      // between two verses stays 8px and does not appear out of
                      // nowhere when a verse is selected.
                      <div className="space-y-1">
                        {currentVerses.map((verse, index) => {
                          const isSelected = verse.verse_id === selectedVerseId;
                          // Swept in by a shift-click, but not the anchor.
                          const isInRange = isInSelectedRange(verse.verse_id, selectedVerseId, selectionEndVerseId);
                          const isPreview = isPreviewed(verse.verse_id);
                          const isParagraphStart = index > 0 && paragraphStarts.has(verse.verse_id);
                          // verse.verse === 0: a chapter preface/superscription stored as a
                          // literal verse 0 (legacy v1-style data) - no verse-number affordance,
                          // styled as secondary/italic like a heading rather than body text.
                          const isPreface = isPrefaceVerse(verse);
                          // Module Format v2 attaches Psalm superscriptions and section
                          // headings ("The Beatitudes") to the verse that follows them via
                          // formatting.block.heading (projected here as formatting.sectionHeading)
                          // rather than storing them as a separate verse.
                          const sectionHeading = getSectionHeading(verse);

                          const prevId = index > 0 ? currentVerses[index - 1].verse_id : null;
                          const nextId = index < currentVerses.length - 1 ? currentVerses[index + 1].verse_id : null;

                          return (
                            <React.Fragment key={verse.verse_id}>
                              <ReaderVerseBlocks verseId={verse.verse_id} prevVerseId={prevId} nextVerseId={nextId} position="before" inParagraph={false} />
                              {sectionHeading && (
                                <SectionHeadingBlock
                                  text={sectionHeading}
                                  className={`px-1 pb-1 ${index > 0 ? 'pt-lg' : ''}`}
                                />
                              )}
                              {/*
                                `items-start` (rather than the flex default `stretch`):
                                otherwise the verse-number button is stretched to the
                                full height of a multi-line verse and its numeral
                                centers vertically instead of sitting on the first line.
                              */}
                              <div
                                ref={isSelected ? selectedVerseRef as React.RefObject<HTMLDivElement> : null}
                                className={`verse-row flex items-start ${isParagraphStart ? 'mt-10' : ''} ${
                                  isSelected ? 'verse-selected' : ''
                                } ${isInRange ? 'verse-in-range' : ''} ${isPreview ? 'verse-preview' : ''} ${isPreface ? PREFACE_TEXT_CLASSNAME : ''}`}
                                data-verse-id={verse.verse_id}
                                data-testid={`verse-${verse.verse}`}
                                aria-current={isSelected ? 'true' : undefined}
                                /* Whole row, so the verse TEXT selects the verse
                                   too - not just the number. Guarded against
                                   drag-selection; the note indicator inside
                                   stops propagation and keeps its own action. */
                                onMouseDown={handleVerseMouseDown}
                                onClick={(e) => handleVerseBodyClick(verse.verse_id, e.shiftKey)}
                                onContextMenu={(e) => handleVerseContextMenu(e, verse)}
                                onMouseEnter={handleVerseRowMouseEnter(verse.verse_id)}
                                onMouseLeave={hoverTrigger.onVerseMouseLeave}
                              >
                                {hasGutterLane && (
                                  <VerseGutter verseId={verse.verse_id} moduleId={moduleId} surface="standard" />
                                )}
                                {!isPreface && (
                                  /*
                                    The whole row selects the verse (see handleVerseBodyClick),
                                    so this is not a click target in its own right - it
                                    carries no onClick and no hover treatment, because a second
                                    affordance on the number implied it did something the rest
                                    of the row did not. It stays a real <button> purely as the
                                    KEYBOARD target: Tab reaches it and Enter/Space fires a
                                    native click that bubbles to the row's handler. The bare
                                    numeral is not a name, so it is labelled with the full
                                    reference.

                                    `w-11` rather than anything wider: a wider gutter leaves an
                                    obvious channel of dead space between the numeral and the
                                    text, and the numeral reads as floating off to the left of
                                    the verse.
                                  */
                                  <button
                                    type="button"
                                    data-verse-select=""
                                    className={`flex-shrink-0 ${verseGutterClass(verseLabelMode, 'standard')} rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
                                    aria-label={t(
                                      'biblePane.selectVerse',
                                      { book: currentBookName, ...paneVerseNumbers(verse, numbering), },
                                    )}
                                  >
                                    {/* <bdi> rather than a bare <span>: a bare
                                        numeral is weak-directional, so in RTL
                                        scripture it would otherwise merge with
                                        neighbouring digits/punctuation and be
                                        reordered out of its column. */}
                                    <bdi
                                      aria-hidden="true"
                                      data-verse-label=""
                                      className="text-[0.9em] font-bold text-accent inline-block py-1"
                                    >
                                      {paneVerseLabel(verseLabelMode, verse, numbering, localizer)}
                                    </bdi>
                                  </button>
                                )}
                                {isPreface && prefaceHasLinks(verse.text_html || verse.text)
                                  ? <>{<PrefaceLinkedText html={verse.text_html || verse.text} />}{renderVerseIndicators(verse.verse_id, 'w-3.5 h-3.5', 'ms-1')}</>
                                  : <HighlightedVerse
                                  verseId={verse.verse_id}
                                  verseHTML={verse.text_html || verse.text}
                                  moduleId={activeTab!.moduleId ?? 0}
                                  layerTabId={activeTab!.tabId}
                                  surface="standard"
                                  suffix={renderVerseIndicators(verse.verse_id, 'w-3.5 h-3.5', 'ms-1')}
                                  onWordMouseEnter={hoverTrigger.onWordMouseEnter}
                                  onWordMouseLeave={hoverTrigger.onWordMouseLeave}
                                />}
                              </div>
                              <ReaderVerseBlocks verseId={verse.verse_id} prevVerseId={prevId} nextVerseId={nextId} position="after" inParagraph={false} />
                            </React.Fragment>
                          );
                        })}
                      </div>
                    )}
                  </HighlightSelector>
                  <ReaderChapterEnd
                    book={currentBook}
                    chapter={currentChapter}
                    displayMode={displayMode === 'reading' ? 'reading' : 'standard'}
                    onNext={handleNextChapter}
                  />
                  <ChapterEndLinks
                    book={currentBook}
                    chapter={currentChapter}
                    onPrevious={handlePreviousChapter}
                    onNext={handleNextChapter}
                  />
                </div>
                </div>
              </>
            )}
          </div>
        </Panel>

      </PanelGroup>
      {/* Feature modules paint the chapter on screen (and may attach to the text container) from here. */}
      <ReaderPaintControllers
        tabId={activeTab?.tabId}
        moduleId={moduleId}
        abbreviation={moduleAbbrev}
        language={availableBibles.find((b) => b.abbreviation === moduleAbbrev)?.language_code}
        bookNumber={currentBook}
        chapter={currentChapter}
        verses={currentVerses}
        surface={displayMode === 'study' ? 'study' : displayMode === 'reading' ? 'reading' : 'standard'}
        uiLocale={locale}
        active={!isParallelViewMode}
        containerRef={bibleTextRef as React.RefObject<HTMLElement | null>}
      />
    </div>
  );
};

export default BibleVerseList;

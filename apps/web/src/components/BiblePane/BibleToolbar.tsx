import { useState, useRef, useEffect } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { TextSizeButton } from '../common/TextSizeButton';
import { bibleStore } from '../../stores/bibleStore';
import { moduleStore } from '../../stores/moduleStore';
import { useStore } from '../../hooks/useStore';
import { useMenuKeyboard } from '../../hooks/useMenuKeyboard';
import { TranslationDialog } from './TranslationDialog';
import { SlotOutlet, readerToolbarItems } from '../../host/slots';
import { Bdi } from '@bible/ui';
import { PropsSlotOutlet, readerToolbarActions } from '../../host/slots';
import { useIsMobile } from '../../host/useIsMobile';
import { paneChapterLabel, paneRef } from '../../utils/paneNumbering';
import { useReferenceNumbering } from '../../utils/referenceNumbering';

/** Phone layout held upright: the toolbar's "More" menu takes display mode and module items. */
function usePhonePortrait(): boolean {
  const isMobile = useIsMobile();
  const query = '(orientation: portrait)';
  const [portrait, setPortrait] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mql = window.matchMedia?.(query);
    if (!mql) return;
    const onChange = () => setPortrait(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return isMobile && portrait;
}

type DisplayMode = 'standard' | 'reading' | 'study';
const DISPLAY_MODES: readonly DisplayMode[] = ['standard', 'reading', 'study'];
const modeLabelKey = (mode: DisplayMode) => 'bibleToolbar.mode' + mode.charAt(0).toUpperCase() + mode.slice(1);

interface BibleToolbarProps {
  onOpenSettings?: (section?: string) => void;
}

export function BibleToolbar({ onOpenSettings }: BibleToolbarProps) {
  const { t } = useTranslation();
  const tab = useStore(bibleStore, () => bibleStore.getActiveTab());
  const displayMode = tab?.displayMode ?? 'standard';
  const canGoBack = useStore(bibleStore, () => bibleStore.canGoBack());
  // Read as state, not through a getter, so the open menu re-renders when a
  // click inside it navigates.
  const history = useStore(bibleStore, () => bibleStore.getHistory());
  const historyIndex = useStore(bibleStore, () => bibleStore.getHistoryIndex());
  const [showHistory, setShowHistory] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const [showTranslationDialog, setShowTranslationDialog] = useState(false);
  // Phone portrait: display mode and module items (keyword marks) live in a "More" popover.
  const phonePortrait = usePhonePortrait();
  const [showMore, setShowMore] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const moreToggleRef = useRef<HTMLButtonElement>(null);
  const moreOpenRef = useRef(false);
  moreOpenRef.current = showMore;

  const numbering = useReferenceNumbering();
  if (!tab) return null;

  const handleTranslationSelect = (abbr: string) => {
    bibleStore.setTabTranslation(tab.id, abbr);
    setShowTranslationDialog(false);
  };

  // Close the history menu on an outside click. Registered for the component's
  // life with the open flag in a ref: Preact flushes effects on an animation
  // frame, so an open-triggered listener is not live for the menu's first
  // frames — the same reason the translation dialog does it this way.
  const historyOpenRef = useRef(false);
  historyOpenRef.current = showHistory;
  const historyToggleRef = useRef<HTMLButtonElement>(null);
  const historyMenuRef = useRef<HTMLDivElement>(null);
  const historyKeys = useMenuKeyboard(showHistory, setShowHistory, historyToggleRef, historyMenuRef);
  // Escape closes the menu and hands focus back to its button (B-156).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !historyOpenRef.current) return;
      setShowHistory(false);
      historyToggleRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A panel opened from inside (keyword marks) handles its own Escape first.
      if (e.key !== 'Escape' || !moreOpenRef.current || e.defaultPrevented) return;
      setShowMore(false);
      moreToggleRef.current?.focus({ preventScroll: true });
    };
    const onDown = (e: MouseEvent) => {
      if (moreOpenRef.current && moreRef.current && !moreRef.current.contains(e.target as Node)) setShowMore(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, []);
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (!historyOpenRef.current) return;
      if (historyRef.current && !historyRef.current.contains(e.target as Node)) {
        setShowHistory(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const setMode = (mode: DisplayMode) => {
    bibleStore.setDisplayMode(tab.id, mode);
    // W-056: the new layout is taller (Study interlinear), so the selected verse lands far below the
    // old scroll offset; ask the pane to bring it back into view like a navigation does.
    if (tab.studyVerse) bibleStore.scrollToVerse(tab.studyVerse);
  };

  // Navigate to previous/next chapter
  const book = tab.book ? moduleStore.getBookByNumber(tab.book) : null;
  const maxChapter = book?.chapter_count ?? 999;

  // Paging is a sequential step, so it modifies the current history entry
  // rather than leaving a breadcrumb for every chapter passed through.
  const PAGE = { replace: true } as const;

  const goToPrevChapter = () => {
    if (!tab.book || !tab.chapter) return;
    if (tab.chapter > 1) {
      bibleStore.navigateTo(tab.book, tab.chapter - 1, undefined, PAGE);
    } else if (tab.book > 1) {
      const prevBook = moduleStore.getBookByNumber(tab.book - 1);
      if (prevBook) bibleStore.navigateTo(tab.book - 1, prevBook.chapter_count, undefined, PAGE);
    }
  };

  const goToNextChapter = () => {
    if (!tab.book || !tab.chapter) return;
    if (tab.chapter < maxChapter) {
      bibleStore.navigateTo(tab.book, tab.chapter + 1, undefined, PAGE);
    } else if (tab.book < 66) {
      bibleStore.navigateTo(tab.book + 1, 1, undefined, PAGE);
    }
  };

  const canGoPrevChapter = tab.book !== null && tab.chapter !== null && (tab.book > 1 || (tab.chapter ?? 0) > 1);
  const canGoNextChapter = tab.book !== null && tab.chapter !== null && (tab.book < 66 || (tab.chapter ?? 0) < maxChapter);

  return (
    <div class="bible-toolbar">
      <div class="bible-toolbar__left">
        {/* History navigation - far left.
            The back arrow is a plain left arrow: the curved `reply` glyph read
            as "undo", and the circular `rotate-left` before it as "reload". */}
        <div class="bible-toolbar__nav" title={t('bibleToolbar.history')} ref={historyRef}>
          <button
            class="bible-toolbar__nav-btn"
            disabled={!canGoBack}
            onClick={() => bibleStore.goBack()}
            title={t('bibleToolbar.goBack')}
            aria-label={t('bibleToolbar.goBack')}
          >
            <i class="fa-solid fa-arrow-left kth-rtl-mirror" />
          </button>
          {/* No forward button: Back plus the Recent Passages menu covers it,
              and the menu says where it is going by name. */}
          <button
            class="bible-toolbar__nav-btn"
            ref={historyToggleRef}
            onKeyDown={historyKeys.onTriggerKeyDown}
            onClick={() => setShowHistory(v => !v)}
            // Without this the document-level dismissal below closes the menu a
            // beat before this button's own click would toggle it back open.
            onMouseDown={(e) => e.stopPropagation()}
            title={t('bibleToolbar.recentPassages')}
            aria-label={t('bibleToolbar.recentPassages')}
            aria-expanded={showHistory}
            aria-haspopup="menu"
            data-testid="history-dropdown-toggle"
          >
            <i class="fa-solid fa-clock-rotate-left" />
          </button>
          {showHistory && (
            <div class="bible-toolbar__history-menu" role="menu" ref={historyMenuRef} onKeyDown={historyKeys.onMenuKeyDown}>
              <div class="bible-toolbar__history-heading">{t('bibleToolbar.recentPassages')}</div>
              {history.length === 0 ? (
                <div class="bible-toolbar__history-empty">{t('bibleToolbar.noHistory')}</div>
              ) : (
                history
                  .map((entry, index) => ({ entry, index }))
                  // Most recent first: the passage a reader wants is almost
                  // always the one they just came from.
                  .reverse()
                  .map(({ entry, index }) => {
                    const isCurrent = index === historyIndex;
                    const bookName = moduleStore.getBookName(entry.book) || `Book ${entry.book}`;
                    return (
                      <button
                        key={index}
                        role="menuitem"
                        aria-current={isCurrent ? 'true' : undefined}
                        class={`bible-toolbar__history-item${isCurrent ? ' bible-toolbar__history-item--current' : ''}`}
                        onClick={() => {
                          void bibleStore.goToHistoryEntry(index);
                          setShowHistory(false);
                          // The item that had focus is about to unmount; keep focus on the menu's button.
                          historyToggleRef.current?.focus({ preventScroll: true });
                        }}
                      >
                        <span class="bible-toolbar__history-dot" aria-hidden="true" />
                        <span class="bible-toolbar__history-label">
                          <Bdi>{paneRef(entry.book, entry.chapter, entry.verse, numbering, bookName)}</Bdi>
                        </span>
                        <span class="bible-toolbar__history-module"><Bdi>{entry.moduleAbbr}</Bdi></span>
                      </button>
                    );
                  })
              )}
            </div>
          )}
        </div>

        {/* Display mode dropdown */}
        <select
          class="bible-toolbar__mode-select"
          title={t('bibleToolbar.modeHint')}
          aria-label={t('bibleToolbar.modeLabel')}
          value={displayMode}
          onChange={(e) => setMode((e.target as HTMLSelectElement).value as DisplayMode)}
        >
          {DISPLAY_MODES.map(mode => (
            <option key={mode} value={mode}>{t(modeLabelKey(mode))}</option>
          ))}
        </select>

        {/* Current reference, always visible: opens the book/chapter picker that BibleContent renders. */}
        {tab.book && tab.chapter && (
          <button
            class="bible-toolbar__btn bible-toolbar__reference-btn"
            onClick={() => bibleStore.openBookPicker()}
            title={t('bibleContent.goToBookChapter')}
            aria-label={t('bibleToolbar.currentReference', { reference: paneChapterLabel(tab.book, tab.chapter, numbering, moduleStore.getBookName(tab.book)) })}
            aria-haspopup="dialog"
            data-testid="toolbar-reference"
          >
            <Bdi>{paneChapterLabel(tab.book, tab.chapter, numbering, moduleStore.getBookName(tab.book))}</Bdi> <i class="fa-solid fa-caret-down" style={{ fontSize: '10px', opacity: 0.6 }} />
          </button>
        )}

        <button
          class="bible-toolbar__translation-btn"
          onClick={() => setShowTranslationDialog(true)}
          title={t('bibleToolbar.changeTranslation')}
          aria-label={t('bibleToolbar.translationButton', { defaultValue: 'Translation: {abbr}', abbr: tab.moduleAbbr })}
          aria-haspopup="dialog"
        >
          <Bdi>{tab.moduleAbbr}</Bdi> <i class="fa-solid fa-caret-down" style={{ fontSize: '10px', opacity: 0.6 }} />
        </button>
      </div>

      <div class="bible-toolbar__right">
        {/* Phone portrait: these are in "More" instead (one instance, so test ids and focus stay unique). */}
        {!phonePortrait && <SlotOutlet slot={readerToolbarItems} />}

        {/* Actions of active feature modules (for example Listen). */}
        <PropsSlotOutlet slot={readerToolbarActions} props={{ tab }} />
        <TextSizeButton
          target="bible"
          className="bible-toolbar__btn"
          onMoreOptions={onOpenSettings ? () => onOpenSettings('bible-font') : undefined}
        />

        {/* Phone portrait only: what does not fit on the one row. */}
        {phonePortrait && <div class="bible-toolbar__more" ref={moreRef}>
          <button
            class="bible-toolbar__btn bible-toolbar__more-btn"
            ref={moreToggleRef}
            onClick={() => setShowMore(v => !v)}
            onMouseDown={(e) => e.stopPropagation()}
            title={t('bibleToolbar.more')}
            aria-label={t('bibleToolbar.more')}
            aria-expanded={showMore}
            aria-haspopup="dialog"
            data-testid="bible-toolbar-more"
          >
            <i class="fa-solid fa-ellipsis-vertical" aria-hidden="true" />
          </button>
          {showMore && (
            <div class="bible-toolbar__more-panel" role="dialog" aria-label={t('bibleToolbar.more')}>
              <fieldset class="bible-toolbar__more-modes">
                <legend>{t('bibleToolbar.modeLabel')}</legend>
                {DISPLAY_MODES.map(mode => (
                  <label key={mode} class="bible-toolbar__more-mode">
                    <input
                      type="radio"
                      name={`bible-mode-${tab.id}`}
                      value={mode}
                      checked={displayMode === mode}
                      onChange={() => setMode(mode)}
                    />
                    <span>{t(modeLabelKey(mode))}</span>
                  </label>
                ))}
              </fieldset>
              <div class="bible-toolbar__more-items">
                <SlotOutlet slot={readerToolbarItems} />
              </div>
            </div>
          )}
        </div>}

        {/* Chapter navigation - far right (hidden on mobile) */}
        <div class="bible-toolbar__nav bible-toolbar__chapter-nav" title={t('bibleToolbar.chapter')}>
          <button
            class="bible-toolbar__nav-btn"
            disabled={!canGoPrevChapter}
            onClick={goToPrevChapter}
            title={t('bibleToolbar.prevChapter')}
          >
            <i class="fa-solid fa-chevron-left kth-rtl-mirror" />
          </button>
          <button
            class="bible-toolbar__nav-btn"
            disabled={!canGoNextChapter}
            onClick={goToNextChapter}
            title={t('bibleToolbar.nextChapter')}
          >
            <i class="fa-solid fa-chevron-right kth-rtl-mirror" />
          </button>
        </div>
      </div>

      <TranslationDialog
        isOpen={showTranslationDialog}
        onClose={() => setShowTranslationDialog(false)}
        currentAbbr={tab.moduleAbbr}
        onSelect={handleTranslationSelect}
      />
    </div>
  );
}

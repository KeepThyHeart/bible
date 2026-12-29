import { useState, useEffect, useRef, useCallback } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { BiblePane } from './components/BiblePane/BiblePane';
import { BibleTabBar } from './components/BiblePane/BibleTabBar';
import { BackBar } from './components/BiblePane/BackBar';
import { BibleToolbar } from './components/BiblePane/BibleToolbar';
import { SearchResultsPanel } from './components/Search/SearchResultsPanel';
import { MobileStudyPane } from './components/MobileStudyPane/MobileStudyPane';
import { MobileCommentaryView } from './components/MobileStudyPane/MobileCommentaryView';
import { eventBus } from './events/eventBus';
import { Header } from './components/Header';
import { SiteBanners } from './components/SiteBanners';
import { ConnectionBanner } from './components/ConnectionBanner';
import { UpdateBanner } from './components/UpdateBanner';
// PullToRefresh removed — replaced by a simple scroll wrapper. Refresh is available from Settings.
import { HomeScreen } from './components/HomeScreen';
import { DialogLayer } from './components/common/DialogLayer';
import { CompanionSlot } from './host/CompanionSlot';
import { AppSwitchSlot } from './host/AppSwitchSlot';
import { PaneHeaderButtons } from './host/PaneHeaderButtons';
import { LazyPane } from './modules/host/LazyPane';
import { StudyLayoutOutlet, phoneBackHandlers } from './host/slots';
import { ContextMenuPopup } from './components/common/ContextMenuPopup';
import { commentaryStore } from './stores/commentaryStore';
import { fireActivation } from './modules/moduleHost';
import { usePaneModes } from './modules/host/usePaneModes';
import { resolvePhoneView } from './modules/host/panes';
import { contentSwipeStep } from './utils/contentDirection';
import { parseVerseId } from './utils/verseId';
import { bibleStore } from './stores/bibleStore';
import { searchStore } from './stores/searchStore';
import { createSearchReturn } from './utils/searchReturn';
import { studyStore } from './stores/studyStore';
import { MAX_CHAPTERS } from './constants';
import { settingsStore, pxToRem } from './stores/settingsStore';
import { useStore } from './hooks/useStore';
import { openApp, studyShouldIgnoreBack } from './host/appHost';
import { clearReturnNote, getReturnNote } from './host/returnTo';
import { useAppShared, noteMobileBackPress } from './hooks/useAppShared';
import { setModalFallback } from './hooks/useModalFocus';
import { LandscapeThemeMenu } from './LandscapeThemeMenu';
import { useContextMenu } from './hooks/useContextMenu';
import type { IDataProviders } from './providers/interfaces';

interface MobileAppProps {
  providers: IDataProviders;
}

export function MobileApp({ providers }: MobileAppProps) {
  const shared = useAppShared(providers);
  const { t } = useTranslation();
  const paneModes = usePaneModes();
  const phoneViews = new Set(paneModes.filter((m) => m.phoneView).map((m) => m.id));
  const phoneViewKey = [...phoneViews].join(',');
  const showHome = useStore(bibleStore, () => bibleStore.showHome);
  const [mobileView, setMobileView] = useState<string>('home');
  const leftHanded = useStore(settingsStore, () => settingsStore.leftHandedMode);
  const searchIsOpen = useStore(searchStore, () => searchStore.isOpen);
  const searchSeq = useStore(searchStore, () => searchStore.searchSeq);
  const [navTooltip, setNavTooltip] = useState<string | null>(null);
  /** Saved scroll positions per mobile view. For the commentary view we also
   *  record the verseId the scroll position belongs to, so we can discard the
   *  restore if the user navigated to a different verse while away. */
  const savedScrollRef = useRef<Map<string, { scrollTop: number; verseId: number | null }>>(new Map());
  const phoneOpenerRef = useRef<Map<string, HTMLElement>>(new Map());
  /** A phone pane's Close: back to the Bible view, focus to whatever opened that pane (else it falls to <body>). */
  const closePhoneView = (closing: string) => {
    const opener = phoneOpenerRef.current.get(closing);
    switchMobileView('bible');
    requestAnimationFrame(() => {
      if (opener?.isConnected && (document.activeElement === document.body || !document.activeElement)) opener.focus({ preventScroll: true });
    });
  };

  /** Compute the verseId currently displayed in the commentary view, mirroring
   *  the fallback logic in MobileCommentaryView. */
  const getCommentaryVerseId = (): number | null => {
    const tab = bibleStore.getActiveTab();
    return studyStore.verseId
      || tab?.studyVerse
      || (tab?.book && tab?.chapter ? tab.book * 1000000 + tab.chapter * 1000 + 1 : null);
  };

  // Landscape theme dropdown
  // Settings can be opened from a popup item that closes as it opens ("More..."): name the control that
  // opened the popup as the place focus returns to once Settings closes.
  const openSettingsFrom = (section?: string) => {
    const from = document.activeElement;
    if (from instanceof HTMLElement && from !== document.body) {
      const themeButton = document.querySelector<HTMLElement>('.mobile-landscape-sidebar__theme-wrapper > button')
        ?? document.querySelector<HTMLElement>('.header__theme-wrapper > button');
      if (section === 'theme' && themeButton) setModalFallback(from, themeButton);
    }
    shared.openSettings(section);
  };
  const theme = useStore(settingsStore, () => settingsStore.getResolvedTheme());

  // Detect landscape orientation, preserving scroll position across rotation
  const [isLandscape, setIsLandscape] = useState(() => window.innerWidth > window.innerHeight && window.innerWidth <= 1024);
  useEffect(() => {
    const checkOrientation = () => {
      // Save scroll position before orientation change
      const wrapper = document.querySelector('.mobile-scroll-wrapper');
      const scrollTop = wrapper?.scrollTop ?? 0;
      setIsLandscape(window.innerWidth > window.innerHeight && window.innerWidth <= 1024);
      // Restore scroll position after DOM settles
      requestAnimationFrame(() => {
        const newWrapper = document.querySelector('.mobile-scroll-wrapper');
        if (newWrapper && scrollTop > 0) {
          newWrapper.scrollTop = scrollTop;
        }
      });
    };
    window.addEventListener('resize', checkOrientation);
    const mql = window.matchMedia('(orientation: landscape)');
    const handler = () => checkOrientation();
    mql.addEventListener('change', handler);
    return () => {
      window.removeEventListener('resize', checkOrientation);
      mql.removeEventListener('change', handler);
    };
  }, []);

  // Auto-switch to search view when a search is performed. `searchSeq` is in the
  // deps because `isOpen` stays true once results exist, so a repeat search from
  // another view would otherwise never fire this.
  useEffect(() => {
    if (searchIsOpen) {
      commentaryStore.setRightPaneMode('search');
      commentaryStore.expand();
      switchMobileView('search');
    }
  }, [searchIsOpen, searchSeq]);

  // When showHome becomes false (e.g., VOTD clicked), switch to bible view
  useEffect(() => {
    if (!showHome && mobileView === 'home') {
      setMobileView('bible');
    }
  }, [showHome]);

  // Auto-dismiss nav tooltip
  useEffect(() => {
    if (!navTooltip) return;
    const timer = setTimeout(() => setNavTooltip(null), 2500);
    return () => clearTimeout(timer);
  }, [navTooltip]);

  // A tapped search result remembers where it landed, so Back can show the results again (B-182).
  const searchReturnRef = useRef(createSearchReturn());
  const openedFromSearch = () => {
    searchReturnRef.current.mark(bibleStore.getActiveTab());
    switchMobileView('bible');
  };

  // Save/restore mobile-scroll-wrapper scroll position when switching views
  const switchMobileView = (wanted: typeof mobileView) => {
    const view = resolvePhoneView(wanted, phoneViews);
    // Remember what opened a view, so a pane's own Close button can hand focus back to it.
    const active = document.activeElement;
    if (view !== mobileView && active instanceof HTMLElement && active !== document.body) phoneOpenerRef.current.set(view, active);
    // Save current view's scroll position
    const wrapper = document.querySelector('.mobile-scroll-wrapper');
    if (wrapper) {
      const verseId = mobileView === 'commentary' ? getCommentaryVerseId() : null;
      savedScrollRef.current.set(mobileView, { scrollTop: wrapper.scrollTop, verseId });
    }
    if (view === 'home') {
      bibleStore.setShowHome(true);
    } else if (view === 'bible') {
      bibleStore.setShowHome(false);
    }
    setMobileView(view);
  };

  // Restore scroll position when switching back to a view
  useEffect(() => {
    const saved = savedScrollRef.current.get(mobileView);
    if (saved != null) {
      savedScrollRef.current.delete(mobileView);
      // For the commentary view, only restore if the verse hasn't changed
      // since we left — otherwise a fresh commentary page should start at top.
      if (mobileView === 'commentary' && saved.verseId !== getCommentaryVerseId()) {
        return;
      }
      requestAnimationFrame(() => {
        const wrapper = document.querySelector('.mobile-scroll-wrapper');
        if (wrapper) wrapper.scrollTop = saved.scrollTop;
      });
    }
  }, [mobileView]);

  // A pane opened from any entry point (`openPane`: Strong's popup, dictionary entry, header) raises its phone view, when it has one.
  useEffect(() => eventBus.on('pane:open', ({ paneId }) => { if (phoneViews.has(paneId)) switchMobileView(paneId); }), [mobileView, phoneViewKey]);

  // Listen for navigate-to-bible events from commentary pane
  useEffect(() => {
    const handler = () => switchMobileView('bible');
    window.addEventListener('navigate-to-bible', handler);
    return () => window.removeEventListener('navigate-to-bible', handler);
  }, [mobileView]);

  // Mobile hardware Back button support via popstate.
  // We push a dummy history entry so pressing Back fires popstate instead of
  // leaving the app, then route it through the in-app navigation stack.
  // Seed once (not per view: the handler effect below re-runs on every tab switch, and
  // seeding there grew the history by an entry per switch, B-100).
  useEffect(() => {
    if (!window.history.state?.mobileBack) window.history.pushState({ mobileBack: true }, '');
  }, []);

  useEffect(() => {
    const handlePopState = (_e: PopStateEvent) => {
      // Back out of any other app (it returns to Study, or is that app's own step): the hidden
      // Study must not also take one. (Its dummy entry is still in place.)
      if (studyShouldIgnoreBack()) return;
      // W-031: this press is handled here; the hashchange it also raises must not navigate again.
      noteMobileBackPress();
      // The entry Back landed on, read before `stayInApp` rewrites the URL.
      const landedHash = window.location.hash;

      // Whether this press was handled inside the app. If so the dummy entry is
      // re-pushed so the next Back stays in-app; on Home with nowhere to go it is
      // not, so the next Back leaves the app (B-100).
      // The new dummy entry's URL is then put back to the reader's actual location (the popped-to
      // entry's hash may differ, and the hashchange handler does not re-sync it) (W-031).
      const stayInApp = () => {
        window.history.pushState({ mobileBack: true }, '');
        bibleStore.updateHash();
      };
      // The overlays and views a press closes first; each keeps the reader where they are.
      const closeLayer = (): boolean => {
        // Priority 0: a full-screen layer a module put over the phone layout (for example a media
        // player; playback continues). A handler consumes the press by returning true.
        for (const handler of phoneBackHandlers.list()) {
          if (handler()) return true;
        }
        // Then a Study mode's sheet (the family tree; it sits beneath such a layer)
        if (studyStore.studyMode) { studyStore.closeStudyMode(); return true; }
        // Priority 1: Close topics browser overlay
        if (studyStore.topicsBrowserOpen) { studyStore.closeTopicsBrowser(); return true; }
        // Priority 2: Commentary detail → back to commentary list
        if (mobileView === 'commentary' && commentaryStore.mobileSelectedCommentary) {
          commentaryStore.setMobileSelectedCommentary(null);
          return true;
        }
        // Priority 3: Non-bible view → back to bible
        if (mobileView === 'search' || phoneViews.has(mobileView)) { switchMobileView('bible'); return true; }
        // Priority 3b: just opened from a search result: back to the results (B-182)
        if (mobileView === 'bible' && searchReturnRef.current.take(bibleStore.getActiveTab(), searchStore.isOpen)) {
          switchMobileView('search');
          return true;
        }
        return false;
      };
      if (closeLayer()) { stayInApp(); return; }

      // Sent here by another app's "open in the Bible" and the reader is still on that passage: this press is the way back
      // (the phone's own entries sit between the reader and that app's page, so the browser alone cannot do it).
      const sentFrom = getReturnNote();
      const tab = bibleStore.getActiveTab();
      const onThatPassage = !sentFrom?.at || (tab?.book === sentFrom.at.book && tab?.chapter === sentFrom.at.chapter);
      if (sentFrom && mobileView === 'bible' && onThatPassage) {
        stayInApp();
        clearReturnNote();
        void openApp(sentFrom.appId, sentFrom.route);
        return;
      }

      // Priority 4 (W-031): Back landed on a real reader entry for another passage -- a chapter
      // step pushes one browser entry per chapter while the tab's own history only replaces --
      // so follow the browser there (desktop does the same). No dummy is pushed: the landed
      // entry is a real step, and the ones below it stay reachable by further presses.
      if (mobileView === 'bible' && bibleStore.followBrowserBack(landedHash)) return;

      if (!(mobileView === 'home' && !bibleStore.canGoBack())) stayInApp();

      // Priority 5: Bible has navigation history → go back
      if (mobileView === 'bible' && bibleStore.canGoBack()) {
        bibleStore.goBack();
        return;
      }

      // Priority 6: Bible with no history → go home
      if (mobileView === 'bible') {
        switchMobileView('home');
        return;
      }

      // On home with nowhere to go: the dummy entry was just popped, so step back once more and
      // leave the app in this one press rather than needing a second (B-100).
      window.history.back();
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [mobileView]);

  // Swipe left/right navigation for Commentary mode = prev/next verse
  // (Bible mode swipe is handled by BiblePane's own touch handler on the content area)
  const swipeTouchRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const handleSwipeStart = useCallback((e: TouchEvent) => {
    const t = e.touches[0];
    swipeTouchRef.current = { x: t.clientX, y: t.clientY, time: Date.now() };
  }, []);
  const handleSwipeEnd = useCallback((e: TouchEvent) => {
    if (!swipeTouchRef.current) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - swipeTouchRef.current.x;
    const dy = t.clientY - swipeTouchRef.current.y;
    const elapsed = Date.now() - swipeTouchRef.current.time;
    swipeTouchRef.current = null;
    // Only register swipe if horizontal, fast enough, and not too vertical
    if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.6 || elapsed > 500) return;

    if (mobileView === 'commentary') {
      const sv = studyStore.verse;
      const sb = studyStore.book;
      const sc = studyStore.chapter;
      if (!sb || !sc) return;
      // Stepping verse by verse is paging, not jumping: each swipe modifies the
      // current history entry instead of leaving a breadcrumb behind it.
      const PAGE = { replace: true } as const;
      // Follows the commentary module's CONTENT direction (task 0076): in RTL text a
      // rightward swipe is "next".
      const commentaryAbbr = commentaryStore.mobileSelectedCommentary?.abbr ?? bibleStore.getActiveModule();
      if (contentSwipeStep(dx, commentaryAbbr) === 'next') {
        // Swipe toward the end of the line = next verse
        const maxVerse = bibleStore.getActiveTab()?.verses?.length || 999;
        if (sv && sv < maxVerse) bibleStore.navigateTo(sb, sc, sv + 1, PAGE);
        else {
          const maxChap = MAX_CHAPTERS[sb] || 1;
          if (sc < maxChap) bibleStore.navigateTo(sb, sc + 1, 1, PAGE);
          else if (sb < 66) bibleStore.navigateTo(sb + 1, 1, 1, PAGE);
        }
      } else {
        // Swipe toward the start of the line = previous verse
        if (sv && sv > 1) bibleStore.navigateTo(sb, sc, sv - 1, PAGE);
        else if (sc > 1) bibleStore.navigateTo(sb, sc - 1, undefined, PAGE);
        else if (sb > 1) bibleStore.navigateTo(sb - 1, MAX_CHAPTERS[sb - 1] || 1, undefined, PAGE);
      }
      // Scroll to top when viewing an individual commentary detail
      if (commentaryStore.mobileSelectedCommentary) {
        document.querySelector('.mobile-scroll-wrapper')?.scrollTo({ top: 0 });
      }
    }
  }, [mobileView]);

  useEffect(() => {
    const el = document.querySelector('.mobile-scroll-wrapper');
    if (!el) return;
    el.addEventListener('touchstart', handleSwipeStart as EventListener, { passive: true });
    el.addEventListener('touchend', handleSwipeEnd as EventListener, { passive: true });
    return () => {
      el.removeEventListener('touchstart', handleSwipeStart as EventListener);
      el.removeEventListener('touchend', handleSwipeEnd as EventListener);
    };
  }, [handleSwipeStart, handleSwipeEnd]);

  const { contextMenu, contextMenuRef, handleContextMenuAction, handleVerseAction, verseActionItems } = useContextMenu(
    shared.findVerseAtPoint,
    shared.setCopyOpen,
    switchMobileView,
  );

  const bibleStyle = {
    fontFamily: shared.fontFamily,
    fontSize: pxToRem(shared.fontSize),
    lineHeight: String(shared.lineHeight),
    '--heading-font': shared.headingFontFamily,
  } as Record<string, string>;

  // The Study text size comes from `--study-font-size` on <html> (see
  // settingsStore.applyStudyFontSize) rather than an inline size here, so the
  // Study pane's own `calc(<rem> * var(--study-font-scale))` rules follow it too.
  const commentaryStyle = {
    fontFamily: shared.studyFontFamily,
    lineHeight: String(shared.studyLineHeight),
  };

  // Shared Bible pane content (used in both portrait and landscape)
  const bibleContent = (
    <>
      <BackBar />
      <BibleToolbar onOpenSettings={shared.openSettings} />
      <div class="main-layout__bible" style={bibleStyle}>
        <BiblePane
          hideBars
          interlinearProvider={providers.interlinear}
          strongsProvider={providers.strongs}
          onStrongsClick={shared.handleStrongsClick}
          onStrongsHover={shared.handleStrongsHover}
          onStrongsLeave={shared.handleStrongsLeave}
          onOpenSettings={shared.openSettings}
          onCopyVerse={(verseId) => {
            bibleStore.adoptPreviewAsStudy(verseId);
            shared.setCopyOpen(true);
          }}
          onCommentaryVerse={(verseId) => {
            bibleStore.adoptPreviewAsStudy(verseId);
            const { bookNumber, chapter } = parseVerseId(verseId);
            commentaryStore.loadForChapter(bookNumber, chapter);
            commentaryStore.setRightPaneMode('commentary');
            commentaryStore.expand();
            switchMobileView('commentary');
          }}
        />
      </div>
    </>
  );

  // The phone views other than the fixed core ones (home, bible, search) are the
  // `paneModes` that opt in with `phoneView`; the registry decides which exist.
  const phoneComponents: Record<string, () => unknown> = {
    study: () => (
      <MobileStudyPane providers={providers} onStrongsClick={shared.handleStrongsClick} onStrongsHover={shared.handleStrongsHover} onStrongsLeave={shared.handleStrongsLeave} onOpenSettings={shared.openSettings} onNavigateBible={() => switchMobileView('bible')} />
    ),
    commentary: () => (
      <MobileCommentaryView providers={providers} onNavigateBible={() => switchMobileView('bible')} onOpenSettings={shared.openSettings} />
    ),
  };
  const renderPhoneView = (view: string) => {
    if (!phoneViews.has(view)) return null;
    // Built-in phone views are components above; a module's pane is its lazy `pane:<id>` view.
    const render = phoneComponents[view] ?? (() => (
      <LazyPane
        id={view}
        props={{
          providers,
          showTagGraph: false,
          onStrongsClick: shared.handleStrongsClick,
          onStrongsHover: shared.handleStrongsHover as never,
          onStrongsLeave: shared.handleStrongsLeave,
          onOpenSettings: shared.openSettings as never,
          onNavigateBible: () => switchMobileView('bible'),
          onClosePhone: () => closePhoneView(view),
        }}
      />
    ));
    return (
      <div class="main-layout__right-pane" style={commentaryStyle}>
        {render() as never}
      </div>
    );
  };

  useEffect(() => {
    if (phoneViews.has(mobileView)) fireActivation('onPanel:' + mobileView);
  }, [mobileView]);

  // A module switched off while its phone view is showing: fall back rather than render nothing.
  const resolvedView = resolvePhoneView(mobileView, phoneViews);
  useEffect(() => {
    if (resolvedView !== mobileView) {
      if (resolvedView === 'bible') bibleStore.setShowHome(false);
      setMobileView(resolvedView);
    }
  }, [resolvedView, mobileView]);

  // On mobile the entire content area is one scroll container.
  // Header, tab bar, and toolbar are siblings inside it.
  // The tab bar uses position:sticky to stay pinned while the
  // header and toolbar scroll away naturally with the content.
  //
  // In landscape: tabs go to a left sidebar, content scrolls in center,
  // Bible/Commentary/Search nav buttons go vertical on right.
  return (
    <div class={`app app--mobile app--mobile-${mobileView}${isLandscape ? ' app--mobile-landscape' : ''}`}>
      {isLandscape ? (
        <>
          {/* Left sidebar: header + actions + tab bars */}
          <div class="mobile-landscape-sidebar">
            <div class="mobile-landscape-sidebar__header">
              <i class="fa-solid fa-book-bible" /> {t('app.name')}
            </div>
            <div class="mobile-landscape-sidebar__actions">
              <AppSwitchSlot className="mobile-landscape-sidebar__action-btn" />
              <LandscapeThemeMenu
                theme={theme}
                onSelect={(value) => settingsStore.setTheme(value)}
                onMore={() => openSettingsFrom('theme')}
              />
              <button
                class="mobile-landscape-sidebar__action-btn"
                onClick={() => window.location.reload()}
                title={t('header.refresh')}
              >
                <i class="fa-solid fa-rotate-right" />
              </button>
              <PaneHeaderButtons className="mobile-landscape-sidebar__action-btn" />
              <button
                class="mobile-landscape-sidebar__action-btn"
                onClick={() => shared.setHelpOpen(true)}
                title={t('header.help')}
              >
                <i class="fa-solid fa-circle-question" />
              </button>
              <button
                class="mobile-landscape-sidebar__action-btn"
                onClick={() => shared.openSettings()}
                title={t('header.settings')}
              >
                <i class="fa-solid fa-gear" />
              </button>
            </div>
            {mobileView === 'bible' && <BibleTabBar vertical hideHome />}
          </div>
          {/* Center: scrollable content (no tab bars, those are in sidebar) */}
          <div class="mobile-scroll-wrapper">
            <SiteBanners />
            <ConnectionBanner />
            <UpdateBanner />
            <main class="app-main" id="main-content" tabIndex={-1}>
              {mobileView === 'home' && <HomeScreen onNavigate={switchMobileView} />}
              {mobileView === 'bible' && bibleContent}
              {mobileView === 'search' && (
                <div class="main-layout__right-pane" style={commentaryStyle}>
                  <SearchResultsPanel onNavigate={openedFromSearch} onOpenStrongsEntry={shared.handleStrongsClick} />
                </div>
              )}
              {renderPhoneView(mobileView)}
            </main>
          </div>
        </>
      ) : (
        <div class="mobile-scroll-wrapper">
          <Header
            onSettingsClick={(section) => openSettingsFrom(section)}
            onHelpClick={() => shared.setHelpOpen(true)}
            onLogoClick={() => switchMobileView('home')}
          />
          <SiteBanners />
          <ConnectionBanner />
          <UpdateBanner />
          <main class="app-main" id="main-content" tabIndex={-1}>
            {mobileView === 'home' && <HomeScreen onNavigate={switchMobileView} />}
            {mobileView === 'bible' && (
              <>
                <BibleTabBar hideHome />
                {bibleContent}
              </>
            )}
            {mobileView === 'search' && (
              <div class="main-layout__right-pane" style={commentaryStyle}>
                <SearchResultsPanel onNavigate={openedFromSearch} onOpenStrongsEntry={shared.handleStrongsClick} />
              </div>
            )}
            {renderPhoneView(mobileView)}
          </main>
        </div>
      )}
      {navTooltip && (
        <div class="mobile-nav-tooltip" onClick={() => setNavTooltip(null)}>
          {navTooltip}
        </div>
      )}
      <StudyLayoutOutlet layout="phone" placement="dock" onOpenSettings={shared.openSettings} />
      {/* Above the nav, so the presenter's thumb targets are the closest thing to the thumb. */}
      <CompanionSlot compact />
      <nav class={`mobile-nav${leftHanded ? ' mobile-nav--left-handed' : ''}`} aria-label={t('a11y.mobileNav', 'Main navigation')}>
        {[
          { view: 'home' as const, icon: 'fa-solid fa-house', label: 'mobileNav.home' },
          { view: 'study' as const, icon: 'fa-solid fa-bookmark', label: 'mobileNav.study' },
          { view: 'bible' as const, icon: 'fa-solid fa-book-bible', label: 'mobileNav.read' },
          { view: 'commentary' as const, icon: 'fa-solid fa-comment-dots', label: 'mobileNav.commentary' },
          { view: 'search' as const, icon: 'fa-solid fa-magnifying-glass', label: 'mobileNav.search' },
        ].filter((item) => resolvePhoneView(item.view, phoneViews) === item.view).map((item) => (
          <button
            key={item.view}
            class={`mobile-nav__btn ${mobileView === item.view ? 'mobile-nav__btn--active' : ''}`}
            onClick={() => switchMobileView(item.view)}
            aria-current={mobileView === item.view ? 'page' : undefined}
            data-testid={`mobile-nav-${item.view}`}
          >
            <i class={item.icon} />
            <span>{t(item.label)}</span>
          </button>
        ))}
      </nav>
      <StudyLayoutOutlet layout="phone" placement="overlay" onOpenSettings={shared.openSettings} />
      <DialogLayer
        settingsOpen={shared.settingsOpen}
        setSettingsOpen={shared.setSettingsOpen}
        settingsSection={shared.settingsSection}
        helpOpen={shared.helpOpen}
        setHelpOpen={shared.setHelpOpen}
        feedbackOpen={shared.feedbackOpen}
        setFeedbackOpen={shared.setFeedbackOpen}
        copyOpen={shared.copyOpen}
        setCopyOpen={shared.setCopyOpen}
        strongsPopup={shared.strongsPopup}
        setStrongsPopup={shared.setStrongsPopup}
        strongsTooltip={shared.strongsTooltip}
      />
      <StudyLayoutOutlet layout="phone" placement="dialogs" onOpenSettings={shared.openSettings} />
      {contextMenu && (
        <ContextMenuPopup
          x={contextMenu.x}
          y={contextMenu.y}
          menuRef={contextMenuRef}
          onAction={handleContextMenuAction}
          actions={verseActionItems}
          onVerseAction={handleVerseAction}
        />
      )}
    </div>
  );
}

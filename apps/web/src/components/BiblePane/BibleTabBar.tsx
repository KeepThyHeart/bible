import { useState, useEffect, useRef } from 'preact/hooks';
import {
  DndContext,
  closestCenter,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
  SortableContext,
  horizontalListSortingStrategy,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import type { Modifier } from '@dnd-kit/core';
import { SortableTab, tabKeyDown, tablistKeyDown, focusAfterTabClose } from '../common/SortableTab';
import { PropsSlotOutlet, readerTabBadges } from '../../host/slots';
import { bibleStore, BibleTab } from '../../stores/bibleStore';
import { useStore } from '../../hooks/useStore';
import { BookChapterPicker } from './BookChapterPicker';
import { paneChapterLabel } from '../../utils/paneNumbering';
import { useReferenceNumbering } from '../../utils/referenceNumbering';
import { getLocalizedBookName } from '../../utils/bookNames';
import { useTranslation } from 'react-i18next';
import { scrollStart, setScrollStart } from '@bible/core/browser';
import { useDirection, Bdi } from '@bible/ui';

/** Restrict dragging to horizontal axis only (no vertical movement) */
const restrictToHorizontalAxis: Modifier = ({ transform }) => ({
  ...transform,
  y: 0,
});

interface BibleTabBarProps {
  /** Use vertical sorting strategy (e.g. landscape sidebar) */
  vertical?: boolean;
  /** Hide the home button (e.g. mobile has home in bottom nav) */
  hideHome?: boolean;
}

export function BibleTabBar({ vertical, hideHome }: BibleTabBarProps) {
  const { t } = useTranslation();
  const uiDir = useDirection();
  const numbering = useReferenceNumbering();
  const tabs = useStore(bibleStore, () => bibleStore.tabs);
  const activeTabId = useStore(bibleStore, () => bibleStore.activeTabId);
  const [showNewTabPicker, setShowNewTabPicker] = useState(false);
  /**
   * Tab whose passage is being changed via double-click.
   *
   * Changing the open passage is the single most common thing a reader does, so
   * it is reachable several ways: the chapter heading, the reference box, the
   * header field — and now the tab itself, which is what a tab's own label
   * looks like it should do.
   */
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const isDndActive = useRef(false);

  // Auto-scroll active tab into view
  useEffect(() => {
    if (!barRef.current || !activeTabId) return;
    requestAnimationFrame(() => {
      const activeEl = barRef.current?.querySelector('.bible-tab-bar__tab--active') as HTMLElement | null;
      const bar = barRef.current;
      if (activeEl && bar) {
        // Scrolled by hand, not with `scrollIntoView`: Chrome treats that as moving the
        // keyboard's starting point, so the first Tab on load began in the tab strip
        // instead of at the skip links / header.
        const a = activeEl.getBoundingClientRect();
        const b = bar.getBoundingClientRect();
        const delta = (lo: number, hi: number, blo: number, bhi: number) => (lo < blo ? lo - blo : hi > bhi ? hi - bhi : 0);
        const left = delta(a.left, a.right, b.left, b.right);
        const top = delta(a.top, a.bottom, b.top, b.bottom);
        // U-137: when the active tab fits with the strip at its start, stay at the start
        // (Home and "+" visible) instead of scrolling just far enough to show the tab.
        const reach = scrollStart(bar, uiDir) + (uiDir === 'rtl' ? b.right - a.left : a.right - b.left);
        if (!vertical && left && reach <= bar.clientWidth) setScrollStart(bar, 0, uiDir);
        else if (left || top) bar.scrollBy({ left, top, behavior: 'smooth' });
      }
    });
  }, [activeTabId, tabs.length]);

  // Manual touch scrolling: tabs need touch-action:none for dnd-kit, so we
  // handle scroll ourselves. Quick swipes scroll; 500ms holds drag.
  // Handles horizontal scrolling in portrait and vertical scrolling in landscape.
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    let startX = 0;
    let startY = 0;
    let startScrollOffset = 0; // distance from the inline-start edge (scrollStart)
    let startScrollTop = 0;

    const onTouchStart = (e: TouchEvent) => {
      if (isDndActive.current) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startScrollOffset = scrollStart(bar, uiDir);
      startScrollTop = bar.scrollTop;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (isDndActive.current) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (vertical) {
        if (Math.abs(dy) > 5) {
          bar.scrollTop = startScrollTop - dy;
        }
      } else {
        if (Math.abs(dx) > 5) {
          // Dragging content toward inline-start scrolls toward inline-end, so the
          // physical finger delta flips sign in RTL.
          // rtl-physical: dx is a physical pointer delta
          setScrollStart(bar, startScrollOffset - (uiDir === 'rtl' ? -dx : dx), uiDir);
        }
      }
    };

    bar.addEventListener('touchstart', onTouchStart, { passive: true });
    bar.addEventListener('touchmove', onTouchMove, { passive: true });
    return () => {
      bar.removeEventListener('touchstart', onTouchStart);
      bar.removeEventListener('touchmove', onTouchMove);
    };
  }, [vertical, uiDir]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 500, tolerance: 5 } }),
  );

  const getTabInfo = (tab: BibleTab): { title: string; subtitle: string } => {
    if (!tab.book || !tab.chapter) return { title: 'New Tab', subtitle: tab.moduleAbbr };
    const title = paneChapterLabel(tab.book, tab.chapter, numbering, getLocalizedBookName(tab.book));
    return { title, subtitle: tab.moduleAbbr };
  };

  const handleNewTabSelect = (book: number, chapter: number, verse?: number, endVerse?: number) => {
    bibleStore.addTabWithPassage(bibleStore.getActiveModule(), book, chapter, verse, endVerse);
    setShowNewTabPicker(false);
  };

  const editingTab = editingTabId ? tabs.find(tb => tb.id === editingTabId) : undefined;

  const handleEditSelect = (book: number, chapter: number, verse?: number, endVerse?: number) => {
    if (editingTabId) {
      bibleStore.setShowHome(false);
      bibleStore.setActiveTab(editingTabId);
      bibleStore.navigateTo(book, chapter, verse, { endVerse });
    }
    setEditingTabId(null);
  };

  const handleDragStart = () => {
    isDndActive.current = true;
  };

  const handleDragEnd = (event: DragEndEvent) => {
    isDndActive.current = false;
    const { active, over } = event;
    if (over && active.id !== over.id) {
      bibleStore.reorderTabs(active.id as string, over.id as string);
    }
  };

  const handleDragCancel = () => {
    isDndActive.current = false;
  };

  const showHome = useStore(bibleStore, () => bibleStore.showHome);

  return (
    <div class="bible-tab-bar" ref={barRef}>
      {/* Only the tabs live in the tablist (`display: contents` keeps the strip's flex layout);
          the "+" button and the pickers are siblings. */}
      <div role="tablist" style={{ display: 'contents' }} aria-label={t('bibleTabBar.tabs', { defaultValue: 'Bible tabs' })}>
      {!hideHome && (
        <button
          class={`bible-tab-bar__home ${showHome ? 'bible-tab-bar__home--active' : ''}`}
          role="tab"
          aria-selected={showHome}
          tabIndex={showHome || !tabs.length ? 0 : -1}
          onClick={() => bibleStore.setShowHome(true)}
          onKeyDown={tablistKeyDown}
          aria-label={t('bibleTabBar.home')}
          title={t('bibleTabBar.home')}
        >
          <i class="fa-solid fa-house" />
        </button>
      )}
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={vertical ? undefined : [restrictToHorizontalAxis]} onDragStart={handleDragStart} onDragEnd={handleDragEnd} onDragCancel={handleDragCancel}>
        <SortableContext items={tabs.map(t => t.id)} strategy={vertical ? verticalListSortingStrategy : horizontalListSortingStrategy}>
          {tabs.map(tab => {
            const { title, subtitle } = getTabInfo(tab);
            const isActive = tab.id === activeTabId && !showHome;
            const activate = () => { bibleStore.setShowHome(false); bibleStore.setActiveTab(tab.id); };
            const closeTab = (list: Element | null) => {
              bibleStore.removeTab(tab.id);
              focusAfterTabClose(list, '.bible-tab-bar__home, .bible-tab-bar__add');
            };
            // Roving tabindex: one stop in the strip (the Home tab when Home is shown).
            const rovingStop = hideHome || !showHome ? (activeTabId && tabs.some(x => x.id === activeTabId) ? tab.id === activeTabId : tab.id === tabs[0].id) : false;
            return (
              <SortableTab
                key={tab.id}
                id={tab.id}
                class={`bible-tab-bar__tab ${isActive ? 'bible-tab-bar__tab--active' : ''}`}
                onClick={activate}
                onDblClick={() => setEditingTabId(tab.id)}
                presentational
              >
                <div
                  class="bible-tab-bar__tab-content"
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={rovingStop ? 0 : -1}
                  onKeyDown={tabKeyDown(activate, tabs.length > 1 ? closeTab : undefined)}
                >
                  <span class="bible-tab-bar__tab-title">
                    <PropsSlotOutlet slot={readerTabBadges} props={{ tabId: tab.id }} />
                    <Bdi>{title}</Bdi>
                  </span>
                  <span class="bible-tab-bar__tab-subtitle"><Bdi>{subtitle}</Bdi></span>
                </div>
                {tabs.length > 1 && (
                  <button
                    class="bible-tab-bar__close"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab((e.currentTarget as HTMLElement).closest('[role="tablist"]'));
                    }}
                    aria-label={t('bibleTabBar.closeTabNamed', { title, defaultValue: `Close ${title}` })}
                    title={t('bibleTabBar.closeTabNamed', { title, defaultValue: `Close ${title}` })}
                  >
                    <i class="fa-solid fa-xmark fa-xs" />
                  </button>
                )}
              </SortableTab>
            );
          })}
        </SortableContext>
      </DndContext>
      </div>
      <button
        class="bible-tab-bar__add"
        onClick={() => setShowNewTabPicker(true)}
        title={t('bibleTabBar.newTab')}
        aria-label={t('bibleTabBar.newTab')}
      >
        +
      </button>

      <BookChapterPicker
        isOpen={showNewTabPicker}
        onClose={() => setShowNewTabPicker(false)}
        onSelect={handleNewTabSelect}
      />

      {/* Double-click a tab to change its passage. */}
      <BookChapterPicker
        isOpen={!!editingTab}
        onClose={() => setEditingTabId(null)}
        onSelect={handleEditSelect}
        currentBook={editingTab?.book ?? null}
        currentChapter={editingTab?.chapter ?? null}
        moduleAbbr={editingTab?.moduleAbbr}
        onChangeTranslation={(abbr) => {
          if (editingTab) bibleStore.setTabTranslation(editingTab.id, abbr);
        }}
      />
    </div>
  );
}

// Store synchronization wiring.
//
// This is the ONLY module under `stores/` that is allowed to import multiple
// stores. It exists so the individual stores can stay independent and free
// of cross-store imports.
//
// Responsibilities:
//   1. Install cross-store bridge implementations (see crossStoreBridge.ts)
//      that let one store call into another without a compile-time dependency.
//   2. Wire reactive `when-context` publishers that recompute whenever any
//      of the relevant stores change.
//
// `wireStoreSync()` must be called exactly once at app startup, before any
// component renders that depends on the bridges or when-context flags. The
// current call site is `App.tsx`.

import { isEnabled } from '../settings/featureFlags';
import { clearVerseFetchCacheFor } from '../services/verseFetchCache';
import { useBibleStore } from './useBibleStore';
import { useCommentaryStore } from './useCommentaryStore';
import { useDictionaryStore } from './useDictionaryStore';
import { useBookStore } from './useBookStore';
import { useBookmarkStore } from './useBookmarkStore';
import { useHighlightStore } from './useHighlightStore';
import { useNotesStore } from './useNotesStore';
import { useStudyStore } from './useStudyStore';
import { useTopicsStore } from './useTopicsStore';
import { DEFAULT_PANEL_ID } from './helpers/panelStateHelpers';
import { syncPanesWithVerse } from './syncPanesWithVerse';
import { libraryChangeListeners } from '../modules/host/hostListeners';
import { whenContextService } from '../services/WhenContextService';
import { useLayoutStore } from './useLayoutStore';
import { installSearchPanelInvariant } from './searchPanelInvariant';
import { installSearchTabsSync } from './searchTabsSync';
import { useSessionStore } from './useSessionStore';
import { useModuleStore } from './module/useModuleStore';
import {
  setNotifyLibraryChanged,
  setNavigateToVerseInPrimary,
  setPreviewVerseInPrimary,
  setResolvePrimaryBibleVerseId,
  setResolveOpenModuleAbbreviations,
  setResolveInstalledModuleId,
  setResolveActiveBibleModule,
} from './crossStoreBridge';

let wired = false;

/**
 * The verse a Bible pane in *another* window last navigated to.
 *
 * Only meaningful while this window has no Bible panel of its own - see
 * `setResolvePrimaryBibleVerseId` below.
 */
let detachedBibleVerseId: number | null = null;

/**
 * Refresh the Bible store after the set of installed Bibles changed, and seed
 * the reading pane when this was the first Bible.
 */
async function refreshBibles(): Promise<void> {
  await useBibleStore.getState().loadAvailableBibles();

  // A Bible that was just uninstalled must not keep being shown in open tabs:
  // move them to the default Bible (B-030). Skipped while the installed list is
  // empty, which may just mean it failed to load.
  {
    const bibleState = useBibleStore.getState();
    const installed = bibleState.availableBibles;
    const fallback = installed.find(b => b.abbreviation === bibleState.getDefaultBible()) ?? installed[0];
    if (fallback) {
      const isInstalled = (abbr: string): boolean => installed.some(b => b.abbreviation === abbr);
      for (const [panelId, ps] of bibleState.panels) {
        for (const tab of ps.openTabs) {
          if (tab.abbreviation && !isInstalled(tab.abbreviation)) {
            bibleState.changeTabVersion(panelId, tab.tabId, fallback.abbreviation, fallback.name);
          }
        }
      }
    }
  }

  // A tab whose chapter failed to load because its Bible was not installed
  // yet - restored from the session before the module was registered or
  // downloaded - is retried now that it is. Without this the pane kept showing
  // the "not found" error until the reader re-selected the same translation.
  {
    const bibleState = useBibleStore.getState();
    const installed = new Set(bibleState.availableBibles.map(b => b.abbreviation));
    const retries: Promise<void>[] = [];
    for (const [panelId, ps] of bibleState.panels) {
      for (const tab of ps.openTabs) {
        if (!ps.errorByTab.get(tab.tabId) || !installed.has(tab.abbreviation)) continue;
        retries.push(bibleState.loadChapterForTab(panelId, tab.tabId, tab.abbreviation, tab.book, tab.chapter));
      }
    }
    await Promise.allSettled(retries);
  }

  // Seed the reading pane only from the true empty state: no Bible open in any
  // panel, and the saved session (which may be about to restore tabs) already
  // loaded and not staged for that panel. Anything else already has - or is
  // about to have - a Bible, and swapping it out would be wrong.
  if (!useSessionStore.getState().isSessionLoaded) return;
  const bibleState = useBibleStore.getState();
  let target: string | undefined;
  for (const [panelId, ps] of bibleState.panels) {
    if (ps.openTabs.length > 0) return;
    if (target === undefined && !bibleState.sessionPanelStates.has(panelId)) target = panelId;
  }
  if (target !== undefined) {
    await bibleState.loadInitialData(target);
  }
}

/**
 * Install all cross-store bridges and reactive subscriptions.
 *
 * Safe to call more than once; subsequent calls are a no-op. Tests that need
 * a clean slate can import and call the individual setters from
 * `crossStoreBridge.ts` to reset them.
 */
export function wireStoreSync(): void {
  if (wired) return;
  wired = true;

  // ==========================================================================
  // Cross-store bridges (imperative calls)
  // ==========================================================================

  // The module store raises this once an install/uninstall/update has finished.
  // Every store that caches "what is installed" for its own pane must hear it,
  // or the pane keeps saying "nothing installed" until the app restarts - which
  // is exactly what a first-time user sees after installing from first run.
  // A changed set of Bibles reaches the Bible store (translation picker and,
  // when the very first Bible was just installed, the reading pane's seeding);
  // commentaries, dictionaries and books reach their own stores.
  // The main process registers modules on its own too: the startup scan picks
  // up module files on disk that the registry did not list. Reloading the
  // installed list raises notifyLibraryChanged below for every type that
  // changed, which is what refreshes the panes.
  window.electron?.moduleManager?.onLibraryChanged?.(() => {
    void useModuleStore.getState().loadInstalledModules();
  });

  setNotifyLibraryChanged(async (change) => {
    libraryChangeListeners.emit(); // feature modules refresh what depends on installed data (a semantic pack may have arrived or left)
    const changed = new Set(change.moduleTypes);
    const refreshes: Promise<unknown>[] = [];

    if (changed.has('commentary')) {
      refreshes.push(useCommentaryStore.getState().loadAvailableCommentaries());
    }
    if (changed.has('dictionary') || changed.has('lexicon')) {
      refreshes.push(useDictionaryStore.getState().loadAvailableDictionaries());
    }
    if (changed.has('book') || changed.has('devotional')) {
      refreshes.push(useBookStore.getState().loadAvailableBooks());
    }
    if (changed.has('bible')) {
      refreshes.push(refreshBibles());
    }
    // allSettled: one store failing to refresh must not leave the rest stale.
    await Promise.allSettled(refreshes);

    // Modules updated in place keep their abbreviation, so open panes would
    // keep showing the content they loaded from the old version. Reload them
    // once the lists are fresh. User data (highlights, notes) is not touched.
    const updated = change.updatedAbbreviations ?? [];
    if (updated.length === 0) return;
    // Cached verse text (hover previews, note expansions) is per abbreviation, so drop the old version's.
    clearVerseFetchCacheFor(updated);
    const reloads: Promise<unknown>[] = [];
    if (changed.has('bible')) {
      const updatedSet = new Set(updated);
      // The update registered a new numeric module id; tabs keep the old one
      // (used to key bookmarks and highlights) until it is refreshed here.
      const fresh = new Map(useBibleStore.getState().availableBibles.map(b => [b.abbreviation, b.module_id]));
      const panels = new Map(useBibleStore.getState().panels);
      for (const [panelId, ps] of panels) {
        if (!ps.openTabs.some(t => updatedSet.has(t.abbreviation) && fresh.get(t.abbreviation) !== undefined)) continue;
        panels.set(panelId, {
          ...ps,
          openTabs: ps.openTabs.map(t =>
            updatedSet.has(t.abbreviation) && fresh.get(t.abbreviation) !== undefined
              ? { ...t, moduleId: fresh.get(t.abbreviation) }
              : t),
        });
      }
      useBibleStore.setState({ panels });
      const bibleState = useBibleStore.getState();
      for (const [panelId, ps] of bibleState.panels) {
        for (const tab of ps.openTabs) {
          if (!updatedSet.has(tab.abbreviation)) continue;
          reloads.push(bibleState.loadChapterForTab(panelId, tab.tabId, tab.abbreviation, tab.book, tab.chapter));
        }
      }
    }
    if (changed.has('commentary')) reloads.push(useCommentaryStore.getState().reloadModules(updated));
    if (changed.has('dictionary') || changed.has('lexicon')) reloads.push(useDictionaryStore.getState().reloadModules(updated));
    if (changed.has('book') || changed.has('devotional')) reloads.push(useBookStore.getState().reloadModules(updated));
    await Promise.allSettled(reloads);
  });

  // Commentary slices call this when the user clicks a verse in the
  // commentary and we want the Bible pane to follow along.
  setNavigateToVerseInPrimary((verseId: number) => {
    useBibleStore.getState().navigateToVerseInPrimary(verseId);
  });

  // Scripture *links* preview rather than select: the reader is glancing at
  // a cross-reference, not choosing a new subject, so the panes that follow
  // `selectedVerseId` stay where they are. See `bible/slices/previewSlice.ts`.
  setPreviewVerseInPrimary((verseId: number, endVerseId?: number) => {
    const bibleState = useBibleStore.getState();
    const panelId = useLayoutStore.getState().lastActiveBiblePanelId
      ?? bibleState.panels.keys().next().value;
    if (!panelId) {
      // No Bible panel yet - `navigateToVerseInPrimary` knows how to make one,
      // and a freshly opened panel has nothing to preserve anyway.
      void bibleState.navigateToVerseInPrimary(verseId);
      return;
    }
    void bibleState.navigateToPreview(panelId, verseId, endVerseId);

    // The study panes are *offered* the verse rather than moved to it, so
    // adopting a side trip as the new subject stays one click away. Notes are
    // deliberately not offered: a note is something the reader wrote about a
    // verse, and nothing about glancing at a cross-reference asks to open a
    // different one.
    useStudyStore.getState().suggestPanelsWithVerse(verseId);
    useTopicsStore.getState().suggestPanelsWithVerse(verseId);
  });

  // Commentary `openCommentary` falls back to the primary Bible panel's
  // currently-active verse when the commentary panel has no verse yet.
  //
  // With the Bible pane popped out there is no Bible panel in this window at
  // all; returning null there would make opening a commentary here appear to
  // do nothing - the tab is added, but no entry is ever loaded for it.
  // `detachedBibleVerseId` is the verse the detached Bible window last
  // reported, which is what "the Bible pane's verse" means in that layout.
  setResolvePrimaryBibleVerseId(() => {
    const bibleState = useBibleStore.getState();
    const primaryPanel = bibleState.panels.values().next().value;
    if (!primaryPanel) return detachedBibleVerseId;
    const activeTab = primaryPanel.openTabs[primaryPanel.activeTabIndex];
    if (!activeTab) return detachedBibleVerseId;
    const verses = primaryPanel.versesByTab.get(activeTab.tabId) || [];
    if (verses.length === 0) return detachedBibleVerseId;
    return verses[0].verse_id;
  });

  // Follow along with a Bible pane that lives in another window.
  //
  // main.ts forwards every window's verse change to every *other* window, so
  // this fires when a detached Bible window navigates. The study panes are
  // moved the same way a click in a docked Bible pane moves them; nothing here
  // touches this window's own Bible panels, which have their own verse.
  window.electron?.window?.onVerseChanged?.((verseId: number) => {
    detachedBibleVerseId = verseId;
    syncPanesWithVerse(verseId);
  });

  // A popped-out Notes pane in Chapter mode follows the chapter the main Bible pane has loaded.
  // Chapter moves are not verse picks (no `verse-changed`), so announce them on their own channel.
  // Mirrors `usePrimaryBibleChapter`: the first verse of the primary panel's active tab, standing
  // down while a cross-reference preview shows.
  let lastAnnouncedChapterVerse: number | null = null;
  useBibleStore.subscribe((state) => {
    const panel = state.panels.values().next().value;
    if (!panel || (panel.previewVerseId ?? null) !== null) return;
    const tab = panel.openTabs[panel.activeTabIndex];
    const verses = tab ? panel.versesByTab.get(tab.tabId) : undefined;
    const first = verses && verses.length > 0 && verses[0].verse_id ? verses[0].verse_id : null;
    // Only Chapter mode's Follow listens to this: nothing to announce while the flag is off.
    if (!isEnabled('chapterNotes')) return;
    if (first === null || first === lastAnnouncedChapterVerse) return;
    lastAnnouncedChapterVerse = first;
    window.electron?.window?.broadcastChapterChange?.(first)?.catch?.(() => { /* no listeners is fine */ });
  });

  // Search store uses this to gather the full set of open module
  // abbreviations (Bible + Commentary) for the `allOpenModules` scope.
  // The translation of the Bible pane the reader last used: a word study's
  // default module.
  setResolveActiveBibleModule(() => {
    const panels = useBibleStore.getState().panels;
    const lastId = useLayoutStore.getState().lastActiveBiblePanelId;
    const ps = (lastId && panels.get(lastId)) || panels.values().next().value;
    return ps?.openTabs?.[ps.activeTabIndex]?.abbreviation;
  });

  setResolveOpenModuleAbbreviations(() => {
    const bibleStore = useBibleStore.getState();
    const commentaryStore = useCommentaryStore.getState();
    const seen = new Set<string>();
    const result: string[] = [];
    const collect = (abbr: string): void => {
      if (!seen.has(abbr)) {
        seen.add(abbr);
        result.push(abbr);
      }
    };
    bibleStore.panels.forEach(ps => {
      ps.openTabs.forEach(tab => collect(tab.abbreviation));
    });
    commentaryStore.panels.forEach(ps => {
      ps.openTabs.forEach(tab => collect(tab.abbreviation));
    });
    return result;
  });

  // The search store looks up a hit module's F8 keyword-index status (task
  // 0033) by numeric module id; the search results themselves only carry the
  // abbreviation.
  setResolveInstalledModuleId((abbreviation) => {
    const match = useModuleStore
      .getState()
      .installedModules.find((m) => m.abbreviation === abbreviation);
    return typeof match?.module_id === 'number' ? match.module_id : undefined;
  });

  // The search store opens or focuses each search session's own dockview tab
  // once it has results, focusing a tab activates its session, and each tab's
  // query is kept in the saved layout (task 0210; see searchTabsSync.ts)...
  installSearchTabsSync();
  // ...and no search tab outlives its search, whichever path cleared it.
  installSearchPanelInvariant();

  // ==========================================================================
  // When-context publishers (reactive subscriptions)
  // ==========================================================================
  //
  // Each publisher reads across two stores and writes a single flag into
  // WhenContextService. They are recomputed whenever either contributing
  // store changes, which is why they live here instead of inside one store.

  const getSelectedVerseId = (): number | null => {
    const bibleState = useBibleStore.getState();
    let ps = bibleState.panels.get(DEFAULT_PANEL_ID);
    if (!ps) {
      const firstKey = bibleState.panels.keys().next().value;
      if (firstKey) ps = bibleState.panels.get(firstKey);
    }
    return ps?.selectedVerseId ?? null;
  };

  // ---- selectedVerseIsBookmarked ----
  const publishSelectedVerseIsBookmarked = (): void => {
    const verseId = getSelectedVerseId();
    const flag =
      verseId !== null && useBookmarkStore.getState().bookmarkedVerses.has(verseId);
    whenContextService.set('selectedVerseIsBookmarked', flag);
  };
  publishSelectedVerseIsBookmarked();
  useBookmarkStore.subscribe(publishSelectedVerseIsBookmarked);
  useBibleStore.subscribe(publishSelectedVerseIsBookmarked);

  // ---- selectedVerseHasHighlight ----
  const publishSelectedVerseHasHighlight = (): void => {
    const verseId = getSelectedVerseId();
    if (verseId === null) {
      whenContextService.set('selectedVerseHasHighlight', false);
      return;
    }
    const map = useHighlightStore.getState().highlightsByModule;
    for (const highlights of map.values()) {
      for (const h of highlights) {
        if (h.coversVerse(verseId)) {
          whenContextService.set('selectedVerseHasHighlight', true);
          return;
        }
      }
    }
    whenContextService.set('selectedVerseHasHighlight', false);
  };
  publishSelectedVerseHasHighlight();
  useHighlightStore.subscribe(publishSelectedVerseHasHighlight);
  useBibleStore.subscribe(publishSelectedVerseHasHighlight);

  // ---- selectedVerseHasNote ----
  const publishSelectedVerseHasNote = (): void => {
    const verseId = getSelectedVerseId();
    if (verseId === null) {
      whenContextService.set('selectedVerseHasNote', false);
      return;
    }
    const notesState = useNotesStore.getState();
    // Prefer noteSummaries (lightweight) but fall back to verseNotes if empty.
    const summaries = notesState.noteSummaries;
    if (summaries.length > 0) {
      for (const s of summaries) {
        const start = s.verseIdStart;
        const end = s.verseIdEnd ?? start;
        if (verseId >= start && verseId <= end) {
          whenContextService.set('selectedVerseHasNote', true);
          return;
        }
      }
    }
    for (const n of notesState.verseNotes) {
      if (n.verseIdStart === undefined) continue;
      const start = n.verseIdStart;
      const end = n.verseIdEnd ?? start;
      if (verseId >= start && verseId <= end) {
        whenContextService.set('selectedVerseHasNote', true);
        return;
      }
    }
    whenContextService.set('selectedVerseHasNote', false);
  };
  publishSelectedVerseHasNote();
  useNotesStore.subscribe(publishSelectedVerseHasNote);
  useBibleStore.subscribe(publishSelectedVerseHasNote);
}

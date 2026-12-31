import type { StateCreator } from 'zustand';
import { VerseIdHelper } from '@bible/core';
import { getPrivacyPrefs } from '../../helpers/privacyPrefs';
import { bibleAPI } from '../../../services/electronAPI';
import { updatePanelState } from '../../helpers/panelStateHelpers';
import {
  BibleState,
  BiblePanelSession,
  BibleTab,
  DEFAULT_STUDY_OPTIONS,
  PendingBiblePanel,
  createDefaultPanelState,
} from '../types';
import { migrateBibleSession, type BibleSessionMigrationReport } from '../sessionMigration';

export interface SessionSlice {
  /**
   * Passage state waiting to be adopted by a Bible panel, keyed by panel id.
   * Populated once at startup by `loadSessionData`; each `BiblePane` claims and
   * removes its own entry when it mounts.
   */
  sessionPanelStates: Map<string, BiblePanelSession>;

  /**
   * Bible panels the session describes that the restored layout does not
   * contain - passages a v1 session carried as sub-tabs. `DockviewLayout`
   * drains this once dockview is ready.
   */
  pendingPanelCreations: PendingBiblePanel[];

  /**
   * Ingest `sessionData.bible` (any schema version) and stage it for restore.
   * Returns the migration report so the caller can log what happened.
   */
  loadSessionData: (raw: unknown, existingBiblePanelIds: readonly string[]) => BibleSessionMigrationReport;

  /** Take (and clear) the list of panels the layout still has to create. */
  takePendingPanelCreations: () => PendingBiblePanel[];

  /** True when this panel has staged session state it should restore instead of loading defaults. */
  hasPendingSession: (panelId: string) => boolean;

  /** Adopt the staged passage for `panelId`. No-op when nothing is staged. */
  restorePanelFromSession: (panelId: string) => Promise<void>;

  /**
   * Legacy entry point kept for the detached-window path and for callers that
   * hand us a raw v1 blob for a single panel.
   */
  restoreFromSession: (panelId: string, sessionData: unknown) => Promise<void>;
}

/**
 * Seed the study-mode options map from a passage's persisted chapter toggles so
 * Study mode's interlinear/footnote features match what the user last had on.
 */
function studyOptionsFor(tab: BibleTab): Map<string, typeof DEFAULT_STUDY_OPTIONS> {
  const map = new Map<string, typeof DEFAULT_STUDY_OPTIONS>();
  map.set(tab.tabId, {
    ...DEFAULT_STUDY_OPTIONS,
    // `showInterlinear` is deliberately tri-state: `undefined` means the
    // session predates the switch, not that the reader turned it off. Study
    // mode's whole point is the interlinear, so an unrecorded preference on a
    // passage already in Study mode restores as on.
    //
    // Collapsing it with `!!` is what made interlinear vanish for anyone whose
    // saved session was already in Study mode: `setDisplayMode` seeds the
    // default, but a restore never goes through `setDisplayMode`, so nothing
    // ever turned it on and the checkbox came back unticked.
    showInterlinear: tab.showInterlinear ?? tab.displayMode === 'study',
    showFootnotes: tab.showNotes !== undefined ? !!tab.showNotes : DEFAULT_STUDY_OPTIONS.showFootnotes,
    // Absent means "written before this switch existed", which must restore as
    // on - the row was showing when that session was saved.
    showCommentaryLinks: tab.showCommentaryLinks !== undefined
      ? !!tab.showCommentaryLinks
      : DEFAULT_STUDY_OPTIONS.showCommentaryLinks,
    showStrongsNumbers: tab.showStrongsNumbers !== undefined
      ? !!tab.showStrongsNumbers
      : DEFAULT_STUDY_OPTIONS.showStrongsNumbers,
  });
  return map;
}

export const createSessionSlice: StateCreator<BibleState, [], [], SessionSlice> = (set, get) => ({
  sessionPanelStates: new Map(),
  pendingPanelCreations: [],

  loadSessionData: (raw, existingBiblePanelIds) => {
    const { panels, pending, report } = migrateBibleSession(raw, existingBiblePanelIds);

    // Reading history is session-only unless the reader opted in (task 0224).
    // A session saved by an older version still carries it: drop it here, so
    // it neither shows up nor is written again. Each pane then starts with the
    // single entry its current passage seeds (see `restorePanelFromSession`).
    if (!getPrivacyPrefs().rememberReadingHistory) {
      for (const [id, session] of Object.entries(panels)) {
        panels[id] = {
          ...session,
          tab: { ...session.tab, history: [], historyIndex: -1 },
          visitStack: undefined,
        };
      }
    }

    set({
      sessionPanelStates: new Map(Object.entries(panels)),
      pendingPanelCreations: pending,
    });

    // Deliberately loud: a session that silently half-restores is exactly the
    // failure mode this migration exists to prevent, so leave a trail.
    console.log(
      `[useBibleStore] Session restore (v${report.sourceVersion}): ` +
      `${report.restoredPanelIds.length} panel(s) restored in place ` +
      `[${report.restoredPanelIds.join(', ')}], ` +
      `${report.createdPanelIds.length} panel(s) to create ` +
      `[${report.createdPanelIds.join(', ')}], ` +
      `${report.legacyTabsExpanded} legacy sub-tab(s) expanded` +
      (report.fellBackToDefaults ? ' — nothing restorable, using defaults' : '')
    );

    return report;
  },

  takePendingPanelCreations: () => {
    const pending = get().pendingPanelCreations;
    if (pending.length === 0) return [];
    set({ pendingPanelCreations: [] });
    return pending;
  },

  hasPendingSession: (panelId: string) => get().sessionPanelStates.has(panelId),

  restorePanelFromSession: async (panelId: string) => {
    const staged = get().sessionPanelStates.get(panelId);
    if (!staged) return;

    // Claim the entry AND publish the passage in the same synchronous step.
    // The pane's default-data loader keys off "no staged session and no open
    // tab", so any gap between the two would race the default John 3 load in.
    const remaining = new Map(get().sessionPanelStates);
    remaining.delete(panelId);

    // Mirror the seeded interlinear default back onto the passage record, so
    // the next session save records a real preference rather than replaying
    // this inference - and so the two sources of truth agree from the start.
    //
    // Only when the seed actually fired. A passage restored in any other
    // display mode stays *undecided*, which is what lets `setDisplayMode` seed
    // it the first time the reader switches into Study.
    const studyOptions = studyOptionsFor(staged.tab);
    const seededInterlinear = staged.tab.showInterlinear === undefined
      && staged.tab.displayMode === 'study';
    const tab: BibleTab = seededInterlinear
      ? { ...staged.tab, showInterlinear: true }
      : { ...staged.tab };
    set({
      sessionPanelStates: remaining,
      panels: updatePanelState(get().panels, panelId, {
        openTabs: [tab],
        activeTabIndex: 0,
        isParallelViewMode: staged.isParallelViewMode === true,
        parallelVersions: staged.parallelVersions ?? [],
        currentBook: tab.book,
        currentChapter: tab.chapter,
        currentBookName: tab.bookName || '',
        selectedVerseId: tab.selectedVerseId ?? null,
        // Ranges are never persisted (see BiblePanelState.selectionEndVerseId),
        // so a restore always starts with a single selected verse.
        selectionEndVerseId: null,
        // B-055: the scroll offset is not restored; the selected verse is, and
        // the pane brings it to the middle once the chapter text is up (the
        // same request a navigation makes - see verseSlice).
        ...(tab.selectedVerseId
          ? { scrollMode: 'center' as const, scrollTrigger: get().getPanelState(panelId).scrollTrigger + 1 }
          : {}),
        studyOptionsByTab: studyOptions,
        // Seeded true in the SAME update that publishes openTabs, so
        // loadingByTab.get(tab.tabId) is never ambiguous with "nothing to
        // load" while loadAvailableBibles/loadChapterForTab below are still
        // in flight. Without this, openTabs.length was already 1 but
        // isLoading read false (no map entry yet), and BibleVerseList's
        // render fell through to "no verses loaded" instead of a loading
        // state. loadChapterForTab (below) flips this back to false once the
        // chapter genuinely finishes loading, on both its success and error
        // paths.
        loadingByTab: new Map([[tab.tabId, true]]),
      }, createDefaultPanelState)
    });

    try {
      // The chapter text is the only thing the reader is waiting on, so
      // it goes to the main process FIRST. This used to sit behind two other
      // awaited round-trips (`loadAvailableBibles`, then `getBookName`), and at
      // restore time the main process is saturated with the mount IPC of every
      // other pane in the layout -- so those two cost ~225ms of queue wait, not
      // the ~30ms they cost in isolation.
      const chapterPromise = get().loadChapterForTab(
        panelId, tab.tabId, tab.abbreviation, tab.book, tab.chapter
      );

      // The session already stores the book name; only a session written before
      // that field existed needs to ask main for it. Kicked off (unawaited)
      // alongside the chapter rather than in front of it.
      const bookNamePromise: Promise<string> = tab.bookName
        ? Promise.resolve(tab.bookName)
        : bibleAPI.getBookName(tab.book).catch((error: unknown) => {
            console.error('[useBibleStore] Error getting book name during restore:', error);
            return 'Unknown';
          });

      await chapterPromise;

      const bookName = await bookNamePromise;
      // Only while the pane still shows the restored passage: the reader may have gone elsewhere during the
      // load, and this name over that chapter would be a wrong heading.
      const now = get().getPanelState(panelId);
      if (now.openTabs[0]?.tabId === tab.tabId && now.currentBook === tab.book && now.currentChapter === tab.chapter) {
        set({
          panels: updatePanelState(get().panels, panelId, {
            openTabs: [{ ...now.openTabs[0], bookName }],
            currentBookName: bookName,
          }, createDefaultPanelState)
        });
      }

      // Needed only to backfill `moduleId` on older sessions and to populate
      // the version picker -- neither is on the path to first paint, so this
      // now runs after the text is up rather than in front of it.
      await get().loadAvailableBibles();
      if (tab.moduleId === undefined) {
        const bible = get().availableBibles.find(b => b.abbreviation === tab.abbreviation);
        tab.moduleId = bible?.module_id;
      }

      // A session can name Bibles that have since been uninstalled: as the
      // passage itself, on Back-stack entries, and as parallel-view columns.
      // Each is moved onto the default Bible, independently of the others.
      // Only once the installed list is known - an empty list may just mean it
      // failed to load. (The back/forward history entries carry no
      // translation, so they need nothing.)
      const { availableBibles } = get();
      const isInstalled = (candidate: string): boolean =>
        availableBibles.some(b => b.abbreviation === candidate);
      // Chosen before the tab moves. The tab's own missing translation is
      // skipped as "last used" because it is not installed.
      const defaultBible = availableBibles.find(b => b.abbreviation === get().getDefaultBible());

      // The passage. Its chapter has already failed to load above; rather than
      // leave the reader on that error, show the same passage in the default.
      let abbreviation = tab.abbreviation;
      if (defaultBible && !isInstalled(abbreviation)) {
        console.warn(
          `[useBibleStore] Panel ${panelId}: ${abbreviation} is not installed, showing ${defaultBible.abbreviation} instead`
        );
        get().changeTabVersion(panelId, tab.tabId, defaultBible.abbreviation, defaultBible.name);
        abbreviation = defaultBible.abbreviation;
      }

      // Parallel view is an explicit list of columns, and needs two to show
      // anything. A missing column becomes the default Bible, which keeps the
      // number of columns the reader chose - unless the default is already a
      // column, when the missing one is dropped rather than shown twice.
      const savedParallel = get().getPanelState(panelId).parallelVersions;
      const parallelVersions: string[] = [];
      for (const version of savedParallel) {
        const resolved = defaultBible && !isInstalled(version) ? defaultBible.abbreviation : version;
        if (!parallelVersions.includes(resolved)) parallelVersions.push(resolved);
      }
      const parallelChanged = parallelVersions.length !== savedParallel.length
        || parallelVersions.some((version, i) => version !== savedParallel[i]);

      // Restore navigation history, synthesising a single entry when the saved
      // history is empty so Back/Forward still behave sensibly.
      // A saved scroll offset would win over the verse in useBibleScrolling.
      const savedHistory = (tab.history ?? []).map(({ scrollTop: _scrollTop, ...entry }) => entry);
      const history = savedHistory.length > 0 ? savedHistory : [{
        verseId: tab.selectedVerseId ?? VerseIdHelper.calculate(tab.book, tab.chapter, 1),
        bookNumber: tab.book,
        chapter: tab.chapter,
        bookName,
      }];
      const historyIndex = tab.historyIndex >= 0 ? tab.historyIndex : 0;

      // The Back button's stack. A session from before this feature (or one
      // whose stack failed to parse) has none, so seed the single entry a
      // freshly opened passage would have: the reader is here, with nothing
      // behind them, and Back is correctly disabled.
      //
      // A saved entry naming a missing Bible follows the passage onto the
      // default, or Back would lead to a translation that cannot load.
      const visitStack = staged.visitStack && staged.visitStack.length > 0
        ? staged.visitStack.map(visit =>
            defaultBible && visit.abbreviation && !isInstalled(visit.abbreviation)
              ? { ...visit, abbreviation: defaultBible.abbreviation }
              : visit)
        : [{
            verseId: tab.selectedVerseId ?? VerseIdHelper.calculate(tab.book, tab.chapter, 1),
            bookNumber: tab.book,
            chapter: tab.chapter,
            bookName,
            abbreviation,
          }];

      set({
        panels: updatePanelState(get().panels, panelId, {
          navigationHistory: history,
          historyIndex,
          visitStack,
          forwardStack: [],
          ...(parallelChanged ? { parallelVersions } : {}),
        }, createDefaultPanelState)
      });
    } catch (error) {
      // A panel that fails to restore falls through to the pane's normal
      // default-data path rather than leaving an empty window.
      console.error(`[useBibleStore] Error restoring panel ${panelId} from session:`, error);
      // Defensive: loadingByTab was seeded true above. In practice
      // loadChapterForTab (which always resolves loadingByTab, on both its
      // success and error paths) sits between here and every caught error, so
      // this is a backstop rather than the normal path - but without it, an
      // error thrown before loadChapterForTab runs would leave the pane
      // stuck showing the loading skeleton forever instead of falling
      // through to a real (if empty) state.
      const failedLoadingMap = new Map(get().getPanelState(panelId).loadingByTab);
      failedLoadingMap.set(tab.tabId, false);
      set({ panels: updatePanelState(get().panels, panelId, { loadingByTab: failedLoadingMap }, createDefaultPanelState) });
    }
  },

  restoreFromSession: async (panelId: string, sessionData: unknown) => {
    const { panels } = migrateBibleSession(sessionData, [panelId]);
    const staged = panels[panelId];
    if (!staged) return;

    const merged = new Map(get().sessionPanelStates);
    merged.set(panelId, staged);
    set({ sessionPanelStates: merged });

    await get().restorePanelFromSession(panelId);
  },
});

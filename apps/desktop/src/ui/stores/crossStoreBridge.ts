// Cross-store bridge: a small registry of nullable callbacks that allow one
// store to invoke another without importing it directly. All bridges are
// wired at app startup by `storeSync.ts`, which imports every store and
// installs the concrete implementations.
//
// Rationale (store coupling): stores that reach into other stores
// create hidden couplings and circular-import traps. Instead of doing
// `import { useFooStore } from './useFooStore'` inside store code, the store
// imports this module and calls a bridge function. If the bridge hasn't been
// wired yet (e.g. in unit tests), the call is a safe no-op.
//
// Only tiny, well-scoped *imperative* bridges belong here. Reactive
// subscriptions belong in `storeSync.ts` directly.

import { isDetachedWindow } from '../utils/isDetachedWindow';

/** Navigate the primary Bible panel to a verse. Implemented by useBibleStore. */
export type NavigateToVerseInPrimary = (verseId: number) => void;

/**
 * Show a verse in the primary Bible panel *without* choosing it - the gesture
 * behind every scripture link in the app (a cross-reference, a topic's passage
 * list, a citation in a commentary entry).
 *
 * Deliberately separate from `navigateToVerseInPrimary`: that one moves the
 * selection every study pane follows, which is right for a search result the
 * reader picked and wrong for a link they are glancing at. See
 * `bible/slices/previewSlice.ts`.
 */
export type PreviewVerseInPrimary = (verseId: number, endVerseId?: number) => void;

/**
 * Resolve a fallback "current verse" for the commentary pane by reading the
 * Bible pane's primary-panel active tab. Returns null if no verse is
 * available (e.g. Bible store not yet initialized).
 */
export type ResolvePrimaryBibleVerseId = () => number | null;

/**
 * Resolve the list of module abbreviations that are currently open across all
 * Bible and Commentary panels. Used by the search store when the search scope
 * is `allOpenModules`.
 */
export type ResolveOpenModuleAbbreviations = () => string[];

/**
 * Resolve an installed module's abbreviation to its numeric `module_id`, or
 * `undefined` when nothing installed matches. Used by the search store to look
 * up F8 keyword-index status (task 0033) for the modules a keyword search hit,
 * without importing the module store directly.
 */
export type ResolveInstalledModuleId = (abbreviation: string) => number | undefined;

/** How the search store asks for a session's results tab (task 0210). */
export interface ShowSearchResultsPanelOptions {
  /** Focus the tab. False for a background re-run, which must not steal focus. */
  reveal: boolean;
  /** Session whose tab a new tab should join (the tab active when it was asked for). */
  nearSessionId: string | null;
}

/**
 * Open - or, if it already exists anywhere in the workbench, focus - the
 * dockview panel that shows one search session's results (the panel id is the
 * session id), or the one general Search panel that shows it as a sub-tab
 * ("Tab in the right pane"). Returns the id of the panel now showing the
 * session (the session id itself, or that host panel's id), or null.
 *
 * The search store calls this whenever a search produces a result set. It is
 * deliberately a bridge and not an import: the search store must keep working
 * (as a no-op) in tests and in the detached-window renderer, neither of which
 * has a dockview instance.
 */
export type ShowSearchResultsPanel = (sessionId: string, opts: ShowSearchResultsPanelOptions) => string | null;

/** Close one search session's results panel (the tab cap replacing the oldest tab). */
export type CloseSearchResultsPanel = (sessionId: string) => void;

/**
 * The abbreviation of the translation the reader is looking at in the primary
 * Bible panel, or undefined when there is none. Used as the default module of
 * a word study.
 */
export type ResolveActiveBibleModule = () => string | undefined;

/** What changed in the installed-module library. */
export interface LibraryChange {
  /**
   * The module types whose installed set changed (install, uninstall, update or
   * hide/unhide). Consumers only care about the types they render.
   */
  moduleTypes: string[];
  /**
   * Abbreviations of modules that were updated in place: installed both before
   * and after the reload (matched by `module_uuid`, else by abbreviation) with
   * a different version or numeric module id. Open panes showing one of them
   * must reload their content; the file name and abbreviation are unchanged,
   * so nothing else tells them.
   */
  updatedAbbreviations?: string[];
}

/**
 * Tell the rest of the app that the set of installed modules changed. Raised by
 * the module store once an install/uninstall/update has *finished* and the
 * installed list has been reloaded. Implemented by `storeSync.ts`, which
 * refreshes the Bible store (available translations, first-Bible seeding).
 */
export type NotifyLibraryChanged = (change: LibraryChange) => void | Promise<void>;

interface CrossStoreBridges {
  notifyLibraryChanged: NotifyLibraryChanged | null;
  navigateToVerseInPrimary: NavigateToVerseInPrimary | null;
  previewVerseInPrimary: PreviewVerseInPrimary | null;
  resolvePrimaryBibleVerseId: ResolvePrimaryBibleVerseId | null;
  resolveOpenModuleAbbreviations: ResolveOpenModuleAbbreviations | null;
  resolveInstalledModuleId: ResolveInstalledModuleId | null;
  showSearchResultsPanel: ShowSearchResultsPanel | null;
  closeSearchResultsPanel: CloseSearchResultsPanel | null;
  resolveActiveBibleModule: ResolveActiveBibleModule | null;
}

const bridges: CrossStoreBridges = {
  notifyLibraryChanged: null,
  navigateToVerseInPrimary: null,
  previewVerseInPrimary: null,
  resolvePrimaryBibleVerseId: null,
  resolveOpenModuleAbbreviations: null,
  resolveInstalledModuleId: null,
  showSearchResultsPanel: null,
  closeSearchResultsPanel: null,
  resolveActiveBibleModule: null,
};

export function setNavigateToVerseInPrimary(fn: NavigateToVerseInPrimary | null): void {
  bridges.navigateToVerseInPrimary = fn;
}

export function setResolvePrimaryBibleVerseId(fn: ResolvePrimaryBibleVerseId | null): void {
  bridges.resolvePrimaryBibleVerseId = fn;
}

export function setResolveOpenModuleAbbreviations(fn: ResolveOpenModuleAbbreviations | null): void {
  bridges.resolveOpenModuleAbbreviations = fn;
}

export function setPreviewVerseInPrimary(fn: PreviewVerseInPrimary | null): void {
  bridges.previewVerseInPrimary = fn;
}

export function setResolveActiveBibleModule(fn: ResolveActiveBibleModule | null): void {
  bridges.resolveActiveBibleModule = fn;
}

export function resolveActiveBibleModule(): string | undefined {
  return bridges.resolveActiveBibleModule?.();
}

/**
 * A popped-out window never wires these bridges (it has no Bible pane and no dockview), so a
 * scripture link clicked there used to do nothing at all. The reader's Bible pane is in the main
 * window: ask it to open the passage. Returns true when the request was sent.
 */
function handOffToMainWindow(verseId: number): boolean {
  if (!isDetachedWindow()) return false;
  const send = window.electron?.window?.navigateMainToVerse;
  if (!send) return false;
  void send(verseId).catch((err: unknown) => console.warn('[crossStoreBridge] could not open the passage in the main window:', err));
  return true;
}

export function navigateToVerseInPrimary(verseId: number): void {
  if (!bridges.navigateToVerseInPrimary && handOffToMainWindow(verseId)) return;
  bridges.navigateToVerseInPrimary?.(verseId);
}

/**
 * Preview a verse, falling back to a real navigation when the bridge has not
 * been wired (unit tests, the detached-window renderer). Showing the verse is
 * always better than doing nothing; the fallback merely loses the softness.
 */
export function previewVerseInPrimary(verseId: number, endVerseId?: number): void {
  if (bridges.previewVerseInPrimary) {
    bridges.previewVerseInPrimary(verseId, endVerseId);
    return;
  }
  navigateToVerseInPrimary(verseId);
}

export function resolvePrimaryBibleVerseId(): number | null {
  return bridges.resolvePrimaryBibleVerseId?.() ?? null;
}

export function resolveOpenModuleAbbreviations(): string[] {
  return bridges.resolveOpenModuleAbbreviations?.() ?? [];
}

export function setResolveInstalledModuleId(fn: ResolveInstalledModuleId | null): void {
  bridges.resolveInstalledModuleId = fn;
}

export function resolveInstalledModuleId(abbreviation: string): number | undefined {
  return bridges.resolveInstalledModuleId?.(abbreviation);
}

export function setNotifyLibraryChanged(fn: NotifyLibraryChanged | null): void {
  bridges.notifyLibraryChanged = fn;
}

/**
 * Announce that installed modules of `change.moduleTypes` changed. Resolves once
 * the listener has finished reacting; a no-op when nothing is wired, and a
 * listener failure is logged rather than thrown - a finished install must not
 * report as failed because a pane could not refresh.
 */
export async function notifyLibraryChanged(change: LibraryChange): Promise<void> {
  try {
    await bridges.notifyLibraryChanged?.(change);
  } catch (error) {
    console.error('[crossStoreBridge] notifyLibraryChanged listener failed:', error);
  }
}

export function setShowSearchResultsPanel(fn: ShowSearchResultsPanel | null): void {
  bridges.showSearchResultsPanel = fn;
}

export function showSearchResultsPanel(sessionId: string, opts: ShowSearchResultsPanelOptions): string | null {
  return bridges.showSearchResultsPanel?.(sessionId, opts) ?? null;
}

export function setCloseSearchResultsPanel(fn: CloseSearchResultsPanel | null): void {
  bridges.closeSearchResultsPanel = fn;
}

export function closeSearchResultsPanel(sessionId: string): void {
  bridges.closeSearchResultsPanel?.(sessionId);
}

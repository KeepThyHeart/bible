// TODO: Just question.  Do any of these stores contain significant logic that ought to be reusable in the core package?  Something that the desktop could reuse (but only if I want to do that)?  But in a way that wouldn't lock the desktop into a certain UI _per se_, so that I wouldn't have to update the underlying core store but could expand upon it?
import { Store } from './Store';
import { isServerReachable, onServerReachabilityChange } from '../utils/serverReachability';
import { eventBus } from '../events/eventBus';
import type { IBibleDataProvider, VotdData } from '../providers/interfaces';
import type { VerseData, BookTopicsData } from '../types';
import { formatPassageRef, MAX_CHAPTERS } from '../constants';
import { triggerAutoDownload } from '../offline/autoDownloadManager';
import { settingsStore } from './settingsStore';
import { studyOwnsHash, noteStudyHash, setStudyHomeProbe } from '../host/hashGate';
import { watchReaderStore } from '../modules/host/readerHooks';

export type DisplayMode = 'standard' | 'reading' | 'study';

const DISPLAY_MODES: readonly string[] = ['standard', 'reading', 'study'] satisfies DisplayMode[];

/**
 * The display mode a tab starts in when there is no open tab to copy one from:
 * the server's `ui.defaultDisplayMode` when it names a real mode, else standard.
 */
function defaultDisplayMode(): DisplayMode {
  const configured = settingsStore.serverDefaultDisplayMode;
  return configured && DISPLAY_MODES.includes(configured) ? configured as DisplayMode : 'standard';
}

export interface BibleTab {
  id: string;
  moduleAbbr: string;
  moduleName: string;
  book: number | null;
  chapter: number | null;
  /** The verse the study tools are focused on (drives study/commentary panes) */
  studyVerse: number | null;
  /**
   * Set to `studyVerse` when the reader clicks the selected verse again: its
   * highlight is hidden, but the study panes stay on it. Clearing the
   * selection outright let the panes fall back to "the first visible verse",
   * so a second click made the focus jump somewhere else. Any other verse
   * becoming the study verse shows its highlight again automatically.
   */
  hiddenStudyVerse?: number | null;
  /** A verse the user is previewing (from a link, search result, or cross-ref click).
   *  Does NOT update study panes — only provides a visual indicator. */
  previewVerse: number | null;
  /** End of preview range (when a cross-ref targets multiple verses) */
  previewVerseEnd: number | null;
  /** Far end of a shift-click passage selection. `studyVerse` stays the anchor
   *  and remains the one "real" selection that drives the study panes; this
   *  only widens what a copy will pick up, and is drawn more faintly to say so.
   *  May sit either side of the anchor — shift-clicking upwards is allowed. */
  selectionEndVerse: number | null;
  verses: VerseData[];
  loading: boolean;
  scrollPosition: number;
  /** Set during navigation to trigger auto-scroll, cleared after scroll completes */
  pendingScrollVerse: number | null;
  /** Set during history navigation to restore exact scroll position */
  pendingScrollTop: number | null;
  hasInterlinearData: boolean;
  displayMode: DisplayMode;
  /** Book numbers with content in this module. Set when a chapter has no verses. */
  coveredBooks?: number[];
  /** Per-tab navigation history */
  history: HistoryEntry[];
  historyIndex: number;
  /** Show "back to ..." bar after navigating via a verse link */
  showBackBar: boolean;
  /** Error message when chapter load fails (network/auth issue) */
  loadError?: string;
  /**
   * Which translation the verses currently in `verses` were actually fetched
   * from.
   *
   * Normally the same as `moduleAbbr`, and only ever differs while a load is
   * in flight. It exists because `moduleAbbr` is updated *before* the fetch —
   * the selector has to respond to the click immediately — so it alone cannot
   * answer "is the text on screen this translation's?".
   */
  versesModule?: string;
  /**
   * True when the tab's book/chapter was last changed by the audio follow-along
   * turning the page (`navigateTo({ follow: true })`), not by the reader. The
   * Study-sync effect in `useAppShared` reads it so that a page turn never emits
   * `bible:verse-selected` (which would move the Study pane and add a Study
   * history entry): those follow the reader's selection only.
   */
  followNav?: boolean;
  /**
   * Where the audio player is in this tab (reading, paused, finished, or ready to resume), as a verse
   * id; null when the player is closed. While it is in the chapter shown, the URL names this verse
   * and carries the audio marker (`#/KJV/23/5/12/listen`). Set only through `setAudioPlace`.
   */
  audioPlace?: number | null;
  /**
   * Monotonic counter identifying the newest load started for this tab.
   *
   * Every chapter fetch takes a copy before awaiting and re-checks it after,
   * so a slow response can no longer land on top of a newer one. Without this
   * the tab is a shared mutable object and the *last promise to resolve* wins
   * regardless of which was asked for last — and the two are routinely
   * different, because a downloaded module answers from OPFS in about a
   * millisecond while one that is not answers from the server in about a
   * hundred. That is the "selector says KJV, text is WEBBE" bug.
   *
   * Optional so that a tab built from a stored session — or from a test
   * fixture — need not carry one; `beginLoad` treats an absent counter as 0.
   */
  loadSeq?: number;
}

export interface HistoryEntry {
  moduleAbbr: string;
  book: number;
  chapter: number;
  verse?: number;
  scrollTop?: number;
  /** Set when this entry was created by navigateToPreview (clicking a study-pane link) */
  fromPreview?: boolean;
}

/**
 * Cap on the in-memory history list.
 *
 * Matched to what `saveSession` persists (`history.slice(-50)`): keeping more
 * in memory than survives a reload would only produce entries that vanish on
 * the next refresh. The desktop app caps at 10; the web menu is the only way
 * back to a passage here (there is no forward button), so it keeps more.
 */
export const MAX_HISTORY_ENTRIES = 50;

/** The pieces of a tab `addHistoryEntry` operates on. */
export interface HistorySlot {
  history: HistoryEntry[];
  historyIndex: number;
}

function isSamePassage(a: HistoryEntry, b: HistoryEntry): boolean {
  return a.moduleAbbr === b.moduleAbbr && a.book === b.book && a.chapter === b.chapter;
}

/**
 * Record a visit, returning a new slot (pure — no store access).
 *
 * Entries are per *passage*, not per click. Re-visiting a chapter **moves** its
 * existing entry to the end carrying the newest verse, rather than adding a
 * second row: John 7 → John 3 → John 7 has to read as two passages, or the
 * "Recent Passages" menu degenerates into a click log with the same chapter
 * listed over and over. This is the desktop app's rule (see
 * the desktop app's `src/ui/stores/bible/internals/navigationHistory.ts`),
 * keyed here on (module, book, chapter) because a web tab can change
 * translation without changing passage.
 *
 * `replace` drops the entry the cursor is standing on before recording the new
 * one, so a sequential step (next/previous chapter, or a chain of preview
 * links) modifies where the reader is instead of leaving a breadcrumb for every
 * chapter they paged through.
 */
export function addHistoryEntry(
  slot: HistorySlot,
  entry: HistoryEntry,
  options?: { replace?: boolean },
): HistorySlot {
  // Anything ahead of the cursor is a branch the reader stepped off of.
  const entries = slot.history.slice(0, slot.historyIndex + 1);

  // The entry being replaced is being *moved*, not kept.
  if (options?.replace && entries.length > 0) entries.pop();

  const deduped = entries.filter(h => !isSamePassage(h, entry));
  deduped.push(entry);

  const capped = deduped.slice(-MAX_HISTORY_ENTRIES);
  return { history: capped, historyIndex: capped.length - 1 };
}

const SESSION_KEY = 'bible-reader-session';

/** Whether `book`/`chapter` can exist (W-033): book 1-66, chapter 1..MAX_CHAPTERS[book]. */
function isValidChapter(book: number, chapter: number): boolean {
  const max = MAX_CHAPTERS[book];
  return Number.isInteger(book) && Number.isInteger(chapter) && !!max && chapter >= 1 && chapter <= max;
}

/**
 * `#/MODULE/book/chapter[/verse[/listen]]` — the shape `updateHash` writes. `/listen` (group 5) is
 * the audio marker: the audio player was open at that verse. Trailing slash tolerated (W-025).
 */
const HASH_PATTERN = /^#\/([^/]+)\/(\d+)\/(\d+)(?:\/(\d+)(?:\/(listen))?)?\/?$/;

/** The URL suffix that marks the verse as the audio player's place. */
export const LISTEN_SEGMENT = 'listen';

/**
 * How to write a reader hash. A user navigation to a different chapter pushes a
 * history entry (so browser Back/Forward follow it); everything else (verse
 * selection, restores, redirects, first load with no reader hash yet) replaces.
 */
export function hashWriteMode(currentHash: string, newHash: string, userNav: boolean): 'push' | 'replace' {
  if (!userNav) return 'replace';
  const cur = currentHash.match(HASH_PATTERN);
  const next = newHash.match(HASH_PATTERN);
  if (!cur || !next) return 'replace';
  return cur[1] === next[1] && cur[2] === next[2] && cur[3] === next[3] ? 'replace' : 'push';
}
/**
 * W-031: what a phone Back press that landed on `hash` should do to the reader.
 *
 * A chapter step (next/previous, a swipe) replaces the tab's own history entry but
 * pushes a browser entry per chapter, so after John 3 → 4 → 5 → 6 the tab can no
 * longer "go back" while the browser still holds 5, 4 and 3. The browser entry Back
 * lands on is then the truth: `'none'` when it is not a reader hash or names the
 * passage the tab is already on (a dummy entry: close a panel, go Home, ...),
 * `'history'` when it is the tab's previous history entry (goBack, which restores
 * its verse and scroll), `'hash'` for any other passage (open it, as desktop does).
 */
export function browserBackStep(
  tab: { moduleAbbr: string; book: number | null; chapter: number | null } & HistorySlot,
  hash: string,
): 'none' | 'history' | 'hash' {
  const m = hash.match(HASH_PATTERN);
  if (!m) return 'none';
  const target = { moduleAbbr: m[1], book: parseInt(m[2], 10), chapter: parseInt(m[3], 10) };
  if (target.moduleAbbr === tab.moduleAbbr && target.book === tab.book && target.chapter === tab.chapter) return 'none';
  const previous = tab.historyIndex > 0 ? tab.history[tab.historyIndex - 1] : undefined;
  return previous && isSamePassage(previous, target) ? 'history' : 'hash';
}

const STUDY_SETTINGS_KEY = 'bible-reader-study-settings';

let tabCounter = 0;

function newTabId(): string {
  return `tab-${++tabCounter}-${Date.now()}`;
}

/** Message for a chapter that could not be fetched: offline gets its own wording. */
function chapterLoadError(): string {
  const offline = (typeof navigator !== 'undefined' && navigator.onLine === false) || !isServerReachable();
  return offline
    ? 'This chapter is not available offline. It will load when you are back online.'
    : 'Failed to load chapter. Please check your connection and try again.';
}

class BibleStore extends Store {
  private bible: IBibleDataProvider | null = null;
  /** Cached verse-of-the-day request; see getVerseOfTheDay(). */
  private votdPromise: Promise<VotdData | null> | null = null;
  tabs: BibleTab[] = [];
  activeTabId = '';
  showBookPicker = false;
  /** Whether the Home screen is active (shows verse of the day) */
  showHome = true;
  /** Callback registered by BiblePane to read current scroll position */
  getScrollTop: (() => number) | null = null;
  /** Study mode toggle settings */
  studyShowInterlinear = true;
  studyShowNotes = true;

  /**
   * Deferred loading indicator — only shows spinner if the fetch takes > 80ms.
   * Returns a cancel function to call when the fetch completes.
   *
   * The spinner is raised only while `seq` is still the tab's newest load. A
   * superseded load must not raise one: `loading` is a single flag on a shared
   * tab, and only the newest load ever lowers it again. When two chapter loads
   * overlapped and both answered quickly — a warm chapter, or a downloaded
   * module reading from OPFS in about a millisecond — the abandoned one's timer
   * fired *after* the winner had finished and set `loading` back to true with
   * nothing left to clear it. The pane then read "Loading..." over an empty
   * chapter for good. Callers cancel on every exit path as well, which disarms
   * the common case; the guard is what makes it independent of which of the two
   * happens to come first.
   */
  private deferLoading(tab: BibleTab, seq: number): () => void {
    let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      timer = null;
      if (this.isSupersededLoad(tab, seq)) return;
      tab.loading = true;
      this.notify();
    }, 80);
    return () => { if (timer) { clearTimeout(timer); timer = null; } };
  }

  /**
   * Claim this tab's newest load, returning a token to check once the fetch
   * resolves. See {@link BibleTab.loadSeq}.
   */
  private beginLoad(tab: BibleTab): number {
    tab.loadSeq = (tab.loadSeq ?? 0) + 1;
    return tab.loadSeq;
  }

  /** True when `seq` is no longer this tab's newest load, and must be dropped. */
  private isSupersededLoad(tab: BibleTab, seq: number): boolean {
    return tab.loadSeq !== seq;
  }

  /**
   * `defaultModule` is the translation a fresh session's first tab opens in.
   *
   * This runs before the module list has loaded, so neither it nor a restored
   * session's translations can be checked against what is installed yet; the
   * caller follows up with `fallBackFromMissingModules` once the list arrives.
   */
  init(bible: IBibleDataProvider, defaultModule: string = settingsStore.getDefaultBible()): void {
    this.bible = bible;
    this.restoreSession();
    this.restoreStudySettings();
    if (this.tabs.length === 0) {
      this.addTab(defaultModule);
    }
  }

  /**
   * Move every tab off a translation that is not installed, onto the default.
   *
   * A session restored from localStorage (or a fresh tab opened on a configured
   * default) can name a translation this server does not have -- the module
   * was removed, or the session came from another install. Left alone it would
   * fetch a chapter that 404s and sit on "Failed to load chapter". The tab keeps
   * its passage and drops only its cached text, so `loadRestoredTabs` fetches
   * that passage again in the translation it now names. History entries follow
   * the tab, or Back would lead straight to the same failure.
   *
   * A no-op until the module list has loaded: offline, "not listed" does not
   * mean missing, and the reader may have that translation downloaded.
   */
  fallBackFromMissingModules(): void {
    let changed = false;
    for (const tab of this.tabs) {
      const resolved = settingsStore.resolveInstalledBible(tab.moduleAbbr);
      if (resolved !== tab.moduleAbbr) {
        tab.moduleAbbr = resolved;
        tab.moduleName = resolved;
        tab.verses = [];
        tab.versesModule = undefined;
        tab.loadError = undefined;
        changed = true;
      }
      for (const entry of tab.history) {
        const resolvedEntry = settingsStore.resolveInstalledBible(entry.moduleAbbr);
        if (resolvedEntry !== entry.moduleAbbr) {
          entry.moduleAbbr = resolvedEntry;
          changed = true;
        }
      }
    }
    if (!changed) return;
    this.saveSession();
    this.notify();
  }

  /**
   * The verse of the day changes once a day and two components ask for it
   * (HomeScreen and BibleContent's VerseOfTheDay), so fetch it at most once per
   * session. Remounting the home screen then resolves from the cached promise
   * instead of flashing its skeleton again.
   */
  getVerseOfTheDay(): Promise<VotdData | null> {
    if (!this.bible) return Promise.resolve(null);
    if (!this.votdPromise) {
      this.votdPromise = this.bible.getVerseOfTheDay().catch((err: unknown) => {
        this.votdPromise = null; // allow a retry after a failure
        throw err;
      });
    }
    return this.votdPromise;
  }

  async getBookTopics(book: number): Promise<BookTopicsData> {
    if (!this.bible) return { topics: [] };
    return this.bible.getBookTopics(book);
  }

  /** Refetch chapters that failed to load (called when the connection returns). */
  retryFailedLoads(): void {
    for (const tab of this.tabs) {
      if (tab.loadError && tab.book && tab.chapter && !tab.loading) {
        void this.navigateTo(tab.book, tab.chapter, undefined, { replace: true, urlReplace: true, tabId: tab.id });
      }
    }
  }

  getActiveTab(): BibleTab | undefined {
    return this.tabs.find(t => t.id === this.activeTabId);
  }

  /** The translation the reader is in, or the default Bible when no tab is open. */
  getActiveModule(): string {
    return this.getActiveTab()?.moduleAbbr || settingsStore.getDefaultBible();
  }

  openBookPicker(): void {
    this.showBookPicker = true;
    this.notify();
  }

  closeBookPicker(): void {
    this.showBookPicker = false;
    this.notify();
  }

  setShowHome(show: boolean): void {
    this.showHome = show;
    this.notify();
  }

  /**
   * Is this module's text already on the device, ready to read without the
   * network? False whenever the provider cannot say, which is the safe answer.
   */
  isServedLocally(module: string): boolean {
    return this.bible?.isServedLocally?.(module) ?? false;
  }

  /** Fetch a chapter's verses without changing the active tab */
  async fetchChapter(module: string, book: number, chapter: number): Promise<VerseData[]> {
    if (!this.bible) return [];
    const data = await this.bible.getChapter(module, book, chapter);
    return data.verses;
  }

  /**
   * Fetch a single verse without changing the active tab.
   *
   * The Study pane needs the selected verse's own `text_html` to render an
   * interlinear against — the English word space the original-language rows
   * index into — and the Bible pane only holds that while it happens to be on
   * the same chapter. Goes through the same offline-first provider as
   * everything else, so a downloaded module answers locally.
   */
  async fetchVerse(module: string, verseId: number): Promise<VerseData | null> {
    if (!this.bible) return null;
    return this.bible.getVerse(module, verseId);
  }

  /**
   * Open a passage in the active tab.
   *
   * `replace` marks the move as a *sequential step* — next/previous chapter,
   * a swipe — which modifies the current history entry instead of appending
   * one. Only a true jump (a typed reference, a search result, a cross-ref, a
   * history pick, the book/chapter picker) leaves a new breadcrumb. It is an
   * explicit flag rather than an adjacency test on purpose: "John 4 after
   * John 3" is a page for the chapter buttons and a jump when it was typed.
   *
   * `follow` is for the audio player turning the page as the reading moves into
   * the next chapter. It changes what the reader is *shown* and nothing they
   * chose: the selected verse (`studyVerse`) is left alone, the commentary is
   * not told to reload, the Home screen and the URL hash of an inactive tab are
   * left as they are, and the move always replaces the current history entry.
   * `tabId` names the tab to move (the playing tab need not be the active one);
   * without it the active tab moves, as always.
   */
  async navigateTo(
    book: number,
    chapter: number,
    verse?: number,
    /** `replace` keeps the in-app history page; `urlReplace` also keeps the browser URL entry (programmatic moves such as following the presenter). */
    options?: { fromLink?: boolean; fromHash?: boolean; endVerse?: number; replace?: boolean; urlReplace?: boolean; follow?: boolean; tabId?: string },
  ): Promise<void> {
    const follow = options?.follow === true;
    const tab = options?.tabId ? this.tabs.find(t => t.id === options.tabId) : this.getActiveTab();
    if (!tab || !this.bible) return;
    // W-033: a book/chapter that cannot exist ("Matthew 0", chapter 99) is refused up front --
    // no API call (it 400s), no history entry, no blank tab left behind.
    if (!isValidChapter(book, chapter)) return;

    // Track whether we need to dismiss home screen after data loads
    const wasShowingHome = follow ? false : this.showHome;

    // Before navigating away, update the current history entry with the
    // highlighted verse and scroll position so goBack() can restore them.
    if (!follow && options?.fromLink && tab.historyIndex >= 0 && tab.historyIndex < tab.history.length) {
      const current = tab.history[tab.historyIndex];
      if (tab.studyVerse) {
        const v = tab.studyVerse % 1000;
        if (v > 0) current.verse = v;
      }
      if (this.getScrollTop) {
        current.scrollTop = this.getScrollTop();
      }
    }

    tab.loadError = undefined;
    // Update book/chapter immediately so the header title renders without flicker
    tab.book = book;
    tab.chapter = chapter;
    tab.followNav = follow;
    const seq = this.beginLoad(tab);
    const cancelLoadingFn = this.deferLoading(tab, seq);
    const requestedModule = tab.moduleAbbr;
    // When navigating from home screen, don't notify yet — wait for verses to
    // load so the home→bible transition is seamless (no blank content flash).
    if (!wasShowingHome) {
      this.notify();
    }

    try {
      const data = await this.bible.getChapter(requestedModule, book, chapter);
      // Cancel before the supersede check, not after: see deferLoading().
      cancelLoadingFn();
      if (this.isSupersededLoad(tab, seq)) return;
      tab.versesModule = requestedModule;
      tab.verses = data.verses;
      tab.hasInterlinearData = data.hasInterlinearData;
      tab.coveredBooks = data.coveredBooks;
      tab.previewVerse = null;
      tab.previewVerseEnd = null;
      if (follow) {
        // The reader's selection stays exactly where it was (see the doc above);
        // the audio follow-along scrolls to the verse being read itself.
        tab.pendingScrollVerse = null;
      } else {
        // A passage selection is anchored to verses in the chapter being left.
        tab.selectionEndVerse = null;
        // A verse past the end of the chapter (e.g. a typed "John 3:45" — John 3
        // has 36) would select a verse that does not exist: nothing highlights,
        // nothing scrolls, and the commentary has no entry for it. Land on the
        // chapter's last verse instead. Gaps inside the chapter (verses a
        // translation omits) are left alone.
        const lastVerse = tab.verses.reduce((m, v) => Math.max(m, v.verse_id % 1000), 0);
        if (verse && lastVerse > 0 && verse > lastVerse) verse = lastVerse;
        // A verse this translation omits (ASV Acts 8:37) is likewise nothing to
        // highlight, while the study panes would name it: land on the next
        // verse that is there.
        if (verse && tab.verses.length > 0 && !tab.verses.some(v => v.verse_id % 1000 === verse)) {
          const next = tab.verses.map(v => v.verse_id % 1000).filter(n => n > verse!).sort((a, b) => a - b)[0];
          if (next !== undefined) verse = next;
        }
        if (verse) {
          // Calculate full verseId — select the specific verse
          const verseId = (book * 1000000) + (chapter * 1000) + verse;
          tab.studyVerse = verseId;
          tab.pendingScrollVerse = verseId;
          // A typed range ("John 3:16-18") lands as the same anchor + far-end
          // pair a click-then-shift-click produces, so the range highlight and
          // the copy dialog pick it up with no further wiring.
          if (options?.endVerse && options.endVerse > verse) {
            tab.selectionEndVerse = (book * 1000000) + (chapter * 1000) + options.endVerse;
          }
        } else {
          // No specific verse asked for: select the chapter's first verse so the
          // study and commentary panes have something to bind to immediately.
          //
          // Not left null for an effect in CommentaryContent to back-fill by
          // measuring the DOM for the first visible verse: that effect runs
          // before the Bible pane has mounted its verses on a fresh chapter load
          // or a cold start, finds nothing, and its deps do not change again —
          // leaving the pane stuck on "select a verse" until the user clicks one.
          // The verse data is right here, so there is no reason to go to the DOM.
          tab.studyVerse = tab.verses[0]?.verse_id ?? null;
          // Chapter navigation with no named verse still selects one (the first),
          // and the reader should land on it. Leaving this null meant a prev/next
          // chapter step kept the previous chapter's scroll offset, so the
          // selected verse was scrolled to only when the caller happened to name
          // one — the inconsistency this fixes.
          tab.pendingScrollVerse = tab.studyVerse;
        }
      }
      tab.loading = false;
      tab.scrollPosition = 0;
      tab.showBackBar = !follow && !!(options?.fromLink && this.canGoBack());

      // Sync commentary to this chapter (explicit, not auto-synced). Not while
      // following audio: the panes update only when the reader selects a verse.
      if (!follow) eventBus.emit('commentary:load-chapter', { book, chapter });

      // Dismiss home screen now that verse data is ready (no blank flash)
      if (wasShowingHome) {
        this.showHome = false;
      }

      // Push to history
      this.pushHistory({ moduleAbbr: tab.moduleAbbr, book, chapter, verse }, { replace: options?.replace || follow, tab });
      if (tab.id === this.activeTabId) this.updateHash(!follow && !!verse, !follow && !options?.urlReplace && !options?.fromHash);
      this.saveSession();
      this.notify();

      // Auto-download this translation for offline use (fire-and-forget)
      triggerAutoDownload(tab.moduleAbbr, tab.moduleName);
    } catch (error) {
      cancelLoadingFn();
      console.error('Navigation failed:', error);
      tab.loading = false;
      // The heading already names the new chapter: never leave the old verses under it (B-117/B-138).
      tab.verses = [];
      tab.versesModule = undefined;
      tab.coveredBooks = undefined;
      tab.loadError = chapterLoadError();
      // W-069: offline, the commentary pane follows the chapter even though its
      // text could not load, instead of keeping the previous passage's header.
      // Only offline: online, a commentary request that succeeds would clear the
      // connection banner this failure just raised.
      if (!follow && typeof navigator !== 'undefined' && navigator.onLine === false) {
        eventBus.emit('commentary:load-chapter', { book, chapter });
      }
      if (wasShowingHome) {
        this.showHome = false;
      }
      this.notify();
    }
  }

  /**
   * Make sure a Bible tab is the one on screen, and return it.
   *
   * The left pane can be showing something other than a Bible tab: the Home
   * screen is a peer of the tabs in the tab bar, and it leaves `activeTabId`
   * pointing at whichever Bible tab was last in use. A verse link clicked in
   * the right pane (Topics, Commentary, Study, Search…) must land in a Bible
   * tab, so:
   *
   *  - the most recently active Bible tab is the target — `activeTabId`,
   *    which Home does not disturb — and it is brought forward by dismissing
   *    Home;
   *  - if that id no longer names a tab (a stale restore), the right-most tab
   *    is used;
   *  - with no Bible tab at all, one is opened.
   *
   * Dismissing Home is left to the caller (see `navigateToPreview`), which
   * knows whether the chapter is already loaded.
   */
  ensureBibleTabFocused(): BibleTab | undefined {
    let tab = this.getActiveTab();
    if (!tab) {
      tab = this.tabs[this.tabs.length - 1];
      if (tab) {
        this.activeTabId = tab.id;
      } else {
        this.addTab();
        tab = this.getActiveTab();
      }
    }
    return tab;
  }

  /** Navigate to a verse as a preview (from study pane links, search results).
   *  Sets previewVerse instead of studyVerse — no panes auto-sync or pin. */
  async navigateToPreview(book: number, chapter: number, verse?: number, endVerseId?: number): Promise<void> {
    if (!this.bible) return;
    // A verse link is a request to *read* the verse, so a Bible tab has to be
    // the thing on screen — not the Home screen, and not no tab at all.
    const tab = this.ensureBibleTabFocused();
    if (!tab) return;
    // Dismissal is held back for a different chapter until its text is in, the
    // same way `navigateTo` does it, so the Home screen does not give way to a
    // blank pane while the chapter loads.
    const wasShowingHome = this.showHome;

    const verseId = verse ? (book * 1000000) + (chapter * 1000) + verse : null;

    // Same chapter — just set previewVerse and scroll
    if (tab.book === book && tab.chapter === chapter) {
      this.showHome = false;
      tab.previewVerse = verseId;
      tab.previewVerseEnd = endVerseId ?? null;
      if (verseId) tab.pendingScrollVerse = verseId;
      this.notify();
      return;
    }

    // Different chapter — full navigation but set previewVerse, not studyVerse
    // Save current position for back navigation
    if (tab.historyIndex >= 0 && tab.historyIndex < tab.history.length) {
      const current = tab.history[tab.historyIndex];
      if (tab.studyVerse) {
        const v = tab.studyVerse % 1000;
        if (v > 0) current.verse = v;
      }
      if (this.getScrollTop) {
        current.scrollTop = this.getScrollTop();
      }
    }

    tab.loadError = undefined;
    tab.book = book;
    tab.chapter = chapter;
    tab.followNav = false;
    tab.previewVerse = verseId;
    tab.previewVerseEnd = endVerseId ?? null;
    const seq = this.beginLoad(tab);
    const cancelLoading = this.deferLoading(tab, seq);
    const requestedModule = tab.moduleAbbr;
    if (!wasShowingHome) this.notify();

    try {
      const data = await this.bible.getChapter(requestedModule, book, chapter);
      // Cancel before the supersede check, not after: see deferLoading().
      cancelLoading();
      if (this.isSupersededLoad(tab, seq)) return;
      tab.versesModule = requestedModule;
      tab.verses = data.verses;
      tab.hasInterlinearData = data.hasInterlinearData;
      tab.coveredBooks = data.coveredBooks;
      tab.previewVerse = verseId;
      tab.previewVerseEnd = endVerseId ?? null;
      // Keep studyVerse as-is (it won't be visible in the new chapter,
      // but preserves which verse the study panes are pinned to)
      if (verseId) {
        tab.pendingScrollVerse = verseId;
      }
      tab.loading = false;
      tab.scrollPosition = 0;
      tab.showBackBar = this.canGoBack();
      this.showHome = false;

      this.pushHistory({ moduleAbbr: tab.moduleAbbr, book, chapter, verse, fromPreview: true });
      this.updateHash(!!verseId, true, verseId ?? undefined);
      this.saveSession();
      this.notify();
    } catch (error) {
      cancelLoading();
      console.error('Preview navigation failed:', error);
      tab.loading = false;
      tab.verses = [];
      tab.versesModule = undefined;
      tab.coveredBooks = undefined;
      tab.loadError = chapterLoadError();
      this.showHome = false;
      this.notify();
    }
  }

  /** Set the study verse (clicking in Bible text). Clears preview, toggles selection. */
  setStudyVerse(verseId: number): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    // Clicking in the Bible text clears preview selection
    tab.previewVerse = null;
    tab.previewVerseEnd = null;
    // A plain click starts a fresh selection, so any shift-click extension goes.
    tab.selectionEndVerse = null;
    // Toggle the highlight of the already-selected verse. The verse stays the
    // study focus either way; see `hiddenStudyVerse`.
    if (tab.studyVerse === verseId) {
      tab.hiddenStudyVerse = tab.hiddenStudyVerse === verseId ? null : verseId;
    } else {
      tab.studyVerse = verseId;
      tab.hiddenStudyVerse = null;
    }
    // The history entry for this chapter should name the last verse actually
    // visited in it, not the one the chapter was opened at.
    this.rememberVerseInCurrentEntry(tab);
    this.updateHash();
    this.notify();
  }

  /**
   * Move the study verse to the next/previous verse of the loaded chapter --
   * the up/down-arrow analogue of clicking a verse, used while presenting so
   * that stepping through a passage to decide what to send also moves the
   * study focus shown in the Bible pane, rather than keeping presenter-only
   * state the reader underneath never sees. Never crosses a chapter boundary:
   * "next chapter" is a bigger decision than an arrow key should make.
   *
   * With nothing selected yet, this starts at the chapter's first verse
   * rather than guessing a direction from nothing.
   */
  stepStudyVerse(direction: 'next' | 'previous'): void {
    const tab = this.getActiveTab();
    if (!tab || tab.verses.length === 0) return;

    const currentIndex = tab.studyVerse !== null
      ? tab.verses.findIndex(v => v.verse_id === tab.studyVerse)
      : -1;
    const nextIndex = currentIndex === -1
      ? 0
      : Math.min(Math.max(currentIndex + (direction === 'next' ? 1 : -1), 0), tab.verses.length - 1);

    const verse = tab.verses[nextIndex];
    if (!verse || verse.verse_id === tab.studyVerse) return;

    tab.previewVerse = null;
    tab.previewVerseEnd = null;
    tab.selectionEndVerse = null;
    tab.studyVerse = verse.verse_id;
    this.rememberVerseInCurrentEntry(tab);
    this.updateHash();
    this.notify();
  }

  /**
   * Make verse number `verse` of the loaded chapter the study verse, without
   * the deselect-on-second-click toggle `setStudyVerse` has -- for something
   * that *follows* another position (the presenter's wall) rather than for a
   * click. A verse the chapter does not have leaves everything as it was.
   */
  focusVerseNumber(verse: number): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const target = tab.verses.find(v => v.verse === verse);
    if (!target || target.verse_id === tab.studyVerse) return;
    tab.previewVerse = null;
    tab.previewVerseEnd = null;
    tab.selectionEndVerse = null;
    tab.studyVerse = target.verse_id;
    this.rememberVerseInCurrentEntry(tab);
    this.notify();
  }

  /**
   * Extend the selection from the study verse out to `verseId` (shift-click).
   *
   * With no anchor yet there is nothing to extend from, so this behaves as a
   * plain click and sets the anchor — the same thing a shift-click does in a
   * list with no prior selection. Shift-clicking the anchor itself collapses
   * back to the single verse.
   */
  extendSelectionTo(verseId: number): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    if (tab.studyVerse === null || !this.isStudyVerseShown(tab)) {
      // No visible anchor to extend from: start a fresh selection here.
      if (tab.studyVerse === verseId) tab.hiddenStudyVerse = null;
      else this.setStudyVerse(verseId);
      this.notify();
      return;
    }
    tab.previewVerse = null;
    tab.previewVerseEnd = null;
    tab.selectionEndVerse = tab.studyVerse === verseId ? null : verseId;
    this.notify();
  }

  /**
   * The selected passage as an inclusive [start, end] pair, ordered low to
   * high regardless of which direction the user shift-clicked. Null when
   * nothing is selected.
   */
  /** Whether the tab's study verse is drawn as selected (not hidden by a second click). */
  isStudyVerseShown(tab: BibleTab): boolean {
    return tab.studyVerse !== null && tab.hiddenStudyVerse !== tab.studyVerse;
  }

  getSelectedRange(): { start: number; end: number } | null {
    const tab = this.getActiveTab();
    // A hidden selection is not something to copy or act on.
    if (!tab?.studyVerse || !this.isStudyVerseShown(tab)) return null;
    const other = tab.selectionEndVerse ?? tab.studyVerse;
    return {
      start: Math.min(tab.studyVerse, other),
      end: Math.max(tab.studyVerse, other),
    };
  }

  /**
   * Guarantee the active tab has a study verse, selecting the first verse of
   * the loaded chapter if it has none.
   *
   * For entry points that show a chapter without going through `navigateTo` —
   * notably a cold start that renders verses cached in the session, where the
   * restored tab carries `studyVerse: null`. Without this the commentary and
   * study panes open on "select a verse" even though a chapter is on screen.
   *
   * No-op when a verse is already selected, so it cannot disturb a restored or
   * user-chosen selection.
   */
  ensureStudyVerse(): void {
    const tab = this.getActiveTab();
    if (!tab || tab.studyVerse !== null || tab.verses.length === 0) return;
    tab.studyVerse = tab.verses[0].verse_id;
    this.notify();
  }

  /**
   * Point the commentary at the active tab's selected verse.
   *
   * The commentary store is only told about a chapter by explicit events
   * (`navigateTo`, a verse click, history moves). Switching Bible tabs — or
   * opening the Commentary pane after one — fired none of them, so the
   * commentary stayed synced to the *previous* tab's chapter. CommentaryContent
   * then discarded this tab's selected verse as belonging to another chapter
   * and showed "Select a verse in the Bible pane" even though one was selected.
   *
   * Syncs to the chapter of the selected verse rather than the chapter on
   * screen: after a preview navigation, or while audio follow-along turns the
   * page, the selection deliberately stays in the earlier chapter and the
   * commentary should stay with it. When the commentary is already on that
   * chapter this is a no-op (`loadForChapter` short-circuits).
   */
  syncCommentaryToSelection(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    this.ensureStudyVerse();
    let book = tab.book;
    let chapter = tab.chapter;
    if (tab.studyVerse) {
      book = Math.floor(tab.studyVerse / 1000000);
      chapter = Math.floor((tab.studyVerse % 1000000) / 1000);
    }
    if (book && chapter) eventBus.emit('commentary:load-chapter', { book, chapter });
  }

  /** Promote the preview verse to the study focus (no toggle). Used by "Sync" banner buttons. */
  adoptPreviewAsStudy(verseId: number): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    tab.previewVerse = null;
    tab.previewVerseEnd = null;
    tab.studyVerse = verseId;
    this.notify();
  }

  /** Set pendingScrollVerse to scroll the Bible pane to a specific verse */
  scrollToVerse(verseId: number): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    tab.pendingScrollVerse = verseId;
    this.notify();
  }

  /**
   * Clear the pending-scroll token once the Bible pane has acted on it — or
   * has established that it can never be satisfied (the verse is not in the
   * loaded chapter).
   *
   * `verseId` is the token the caller believes it is spending; a token that has
   * since been replaced (a second navigation while a scroll was deferred) is
   * left alone. Notifies for the same reason `scrollToVerse` does: setting and
   * clearing the token must look the same to subscribers.
   */
  clearPendingScrollVerse(verseId: number): void {
    const tab = this.getActiveTab();
    if (!tab || tab.pendingScrollVerse !== verseId) return;
    tab.pendingScrollVerse = null;
    this.notify();
  }

  clearVerseState(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    tab.studyVerse = null;
    tab.previewVerse = null;
    tab.previewVerseEnd = null;
    this.notify();
  }

  /** Find the verse most visible (>50%) in the Bible pane. Falls back to the
   *  first verse of the active tab's chapter when the Bible pane DOM isn't
   *  available (e.g. not yet mounted, or verses still loading). */
  getFirstVisibleVerseId(): number | null {
    const fallbackToActiveTab = (): number | null => {
      const tab = this.getActiveTab();
      if (!tab || !tab.book || !tab.chapter) return null;
      return (tab.book * 1000000) + (tab.chapter * 1000) + 1;
    };

    const container = document.querySelector('.bible-pane__scroll-container');
    if (!container) return fallbackToActiveTab();

    // On mobile, the real scroll parent may be .mobile-scroll-wrapper
    let scrollParent: Element = container;
    if (container.scrollHeight <= container.clientHeight) {
      const wrapper = container.closest('.mobile-scroll-wrapper');
      if (wrapper) scrollParent = wrapper;
    }

    const verseEls = container.querySelectorAll('[data-verse-id]');
    if (verseEls.length === 0) return fallbackToActiveTab();

    const parentRect = scrollParent.getBoundingClientRect();
    const viewTop = parentRect.top;
    const viewBottom = parentRect.bottom;

    // Find the verse with the largest visible fraction (>50% wins outright;
    // otherwise fall back to whichever verse has the most visible area).
    let bestId: string | null = null;
    let bestFraction = 0;
    let bestArea = 0;
    for (const el of verseEls) {
      const rect = el.getBoundingClientRect();
      const visibleTop = Math.max(rect.top, viewTop);
      const visibleBottom = Math.min(rect.bottom, viewBottom);
      const visibleHeight = Math.max(0, visibleBottom - visibleTop);
      if (visibleHeight === 0) continue;
      const fraction = rect.height > 0 ? visibleHeight / rect.height : 0;
      if (fraction > bestFraction || (fraction === bestFraction && visibleHeight > bestArea)) {
        bestFraction = fraction;
        bestArea = visibleHeight;
        bestId = el.getAttribute('data-verse-id');
      }
    }

    if (bestId) return parseInt(bestId, 10);
    return fallbackToActiveTab();
  }

  dismissBackBar(): void {
    const tab = this.getActiveTab();
    if (!tab || !tab.showBackBar) return;
    tab.showBackBar = false;
    this.notify();
  }

  /** Get the label for the previous history entry (for the back bar) */
  getBackLabel(): string | null {
    const tab = this.getActiveTab();
    if (!tab || tab.historyIndex <= 0) return null;
    const prev = tab.history[tab.historyIndex - 1];
    if (!prev) return null;
    return formatPassageRef(prev.book, prev.chapter, prev.verse);
  }

  addTab(moduleAbbr?: string): void {
    const activeTab = this.getActiveTab();
    const abbr = moduleAbbr ?? activeTab?.moduleAbbr ?? settingsStore.getDefaultBible();
    const tab: BibleTab = {
      id: newTabId(),
      moduleAbbr: abbr,
      moduleName: abbr,
      book: null,
      chapter: null,
      studyVerse: null,
      previewVerse: null,
      previewVerseEnd: null,
      selectionEndVerse: null,
      verses: [],
      loading: false,
      scrollPosition: 0,
      pendingScrollVerse: null,
      pendingScrollTop: null,
      hasInterlinearData: false,
      displayMode: activeTab?.displayMode ?? defaultDisplayMode(),
      history: [],
      historyIndex: -1,
      showBackBar: false,
      loadSeq: 0,
    };
    this.tabs.push(tab);
    this.activeTabId = tab.id;
    this.saveSession();
    this.notify();
  }

  async addTabWithPassage(moduleAbbr: string, book: number, chapter: number, verse?: number, endVerse?: number): Promise<void> {
    this.addTab(moduleAbbr);
    await this.navigateTo(book, chapter, verse, { endVerse });
  }

  reorderTabs(fromId: string, toId: string): void {
    const fromIdx = this.tabs.findIndex(t => t.id === fromId);
    const toIdx = this.tabs.findIndex(t => t.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = this.tabs.splice(fromIdx, 1);
    this.tabs.splice(toIdx, 0, moved);
    this.saveSession();
    this.notify();
  }

  removeTab(tabId: string): void {
    const idx = this.tabs.findIndex(t => t.id === tabId);
    if (idx === -1) return;

    this.tabs.splice(idx, 1);

    if (this.tabs.length === 0) {
      this.addTab();
      // W-059: the URL must not keep naming the closed passage (a reload would reopen it);
      // the fresh tab has none, so the reader hash is dropped (replaced, not pushed).
      if (studyOwnsHash() && HASH_PATTERN.test(window.location.hash)) {
        history.replaceState(history.state, '', window.location.pathname + window.location.search);
      }
      return;
    }

    if (this.activeTabId === tabId) {
      this.activeTabId = this.tabs[Math.min(idx, this.tabs.length - 1)].id;
      this.syncCommentaryToSelection();
      // W-059: the hash follows the tab that became active (replace: closing a tab is no step to go Back to).
      this.updateHash();
    }

    this.saveSession();
    this.notify();
  }

  /**
   * The audio player's place in a tab (see `BibleTab.audioPlace`); null when the player closes.
   * Only the URL follows it: no selection, no scroll, no history entry, no saved session.
   */
  setAudioPlace(tabId: string, verseId: number | null): void {
    const tab = this.tabs.find(t => t.id === tabId);
    if (!tab || (tab.audioPlace ?? null) === verseId) return;
    tab.audioPlace = verseId;
    if (tab.id === this.activeTabId) this.updateHash();
  }

  /**
   * A URL with the audio marker (`#/KJV/23/5/12/listen`) was opened: the audio module takes it
   * (`takeListenRequest`) and opens the player, paused, at that verse. Left alone (audio off), the
   * marker just disappears from the URL.
   */
  listenRequest: { tabId: string; verseId: number } | null = null;

  takeListenRequest(): { tabId: string; verseId: number } | null {
    const r = this.listenRequest;
    this.listenRequest = null;
    return r;
  }

  /**
   * Audio stopped at this verse: make it the tab's selected verse, so Study follows it and a later
   * Listen resumes there. Unlike a click, it never scrolls (no `pendingScrollVerse`), adds no history
   * entry and works on any tab, not just the active one. A shift-click range collapses to the verse.
   */
  markAudioStop(tabId: string, verseId: number): void {
    const tab = this.tabs.find(t => t.id === tabId);
    if (!tab || tab.studyVerse === verseId && !tab.selectionEndVerse && !tab.hiddenStudyVerse) return;
    tab.previewVerse = null;
    tab.previewVerseEnd = null;
    tab.selectionEndVerse = null;
    tab.hiddenStudyVerse = null;
    tab.studyVerse = verseId;
    if (tab.id === this.activeTabId) this.syncCommentaryToSelection();
    this.saveSession();
    this.notify();
  }

  setActiveTab(tabId: string): void {
    if (this.activeTabId === tabId) return;

    const tab = this.tabs.find(t => t.id === tabId);
    if (!tab) return;

    this.activeTabId = tabId;
    // The tab being brought forward may already have a verse selected; the
    // commentary has to follow it here, since no click will tell it to.
    this.syncCommentaryToSelection();
    this.updateHash();
    this.saveSession();
    this.notify();
  }

  async setTabTranslation(tabId: string, moduleAbbr: string): Promise<void> {
    const tab = this.tabs.find(t => t.id === tabId);
    if (!tab || !this.bible) return;

    // A URL that names a verse (`#/KJV/43/3/16`) keeps naming it across the switch. Decided before the
    // module changes: updateHash() only follows a hash whose module is the tab's current one.
    const hashNow = window.location.hash.match(HASH_PATTERN);
    const urlNamedVerse = !!hashNow?.[4]
      && hashNow[1] === tab.moduleAbbr
      && parseInt(hashNow[2], 10) === tab.book
      && parseInt(hashNow[3], 10) === tab.chapter;

    tab.moduleAbbr = moduleAbbr;
    tab.moduleName = moduleAbbr;

    // The entry the reader is standing on describes this passage in the translation they are now
    // reading; leaving the old abbreviation made "Recent passages" name the wrong version.
    const standingOn = tab.history[tab.historyIndex];
    if (standingOn && standingOn.moduleAbbr !== moduleAbbr) {
      standingOn.moduleAbbr = moduleAbbr;
      // Entries are per (module, passage): drop an older row that is now a duplicate of this one.
      const kept = tab.history.filter(h => h === standingOn || !isSamePassage(h, standingOn));
      if (kept.length !== tab.history.length) {
        tab.history = kept;
        tab.historyIndex = kept.indexOf(standingOn);
      }
    }

    // Reload current chapter in new translation
    if (tab.book && tab.chapter) {
      tab.loadError = undefined;
      const seq = this.beginLoad(tab);
      const cancelLoading = this.deferLoading(tab, seq);
      this.notify();

      try {
        const data = await this.bible.getChapter(moduleAbbr, tab.book, tab.chapter);
        // Cancel before the supersede check, not after: see deferLoading().
        cancelLoading();
        if (this.isSupersededLoad(tab, seq)) return;
        tab.versesModule = moduleAbbr;
        tab.verses = data.verses;
        tab.hasInterlinearData = data.hasInterlinearData;
        tab.coveredBooks = data.coveredBooks;
        tab.loading = false;
      } catch {
        // Cancel before the supersede check, not after: see deferLoading().
        cancelLoading();
        if (this.isSupersededLoad(tab, seq)) return;
        tab.loading = false;
        // Drop the outgoing translation's text. Leaving it in place showed the
        // *previous* translation under the *new* name with no error at all,
        // because BibleContent only renders `loadError` when there are no
        // verses to render instead.
        tab.verses = [];
        tab.versesModule = undefined;
        tab.loadError = chapterLoadError();
      }
    }

    // W-020: the URL names the translation too, or a reload (or a shared link) goes back to the
    // module still in the hash. updateHash() replaces the entry (it is not a chapter change).
    if (tab.id === this.activeTabId) this.updateHash(urlNamedVerse);
    this.saveSession();
    this.notify();

    // Auto-download this translation for offline use (fire-and-forget)
    triggerAutoDownload(tab.moduleAbbr, tab.moduleName);
  }

  setDisplayMode(tabId: string, mode: DisplayMode): void {
    const tab = this.tabs.find(t => t.id === tabId);
    if (!tab) return;
    tab.displayMode = mode;
    this.saveSession();
    this.notify();
  }

  setStudyShowInterlinear(value: boolean): void {
    this.studyShowInterlinear = value;
    this.saveStudySettings();
    this.notify();
  }

  setStudyShowNotes(value: boolean): void {
    this.studyShowNotes = value;
    this.saveStudySettings();
    this.notify();
  }

  private saveStudySettings(): void {
    try {
      localStorage.setItem(STUDY_SETTINGS_KEY, JSON.stringify({
        showInterlinear: this.studyShowInterlinear,
        showNotes: this.studyShowNotes,
      }));
    } catch { /* ignore */ }
  }

  private restoreStudySettings(): void {
    try {
      const data = localStorage.getItem(STUDY_SETTINGS_KEY);
      if (!data) return;
      const parsed = JSON.parse(data);
      this.studyShowInterlinear = parsed.showInterlinear ?? true;
      this.studyShowNotes = parsed.showNotes ?? true;
    } catch { /* ignore */ }
  }

  // History (per-tab)
  private pushHistory(entry: HistoryEntry, options?: { replace?: boolean; tab?: BibleTab }): void {
    const tab = options?.tab ?? this.getActiveTab();
    if (!tab) return;

    const current = tab.historyIndex >= 0 && tab.historyIndex < tab.history.length
      ? tab.history[tab.historyIndex]
      : undefined;

    // Consecutive preview navigations replace the current entry so "Back to"
    // always points to the original study verse, not the last preview link.
    // That is the same shape as an explicit sequential step.
    const replace = options?.replace === true || !!(current?.fromPreview && entry.fromPreview);

    const next = addHistoryEntry({ history: tab.history, historyIndex: tab.historyIndex }, entry, { replace });
    tab.history = next.history;
    tab.historyIndex = next.historyIndex;
  }

  /**
   * Point the current history entry at the verse the reader is actually on.
   *
   * Called from plain verse clicks, which are movement *within* the passage the
   * entry already describes — so the entry is updated in place rather than a
   * new one pushed. Without this, "Recent Passages" always listed the verse the
   * chapter was entered at (usually :1) however far the reader had read.
   */
  private rememberVerseInCurrentEntry(tab: BibleTab): void {
    const current = tab.history[tab.historyIndex];
    if (!current || tab.studyVerse === null) return;
    const book = Math.floor(tab.studyVerse / 1000000);
    const chapter = Math.floor(tab.studyVerse / 1000) % 1000;
    // Only the entry describing this very passage; a click can never rewrite
    // some other chapter's remembered verse.
    if (current.book !== book || current.chapter !== chapter) return;
    current.verse = tab.studyVerse % 1000;
  }

  /**
   * The active tab's history, oldest first, plus the cursor into it.
   *
   * Entries are per *passage*, not per click: `addHistoryEntry` moves a
   * re-visited chapter's existing entry to the end instead of appending a
   * second one, and a verse click updates that entry in place. A chapter
   * therefore appears exactly once however many times it was visited, which is
   * what makes the list readable as "recently visited passages" rather than a
   * click log.
   */
  getHistory(): HistoryEntry[] {
    return this.getActiveTab()?.history ?? [];
  }

  getHistoryIndex(): number {
    return this.getActiveTab()?.historyIndex ?? -1;
  }

  /** Jump straight to a history entry by index (the history dropdown). */
  async goToHistoryEntry(index: number): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab || index < 0 || index >= tab.history.length || index === tab.historyIndex) return;
    tab.showBackBar = false;
    tab.previewVerse = null;
    tab.previewVerseEnd = null;
    tab.selectionEndVerse = null;
    tab.historyIndex = index;
    const entry = tab.history[index];
    tab.moduleAbbr = entry.moduleAbbr;
    tab.moduleName = entry.moduleAbbr;
    await this._loadHistoryEntry(entry);
  }

  canGoBack(): boolean {
    const tab = this.getActiveTab();
    return !!tab && tab.historyIndex > 0;
  }

  async goBack(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab || !this.canGoBack()) return;
    tab.showBackBar = false;
    tab.previewVerse = null;
    tab.previewVerseEnd = null;
    tab.selectionEndVerse = null;
    tab.historyIndex--;
    const entry = tab.history[tab.historyIndex];
    tab.moduleAbbr = entry.moduleAbbr;
    tab.moduleName = entry.moduleAbbr;
    await this._loadHistoryEntry(entry);
  }

  /**
   * Phone Back landed on browser entry `hash` (W-031, see `browserBackStep`): step the
   * reader there. Returns true when it did, false when the entry names the passage
   * already open, so the caller's own Back handling (panels, Home, ...) applies.
   */
  followBrowserBack(hash: string): boolean {
    const tab = this.getActiveTab();
    if (!tab) return false;
    const step = browserBackStep(tab, hash);
    if (step === 'history') void this.goBack();
    else if (step === 'hash') void this.navigateFromHash(hash);
    return step !== 'none';
  }

  // There is no goForward(): the toolbar has a Back button and a Recent
  // Passages menu, and anything ahead of the cursor is reachable from the menu
  // by name — which is more useful than an arrow whose destination is invisible.

  private async _loadHistoryEntry(entry: HistoryEntry): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab || !this.bible) return;

    tab.loadError = undefined;
    // Update book/chapter immediately so the header title renders without flicker
    tab.book = entry.book;
    tab.chapter = entry.chapter;
    tab.followNav = false;
    const seq = this.beginLoad(tab);
    const cancelLoading = this.deferLoading(tab, seq);
    this.notify();

    try {
      const data = await this.bible.getChapter(entry.moduleAbbr, entry.book, entry.chapter);
      // Cancel before the supersede check, not after: see deferLoading().
      cancelLoading();
      if (this.isSupersededLoad(tab, seq)) return;
      tab.versesModule = entry.moduleAbbr;
      tab.verses = data.verses;
      tab.hasInterlinearData = data.hasInterlinearData;
      tab.coveredBooks = data.coveredBooks;
      if (entry.verse) {
        const verseId = (entry.book * 1000000) + (entry.chapter * 1000) + entry.verse;
        tab.studyVerse = verseId;
        // Prefer saved scroll position over scrolling to verse
        if (entry.scrollTop != null) {
          tab.pendingScrollVerse = null;
          tab.pendingScrollTop = entry.scrollTop;
        } else {
          tab.pendingScrollVerse = verseId;
          tab.pendingScrollTop = null;
        }
      } else {
        // Same invariant as navigateTo: a chapter always arrives with a verse
        // selected, or the study and commentary panes bind to nothing and sit
        // on their "select a verse" prompt.
        tab.studyVerse = tab.verses[0]?.verse_id ?? null;
        if (entry.scrollTop != null) {
          tab.pendingScrollVerse = null;
          tab.pendingScrollTop = entry.scrollTop;
        } else {
          tab.pendingScrollVerse = tab.studyVerse;
          tab.pendingScrollTop = null;
        }
      }
      tab.loading = false;

      // Sync commentary to the restored chapter
      eventBus.emit('commentary:load-chapter', { book: entry.book, chapter: entry.chapter });

      this.updateHash();
      this.saveSession();
      this.notify();

      // Auto-download this translation for offline use (fire-and-forget)
      triggerAutoDownload(entry.moduleAbbr, entry.moduleAbbr);
    } catch {
      cancelLoading();
      tab.loading = false;
      tab.verses = [];
      tab.versesModule = undefined;
      tab.coveredBooks = undefined;
      tab.loadError = chapterLoadError();
      this.notify();
    }
  }

  /** True while `navigateFromHash` runs: hash writes replace, they do not push. */

  /** The text of one verse in a translation, or null when it cannot be read (offline, missing). */
  async getVerseText(moduleAbbr: string, verseId: number): Promise<string | null> {
    if (!this.bible) return null;
    try {
      const data = await this.bible.getChapter(moduleAbbr, Math.floor(verseId / 1000000), Math.floor((verseId % 1000000) / 1000));
      return data.verses.find(v => v.verse_id === verseId)?.text ?? null;
    } catch {
      return null;
    }
  }

  // URL hash
  /** `withVerse`: the navigation named a verse (reference box), so the URL names it too. */
  updateHash(withVerse = false, userNav = false, verseOverride?: number): void {
    const tab = this.getActiveTab();
    if (tab?.book && tab.chapter) {
      const hash = `#/${tab.moduleAbbr}/${tab.book}/${tab.chapter}`;
      // Another app owns the URL: remember the reader hash for Back instead.
      if (!studyOwnsHash()) {
        noteStudyHash(hash);
        return;
      }
      // The audio player's place in this chapter wins: the URL names the verse being read (or where
      // it paused) with the audio marker, so a reload or a saved link reopens the player there.
      const place = tab.audioPlace;
      if (place != null && Math.floor(place / 1000) === tab.book * 1000 + tab.chapter) {
        const listenHash = `${hash}/${place % 1000}/${LISTEN_SEGMENT}`;
        if (window.location.hash !== listenHash) {
          if (hashWriteMode(window.location.hash, listenHash, userNav) === 'push') history.pushState(null, '', listenHash);
          else history.replaceState(null, '', listenHash);
        }
        return;
      }
      // A deep link that names a verse (`#/ASV/43/3/16`) keeps naming one, following
      // the selection, so a reload lands on the verse the reader is on.
      const current = window.location.hash.match(HASH_PATTERN);
      const namesVerse = withVerse || (current?.[4]
        && current[1] === tab.moduleAbbr
        && parseInt(current[2], 10) === tab.book
        && parseInt(current[3], 10) === tab.chapter);
      // `verseOverride`: a preview link names its own verse (the study verse is left where it was).
      const hashVerse = verseOverride ?? tab.studyVerse;
      if (namesVerse
        && hashVerse !== null && hashVerse !== undefined
        && Math.floor(hashVerse / 1000) === tab.book * 1000 + tab.chapter) {
        const verseHash = `${hash}/${hashVerse % 1000}`;
        if (window.location.hash !== verseHash) {
          if (hashWriteMode(window.location.hash, verseHash, userNav) === 'push') history.pushState(null, '', verseHash);
          else history.replaceState(null, '', verseHash);
        }
        return;
      }
      if (window.location.hash !== hash) {
        if (hashWriteMode(window.location.hash, hash, userNav) === 'push') history.pushState(null, '', hash);
        else history.replaceState(null, '', hash);
      }
    }
  }

  /**
   * Is the active tab already showing exactly what `hash` names?
   *
   * Lets a caller skip a navigation that would only redo work already done.
   * `useAppShared` needs this on mount: main.tsx resolves the opening hash
   * *before* the first render, so by the time the hook mounts the answer is
   * normally yes, and navigating again re-fetched the chapter already on
   * screen. Requires loaded verses, so a tab that is merely pointed at the
   * right reference (a restored session mid-load, say) still navigates.
   */
  matchesHash(hash: string): boolean {
    const match = hash.match(HASH_PATTERN);
    if (!match) return false;
    const tab = this.getActiveTab();
    return !!tab
      && tab.moduleAbbr === match[1]
      && tab.book === parseInt(match[2], 10)
      && tab.chapter === parseInt(match[3], 10)
      && tab.verses.length > 0;
  }

  /** Resolves true when the hash named a reachable passage and it was opened, false when it was not a reader hash or named a passage that cannot exist (W-025). */
  async navigateFromHash(hash: string): Promise<boolean> {
    const match = hash.match(HASH_PATTERN);
    if (!match) return false;

    const [, linkedModule, bookStr, chapterStr, verseStr] = match;
    const book = parseInt(bookStr, 10);
    const chapter = parseInt(chapterStr, 10);
    const verse = verseStr ? parseInt(verseStr, 10) : undefined;
    // A link naming a book or chapter that cannot exist (`#/ASV/99/1`) is ignored:
    // the reader stays on the current passage and the URL is put back to match it.
    if (!isValidChapter(book, chapter)) {
      this.updateHash();
      return false;
    }
    // A link shared from another install can name a translation this one does
    // not have. The passage is still worth opening, in the default Bible.
    const module = settingsStore.resolveInstalledBible(linkedModule);

    const tab = this.getActiveTab();
    if (tab && tab.moduleAbbr !== module) {
      tab.moduleAbbr = module;
      tab.moduleName = module;
    }

    if (match[5] && verse && tab) this.listenRequest = { tabId: tab.id, verseId: book * 1_000_000 + chapter * 1000 + verse };
    // The URL already is the user's step (Back, a hand-edit): rewrite it in place, never push.
    // `replace`: Back/Forward already moved the URL; do not append a duplicate to the tab's own history.
    await this.navigateTo(book, chapter, verse, { fromHash: true, replace: true });
    // Audio may already be listening for it (a marked link opened while the app runs).
    if (this.listenRequest) this.notify();
    return true;
  }

  // Session persistence
  saveSession(): void {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({
        tabs: this.tabs.map(t => ({
          id: t.id,
          moduleAbbr: t.moduleAbbr,
          book: t.book,
          chapter: t.chapter,
          displayMode: t.displayMode,
          history: t.history.slice(-50),
          historyIndex: t.historyIndex,
          // Cache verses for active tab only (instant startup rendering)
          ...(t.id === this.activeTabId ? {
            verses: t.verses,
            // Stored beside the verses, not inferred from `moduleAbbr`: the two
            // can disagree mid-load, and the next cold start renders this
            // cached text without re-fetching it.
            versesModule: t.versesModule ?? t.moduleAbbr,
            hasInterlinearData: t.hasInterlinearData,
            coveredBooks: t.coveredBooks,
          } : {}),
        })),
        activeTabIndex: this.tabs.findIndex(t => t.id === this.activeTabId),
      }));
    } catch { /* ignore */ }
  }

  private restoreSession(): void {
    try {
      const data = localStorage.getItem(SESSION_KEY);
      if (!data) return;

      const parsed = JSON.parse(data);

      if (parsed.tabs?.length > 0) {
        for (const tabData of parsed.tabs) {
          // Per-tab history; fall back to old global history for migration
          const tabHistory = tabData.history ?? parsed.history ?? [];
          const tabHistoryIndex = tabData.history ? (tabData.historyIndex ?? -1) : (parsed.historyIndex ?? -1);
          // Whether this translation is still installed cannot be known yet --
          // the module list loads after this -- so it is taken as-is here and
          // checked by `fallBackFromMissingModules` once the list is in.
          const restoredModule = tabData.moduleAbbr || settingsStore.getDefaultBible();
          // Sessions written before `versesModule` existed have no record of
          // where their cached text came from; assume it matched, which is what
          // it did whenever no load was in flight at save time.
          const restoredVersesModule = tabData.versesModule ?? restoredModule;
          // The saved id is kept, so whatever was saved per tab (the audio resume point) finds its tab again.
          const savedId = typeof tabData.id === 'string' && tabData.id && !this.tabs.some(t => t.id === tabData.id) ? tabData.id : null;
          const tab: BibleTab = {
            id: savedId ?? newTabId(),
            moduleAbbr: restoredModule,
            moduleName: restoredModule,
            book: tabData.book,
            chapter: tabData.chapter,
            studyVerse: null,
            previewVerse: null,
            previewVerseEnd: null,
            selectionEndVerse: null,
            // Cached verses are only usable if they came from the translation
            // this tab is set to. A mismatch means the session was saved
            // mid-load; dropping the text makes `loadRestoredTabs` fetch it
            // again rather than rendering one translation under another's name.
            verses: restoredVersesModule === restoredModule ? (tabData.verses ?? []) : [],
            versesModule: restoredVersesModule === restoredModule ? restoredVersesModule : undefined,
            loading: false,
            scrollPosition: 0,
            pendingScrollVerse: null,
            pendingScrollTop: null,
            hasInterlinearData: tabData.hasInterlinearData ?? false,
            coveredBooks: tabData.coveredBooks,
            displayMode: tabData.displayMode ?? defaultDisplayMode(),
            history: tabHistory,
            historyIndex: tabHistoryIndex,
            showBackBar: false,
            loadSeq: 0,
          };
          this.tabs.push(tab);
        }
        const activeIdx = parsed.activeTabIndex ?? 0;
        this.activeTabId = this.tabs[Math.min(activeIdx, this.tabs.length - 1)]?.id ?? '';
      }
    } catch { /* ignore */ }
  }

  async loadRestoredTabs(): Promise<void> {
    // If any restored tab has a chapter, dismiss the home screen
    if (this.tabs.some(t => t.book && t.chapter)) {
      if (this.showHome) {
        this.showHome = false;
        this.notify(); // W-033: the flag flip alone repainted nothing
      }
    }
    // Load chapter data for all restored tabs that don't already have verses
    for (const tab of this.tabs) {
      if (tab.book && tab.chapter && tab.verses.length === 0 && this.bible) {
        const seq = this.beginLoad(tab);
        const requestedModule = tab.moduleAbbr;
        try {
          const data = await this.bible.getChapter(requestedModule, tab.book, tab.chapter);
          if (this.isSupersededLoad(tab, seq)) continue;
          tab.versesModule = requestedModule;
          tab.verses = data.verses;
          tab.hasInterlinearData = data.hasInterlinearData;
          tab.coveredBooks = data.coveredBooks;
          // This path arms no spinner of its own, but `beginLoad` above just
          // made it the tab's newest load — so any flag an earlier load left
          // behind is now stale, and this is the only place left to clear it.
          tab.loading = false;
          this.notify();
        } catch { /* ignore, tab will show empty */ }
      }
    }
    this.updateHash();
  }
}

export const bibleStore = new BibleStore();
setStudyHomeProbe(() => bibleStore.showHome);

// Auto-recover a chapter that failed while offline once the connection returns (B-117/B-138).
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => bibleStore.retryFailedLoads());
  onServerReachabilityChange((reachable) => { if (reachable) bibleStore.retryFailedLoads(); });
}

// Core events `reader.verseChanged` / `reader.selectionChanged` (task 0123): only while an active feature module listens.
watchReaderStore(bibleStore);

/**
 * The store the audio UI talks to.
 *
 * It owns nothing about *how* audio is made. It holds the listener's
 * preferences, asks the resolver which provider plays a translation, puts the
 * confirmation gates (phone battery, voice download) in front of the first
 * sound, hands the result to the one `IAudioPlayer`, and mirrors the player's
 * state for the components. It holds no app code: the app's reader (web tabs,
 * desktop Bible panes) and module list come in through `ports.ts`, and each app
 * creates one instance. It couples playback to the reader in the two ways the
 * design allows and no further:
 *
 * - **Follow-along is a highlight, nothing more.** The verse being read is
 *   published in `audioStore.follow`; the Bible text draws it and scrolls to it.
 *   It never selects the verse, never moves `studyVerse`, never makes the Study
 *   or Commentary panes refresh, and never pushes a history entry. Those change
 *   only when the reader clicks or selects a verse. When reading moves into the
 *   next chapter the page is turned with `reader.followTo()`, which
 *   leaves the selection alone as well.
 * - **The reader is in charge.** If they navigate the playing tab to another
 *   chapter, close it, or change its translation, playback follows suit (stops,
 *   or restarts in the new translation from the same verse).
 *
 * ## Re-rendering
 *
 * `useStore` re-renders on every notify, and the player reports its position
 * five times a second. So the fast-moving values live in two small stores of
 * their own: `position` (seconds, for the progress bar) and `follow` (the verse
 * being read). This store itself notifies only when something a component shows
 * changes (status, source, notice, gate, error).
 */

import { Store } from './Store';
import type { AudioPrefsStorage, AudioReaderPort, AudioReaderTab, AudioModulesPort, AudioStoreHost } from './ports';
import {
  defaultAudioPrefs, effectiveRate, loadAudioPrefs, saveAudioPrefs, sanitizeAudioPrefs, stepRate,
} from './audioPrefs';
import type { AudioUiPrefs, PlayerStyle } from './audioPrefs';
import type { PassageLoop } from './passageQueue';
import {
  MAX_PASSAGES, nextIndex, passageContains, shuffled, passageLastChapter, passageStart, prevIndex, sanitizeBookmark, stopVerseIn,
} from './passageQueue';
import type { AudioBookmark, AudioPassage, PassageEvent, PassageQueue } from './passageQueue';
import { ReadingPlans, narratorHasChapter } from '@bible/core/browser';
import type { AudioSourceResolver, SourceStatus } from './AudioSourceResolver';
import {
  CHAPTER_INTRO_SECONDS, DEFAULT_SECONDS_PER_CHAR, TIMER_CAP_SECONDS, chooseStop, verseSeconds,
} from './stopTimer';
import type { StopBoundary, TimedVerse } from './stopTimer';
import type { TimerUnit } from './audioPrefs';
import type {
  AudioCapabilities,
  AudioError,
  AudioSiteConfig,
  AudioSourceChoice,
  AudioVoice,
  ChapterRef,
  IAudioLocator,
  IAudioPlayer,
  IManifestSource,
  ITtsEngine,
  IAudioProvider,
  LoadProgress,
  OpenChapterOptions,
  PlayerState,
  PlayerStatus,
  SourceResolution,
  VerseRef,
} from '@bible/core/browser';

const PSALMS = 19;

export type AudioUiStatus = PlayerStatus | 'resolving';
export type NoticeAction = 'retry' | 'resume' | 'useOnDevice';

export interface AudioNotice {
  /** Locale key, `audio.notice.*` or `audio.error.*`. */
  key: string;
  tone: 'info' | 'error';
  actions: NoticeAction[];
}

export type PendingGate = (
  /** `bytes` is set only when the voice still has to be downloaded; confirming then also confirms the download. */
  | { kind: 'battery'; engineId: string; engineLabel: string; voiceLabel?: string; bytes?: number }
  | { kind: 'download'; engineLabel: string; voiceLabel?: string; bytes?: number }
) & {
  /** The voice is for the parts of a list the recording lacks: declining skips those and plays the rest. */
  partOnly?: true;
};

export type Availability = 'unknown' | 'none' | 'ok';

export interface AudioSystem {
  player: IAudioPlayer;
  resolver: AudioSourceResolver;
  config: AudioSiteConfig;
  /** The on-device engines the site enabled, by engine id (for the settings screen: voices, download, remove). */
  engines?: ReadonlyMap<string, ITtsEngine>;
  /** BCP-47 language of a translation; '' while the module list is not loaded. */
  languageOf?(moduleAbbr: string): string;
  /** The recorded channel's manifest source and URL scheme (absent when recordings are off), for downloads. */
  recordings?: { manifests: IManifestSource; locator: IAudioLocator };
  /** A chapter's text and paragraph starts, for the stop timer's estimate (absent: no stop timer). */
  chapterText?(moduleAbbr: string, book: number, chapter: number): Promise<ReadonlyArray<{ verse: number; text: string; paragraphStart: boolean }>>;
  /** Chapters in a book (for the timer's look ahead); 0 when unknown. */
  chapterCount?(book: number): number;
  /** Volume evening, from the next load on. Absent: this app or device cannot, and the setting is not shown. */
  evening?: { set(on: boolean): void };
}

/**
 * The stop timer, for the UI. `minutes` null: off. `stop` is where reading will stop (estimated);
 * `remaining` the estimated seconds of reading until then; `pinned` once the reader moved the stop
 * with ‹ / ›. `earlier` / `later` are the neighbouring stops ‹ / › would pick.
 */
export class TimerStore extends Store {
  minutes: number | null = null;
  stop: StopBoundary | null = null;
  earlier: StopBoundary | null = null;
  later: StopBoundary | null = null;
  remaining: number | null = null;
  pinned = false;
  /** The stop is where the reading ends anyway (Continue off, end of the book): nothing is cut. */
  atEnd = false;
  set(patch: Partial<Pick<TimerStore, 'minutes' | 'stop' | 'earlier' | 'later' | 'remaining' | 'pinned' | 'atEnd'>>): void {
    let changed = false;
    for (const [k, v] of Object.entries(patch) as Array<[keyof typeof patch, unknown]>) {
      if (this[k] !== v) { (this as Record<string, unknown>)[k] = v; changed = true; }
    }
    if (changed) this.notify();
  }
  clear(): void {
    this.set({ minutes: null, stop: null, earlier: null, later: null, remaining: null, pinned: false, atEnd: false });
  }
}

/** The plan behind the timer: the verses ahead with their start times, and the stops to step through. */
interface TimerPlan {
  verses: Array<TimedVerse & { start: number }>;
  bounds: StopBoundary[];
  index: number;
  /** The sequence ended by itself (Continue off, end of the book or list): its last stop cuts nothing. */
  endsNaturally: boolean;
}

/** Position and duration of the current playback, in seconds. */
export class PositionStore extends Store {
  position = 0;
  duration: number | null = null;
  set(position: number, duration: number | null): void {
    if (position === this.position && duration === this.duration) return;
    this.position = position;
    this.duration = duration;
    this.notify();
  }
}

/** The verse being read, for the highlight. Notifies only when it changes. */
export class FollowStore extends Store {
  tabId: string | null = null;
  verseId: number | null = null;
  set(tabId: string | null, verseId: number | null): void {
    if (tabId === this.tabId && verseId === this.verseId) return;
    this.tabId = tabId;
    this.verseId = verseId;
    this.notify();
  }
}

/** Notifies when a tab's resume point is saved, moved or dropped (the desktop session serializer listens). */
export class BookmarksStore extends Store {
  changed(): void { this.notify(); }
}

const sameSource = (a: SourceResolution, b: SourceResolution): boolean => a.provider.id === b.provider.id && a.voiceId === b.voiceId;
const standInKey = (moduleAbbr: string, r: SourceResolution): string => `${moduleAbbr}|${r.provider.id}|${r.voiceId ?? ''}`;

interface FollowTarget { tabId: string; module: string; book: number; chapter: number }

/** A verse in a translation: where reading is, or will start. */
export interface AudioPlace { moduleAbbr: string; book: number; chapter: number; verse: number }

/** A chapter read to its end, nobody continuing: the player offers the next one. `verse`: the last verse read. */
export interface FinishedOffer { tabId: string; moduleAbbr: string; book: number; chapter: number; verse?: number }

/**
 * The player is open but nothing is loaded: it offers to resume a tab at a verse. `restored`: after a
 * reload or a marked link; `moved`: the reader left the chapter while paused; `timer`: the stop timer
 * ended the reading after `stoppedAfter` (a verse number of the same chapter).
 */
export interface ResumeOffer extends AudioPlace { tabId: string; reason: 'restored' | 'moved' | 'timer'; stoppedAfter?: number }

/** What a session saves about the player, beside the bookmarks (see `playerSnapshot`). */
export type SavedPlayer =
  | ({ kind: 'resume'; tabId: string } & AudioPlace)
  | ({ kind: 'finished' } & FinishedOffer);

/** A check that failed, or a "no" that has expired, is asked again no sooner than this. */
const AVAILABILITY_RETRY_MS = 30_000;

const verseIdOf = (book: number, chapter: number, verse: number): number => book * 1_000_000 + chapter * 1_000 + verse;

export class AudioStore extends Store {
  readonly position = new PositionStore();
  readonly follow = new FollowStore();
  /** Notifies when any tab's bookmark changes. Does not fire as the verse moves during play (read `allBookmarks()` for the live place). */
  readonly bookmarksChanged = new BookmarksStore();
  /** The stop timer (its own store: its estimate moves with every verse). */
  readonly timer = new TimerStore();

  prefs: AudioUiPrefs = defaultAudioPrefs();
  status: AudioUiStatus = 'idle';
  playingTabId: string | null = null;
  playingModule: string | null = null;
  providerId: string | null = null;
  providerLabel: string | null = null;
  voiceId: string | null = null;
  rate = 1;
  progress: LoadProgress | null = null;
  error: AudioError | null = null;
  notice: AudioNotice | null = null;
  pendingGate: PendingGate | null = null;
  layout: 'desktop' | 'phone' = 'desktop';
  /** Whether the feature is available at all (features.audio on and initialised). */
  enabled = false;
  /** Phone only: the full-screen player is showing (playback continues when it is closed). */
  playerOpen = false;
  /** Phone only: the settings sheet over the player is open (Back closes it before the player). */
  quickSettingsOpen = false;
  /** Bumped when what can play changes, so source lists re-ask. */
  sourcesVersion = 0;
  /**
   * The playlist of the playing tab (null while idle). Always set while something plays:
   * `kind: 'chapter'` is the default list (the chapter in hand), `kind: 'list'` the typed passages;
   * `index` is the passage being read ("n of m" is `index + 1` of `passages.length`).
   */
  queue: PassageQueue | null = null;
  /** The tab the player's playlist editor is aimed at (set by the pane's Listen chevron), or null. */
  targetTabId: string | null = null;

  private system: AudioSystem | null = null;
  private resolution: SourceResolution | null = null;
  /** The recording to go back to, while an on-device voice reads a chapter it lacks (`standIn`). */
  private recording: SourceResolution | null = null;
  /** The listener's answer to the gate about that voice: for this list (its passages array) and this voice only. */
  private standInAnswer: { passages: readonly AudioPassage[]; voice: string; ok: boolean } | null = null;
  /** A stand-in is being looked up (the player has nothing to pause or resume); `paused`: it is to wait for Resume. */
  private standingIn: { paused: boolean } | null = null;
  /** Cancels a voice download this store started itself (`fetchVoice`). */
  private voiceDownload: AbortController | null = null;
  private followTarget: FollowTarget | null = null;
  private playSeq = 0;
  private gateResolve: ((ok: boolean) => void) | null = null;
  /** True from the start of `play()` until `player.play()` is called: player events are ignored. */
  private preparing = false;
  private staleSource = false;
  /** How audio is played changed while paused: whatever starts it again, it has to be loaded anew (`reloadPlayback`). */
  private reloadPending = false;
  private readonly sessionOverride = new Map<string, AudioSourceChoice>();
  /** When each translation's availability was last asked, to throttle re-asks after a failure or an expired "no". */
  private availabilityAskedAt = new Map<string, number>();
  private offBible: (() => void) | null = null;
  private offPlayer: Array<() => void> = [];
  private offModules: (() => void) | null = null;
  private storage: AudioPrefsStorage | null | undefined;
  /** Each tab's resume point; the playing tab's entry is stale while it plays (see `bookmarkFor`). */
  private readonly bookmarks = new Map<string, AudioBookmark>();
  /**
   * The store's own record of where reading is: set from `from` when a play starts, then moved by
   * the player's verse events. (The player's `state.current` is stale while preparing and gone after a stop.)
   * `moduleAbbr` is always the playing translation.
   */
  private place: VerseRef | null = null;
  /** Set (in `chapterEnd` / `stopReached`) only when the store decides not to continue: the reading ran out. */
  private ended = false;
  /**
   * The chapter whose reading just ran to its end (nobody continued it), so the player can offer the
   * next one. Kept after playback resets; cleared by the next play or `dismissFinished`. Chapter
   * readings only: a typed list ends where the reader asked it to.
   */
  finished: FinishedOffer | null = null;
  /** Open but not loaded: the player offers to resume here (see `ResumeOffer`). Cleared when anything plays. */
  resumeOffer: ResumeOffer | null = null;
  /** The listening place last told to the reader (`setListeningPlace`), so it is told only changes. */
  private publishedPlace: { tabId: string; verseId: number } | null = null;
  /** How the next idle state of the player is to be saved, when the store itself is stopping it. */
  private pendingEnd: 'select' | 'quiet' | 'drop' | null = null;
  /** Tabs seen in the reader, so a bookmark is dropped only for a tab observed closing. */
  private readonly seenTabs = new Set<string>();
  /** Passage advances since the last verse was heard (a full cycle with none ends playback). */
  private advancesWithoutVerse = 0;
  /** Milliseconds actually spent playing (pauses do not count): the timer's clock. */
  private listenedMs = 0;
  private lastPlayingTick: number | null = null;
  /** `listenedMs` when the timer was set. */
  private timerSetAtMs = 0;
  private timerPlan: TimerPlan | null = null;
  private timerSeq = 0;
  /** The timer's stop, where it cuts the reading (null: it cuts nothing, or no timer). */
  private timerStop: { book: number; chapter: number; verse: number } | null = null;
  /** Set when the timer's stop was reached: the next idle state becomes a resume offer. */
  private timerFired: { book: number; chapter: number; verse: number } | null = null;
  /** Verses read since the last plan (it is refreshed now and then). */
  private versesSincePlan = 0;
  /** Measured reading speed (seconds per character at 1×), per source and voice. */
  private secondsPerChar = DEFAULT_SECONDS_PER_CHAR;
  private speedKey = '';
  private verseStartMs = 0;
  private lastVerseHeard: VerseRef | null = null;
  private readonly textCache = new Map<string, Promise<ReadonlyArray<{ verse: number; text: string; paragraphStart: boolean }>>>();
  private readonly reader: AudioReaderPort;
  private readonly modules: AudioModulesPort;

  /** `host` is the app's reader and module list (web: the Bible and module stores; desktop: Bible panes). */
  constructor(host: AudioStoreHost) {
    super();
    this.reader = host.reader;
    this.modules = host.modules;
  }

  // ---------------------------------------------------------------- lifecycle

  /**
   * Wire the store to a built audio system. `storage` is for tests; the default
   * is `localStorage`. Calling it again replaces the previous system.
   */
  init(system: AudioSystem, storage?: AudioPrefsStorage | null): void {
    this.dispose();
    this.system = system;
    this.sourcesVersion++; // a new system has new sources: answers kept for the old one no longer hold
    this.storage = storage;
    this.prefs = loadAudioPrefs(storage === undefined ? undefined : storage);
    this.enabled = true;
    system.evening?.set(this.prefs.evenVolume);
    const p = system.player;
    this.offPlayer = [
      p.on('state', s => this.onPlayerState(s)),
      p.on('verse', v => this.onVerse(v)),
      p.on('chapterEnd', next => this.onChapterEnd(next)),
      p.on('stopReached', at => this.onStopReached(at)),
    ];
    this.offBible = this.reader.subscribe(() => this.onBibleChanged());
    this.offModules = this.modules.subscribe(() => {
      // The module list arriving (or changing) may change what can play.
      this.availabilityAskedAt.clear();
      this.notify();
    });
    this.notify();
  }

  dispose(): void {
    this.playSeq++;
    this.cancelGate(false);
    for (const off of this.offPlayer) off();
    this.offPlayer = [];
    this.offBible?.(); this.offBible = null;
    this.offModules?.(); this.offModules = null;
    if (this.playingTabId && this.place) this.bookmark(this.playingTabId, this.place, false); // quitting keeps the place
    this.system?.player.stop();
    this.system = null;
    this.resetPlayback();
    this.enabled = false;
    this.availabilityAskedAt.clear();
    this.sessionOverride.clear();
    this.syncListeningPlace();
  }

  openPlayer(): void {
    if (this.playerOpen) return;
    this.playerOpen = true;
    this.notify();
  }

  /** Aim the player's playlist editor at a tab (null: the active one). */
  setTargetTab(tabId: string | null): void {
    if (this.targetTabId === tabId) return;
    this.targetTabId = tabId;
    this.notify();
  }

  closePlayer(): void {
    if (!this.playerOpen && this.targetTabId === null) return;
    this.playerOpen = false;
    this.targetTabId = null;
    this.notify();
  }

  openQuickSettings(): void {
    if (this.quickSettingsOpen) return;
    this.quickSettingsOpen = true;
    this.notify();
  }

  closeQuickSettings(): void {
    if (!this.quickSettingsOpen) return;
    this.quickSettingsOpen = false;
    this.notify();
  }

  setPlayerStyle(style: PlayerStyle): void {
    if (this.prefs.playerStyle === style) return;
    this.setPrefs({ playerStyle: style });
  }

  /** One preset faster or slower (within what the current source supports). */
  stepRate(dir: 1 | -1): void {
    const caps = this.capabilities;
    const next = stepRate(effectiveRate(this.prefs.rate, caps ?? { rate: null }), dir, caps?.rate);
    if (next !== null) this.setPrefs({ rate: next });
  }

  setLayout(layout: 'desktop' | 'phone'): void {
    if (this.layout === layout) return;
    this.layout = layout;
    this.notify();
  }

  // ---------------------------------------------------------------- availability

  /** BCP-47 language of a translation, for the UI ('' until the module list has loaded). */
  languageFor(moduleAbbr: string): string {
    return this.languageOf(moduleAbbr);
  }

  private languageOf(moduleAbbr: string): string {
    if (this.system?.languageOf) return this.system.languageOf(moduleAbbr);
    return this.modules.languageOf(moduleAbbr);
  }

  /**
   * Can this translation be played, as far as is known right now? Synchronous
   * (it is called while rendering); the first call for a translation starts the
   * check and the store notifies when it settles.
   */
  availability(moduleAbbr: string): Availability {
    const system = this.system;
    if (!system) return 'none';
    const language = this.languageOf(moduleAbbr);
    if (!language) return 'unknown'; // the module list has not loaded
    const cached = system.resolver.cachedAvailability(moduleAbbr, language);
    if (cached === true) return 'ok';
    const key = `${moduleAbbr}|${language}`;
    const askedAt = this.availabilityAskedAt.get(key);
    if (cached === undefined && (askedAt === undefined || Date.now() - askedAt >= AVAILABILITY_RETRY_MS)) {
      this.availabilityAskedAt.set(key, Date.now());
      void system.resolver.resolve(moduleAbbr, language, this.prefs, this.sessionOverride.get(moduleAbbr))
        .catch(() => null)
        .then(() => this.notify());
    }
    return cached === undefined ? 'unknown' : 'none';
  }

  /**
   * Ask again whether a translation can be played, whatever "no" is remembered: the listener has just asked for
   * it. `failed`: the recordings could not be asked about (offline, a server error), which is not a "no".
   */
  async checkAvailability(moduleAbbr: string): Promise<'ok' | 'none' | 'failed'> {
    const system = this.system;
    const language = this.languageOf(moduleAbbr);
    if (!system || !language) return 'failed';
    if (system.resolver.cachedAvailability(moduleAbbr, language) === true) return 'ok';
    system.resolver.invalidateNegatives();
    const found = await system.resolver.resolve(moduleAbbr, language, this.prefs, this.sessionOverride.get(moduleAbbr)).catch(() => null);
    this.notify();
    if (found) return 'ok';
    // A provider answers "no" when it cannot ask; the manifests themselves tell the two apart.
    const asked = await system.recordings?.manifests.translationIndex(moduleAbbr, new AbortController().signal).then(() => true, () => false);
    return asked === false ? 'failed' : 'none';
  }

  private tabReady(tab: AudioReaderTab | undefined): tab is AudioReaderTab {
    return this.enabled && !!tab && !tab.loading && tab.verses.length > 0 && !!tab.book && !!tab.chapter;
  }

  /** Whether Play should be enabled for a tab right now. */
  canPlay(tab: AudioReaderTab | undefined): boolean {
    return this.tabReady(tab) && this.availability(tab.moduleAbbr) === 'ok';
  }

  /** Is this tab the one being read to (in any active state)? */
  isPlayingTab(tabId: string | undefined): boolean {
    return !!tabId && this.playingTabId === tabId && this.status !== 'idle';
  }

  // ---------------------------------------------------------------- play

  /** Where playback starts: the selected verse (or range start) of this chapter, else the first verse. */
  /** The reader's own selection (a verse number) when it lies in the tab's chapter, else null. */
  private selectedVerse(tab: AudioReaderTab): number | null {
    const id = this.reader.selectionStart(tab.id);
    return id != null && Math.floor(id / 1_000_000) === tab.book && Math.floor(id / 1_000) % 1_000 === tab.chapter
      ? id % 1_000 : null;
  }

  private startVerse(tab: AudioReaderTab): VerseRef {
    const base = { moduleAbbr: tab.moduleAbbr, book: tab.book!, chapter: tab.chapter! };
    const inChapter = (id: number | null | undefined): id is number =>
      id != null && Math.floor(id / 1_000_000) === tab.book && Math.floor(id / 1_000) % 1_000 === tab.chapter;
    const selected = this.selectedVerse(tab);
    const picked = selected !== null ? tab.book! * 1_000_000 + tab.chapter! * 1_000 + selected
      : inChapter(tab.studyVerse) ? tab.studyVerse : null;
    if (picked !== null) return { ...base, verse: picked % 1_000 };
    const first = tab.verses.find(v => v.verse >= 1) ?? tab.verses[0];
    return { ...base, verse: first?.verse ?? 1 };
  }

  /** Play a tab's chapter (default: the active one) from the selected verse. */
  /** Forget the "finished" offer (the reader closed it). */
  dismissFinished(): void {
    if (!this.finished) return;
    this.finished = null;
    if (this.status === 'idle') this.playerOpen = false;
    this.notify();
  }

  async play(tabId?: string): Promise<void> {
    this.finished = null;
    const tab = tabId ? this.reader.tab(tabId) : this.reader.activeTab();
    // An unknown answer is not a "no": pressing Play before the check has settled
    // just runs the check as part of starting (`startPlayback` resolves the source).
    if (!this.system || !this.tabReady(tab) || this.availability(tab.moduleAbbr) === 'none') return;
    if (this.status === 'resolving' && this.playingTabId === tab.id) return; // a double click
    const bm = this.bookmarks.get(tab.id);
    const selId = this.reader.selectionStart(tab.id);
    const selected = this.selectedVerse(tab);
    // A selection is the reader's own, new choice only when it differs from the one left at the
    // last save and from the saved verse (a stale selection must not override the saved place).
    const bmId = bm ? verseIdOf(bm.book, bm.chapter, bm.verse) : null;
    // Navigation selects verse 1 of the new chapter by itself, so with a saved place verse 1 is not
    // a choice either (a deliberate click of verse 1 loses to the saved place; any other verse wins).
    const fresh = selected !== null && selId !== bm?.selAtSave && selId !== bmId && !(bm && selected === 1);
    const chapterQueue = chapterQueueOf(tab.book!, tab.chapter!);
    if (bm?.queue?.kind === 'list') {
      // Resume the typed list, unless the reader picked a verse of this chapter outside its current passage.
      const q = bm.queue;
      const outside = fresh && !passageContains(q.passages[q.index], tab.book!, tab.chapter!, selected!);
      if (!outside) {
        const from = fresh
          ? { moduleAbbr: tab.moduleAbbr, book: tab.book!, chapter: tab.chapter!, verse: selected! }
          : { moduleAbbr: tab.moduleAbbr, book: bm.book, chapter: bm.chapter, verse: bm.verse };
        await this.beginAt(tab, from, q);
        return;
      }
    } else if (bm && bm.book === tab.book && bm.chapter === tab.chapter) {
      await this.startPlayback(tab, { moduleAbbr: tab.moduleAbbr, book: bm.book, chapter: bm.chapter, verse: fresh ? selected! : bm.verse }, chapterQueue);
      return;
    }
    await this.startPlayback(tab, this.startVerse(tab), chapterQueue);
  }

  /**
   * Play a list of passages in a tab, from `startIndex`. Replaces whatever the tab was reading.
   * The tab is turned to the first passage's chapter when it shows another. `fixed` reads the list once
   * in this order, whatever Repeat and Randomize say; `tag` names it in `onPassage` events; `deviceVoice`
   * has an on-device voice read what the recording lacks.
   */
  async playPassages(
    tabId: string, passages: readonly AudioPassage[], startIndex = 0,
    options: { fixed?: boolean; tag?: string; announce?: boolean; deviceVoice?: boolean } = {},
  ): Promise<void> {
    this.finished = null;
    const tab = this.reader.tab(tabId);
    const list = passages.slice(0, MAX_PASSAGES);
    if (!this.system || !tab || list.length === 0 || tab.loading) return;
    if (this.availability(tab.moduleAbbr) === 'none') return;
    const index = Number.isInteger(startIndex) ? Math.min(Math.max(0, startIndex), list.length - 1) : 0;
    this.targetTabId = null; // the explicit tab was the target; it is used up
    // Randomize: the chosen passage first, the rest in a random order.
    const extra = { ...(options.fixed ? { fixed: true } : {}), ...(options.tag ? { tag: options.tag } : {}), ...(options.announce ? { announce: true } : {}),
      ...(options.deviceVoice ? { deviceVoice: true } : {}) };
    const queue: PassageQueue = !options.fixed && this.prefs.passageShuffle && list.length > 1
      ? { kind: 'list', passages: [list[index], ...shuffled(list.filter((_, i) => i !== index))], index: 0, typed: list, ...extra }
      : { kind: 'list', passages: list, index, ...extra };
    await this.startPassage(tab, queue);
  }

  /** Start the queue's current passage (turning the tab's page first when needed). */
  private startPassage(tab: AudioReaderTab, queue: PassageQueue): Promise<void> {
    const start = passageStart(queue.passages[queue.index]);
    return this.beginAt(tab, { moduleAbbr: tab.moduleAbbr, ...start }, queue);
  }

  /**
   * Start `from` for a tab. Everything that must hold before the page turns (the old audio paused,
   * the queue and follow target set) is done synchronously by `startPlayback`; the page turn is
   * then fired without awaiting, so the reader's navigation is never mistaken for the reader's own.
   */
  private beginAt(tab: AudioReaderTab, from: VerseRef, queue: PassageQueue): Promise<void> {
    if (!this.system) return Promise.resolve();
    const turn = tab.book !== from.book || tab.chapter !== from.chapter;
    const started = this.startPlayback(tab, from, queue);
    if (turn) void this.reader.followTo(tab.id, from.book, from.chapter);
    return started;
  }

  /** Next passage of the typed list (no-op at its end, or when no list plays). */
  nextPassage(): void {
    const q = this.queue;
    const tab = this.playingTabId ? this.reader.tab(this.playingTabId) : undefined;
    if (!q || q.kind !== 'list' || !tab) return;
    const j = nextIndex(q, 'once');
    if (j === null) return;
    void this.startPassage(tab, { ...q, index: j });
  }

  /** Previous passage of the typed list (no-op at its start). */
  prevPassage(): void {
    const q = this.queue;
    const tab = this.playingTabId ? this.reader.tab(this.playingTabId) : undefined;
    if (!q || q.kind !== 'list' || !tab) return;
    const j = prevIndex(q);
    if (j === null) return;
    void this.startPassage(tab, { ...q, index: j });
  }

  /** Drop the typed list and go back to the default list: the chapter being read, from the verse in hand to its end. */
  useChapterList(): void {
    const system = this.system;
    const q = this.queue;
    if (system && this.playingTabId && q && q.kind === 'list') {
      this.leaveTypedList();
      return;
    }
    // Idle: change the saved place of the tab Listen would act on.
    const tab = (this.targetTabId ? this.reader.tab(this.targetTabId) : undefined) ?? this.reader.activeTab();
    const bm = tab ? this.bookmarks.get(tab.id) : undefined;
    if (tab && bm?.queue?.kind === 'list') {
      this.bookmarks.set(tab.id, { ...bm, queue: chapterQueueOf(bm.book, bm.chapter) });
      this.bookmarksChanged.changed();
      this.notify();
    }
  }

  setPassageLoop(loop: PassageLoop): void {
    if (this.prefs.passageLoop === loop) return;
    this.setPrefs({ passageLoop: loop });
  }

  /**
   * Randomize the playlist (remembered). In a playing list: on, what is left plays in a random order
   * after the current passage; off, the typed order comes back, carrying on from the current passage.
   */
  setPassageShuffle(on: boolean): void {
    if (this.prefs.passageShuffle !== on) this.setPrefs({ passageShuffle: on });
    const q = this.queue;
    if (q?.kind !== 'list' || q.fixed) return;
    const tag = q.tag ? { tag: q.tag } : {};
    const current = q.passages[q.index];
    if (on && !q.typed && q.passages.length > 1) {
      const rest = q.passages.filter((_, i) => i !== q.index);
      this.queue = { kind: 'list', passages: [current, ...shuffled(rest)], index: 0, typed: q.passages, ...tag };
    } else if (!on && q.typed) {
      const i = q.typed.indexOf(current);
      this.queue = { kind: 'list', passages: q.typed, index: i >= 0 ? i : 0, ...tag };
    } else return;
    if (this.timer.minutes !== null) void this.planTimer(false);
    this.notify();
  }

  /** The shared "Continue to the next chapter" setting (also in Settings > Audio). */
  setContinueAfterChapter(on: boolean): void {
    const value = on ? 'next-chapter' : 'stop';
    if (this.prefs.continueAfterChapter === value) return;
    this.setPrefs({ continueAfterChapter: value });
  }

  // ---------------------------------------------------------------- listening place and offers

  /**
   * Where the player is, for the reader's URL: the verse being read (or paused on), the verse a resume
   * offer would start at, or the last verse of a finished chapter. Null when the player is closed.
   */
  listeningPlace(): { tabId: string; verseId: number } | null {
    if (!this.enabled) return null;
    if (this.status !== 'idle' && this.playingTabId && this.place) {
      return { tabId: this.playingTabId, verseId: verseIdOf(this.place.book, this.place.chapter, this.place.verse) };
    }
    const r = this.resumeOffer;
    if (r) return { tabId: r.tabId, verseId: verseIdOf(r.book, r.chapter, r.verse) };
    const f = this.finished;
    if (f?.verse) return { tabId: f.tabId, verseId: verseIdOf(f.book, f.chapter, f.verse) };
    return null;
  }

  /** Tell the reader when the listening place moves (to another verse, another tab, or away). */
  private syncListeningPlace(): void {
    const next = this.listeningPlace();
    const prev = this.publishedPlace;
    if (prev?.tabId === next?.tabId && prev?.verseId === next?.verseId) return;
    this.publishedPlace = next;
    if (prev && prev.tabId !== next?.tabId) this.reader.setListeningPlace?.(prev.tabId, null);
    if (next) this.reader.setListeningPlace?.(next.tabId, next.verseId);
  }

  protected override notify(): void {
    this.syncListeningPlace();
    super.notify();
  }

  /**
   * Open the player, paused with nothing loaded, ready to resume `tabId` at `at` (the tab's saved place
   * from now on: it wins over an older one). When the tab shows that chapter the verse is selected.
   * `open` also opens the full player (phone) / the pop-up (desktop). Only while nothing plays.
   */
  offerResume(
    tabId: string,
    at: AudioPlace,
    opts: { reason: ResumeOffer['reason']; open?: boolean; queue?: PassageQueue; stoppedAfter?: number },
  ): void {
    if (this.status !== 'idle' || !this.enabled) return;
    const tab = this.reader.tab(tabId);
    const prev = this.bookmarks.get(tabId);
    const samePlace = prev && prev.book === at.book && prev.chapter === at.chapter;
    const mark: AudioBookmark = { moduleAbbr: at.moduleAbbr, book: at.book, chapter: at.chapter, verse: at.verse };
    const queue = opts.queue ?? (samePlace ? prev.queue : undefined);
    if (queue) mark.queue = queue;
    if (tab && tab.book === at.book && tab.chapter === at.chapter) {
      this.reader.markStopped?.(tabId, verseIdOf(at.book, at.chapter, at.verse));
    }
    const sel = this.reader.selectionStart(tabId);
    if (sel != null) mark.selAtSave = sel;
    if (tab) this.seenTabs.add(tabId);
    this.bookmarks.set(tabId, mark);
    this.finished = null;
    this.resumeOffer = { tabId, ...at, reason: opts.reason, ...(opts.stoppedAfter ? { stoppedAfter: opts.stoppedAfter } : {}) };
    if (opts.open) this.playerOpen = true;
    this.bookmarksChanged.changed();
    this.notify();
  }

  /** A verse picked in the offer's chapter while it waits: that is where it resumes now. */
  moveResumeTo(tabId: string, verseId: number): void {
    const r = this.resumeOffer;
    if (!r || r.tabId !== tabId) return;
    const book = Math.floor(verseId / 1_000_000);
    const chapter = Math.floor(verseId / 1_000) % 1_000;
    const verse = verseId % 1_000;
    if (book !== r.book || chapter !== r.chapter || verse === r.verse || verse < 1) return;
    this.resumeOffer = { ...r, verse, reason: r.reason === 'timer' ? 'restored' : r.reason, stoppedAfter: undefined };
    const bm = this.bookmarks.get(tabId);
    if (bm) this.bookmarks.set(tabId, { ...bm, verse, selAtSave: verseId });
    this.bookmarksChanged.changed();
    this.notify();
  }

  /** Play from the resume offer: the tab's page is turned back to it when the reader went elsewhere. */
  async resumeFromOffer(): Promise<void> {
    const r = this.resumeOffer;
    if (!r || !this.system) return;
    const tab = this.reader.tab(r.tabId);
    if (!tab || tab.loading) return;
    if (tab.book === r.book && tab.chapter === r.chapter) { await this.play(tab.id); return; } // honours a verse picked since
    if (this.availability(tab.moduleAbbr) === 'none') return;
    const queue = this.bookmarks.get(tab.id)?.queue ?? chapterQueueOf(r.book, r.chapter);
    await this.beginAt(tab, { moduleAbbr: tab.moduleAbbr, book: r.book, chapter: r.chapter, verse: r.verse }, queue);
  }

  /** Close the offer (the reader closed the player): the tab keeps its saved place for Listen. */
  dismissResume(): void {
    if (!this.resumeOffer) return;
    this.resumeOffer = null;
    if (this.status === 'idle') this.playerOpen = false;
    this.notify();
  }

  /** What a session saves about the player (the bookmarks are saved apart): null when it is closed. */
  playerSnapshot(): SavedPlayer | null {
    if (this.status !== 'idle' && this.playingTabId && this.place) {
      const p = this.place;
      return { kind: 'resume', tabId: this.playingTabId, moduleAbbr: this.playingModule ?? p.moduleAbbr, book: p.book, chapter: p.chapter, verse: p.verse };
    }
    const r = this.resumeOffer;
    if (r) return { kind: 'resume', tabId: r.tabId, moduleAbbr: r.moduleAbbr, book: r.book, chapter: r.chapter, verse: r.verse };
    if (this.finished) return { kind: 'finished', ...this.finished };
    return null;
  }

  /**
   * Put a saved player back (session restore): the resume offer or the "finished" offer, with the player
   * open. Ignored when the tab is gone, something already plays, or the data is unusable.
   */
  restorePlayer(raw: unknown, chapterCount?: (book: number) => number): boolean {
    if (!raw || typeof raw !== 'object' || this.status !== 'idle') return false;
    const o = raw as Record<string, unknown>;
    const tabId = typeof o.tabId === 'string' ? o.tabId : '';
    if (!tabId || !this.reader.tab(tabId)) return false;
    const mark = sanitizeBookmark({ moduleAbbr: o.moduleAbbr, book: o.book, chapter: o.chapter, verse: o.verse ?? 1 }, chapterCount);
    if (!mark || (chapterCount && mark.chapter > chapterCount(mark.book))) return false;
    if (o.kind === 'finished') {
      const verse = typeof o.verse === 'number' && Number.isInteger(o.verse) && o.verse > 0 ? o.verse : undefined;
      this.resumeOffer = null;
      this.finished = { tabId, moduleAbbr: mark.moduleAbbr, book: mark.book, chapter: mark.chapter, ...(verse ? { verse } : {}) };
      this.playerOpen = true;
      this.notify();
      return true;
    }
    if (o.kind !== 'resume') return false;
    this.offerResume(tabId, { moduleAbbr: mark.moduleAbbr, book: mark.book, chapter: mark.chapter, verse: mark.verse }, { reason: 'restored', open: true });
    return true;
  }

  // ---------------------------------------------------------------- bookmarks

  /** Where the playing tab is right now, or (while resolving) where it will start; null when idle. */
  private livePosition(): VerseRef | null {
    return this.status === 'idle' ? null : this.place;
  }

  /** Save a tab's place; `select` also makes the verse the tab's selected verse (no scroll, no history). */
  private bookmark(tabId: string, at: VerseRef | null, select: boolean): void {
    if (!at) return;
    const module = this.playingModule ?? at.moduleAbbr;
    const mark: AudioBookmark = { moduleAbbr: module, book: at.book, chapter: at.chapter, verse: at.verse };
    if (this.queue) mark.queue = this.queue;
    this.seenTabs.add(tabId);
    if (select) this.reader.markStopped?.(tabId, verseIdOf(at.book, at.chapter, at.verse));
    const sel = this.reader.selectionStart(tabId);
    if (sel != null) mark.selAtSave = sel;
    this.bookmarks.set(tabId, mark);
    this.bookmarksChanged.changed();
  }

  private dropBookmark(tabId: string): void {
    if (this.bookmarks.delete(tabId)) this.bookmarksChanged.changed();
  }

  /** A tab's resume point; for the playing tab, its live position. */
  bookmarkFor(tabId: string): AudioBookmark | null {
    if (this.playingTabId === tabId) {
      const at = this.livePosition();
      if (at) {
        const mark: AudioBookmark = { moduleAbbr: this.playingModule ?? at.moduleAbbr, book: at.book, chapter: at.chapter, verse: at.verse };
        if (this.queue) mark.queue = this.queue;
        const live = this.reader.selectionStart(tabId); // what is selected now, not what was at the last save
        if (live != null) mark.selAtSave = live;
        return mark;
      }
    }
    return this.bookmarks.get(tabId) ?? null;
  }

  /** Every tab's resume point (the playing tab's is live), for the session serializer. */
  allBookmarks(): ReadonlyMap<string, AudioBookmark> {
    const out = new Map(this.bookmarks);
    if (this.playingTabId) {
      const live = this.bookmarkFor(this.playingTabId);
      if (live) out.set(this.playingTabId, live);
    }
    return out;
  }

  /** Load saved bookmarks (session restore). Anything unusable is skipped. Never starts playback or touches the reader. */
  restoreBookmarks(
    raw: ReadonlyMap<string, unknown> | Record<string, unknown> | null | undefined,
    chapterCount?: (book: number) => number,
  ): void {
    if (!raw || typeof raw !== 'object') return;
    const entries: Array<[string, unknown]> = raw instanceof Map ? [...raw.entries()] : Object.entries(raw);
    let any = false;
    for (const [tabId, value] of entries) {
      const mark = typeof tabId === 'string' && tabId ? sanitizeBookmark(value, chapterCount) : null;
      if (!mark) continue;
      this.bookmarks.set(tabId, mark);
      if (this.reader.tab(tabId)) this.seenTabs.add(tabId);
      any = true;
    }
    if (any) { this.bookmarksChanged.changed(); this.notify(); }
  }

  /** Bring the tab being read to the front (the app decides what that means). */
  revealPlayingTab(): void {
    if (this.playingTabId && this.status !== 'idle') this.reader.reveal?.(this.playingTabId);
  }

  private async startPlayback(tab: AudioReaderTab, from: VerseRef, queue?: PassageQueue): Promise<void> {
    const system = this.system;
    if (!system) return;
    // Listen on another tab while one plays: the first keeps its place (and its selection, which
    // the reader is not looking at).
    if (this.playingTabId && this.playingTabId !== tab.id) {
      this.bookmark(this.playingTabId, this.livePosition(), false);
    }
    this.resumeOffer = null;
    this.finished = null;
    if (queue) this.queue = queue;
    else if (!this.queue) this.queue = chapterQueueOf(from.book, from.chapter);
    this.place = { ...from };
    this.ended = false;
    this.advancesWithoutVerse = 0;
    const stored = this.bookmarks.get(tab.id);
    if (stored) { // the selection at the start of this play is the one a later resume must treat as stale
      const sel = this.reader.selectionStart(tab.id);
      this.bookmarks.set(tab.id, { ...stored, ...(sel != null ? { selAtSave: sel } : {}) });
    }
    const seq = ++this.playSeq;
    this.voiceDownload?.abort();
    this.cancelGate(false);
    this.recording = null;
    this.standingIn = null;
    this.staleSource = false;
    this.reloadPending = false;
    this.preparing = true;
    system.player.setStopAfter(null);
    // The old playback must not go on sounding (or moving on to a next chapter the
    // page will not follow) while this one resolves or waits behind a gate. Callers
    // have already captured where to resume from.
    if (system.player.state.status !== 'idle') system.player.pause();
    this.playingTabId = tab.id;
    this.playingModule = from.moduleAbbr;
    this.followTarget = { tabId: tab.id, module: from.moduleAbbr, book: from.book, chapter: from.chapter };
    this.status = 'resolving';
    this.error = null;
    this.progress = null;
    this.notice = null;
    this.notify();

    const language = this.languageOf(from.moduleAbbr);
    let resolution: SourceResolution | null = null;
    try {
      resolution = await system.resolver.resolve(from.moduleAbbr, language, this.prefs, this.sessionOverride.get(from.moduleAbbr));
    } catch { /* treated as nothing playable */ }
    if (seq !== this.playSeq) return;

    if (!resolution) {
      if (this.queue?.kind === 'list') this.emitPassage('missing', this.queue);
      this.endPlayback('quiet');
      this.notice = { key: 'audio.notice.noAudio', tone: 'info', actions: [] };
      this.notify();
      return;
    }
    this.useResolution(resolution);
    if (resolution.notice) this.notice = { key: resolution.notice, tone: 'info', actions: [] };

    let caps: AudioCapabilities;
    try {
      caps = resolution.provider.capabilities(from.moduleAbbr);
    } catch {
      this.abandon(seq);
      return;
    }
    void this.onDeviceOptionExists(from.moduleAbbr).then(v => { if (seq === this.playSeq) this.onDeviceAvailable = v; });

    // Gates, only before the first sound of this play.
    const answer = await this.askGates(seq, resolution, from.moduleAbbr, language, false);
    if (answer === 'stale') return;
    if (answer === 'no') { this.abandon(seq); return; }
    if (!(await this.prepareStandIn(seq, resolution, from, language))) return;

    this.preparing = false;
    this.rate = effectiveRate(this.prefs.rate, caps);
    system.player.setStopAfter(this.stopAfterFor(from)); // here, so restarts, re-resolves and retries re-apply it
    await system.player.play(from, resolution.provider, {
      voiceId: resolution.voiceId,
      rate: this.rate,
      ...this.introFor(from),
    });
  }

  private useResolution(resolution: SourceResolution): void {
    this.resolution = resolution;
    this.providerId = resolution.provider.id;
    this.providerLabel = resolution.provider.label;
    this.voiceId = resolution.voiceId ?? null;
  }

  /** Whether a source can be used without asking: its voice is on the device, and the battery notice was seen. */
  private async gateNeeds(res: SourceResolution, moduleAbbr: string): Promise<{ ready: boolean; battery: boolean; engineId: string }> {
    const caps = res.provider.capabilities(moduleAbbr);
    const engineId = res.provider.id.replace(/^tts:/, '');
    let ready = true;
    try { ready = !caps.needsDownload || await res.provider.isReady(res.voiceId); } catch { ready = false; }
    return { ready, battery: caps.onDevice && this.layout === 'phone' && !this.prefs.phoneBatteryNoticeSeen[engineId], engineId };
  }

  /** Ask what has to be asked before a source is used: the battery notice on a phone, and a voice's download. */
  private async askGates(seq: number, res: SourceResolution, moduleAbbr: string, language: string, partOnly: boolean): Promise<'yes' | 'no' | 'stale'> {
    const voice = await this.voiceInfo(res, moduleAbbr, language);
    if (seq !== this.playSeq) return 'stale';
    const { ready, battery, engineId } = await this.gateNeeds(res, moduleAbbr);
    if (seq !== this.playSeq) return 'stale';
    let downloadBytes = voice?.downloadBytes;
    if (!ready) {
      try { downloadBytes = (await res.provider.pendingBytes?.(res.voiceId)) ?? downloadBytes; } catch { /* keep the voice size */ }
      if (seq !== this.playSeq) return 'stale';
    }
    if (ready && !battery) return 'yes';
    const about = { engineLabel: res.provider.label, voiceLabel: voice?.label, ...(partOnly ? { partOnly: true as const } : {}) };
    // On a phone one notice covers both: what speech costs in battery and, when the voice is not on
    // the phone yet, the download ("Download and play").
    const ok = await this.openGate(battery
      ? { kind: 'battery', engineId, bytes: ready ? undefined : downloadBytes, ...about }
      : { kind: 'download', bytes: downloadBytes, ...about });
    if (seq !== this.playSeq) return 'stale';
    if (ok && battery) this.setPrefs({ phoneBatteryNoticeSeen: { ...this.prefs.phoneBatteryNoticeSeen, [engineId]: true } });
    return ok ? 'yes' : 'no';
  }

  // ---------------------------------------------------------------- a voice for what the recording lacks

  /**
   * A list that lets a voice stand in, and a recording that lacks a chapter of it: ask about the voice and
   * download it now, before the first sound. Later the phone may be locked in a pocket. False: this play is over.
   */
  private async prepareStandIn(seq: number, res: SourceResolution, from: VerseRef, language: string): Promise<boolean> {
    const q = this.queue;
    const system = this.system;
    const { moduleAbbr } = from;
    if (!system || !q?.deviceVoice || res.provider.kind !== 'recorded') return true;
    const [now, ...later] = q.passages.slice(q.index);
    const rest = now.book === from.book && from.chapter > now.chapter ? { ...now, chapter: from.chapter, endChapter: passageLastChapter(now) } : now;
    const lacks = await this.recordingLacks(moduleAbbr, [rest, ...later]);
    if (seq !== this.playSeq) return false;
    if (!lacks) return true;
    const voice = await system.resolver.resolveOnDevice(moduleAbbr, language, this.prefs).catch(() => null);
    if (seq !== this.playSeq) return false;
    if (!voice) return true;
    const ok = this.answerFor(q, moduleAbbr, voice) ?? await this.askStandIn(seq, q, moduleAbbr, language, voice);
    if (ok === 'stale') return false;
    if (ok) await this.fetchVoice(seq, voice); // also again, when an agreed download was cut short
    return seq === this.playSeq;
  }

  private answerFor(q: PassageQueue, moduleAbbr: string, voice: SourceResolution): boolean | null {
    const a = this.standInAnswer;
    return a?.passages === q.passages && a.voice === standInKey(moduleAbbr, voice) ? a.ok : null;
  }

  private async askStandIn(seq: number, q: PassageQueue, moduleAbbr: string, language: string, voice: SourceResolution): Promise<boolean | 'stale'> {
    const answer = await this.askGates(seq, voice, moduleAbbr, language, true);
    if (answer === 'stale') return 'stale';
    this.standInAnswer = { passages: q.passages, voice: standInKey(moduleAbbr, voice), ok: answer === 'yes' };
    return answer === 'yes';
  }

  /** Whether the published index names a chapter of these passages that no narrator has recorded. */
  private async recordingLacks(moduleAbbr: string, passages: readonly AudioPassage[]): Promise<boolean> {
    const index = await this.system?.recordings?.manifests.translationIndex(moduleAbbr, new AbortController().signal).catch(() => null);
    if (!index) return false; // the recording says itself what is wrong, when it is played
    return passages.some(p => {
      for (let c = p.chapter; c <= passageLastChapter(p); c++) {
        if (!index.narrators.some(n => narratorHasChapter(n, p.book, c))) return true;
      }
      return false;
    });
  }

  /** Download an agreed voice. A failure is not said here: the player tries again, and says so, when it needs the voice. */
  private async fetchVoice(seq: number, voice: SourceResolution): Promise<void> {
    const ctrl = this.voiceDownload = new AbortController();
    try {
      if (await voice.provider.isReady(voice.voiceId)) return;
      await voice.provider.prepare(voice.voiceId, p => {
        if (seq === this.playSeq) { this.progress = p; this.notify(); }
      }, ctrl.signal);
    } catch { /* see above */ } finally {
      if (this.voiceDownload === ctrl) this.voiceDownload = null;
      if (seq === this.playSeq) this.progress = null;
    }
  }

  /**
   * The recording lacks the chapter the player wanted: have an on-device voice read it, when the list allows one.
   * `continueTo` goes back to the recording for the next chapter. False: nothing was done, the passage is skipped.
   */
  private standIn(): boolean {
    const system = this.system;
    const recorded = this.resolution;
    const q = this.queue;
    const at = system?.player.state.current;
    if (!system || !at || q?.kind !== 'list' || !q.deviceVoice || recorded?.provider.kind !== 'recorded') return false;
    const seq = ++this.playSeq;
    this.preparing = true; // the player's state is about the recording that is not there
    const wait = this.standingIn = { paused: this.status === 'paused' };
    if (!wait.paused) this.status = 'resolving';
    this.error = null;
    this.notify();
    void (async () => {
      const language = this.languageOf(at.moduleAbbr);
      const voice = await system.resolver.resolveOnDevice(at.moduleAbbr, language, this.prefs).catch(() => null);
      if (seq !== this.playSeq) return;
      let ok = voice && this.answerFor(q, at.moduleAbbr, voice);
      if (voice && ok === null) {
        const needs = await this.gateNeeds(voice, at.moduleAbbr);
        if (seq !== this.playSeq) return;
        ok = needs.ready && !needs.battery;
        // Asked about another voice, and chosen anew since: ask. Never asked (the index promised a recording): skip.
        if (!ok && this.standInAnswer?.passages === q.passages) {
          const asked = await this.askStandIn(seq, q, at.moduleAbbr, language, voice);
          if (asked === 'stale') return;
          ok = asked;
        }
      }
      this.standingIn = null;
      this.preparing = false;
      if (!voice || !ok) {
        // The list may have been left meanwhile: then it is the player's error after all.
        if (!this.skipPassage()) this.onPlayerState(system.player.state);
        else if (wait.paused) system.player.pause();
        return;
      }
      this.recording = recorded;
      this.useResolution(voice);
      this.rate = effectiveRate(this.prefs.rate, voice.provider.capabilities(at.moduleAbbr));
      system.player.setStopAfter(this.stopAfterFor(at));
      const playing = system.player.play(at, voice.provider, { voiceId: voice.voiceId, rate: this.rate, ...this.introFor(at) });
      if (wait.paused) system.player.pause(); // it is made ready, and waits for Resume
      await playing;
    })();
    return true;
  }

  private async voiceInfo(res: SourceResolution, moduleAbbr: string, language: string): Promise<AudioVoice | undefined> {
    try {
      const voices = await res.provider.voices(moduleAbbr, language);
      return voices.find(v => v.id === res.voiceId);
    } catch {
      return undefined;
    }
  }

  private abandon(seq: number): void {
    if (seq !== this.playSeq) return;
    this.endPlayback('quiet');
    this.notify();
  }

  private openGate(gate: PendingGate): Promise<boolean> {
    this.cancelGate(false);
    this.pendingGate = gate;
    this.notify();
    return new Promise<boolean>(resolve => { this.gateResolve = resolve; });
  }

  /** The reader accepted the pending gate (battery notice, voice download). */
  confirmGate(): void {
    const resolve = this.gateResolve;
    this.gateResolve = null;
    this.pendingGate = null;
    this.notify();
    resolve?.(true);
  }

  /** The reader declined it: nothing is downloaded, and nothing plays (`partOnly`: the recording does). */
  cancelGate(notify = true): void {
    const resolve = this.gateResolve;
    this.gateResolve = null;
    const had = this.pendingGate !== null;
    const partOnly = this.pendingGate?.partOnly === true;
    this.pendingGate = null;
    resolve?.(false);
    if (had && notify && partOnly) { this.notify(); return; } // the rest of the list plays without the voice
    if (had && notify) {
      this.playSeq++; // a cancelled gate ends this play
      this.stopAndEnd('quiet');
      this.notify();
    }
  }

  // ---------------------------------------------------------------- transport

  /** Play / pause for a tab (default: the active one). */
  togglePlay(tabId?: string): void {
    // Transport controls name no tab: while audio is active they act on the tab being read. Only an
    // explicit tab (a pane's Listen button) may move playback to another tab.
    const tab = tabId ? this.reader.tab(tabId)
      : this.playingTabId && this.status !== 'idle' ? this.reader.tab(this.playingTabId) : this.reader.activeTab();
    const onThisTab = !!tab && this.playingTabId === tab.id;
    if (onThisTab && this.status === 'resolving') { this.stop(); return; }
    if (onThisTab && (this.status === 'playing' || this.status === 'preparing' || this.status === 'buffering')) { this.pause(); return; }
    if (onThisTab && this.status === 'paused') { this.resume(); return; }
    void this.play(tab?.id);
  }

  pause(): void {
    if (this.standingIn) { this.standingIn.paused = true; this.status = 'paused'; this.notify(); return; }
    this.system?.player.pause(); // the place is saved when the player reports `paused` (media keys pause it too)
  }

  resume(): void {
    if (this.standingIn) { this.standingIn.paused = false; this.status = 'resolving'; this.notify(); return; }
    if ((this.staleSource || this.reloadPending) && this.playingTabId) {
      const tab = this.reader.tab(this.playingTabId);
      const current = this.system?.player.state.current;
      // `current` may still name the translation played before a change made while paused.
      if (tab && current) { void this.startPlayback(tab, { ...current, moduleAbbr: this.playingModule ?? current.moduleAbbr }); return; }
    }
    this.system?.player.resume();
  }

  /** Stop sound. The tab keeps its place: a bookmark, and the last verse read becomes its selected verse. */
  stop(): void {
    this.stopAndEnd('select');
    this.notify();
  }

  /** Stop playback on the store's own initiative; `mode` says how the place is kept. */
  private stopAndEnd(mode: 'select' | 'quiet' | 'drop'): void {
    this.playSeq++;
    this.voiceDownload?.abort();
    this.cancelGate(false);
    this.pendingEnd = mode;
    try { this.system?.player.stop(); } finally { this.pendingEnd = null; }
    this.endPlayback(mode); // a no-op when the player's idle event already did it
  }

  /**
   * Playback is over (stopped, or the reading ran out): keep or drop the place, then reset.
   * Reads the queue before `resetPlayback` clears it. `select`: the verse becomes the tab's selection.
   */
  private endPlayback(mode: 'select' | 'quiet' | 'drop'): void {
    if (this.status === 'idle' && !this.playingTabId) return;
    const tab = this.playingTabId;
    if (tab) {
      if (mode === 'drop') this.dropBookmark(tab);
      else if (this.place) this.bookmark(tab, this.place, mode === 'select' && this.status !== 'resolving');
    }
    this.resetPlayback();
  }

  seekVerse(delta: 1 | -1): void {
    const q = this.queue;
    const player = this.system?.player;
    const current = player?.state.current;
    if (player && q?.kind === 'list' && current && player.state.status !== 'idle') {
      const p = q.passages[q.index];
      const stop = stopVerseIn(p, current.book, current.chapter);
      if (delta === 1 && stop !== null && current.verse >= stop) { this.nextPassage(); return; }
      const start = passageStart(p);
      if (delta === -1 && current.book === start.book && current.chapter === start.chapter && current.verse <= start.verse) {
        void player.seekToVerse(current.verse); // the passage's first verse: restart it, never leave the passage
        return;
      }
    }
    void player?.seekVerse(delta);
  }

  /** Chapter buttons make sense for the default list only; a typed list moves by passage (`nextPassage`). */
  get canSeekChapter(): boolean {
    return this.queue?.kind !== 'list';
  }

  /** Leaving a typed list's passage (a chapter step, a jump outside it): from here on it is the plain chapter list. */
  private leaveTypedList(): void {
    const at = this.place;
    if (!this.system || this.queue?.kind !== 'list' || !at) return;
    this.queue = chapterQueueOf(at.book, at.chapter);
    this.system.player.setStopAfter(null);
    this.notify();
  }

  seekChapter(delta: 1 | -1): void {
    this.leaveTypedList();
    void this.system?.player.seekChapter(delta);
  }

  /** Try again after an error, from where it failed. */
  retry(): void {
    const err = this.error;
    if (err?.retryable) { this.system?.player.resume(); return; }
    const tab = this.playingTabId ? this.reader.tab(this.playingTabId) : undefined;
    const current = this.system?.player.state.current;
    if (tab && current) void this.startPlayback(tab, current);
  }

  /** After an error: play with an on-device voice for this session (not remembered). */
  async useOnDeviceInstead(): Promise<void> {
    const system = this.system;
    const tab = this.playingTabId ? this.reader.tab(this.playingTabId) : undefined;
    const current = system?.player.state.current ?? null;
    if (!system || !tab || !current) return;
    const seq = this.playSeq;
    const options = await system.resolver.options(current.moduleAbbr, this.languageOf(current.moduleAbbr));
    if (seq !== this.playSeq) return; // stopped or replaced while we looked
    const onDevice = options.find(o => o.provider.capabilities(current.moduleAbbr).onDevice);
    if (!onDevice) return;
    this.sessionOverride.set(current.moduleAbbr, onDevice.provider.id as AudioSourceChoice);
    await this.startPlayback(tab, current);
  }

  /** Providers (other than the current one) that could speak this translation on the device. */
  async onDeviceOptionExists(moduleAbbr: string): Promise<boolean> {
    const system = this.system;
    if (!system) return false;
    const options = await system.resolver.options(moduleAbbr, this.languageOf(moduleAbbr));
    return options.some(o => o.provider.capabilities(moduleAbbr).onDevice && o.provider.id !== this.providerId);
  }

  /** From the verse the reader clicked in the progress bar: restart there, in the current source. */
  jumpToVerse(verse: number): void {
    const tab = this.playingTabId ? this.reader.tab(this.playingTabId) : undefined;
    const current = this.system?.player.state.current;
    if (!tab || !current) return;
    if (verse === current.verse) {
      if (this.status === 'paused') this.resume();
      return;
    }
    const from = { ...current, moduleAbbr: this.playingModule ?? current.moduleAbbr, verse };
    if (this.queue?.kind === 'list' && !passageContains(this.queue.passages[this.queue.index], current.book, current.chapter, verse)) {
      this.leaveTypedList(); // a jump past the passage's end would stop at once
    }
    // Same chapter, same source: move within it, so the highlight changes at once. Anything else
    // (no chapter open yet, still resolving) restarts.
    const player = this.system?.player;
    if (player && !this.preparing) {
      void player.seekToVerse(verse).then(moved => { if (!moved) void this.startPlayback(tab, from); });
      return;
    }
    void this.startPlayback(tab, from);
  }

  // ---------------------------------------------------------------- sources and voices

  /** Every registered source for a translation, usable or not, for the source control. */
  async sources(moduleAbbr: string): Promise<SourceStatus[]> {
    const system = this.system;
    if (!system) return [];
    return system.resolver.sourceStatus(moduleAbbr, this.languageOf(moduleAbbr));
  }

  /** The enabled on-device engines by id (empty when audio is off). */
  get engines(): ReadonlyMap<string, ITtsEngine> {
    return this.system?.engines ?? new Map();
  }

  /** A download or removal changed what can play: forget cached answers and let the UI re-ask. */
  invalidateSources(moduleAbbr?: string): void {
    this.system?.resolver.invalidate(moduleAbbr);
    this.availabilityAskedAt.clear();
    this.sourcesVersion++;
    this.notify();
  }

  /** Source for one translation; `undefined` goes back to the global choice. */
  setTranslationSource(moduleAbbr: string, source: AudioSourceChoice | undefined): void {
    this.sessionOverride.delete(moduleAbbr); // an explicit pick beats "use on-device speech instead"
    const per = { ...this.prefs.perTranslation };
    const entry = { ...per[moduleAbbr], source };
    if (source === undefined) delete entry.source;
    if (Object.keys(entry).length === 0) delete per[moduleAbbr]; else per[moduleAbbr] = entry;
    this.setPrefs({ perTranslation: per });
  }

  /** Voice for one translation; `undefined` goes back to the language's voice. */
  setTranslationVoice(moduleAbbr: string, voiceId: string | undefined): void {
    const per = { ...this.prefs.perTranslation };
    const entry = { ...per[moduleAbbr], voiceId };
    if (voiceId === undefined) delete entry.voiceId;
    if (Object.keys(entry).length === 0) delete per[moduleAbbr]; else per[moduleAbbr] = entry;
    this.setPrefs({ perTranslation: per });
  }

  /** The voice an engine uses for a language (`piper`, `en`). */
  setEngineVoice(engineId: string, language: string, voiceId: string): void {
    this.setPrefs({ voiceByEngineLang: { ...this.prefs.voiceByEngineLang, [`${engineId}:${language.toLowerCase().split(/[-_]/)[0]}`]: voiceId } });
  }

  // ---------------------------------------------------------------- prefs

  setPrefs(patch: Partial<AudioUiPrefs>): void {
    const before = this.prefs;
    if (patch.source !== undefined) this.sessionOverride.clear();
    this.prefs = sanitizeAudioPrefs({ ...before, ...patch });
    saveAudioPrefs(this.prefs, this.storage === undefined ? undefined : this.storage);
    const evening = this.prefs.evenVolume !== before.evenVolume ? this.system?.evening : undefined;
    evening?.set(this.prefs.evenVolume);
    this.notify();

    if (!this.system || !this.playingTabId) return;
    if (this.prefs.rate !== before.rate && this.resolution) {
      const caps = this.resolution.provider.capabilities(this.playingModule ?? '');
      this.rate = effectiveRate(this.prefs.rate, caps);
      this.system.player.setRate(this.rate);
      if (this.timer.minutes !== null) void this.planTimer(this.timer.pinned);
    }
    // What is read next changed: the timer's stop is chosen again.
    if (this.timer.minutes !== null && (this.prefs.continueAfterChapter !== before.continueAfterChapter
      || this.prefs.passageLoop !== before.passageLoop || this.prefs.readChapterIntro !== before.readChapterIntro)) {
      void this.planTimer(false);
    }
    if (patch.source !== undefined || patch.perTranslation !== undefined || patch.voiceByEngineLang !== undefined) {
      void this.reresolve();
    }
    if (evening) this.reloadPlayback();
  }

  /** Load what is being read again, from the verse in hand (when paused, on Resume): how it is played has changed. */
  private reloadPlayback(): void {
    const tab = this.playingTabId ? this.reader.tab(this.playingTabId) : undefined;
    const current = this.system?.player.state.current;
    if (!tab || !current || this.status === 'resolving' || this.status === 'error') return;
    if (this.status === 'paused') { this.reloadPending = true; return; }
    void this.startPlayback(tab, { ...current, moduleAbbr: this.playingModule ?? current.moduleAbbr });
  }

  /** Re-check which source plays now, and restart (or mark stale, when paused) if it changed. */
  private async reresolve(): Promise<void> {
    const system = this.system;
    const module = this.playingModule;
    const tab = this.playingTabId ? this.reader.tab(this.playingTabId) : undefined;
    const current = system?.player.state.current;
    if (!system || !module || !tab || !current || this.status === 'resolving') return;
    const seq = this.playSeq;
    system.resolver.invalidate(module);
    const res = await system.resolver.resolve(module, this.languageOf(module), this.prefs, this.sessionOverride.get(module)).catch(() => null);
    if (seq !== this.playSeq || !res) return;
    let same = res.provider.id === this.providerId && (res.voiceId ?? null) === this.voiceId;
    const { recording, resolution } = this;
    if (recording && resolution) { // a voice stands in for the recording: both must still be the ones chosen
      const voice = await system.resolver.resolveOnDevice(module, this.languageOf(module), this.prefs).catch(() => null);
      if (seq !== this.playSeq) return;
      same = sameSource(res, recording) && !!voice && sameSource(voice, resolution);
    }
    if (same) { this.staleSource = false; return; }
    if (this.status === 'paused') { this.staleSource = true; return; }
    await this.startPlayback(tab, current);
  }

  // ---------------------------------------------------------------- player events

  private onPlayerState(s: PlayerState): void {
    if (this.preparing) return; // still resolving / gating: the player state is about a previous playback
    const now = Date.now();
    if (this.lastPlayingTick !== null) this.listenedMs += now - this.lastPlayingTick;
    this.lastPlayingTick = s.status === 'playing' ? now : null;
    if (s.status === 'playing' && this.pendingTimerMinutes !== null) {
      const m = this.pendingTimerMinutes;
      this.pendingTimerMinutes = null;
      queueMicrotask(() => { if (this.timer.minutes === m && this.status !== 'idle') this.setTimer(m); });
    }
    this.position.set(s.position, s.duration);
    // Turn the page when reading moves into another chapter (a chapter button,
    // a seek across a chapter edge, or auto-advance). Before mirroring, so a
    // navigation this store makes is never mistaken for the reader's own.
    if (s.current && this.followTarget && this.playingTabId
        && (s.current.book !== this.followTarget.book || s.current.chapter !== this.followTarget.chapter)) {
      // "Next verse" out of a chapter a voice stood in for (the player moved by itself): back to the recording.
      if (this.recording && s.status !== 'paused' && s.current.book === this.followTarget.book && s.current.chapter > this.followTarget.chapter) {
        const seq = this.playSeq;
        const from = { ...s.current, moduleAbbr: this.playingModule ?? s.current.moduleAbbr };
        const tab = this.reader.tab(this.playingTabId);
        if (tab) queueMicrotask(() => { if (seq === this.playSeq && this.recording) void this.startPlayback(tab, from); });
      }
      this.followTarget = { ...this.followTarget, module: s.current.moduleAbbr, book: s.current.book, chapter: s.current.chapter };
      // The default list is "the chapter in hand": it moves along as reading does.
      if (this.queue?.kind === 'chapter') this.queue = chapterQueueOf(s.current.book, s.current.chapter);
      void this.reader.followTo(this.playingTabId, s.current.book, s.current.chapter);
      if (this.timerStop) this.applyTimerStop(); // the timer may stop in this chapter
    }

    if (s.current && s.status !== 'idle' && this.playingModule) this.place = { ...s.current, moduleAbbr: this.playingModule };

    if (s.status === 'idle') {
      if (this.status === 'idle') return;
      // Whoever stopped the player (the store, or the media keys through MediaSessionBridge) keeps the
      // place. Only a reading that ran out (`ended`: nobody continued) clears it, and the selection
      // stays where it is.
      const done: FinishedOffer | null = this.ended && !this.pendingEnd && this.queue?.kind !== 'list' && this.playingTabId && this.followTarget
        ? {
          tabId: this.playingTabId, moduleAbbr: this.followTarget.module, book: this.followTarget.book, chapter: this.followTarget.chapter,
          ...(this.place && this.place.book === this.followTarget.book && this.place.chapter === this.followTarget.chapter ? { verse: this.place.verse } : {}),
        }
        : null;
      const fired = this.timerFired;
      if (fired && !this.pendingEnd && this.playingTabId) {
        this.timerFired = null;
        const tabId = this.playingTabId;
        const module = this.playingModule ?? this.followTarget?.module ?? '';
        const queue = this.queue;
        const keep = this.playerOpen || (this.layout === 'desktop' && this.prefs.playerStyle === 'popup');
        const resumeAt = this.verseAfter(tabId, fired);
        this.endPlayback('quiet');
        if (resumeAt) {
          this.offerResume(tabId, { moduleAbbr: module, ...resumeAt }, { reason: 'timer', open: keep, queue: queue ?? undefined, stoppedAfter: fired.verse });
          if (this.resumeOffer && (resumeAt.book !== fired.book || resumeAt.chapter !== fired.chapter)) {
            this.resumeOffer = { ...this.resumeOffer, stoppedAfter: undefined }; // the stop was a chapter end: just "resume at"
          }
        }
        this.notify();
        return;
      }
      // A finished chapter leaves the player where it was (open, or the desktop pop-up showing), offering the next one.
      const keepOpen = !!done && (this.playerOpen || (this.layout === 'desktop' && this.prefs.playerStyle === 'popup'));
      this.endPlayback(this.pendingEnd ?? (this.ended ? 'drop' : 'select'));
      this.finished = done;
      if (keepOpen) this.playerOpen = true;
      this.notify();
      return;
    }
    const error = s.status === 'error' ? s.error : null;
    // A list with a voice to stand in reads on with it; any other steps over a passage the translation does not
    // have, with a notice. So does one whose voice turns out not to work in this browser.
    if (error?.code === 'not-found' && (this.standIn() || this.skipPassage())) return;
    if (error?.code === 'unsupported' && this.recording && this.skipPassage()) return;
    if (s.status === 'paused' && this.status !== 'paused' && this.playingTabId && this.place) {
      this.bookmark(this.playingTabId, this.place, true); // media-key Pause saves the place too
    }
    const notice = error ? this.noticeFor(error) : (this.notice?.tone === 'error' ? null : this.notice);
    const changed = this.status !== s.status
      || this.providerId !== s.providerId
      || this.voiceId !== s.voiceId
      || this.rate !== s.rate
      || this.error !== error
      || !sameProgress(this.progress, s.progress);
    this.status = s.status;
    this.providerId = s.providerId;
    this.voiceId = s.voiceId;
    this.rate = s.rate;
    this.progress = s.progress;
    this.error = error;
    this.notice = notice;
    if (changed) this.notify();
    else this.syncListeningPlace();
    // Started again without `resume()`: a media key, a verse picked while paused. Not from inside the player's event.
    if (this.reloadPending && s.status === 'playing') queueMicrotask(() => { if (this.reloadPending) this.reloadPlayback(); });
  }

  private noticeFor(error: AudioError): AudioNotice | null {
    if (error.code === 'aborted') return null;
    const actions: NoticeAction[] = [];
    if (error.code === 'autoplay') actions.push('resume');
    else if (error.retryable) actions.push('retry');
    // "Use on-device speech" only when another, on-device, provider exists for this language.
    if (this.onDeviceAvailable && error.code !== 'autoplay') actions.push('useOnDevice');
    return { key: `audio.error.${error.code}`, tone: 'error', actions };
  }

  /** Cached answer for "is there an on-device alternative to the current provider" (refreshed on play). */
  private onDeviceAvailable = false;

  private onVerse(v: VerseRef): void {
    const t = this.followTarget;
    if (!t || v.moduleAbbr !== t.module || v.book !== t.book || v.chapter !== t.chapter) return;
    this.advancesWithoutVerse = 0;
    this.place = { ...v, moduleAbbr: this.playingModule ?? v.moduleAbbr };
    this.follow.set(t.tabId, verseIdOf(v.book, v.chapter, v.verse));
    const q = this.queue;
    if (q?.kind === 'list' && this.startedPassage !== q.passages[q.index]) {
      this.startedPassage = q.passages[q.index];
      this.emitPassage('started', q);
    }
    this.syncListeningPlace();
    this.learnSpeed(v);
    this.onTimerVerse(v);
  }

  /** Runs synchronously inside the player's chapterEnd emission (see AudioPlayer). */
  private onChapterEnd(next: ChapterRef | null): void {
    const t = this.followTarget;
    // Not while a new playback is still resolving: the page would not follow it.
    if (this.preparing || !this.system || !t) return;
    const q = this.queue;
    if (q?.kind === 'list') {
      // A typed list ignores "continue to the next chapter": the passage decides.
      const p = q.passages[q.index];
      if (t.book === p.book && t.chapter < passageLastChapter(p) && next && next.book === t.book) {
        if (this.continueTo({ moduleAbbr: t.module, book: next.book, chapter: next.chapter, verse: 1 })) return;
      } else {
        this.emitPassage('finished', q);
        if (this.afterPassage(q)) return; // also when the stop verse never existed in this chapter
      }
      this.ended = true;
      return;
    }
    // The default list: the chapter in hand. Continue goes on to the next chapter of the book. Repeat is a
    // playlist setting only: a chapter reading never loops.
    const cont = this.prefs.continueAfterChapter === 'next-chapter';
    if (next && cont && next.book === t.book) {
      // A voice read this chapter in place of the recording (the list was left since): back to the recording.
      if (this.recording && this.continueTo({ moduleAbbr: t.module, book: next.book, chapter: next.chapter, verse: 1 })) return;
      void this.system.player.seekChapter(1);
      return;
    }
    this.ended = true;
  }

  /** The stop verse of the current passage was read. */
  private onStopReached(at: VerseRef): void {
    if (this.preparing || !this.system || !this.followTarget) return;
    const ts = this.timerStop;
    if (ts && at.book === ts.book && at.chapter === ts.chapter && at.verse >= ts.verse) {
      this.timerFired = { book: at.book, chapter: at.chapter, verse: at.verse }; // nobody continues: the player goes idle
      if (this.queue?.kind === 'list' && this.endsPassage(this.queue, at)) this.emitPassage('finished', this.queue);
      return;
    }
    const q = this.queue;
    if (q?.kind !== 'list') return;
    this.emitPassage('finished', q);
    if (!this.afterPassage(q)) this.ended = true;
  }

  /** Is this verse the last of the current passage? (The stop timer can stop exactly there.) */
  private endsPassage(q: PassageQueue, at: VerseRef): boolean {
    const p = q.passages[q.index];
    if (at.book !== p.book || at.chapter !== passageLastChapter(p)) return false;
    return at.verse >= (stopVerseIn(p, at.book, at.chapter) ?? ReadingPlans.versesInChapter(at.book, at.chapter));
  }

  /** What the reading does at the end of a list: a fixed list is read once. */
  private loopOf(q: PassageQueue): PassageLoop {
    return q.fixed ? 'once' : this.prefs.passageLoop;
  }

  private readonly passageListeners = new Set<(e: PassageEvent) => void>();
  /** The passage last announced as started, so each is announced once. */
  private startedPassage: AudioPassage | null = null;

  /** Hear when a passage of a typed list starts, has been read to its end, or has no audio. Returns the unsubscribe. */
  onPassage(listener: (e: PassageEvent) => void): () => void {
    this.passageListeners.add(listener);
    return () => { this.passageListeners.delete(listener); };
  }

  /** Runs inside the player's own events: a listener must not throw into them or start playback. */
  private emitPassage(type: PassageEvent['type'], q: PassageQueue): void {
    const e: PassageEvent = { type, tag: q.tag, index: q.index, passage: q.passages[q.index] };
    for (const fn of [...this.passageListeners]) {
      try { fn(e); } catch (err) { console.error('[audio] passage listener failed', err); }
    }
  }

  /** The current passage is done: go on to what the loop mode says. False: nothing follows (the reading ends). */
  private afterPassage(q: PassageQueue): boolean {
    const j = nextIndex(q, this.loopOf(q));
    if (j === null) return false;
    // Repeat with Randomize: each time round the list comes in a new order.
    if (j === 0 && q.index > 0 && q.typed && this.prefs.passageShuffle) {
      return this.goToPassage({ ...q, passages: shuffled(q.typed) }, 0);
    }
    return this.goToPassage(q, j);
  }

  private goToPassage(q: PassageQueue, j: number): boolean {
    // A whole cycle of the list without hearing a verse (every passage missing) must not spin.
    if (++this.advancesWithoutVerse > q.passages.length) return false;
    const next: PassageQueue = { ...q, index: j };
    const module = this.playingModule;
    if (!module) return false;
    const prev = this.queue;
    this.queue = next;
    if (!this.continueTo({ moduleAbbr: module, ...passageStart(next.passages[j]) })) { this.queue = prev; return false; }
    this.notify();
    return true;
  }

  /**
   * A passage the translation does not have (the player says "not found"): in a typed list step over it,
   * telling the reader. False when this is not a typed list, or a full cycle found nothing to read.
   */
  private skipPassage(): boolean {
    const q = this.queue;
    if (!this.system || !q || q.kind !== 'list') return false;
    this.emitPassage('missing', q);
    const j = nextIndex(q, this.loopOf(q));
    const notice: AudioNotice = { key: 'audio.notice.passageSkipped', tone: 'info', actions: [] };
    if (j === null || j === q.index || !this.goToPassage(q, j)) {
      // Nothing else to read (end of the list, loop "passage", or a whole cycle of missing passages):
      // end cleanly, telling the reader, rather than leaving an error state.
      this.ended = true;
      this.stopAndEnd('drop');
      this.notice = notice;
      this.notify();
      return true;
    }
    this.notice = notice;
    this.notify();
    return true;
  }

  /**
   * Play on from `from`, synchronously: called inside the player's own `chapterEnd` / `stopReached`
   * emission, which is the only moment a browser still lets audio carry on without a gesture.
   * Same source and translation, so no gates or resolving; after a voice stood in for a chapter, the
   * recording again. Inside the chapter already open it seeks
   * instead of reopening, so a loop has no gap.
   */
  private continueTo(from: VerseRef): boolean {
    const system = this.system;
    const t = this.followTarget;
    if (!system || !this.resolution || !t || from.moduleAbbr !== this.playingModule) return false;
    const sameChapter = t.book === from.book && t.chapter === from.chapter;
    if (this.recording && !sameChapter) {
      this.useResolution(this.recording);
      this.rate = effectiveRate(this.prefs.rate, this.recording.provider.capabilities(from.moduleAbbr));
      this.recording = null;
    }
    const resolution = this.resolution;
    this.followTarget = { ...t, module: from.moduleAbbr, book: from.book, chapter: from.chapter };
    if (this.queue?.kind === 'chapter') this.queue = chapterQueueOf(from.book, from.chapter);
    this.place = { ...from };
    this.ended = false;
    system.player.setStopAfter(this.stopAfterFor(from));
    const play = () => system.player.play(from, resolution.provider, {
      voiceId: resolution.voiceId, rate: this.rate, ...this.introFor(from),
    });
    const shown = this.followTarget ? this.reader.tab(this.followTarget.tabId)?.verses.some(v => v.verse === from.verse) : false;
    if (sameChapter && shown && system.player.state.status !== 'idle') {
      const seq = this.playSeq;
      void system.player.seekToVerse(from.verse).then(moved => {
        if (!moved && seq === this.playSeq && this.status !== 'idle') void play();
      });
    } else { // a verse the page does not show: reopen, synchronously, so nothing can start late
      void play();
    }
    if (!sameChapter) void this.reader.followTo(t.tabId, from.book, from.chapter);
    return true;
  }

  /** Whether the book and chapter are said when `from` starts: at a chapter's start, and where a passage of a list begins. */
  private introFor(from: VerseRef): Pick<OpenChapterOptions, 'readIntro' | 'introAt'> {
    const q = this.queue;
    const readIntro = this.prefs.readChapterIntro || q?.announce === true;
    if (!readIntro || q?.kind !== 'list') return { readIntro };
    const s = passageStart(q.passages[q.index]);
    const begins = s.book === from.book && s.chapter === from.chapter && s.verse === from.verse;
    // Verse 1 is the chapter's start already, except below a psalm's title.
    return begins && (s.verse > 1 || s.book === PSALMS) ? { readIntro, introAt: s } : { readIntro };
  }

  /** Where the player must stop in this chapter for the current passage (null: read to the chapter's end). */
  private stopAfterFor(from: { book: number; chapter: number }): { book: number; chapter: number; verse: number } | null {
    const q = this.queue;
    const passage = q && q.kind === 'list' ? stopVerseIn(q.passages[q.index], from.book, from.chapter) : null;
    const ts = this.timerStop;
    const timer = ts && ts.book === from.book && ts.chapter === from.chapter ? ts.verse : null;
    const verse = passage === null ? timer : timer === null ? passage : Math.min(passage, timer);
    return verse === null ? null : { book: from.book, chapter: from.chapter, verse };
  }

  // ---------------------------------------------------------------- Bible store coupling

  private onBibleChanged(): void {
    // A tab's bookmark goes with the tab, but only for a tab seen open and then gone: a restored
    // bookmark may name a pane that has not mounted yet.
    if (this.bookmarks.size > 0) {
      for (const id of [...this.bookmarks.keys()]) {
        if (this.reader.tab(id)) this.seenTabs.add(id);
        else if (this.seenTabs.has(id) && id !== this.playingTabId) { this.seenTabs.delete(id); this.dropBookmark(id); }
      }
    }
    const offer = this.resumeOffer;
    // An offer is only ever made for an open tab, so a missing one was closed.
    if (offer && !this.reader.tab(offer.tabId)) { this.resumeOffer = null; this.playerOpen = false; this.notify(); }
    if (!this.playingTabId || this.status === 'idle') return;
    const tab = this.reader.tab(this.playingTabId);
    if (!tab) { // the playing tab was closed
      this.stopAndEnd('drop');
      this.notify();
      return;
    }
    const target = this.followTarget;
    if (!target) return;
    // The reader moved the playing tab to another chapter. Our own page turns
    // update `followTarget` before they navigate, so they never trip this.
    if (tab.book !== target.book || tab.chapter !== target.chapter) {
      if (tab.book === null || tab.chapter === null) return; // a load in progress with no passage yet
      // While paused the player stays, offering to resume where it was (Resume turns the page back).
      const paused = this.status === 'paused' && this.place ? { place: { ...this.place, moduleAbbr: this.playingModule ?? this.place.moduleAbbr }, queue: this.queue } : null;
      this.stopAndEnd('quiet'); // that chapter is no longer on screen: keep the place, select nothing
      if (paused) this.offerResume(tab.id, paused.place, { reason: 'moved', queue: paused.queue ?? undefined });
      this.notify();
      return;
    }
    if (tab.moduleAbbr !== this.playingModule) {
      this.restartInModule(tab);
    }
  }

  /**
   * The translation of the playing tab changed: play on from the same verse in
   * the new one. Started synchronously (no resolve first): `startPlayback` bumps
   * the play sequence and records the new module before it awaits anything, so a
   * second notification for the same change, a Stop, or a newer play can never be
   * overridden by a stale continuation, and it posts the "no audio" notice itself
   * when the new translation cannot be played. While paused nothing is started:
   * the change waits for Resume, like a source change does.
   */
  private restartInModule(tab: AudioReaderTab): void {
    const current = this.system?.player.state.current;
    if (!this.system || !current) return;
    if (this.status === 'paused') {
      this.playingModule = tab.moduleAbbr;
      if (this.followTarget) this.followTarget = { ...this.followTarget, module: tab.moduleAbbr };
      this.staleSource = true;
      return;
    }
    void this.startPlayback(tab, { ...current, moduleAbbr: tab.moduleAbbr });
  }

  // ---------------------------------------------------------------- stop timer

  /** Whether the stop timer can be offered (the app gave the store the text it needs to estimate). */
  get timerAvailable(): boolean {
    return !!this.system?.chapterText;
  }

  /**
   * Set the stop timer to about `minutes` of reading (null: off). It counts reading only: set while
   * nothing plays (the player open on a resume or finished offer), it waits and starts with the reading.
   */
  setTimer(minutes: number | null): void {
    if (minutes === null || !this.timerAvailable || !(minutes > 0)) { this.clearTimer(); this.applyTimerStop(); return; }
    if (this.status === 'idle' || this.preparing || this.status === 'resolving') {
      this.clearTimer();
      this.pendingTimerMinutes = minutes;
      if (this.queue?.kind !== 'list') this.setContinueAfterChapter(true);
      this.timer.set({ minutes, pinned: false, remaining: minutes * 60 });
      return;
    }
    // A timer is for reading on past this chapter: Continue goes on with it (a playlist decides its own chapters).
    if (this.queue?.kind !== 'list') this.setContinueAfterChapter(true);
    this.timerSetAtMs = this.listenedMs;
    this.timer.set({ minutes, pinned: false });
    this.updateRemaining();
    void this.planTimer(false);
  }

  /** Stop at a paragraph or at a chapter (remembered). The stop is chosen again. */
  setTimerUnit(unit: TimerUnit): void {
    if (this.prefs.timerUnit !== unit) this.setPrefs({ timerUnit: unit });
    if (this.timer.minutes !== null) void this.planTimer(false);
  }

  /**
   * Move the stop one boundary earlier (-1) or later (1); the stop then stays there (pinned). With no
   * timer, later (+) starts one at the first boundary ahead (the end of this paragraph or chapter);
   * earlier (−) from the first boundary turns the timer off.
   */
  stepTimerStop(dir: 1 | -1): void {
    if (this.timer.minutes === null) {
      if (dir === 1) this.startTimerAtFirstStop();
      return;
    }
    const plan = this.timerPlan;
    if (!plan) return;
    const j = plan.index + dir;
    if (j < 0) { this.setTimer(null); return; }
    if (j >= plan.bounds.length) return;
    plan.index = j;
    this.timer.set({ pinned: true });
    this.publishPlan(plan);
  }

  /** Start the timer at the first boundary ahead, pinned there (+ with no timer). */
  private startTimerAtFirstStop(): void {
    if (!this.timerAvailable || this.status === 'idle') return;
    if (this.queue?.kind !== 'list') this.setContinueAfterChapter(true);
    this.timerSetAtMs = this.listenedMs;
    this.pickFirstStop = true;
    this.timer.set({ minutes: 1, pinned: true }); // the minutes only mark it on: the stop is pinned
    void this.planTimer(false);
  }

  /** Set by `startTimerAtFirstStop`: the next plan picks the first boundary. */
  private pickFirstStop = false;

  /** A timer set before the reading started: it begins with the first sound. */
  private pendingTimerMinutes: number | null = null;

  private clearTimer(): void {
    this.pendingTimerMinutes = null;
    this.pickFirstStop = false;
    this.timerSeq++;
    this.timerPlan = null;
    this.timerStop = null;
    this.timerFired = null;
    this.timer.clear();
  }

  /** Hand the timer's stop to the player for the chapter being read (or take it back). */
  private applyTimerStop(): void {
    const t = this.followTarget;
    if (!this.system || !t || this.preparing) return;
    this.system.player.setStopAfter(this.stopAfterFor(t));
  }

  /**
   * Estimated seconds of reading until what is being read ends by itself (a playlist's last passage,
   * the chapter with Continue off, the book's end), from the verse being read; null when it does not
   * end within `horizonSeconds` (Repeat, a long book) or nothing plays.
   */
  async estimateReadingEnd(horizonSeconds = 6 * 3600): Promise<number | null> {
    const at = this.place;
    const module = this.playingModule;
    if (!at || !module || !this.timerAvailable || this.status === 'idle') return null;
    const ahead = await this.versesAhead(module, at, horizonSeconds);
    const last = ahead.verses[ahead.verses.length - 1];
    if (!ahead.endsNaturally || !last) return null;
    return Math.round(last.start + last.seconds);
  }

  /** Seconds of reading left on the timer (pauses do not count). */
  private timerBudget(): number {
    return (this.timer.minutes ?? 0) * 60 - (this.listenedMs - this.timerSetAtMs) / 1000;
  }

  /**
   * Choose (or, `keepStop`, keep and re-time) the stop. Walks the reading ahead (the chapters Continue
   * will read, or the typed list's passages) far enough past the target, estimating each verse.
   */
  private async planTimer(keepStop: boolean): Promise<void> {
    const seq = ++this.timerSeq;
    const at = this.place;
    const module = this.playingModule;
    if (!at || !module || this.timer.minutes === null) return;
    const target = Math.max(0, this.timerBudget());
    const prevStop = keepStop ? this.timer.stop : null;
    const ahead = await this.versesAhead(module, at, target + TIMER_CAP_SECONDS + 15 * 60);
    if (seq !== this.timerSeq || this.timer.minutes === null) return;
    const { bounds, index } = chooseStop(ahead.verses, target, this.prefs.timerUnit);
    let chosen = index;
    if (this.pickFirstStop) { this.pickFirstStop = false; chosen = bounds.length > 0 ? 0 : -1; }
    else if (prevStop) {
      const kept = bounds.findIndex(b => b.book === prevStop.book && b.chapter === prevStop.chapter && b.verse === prevStop.verse);
      if (kept >= 0) chosen = kept;
    }
    this.versesSincePlan = 0;
    this.timerPlan = { verses: ahead.verses, bounds, index: chosen, endsNaturally: ahead.endsNaturally };
    this.publishPlan(this.timerPlan);
  }

  private publishPlan(plan: TimerPlan): void {
    const stop = plan.index >= 0 ? plan.bounds[plan.index] : null;
    const atEnd = !!stop && plan.endsNaturally && plan.index === plan.bounds.length - 1;
    this.timerStop = stop && !atEnd ? { book: stop.book, chapter: stop.chapter, verse: stop.verse } : null;
    this.timer.set({
      stop,
      atEnd,
      earlier: plan.index > 0 ? plan.bounds[plan.index - 1] : null,
      later: plan.index >= 0 && plan.index < plan.bounds.length - 1 ? plan.bounds[plan.index + 1] : null,
    });
    this.updateRemaining();
    this.applyTimerStop();
  }

  /** Re-time the estimate from the verse being read. */
  private updateRemaining(): void {
    // A time picked from the list counts down from that time (the stop itself is only approximate).
    if (this.timer.minutes !== null && !this.timer.pinned) {
      const used = Math.max(0, this.listenedMs - this.timerSetAtMs) / 1000;
      this.timer.set({ remaining: Math.max(0, Math.round(this.timer.minutes * 60 - used)) });
      return;
    }
    const plan = this.timerPlan;
    const at = this.place;
    const stop = plan && plan.index >= 0 ? plan.bounds[plan.index] : null;
    if (!plan || !at || !stop) { this.timer.set({ remaining: null }); return; }
    const here = plan.verses.find(v => v.book === at.book && v.chapter === at.chapter && v.verse === at.verse);
    this.timer.set({ remaining: Math.max(0, Math.round(stop.at - (here?.start ?? 0))) });
  }

  /** Each verse: keep the estimate current, and choose again when the reading left the plan or now and then. */
  private onTimerVerse(v: VerseRef): void {
    if (this.timer.minutes === null) return;
    const plan = this.timerPlan;
    const inPlan = !!plan?.verses.some(x => x.book === v.book && x.chapter === v.chapter && x.verse === v.verse);
    const stop = plan && plan.index >= 0 ? plan.bounds[plan.index] : null;
    const pastStop = !!stop && (v.book !== stop.book ? false : v.chapter > stop.chapter || (v.chapter === stop.chapter && v.verse > stop.verse));
    if (!inPlan || pastStop) { this.timer.set({ pinned: false }); void this.planTimer(false); return; }
    if (++this.versesSincePlan >= 12) { void this.planTimer(this.timer.pinned); return; }
    this.updateRemaining();
  }

  /**
   * The verses ahead of `from` (from it on), in reading order, with estimated times: the rest of
   * this chapter, then what follows it (Continue's next chapters in the book; a typed list's passages),
   * until `horizon` seconds are covered. A chapter already walked is not walked twice (a loop).
   */
  private async versesAhead(module: string, from: VerseRef, horizon: number): Promise<{ verses: Array<TimedVerse & { start: number }>; endsNaturally: boolean }> {
    const out: Array<TimedVerse & { start: number }> = [];
    const seen = new Set<string>();
    let t = 0;
    let first = true;
    let endsNaturally = true;
    for (const seg of this.segmentsAhead(from)) {
      if (t > horizon || out.length > 20_000) { endsNaturally = false; break; }
      const key = `${seg.book}:${seg.chapter}:${seg.from}`;
      if (seen.has(key)) { endsNaturally = false; break; }
      seen.add(key);
      const text = await this.chapterTextOf(module, seg.book, seg.chapter);
      if (!first && (this.prefs.readChapterIntro || this.queue?.announce) && seg.from <= 1) t += CHAPTER_INTRO_SECONDS / Math.max(this.rate, 0.1);
      for (const v of text) {
        if (v.verse < seg.from || (seg.to !== null && v.verse > seg.to)) continue;
        const seconds = verseSeconds(v.text, this.secondsPerChar, this.rate);
        out.push({ book: seg.book, chapter: seg.chapter, verse: v.verse, seconds, paragraphStart: v.paragraphStart, start: t });
        t += seconds;
      }
      first = false;
    }
    return { verses: out, endsNaturally };
  }

  /** The reading order from `from`: chapter pieces `{ book, chapter, from, to }` (`to` null: the chapter's end). */
  private *segmentsAhead(from: VerseRef): Generator<{ book: number; chapter: number; from: number; to: number | null }> {
    const q = this.queue;
    const count = (b: number) => this.system?.chapterCount?.(b) ?? 0;
    if (q?.kind === 'list') {
      const loop = this.loopOf(q);
      let i = q.index;
      let start: { book: number; chapter: number; verse: number } = from;
      for (let n = 0; n < MAX_PASSAGES * 2; n++) {
        const p = q.passages[i];
        const last = passageLastChapter(p);
        for (let c = start.chapter; c <= last; c++) {
          yield { book: p.book, chapter: c, from: c === start.chapter ? start.verse : 1, to: stopVerseIn(p, p.book, c) };
        }
        const j = nextIndex({ ...q, index: i }, loop);
        if (j === null) return;
        i = j;
        start = passageStart(q.passages[i]);
      }
      return;
    }
    const cont = this.prefs.continueAfterChapter === 'next-chapter';
    yield { book: from.book, chapter: from.chapter, from: from.verse, to: null };
    if (!cont) return;
    const n = count(from.book);
    for (let c = from.chapter + 1; c <= n; c++) yield { book: from.book, chapter: c, from: 1, to: null };
  }

  private chapterTextOf(module: string, book: number, chapter: number): Promise<ReadonlyArray<{ verse: number; text: string; paragraphStart: boolean }>> {
    const key = `${module}|${book}|${chapter}`;
    let p = this.textCache.get(key);
    if (!p) {
      const get = this.system?.chapterText;
      p = get ? get(module, book, chapter).catch(() => []) : Promise.resolve([]);
      if (this.textCache.size > 200) this.textCache.clear();
      this.textCache.set(key, p);
    }
    return p;
  }

  /** Learn the reading speed from the verse just finished (only from a plain verse-to-verse step). */
  private learnSpeed(v: VerseRef): void {
    const key = `${this.providerId ?? ''}|${this.voiceId ?? ''}`;
    if (key !== this.speedKey) { this.speedKey = key; this.secondsPerChar = DEFAULT_SECONDS_PER_CHAR; }
    const prev = this.lastVerseHeard;
    const startMs = this.verseStartMs;
    this.lastVerseHeard = { ...v };
    this.verseStartMs = this.listenedMs;
    if (!prev || prev.book !== v.book || prev.chapter !== v.chapter || v.verse !== prev.verse + 1 || this.timer.minutes === null) return;
    const module = this.playingModule;
    if (!module) return;
    const ms = this.listenedMs - startMs;
    void this.chapterTextOf(module, prev.book, prev.chapter).then(text => {
      const chars = text.find(x => x.verse === prev.verse)?.text.replace(/\s+/g, ' ').trim().length ?? 0;
      if (chars < 20 || ms <= 0) return;
      const measured = (ms / 1000) * this.rate / chars;
      if (measured < 0.02 || measured > 0.3) return; // a stall, a seek: not a reading speed
      this.secondsPerChar = this.secondsPerChar * 0.8 + measured * 0.2;
    });
  }

  /** The verse after `at` in reading order, for a resume after the timer: the next verse shown, else the next chapter's first. */
  private verseAfter(tabId: string, at: { book: number; chapter: number; verse: number }): { book: number; chapter: number; verse: number } | null {
    const tab = this.reader.tab(tabId);
    const shown = tab && tab.book === at.book && tab.chapter === at.chapter ? tab.verses.map(v => v.verse).filter(v => v > at.verse) : [];
    if (shown.length > 0) return { ...at, verse: Math.min(...shown) };
    const count = this.system?.chapterCount?.(at.book) ?? 0;
    if (at.chapter < count) return { book: at.book, chapter: at.chapter + 1, verse: 1 };
    return null;
  }

  // ---------------------------------------------------------------- misc

  /** Whether volume evening can be offered here. */
  get canEvenVolume(): boolean {
    return !!this.system?.evening;
  }

  /** The capabilities of the provider currently in use (speed range, voices), for the transport bar. */
  get capabilities(): AudioCapabilities | null {
    return this.resolution && this.playingModule ? this.resolution.provider.capabilities(this.playingModule) : null;
  }

  get provider(): IAudioProvider | null {
    return this.resolution?.provider ?? null;
  }

  private resetPlayback(): void {
    this.clearTimer();
    this.lastPlayingTick = null;
    this.lastVerseHeard = null;
    this.queue = null;
    this.startedPassage = null;
    this.place = null;
    this.ended = false;
    this.playerOpen = false;
    this.quickSettingsOpen = false;
    this.preparing = false;
    this.status = 'idle';
    this.playingTabId = null;
    this.playingModule = null;
    this.providerId = null;
    this.providerLabel = null;
    this.voiceId = null;
    this.progress = null;
    this.error = null;
    this.resolution = null;
    this.recording = null;
    this.standingIn = null;
    this.followTarget = null;
    this.onDeviceAvailable = false;
    this.staleSource = false;
    this.reloadPending = false;
    this.pendingGate = null;
    this.gateResolve = null;
    // An error notice names the chapter being played; once playback is gone it would read "There is no recording of ."
    if (this.notice?.tone === 'error') this.notice = null;
    this.follow.set(null, null);
    this.position.set(0, null);
  }

  /** Test seam: forget everything, including the system. */
  reset(): void {
    this.dispose();
    this.finished = null;
    this.resumeOffer = null;
    this.publishedPlace = null;
    this.prefs = defaultAudioPrefs();
    this.bookmarks.clear();
    this.targetTabId = null;
    this.notice = null;
    this.layout = 'desktop';
  }

  clearNotice(): void {
    if (!this.notice) return;
    this.notice = null;
    this.notify();
  }
}

function chapterQueueOf(book: number, chapter: number): PassageQueue {
  return { kind: 'chapter', passages: [{ book, chapter }], index: 0 };
}

function sameProgress(a: LoadProgress | null, b: LoadProgress | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  // Progress arrives in small steps; whole-percent changes are enough for a bar.
  const pct = (p: LoadProgress) => (p.total ? Math.floor((p.loaded / p.total) * 100) : p.loaded);
  return a.phase === b.phase && pct(a) === pct(b);
}


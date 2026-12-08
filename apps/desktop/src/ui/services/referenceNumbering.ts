/**
 * App-wide verse numbering for the desktop renderer (task 0244, round 2).
 *
 * One numbering for every pane: Synodal when the UI language is Russian and the
 * user has not chosen KJV, KJV otherwise. Storage, links and ids stay KJV; this
 * module is the seam that converts what the reader TYPES (Synodal) into KJV ids
 * and nothing else. Label-side code uses `displayRangesForIds` with the value of
 * `getReferenceNumbering()`.
 */
import { useSyncExternalStore } from 'react';
import {
  effectiveNumbering,
  fromDisplayRanges,
  verseCount,
  type DisplayVersification,
  type ReferenceRange,
} from '@bible/core/browser';
import { i18nService } from './I18nService';
import { isDetachedWindow } from '../utils/isDetachedWindow';
import type { ParsedReference } from './verseReferenceParser';

/**
 * The preference store registers itself here when it loads. This module never
 * imports the store: it is pulled in by many modules (and tests that mock the
 * store), and loading the real store as a side effect of that broke them.
 * Until the store registers, the preference is 'auto'.
 */
interface PreferenceSource {
  getState: () => { referenceNumbering?: string };
  subscribe: (listener: (state: { referenceNumbering?: string }) => void) => () => void;
}
let prefSource: PreferenceSource | null = null;
export function registerReferenceNumberingSource(source: PreferenceSource): void {
  prefSource = source;
}

let testOverride: DisplayVersification | null = null;

/** Force a numbering in tests (`null` goes back to the real locale + preference). */
export function setReferenceNumberingForTests(v: DisplayVersification | null): void {
  testOverride = v;
}

/** The numbering in force right now. */
export function getReferenceNumbering(): DisplayVersification {
  if (testOverride) return testOverride;
  return effectiveNumbering(
    i18nService.currentLocale,
    prefSource?.getState().referenceNumbering, // allow-getstate: plain accessor, read at call time outside render
  );
}

/** Calls `cb` whenever the effective numbering actually changes. Returns an unsubscribe function. */
export function onReferenceNumberingChange(cb: (v: DisplayVersification) => void): () => void {
  let last = getReferenceNumbering();
  const check = () => {
    const next = getReferenceNumbering();
    if (next !== last) {
      last = next;
      cb(next);
    }
  };
  const disposable = i18nService.onDidChangeLocale?.(check);
  const unsubStore = prefSource?.subscribe(check);
  return () => {
    unsubStore?.();
    disposable?.dispose?.();
  };
}

/** React hook: the numbering, re-rendering when it changes. */
const subscribeToNumbering = (onChange: () => void): (() => void) => onReferenceNumberingChange(onChange);
export function useReferenceNumbering(): DisplayVersification {
  return useSyncExternalStore(
    subscribeToNumbering,
    getReferenceNumbering,
    getReferenceNumbering,
  );
}

/** Typed (display-numbered) engine ranges -> KJV ranges, using the current numbering unless given. */
export function kjvRanges(ranges: readonly ReferenceRange[], v: DisplayVersification = getReferenceNumbering()): ReferenceRange[] {
  return fromDisplayRanges(ranges, v);
}

/** Desktop's legacy parsed reference -> engine range (same shapes the legacy resolver reads). */
function toEngineRange(ref: ParsedReference): ReferenceRange | null {
  if (ref.isWholeBook) return { book: ref.book, chapter: 1, wholeBook: true };
  if (ref.startChapter === undefined) return null;
  const r: ReferenceRange = { book: ref.book, chapter: ref.startChapter };
  if (ref.isWholeChapter) {
    // Legacy shape: "John 3-5" arrives as chapter 3 + endVerse 5 and means verses 1-5 of chapter 3.
    if (ref.endVerse !== undefined && ref.endChapter === undefined) {
      r.verse = 1;
      r.endVerse = ref.endVerse;
      return r;
    }
    // "John 3": no end.
    if (ref.endChapter !== undefined && ref.endChapter !== ref.startChapter) r.endChapter = ref.endChapter;
    return r;
  }
  if (ref.startVerse === undefined) return null;
  r.verse = ref.startVerse;
  if (ref.endChapter !== undefined && ref.endChapter !== ref.startChapter) r.endChapter = ref.endChapter;
  if (ref.endVerse !== undefined && (ref.endChapter !== undefined && ref.endChapter !== ref.startChapter ? true : ref.endVerse !== ref.startVerse)) {
    r.endVerse = ref.endVerse;
  }
  return r;
}

/**
 * KJV ranges a legacy parsed reference names in the current numbering. Empty
 * when it names nothing navigable (Synodal-only verses such as Ps 151).
 */
export function kjvRangesForParsed(ref: ParsedReference, v: DisplayVersification = getReferenceNumbering()): ReferenceRange[] {
  const r = toEngineRange(ref);
  return r ? fromDisplayRanges([r], v) : [];
}

const id = (b: number, c: number, vs: number) => b * 1_000_000 + c * 1_000 + vs;

/**
 * Where typing this reference should navigate, as KJV ids: the first run only.
 * `endId` is omitted for a single verse. A chapter-shaped run gives verse 1 of
 * its first chapter and `endId` = the last verse of its last chapter; a single
 * whole chapter has no `endId`, matching how "John 3" navigates today.
 * Null when the reference names nothing navigable.
 */
export function kjvSpanForNavigation(ref: ParsedReference, v: DisplayVersification = getReferenceNumbering()): { startId: number; endId?: number } | null {
  const [run] = kjvRangesForParsed(ref, v);
  if (!run) return null;
  if (run.wholeBook) return { startId: id(run.book, 1, 1), endId: id(run.book, 999, 999) };
  const startId = id(run.book, run.chapter, run.verse ?? 1);
  if (run.verse === undefined) {
    return run.endChapter !== undefined && run.endChapter !== run.chapter
      ? { startId, endId: id(run.book, run.endChapter, verseCount(run.book, run.endChapter)) }
      : { startId };
  }
  if (run.endVerse === undefined) return { startId };
  return { startId, endId: id(run.book, run.endChapter ?? run.chapter, run.endVerse) };
}

// --- main-process sync -------------------------------------------------------
// Main builds labels and indexes note prose too, so it needs the preference.
// The UI locale already reaches main through `i18n:setLocale`. Only the main
// window reports it, and only once the session has loaded (a pop-out or the
// store's initial value would otherwise reset main to 'auto').
type ElectronI18nBridge = { setReferenceNumbering?: (pref: string) => Promise<void> | void };
function pushPrefToMain(pref: string): void {
  try {
    const bridge = (globalThis as { window?: { electron?: { i18n?: ElectronI18nBridge } } }).window?.electron?.i18n;
    void bridge?.setReferenceNumbering?.(pref);
  } catch {
    /* main not available (tests, web preview) */
  }
}

let mainSyncStarted = false;
/** Main window, after the session's preferences are loaded: report the preference now and on every change. */
export function startMainReferenceNumberingSync(): void {
  if (mainSyncStarted || isDetachedWindow()) return;
  mainSyncStarted = true;
  let lastPushed = prefSource?.getState().referenceNumbering ?? 'auto';
  pushPrefToMain(lastPushed);
  prefSource?.subscribe((state) => {
    if (state.referenceNumbering !== lastPushed) {
      lastPushed = state.referenceNumbering ?? 'auto';
      pushPrefToMain(lastPushed);
    }
  });
}

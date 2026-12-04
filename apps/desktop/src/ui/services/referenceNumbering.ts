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
import { usePreferencesStore } from '../stores/usePreferencesStore';
import type { ParsedReference } from './verseReferenceParser';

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
    usePreferencesStore.getState().referenceNumbering, // allow-getstate: plain accessor, read at call time outside render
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
  const disposable = i18nService.onDidChangeLocale(check);
  const unsubStore = usePreferencesStore.subscribe(check);
  return () => {
    unsubStore();
    disposable.dispose();
  };
}

/** React hook: the numbering, re-rendering when it changes. */
export function useReferenceNumbering(): DisplayVersification {
  return useSyncExternalStore(
    (onChange) => onReferenceNumberingChange(onChange),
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
    // "John 3-5": endChapter set; "John 3": none.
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
// The UI locale already reaches main through `i18n:setLocale`.
type ElectronI18nBridge = { setReferenceNumbering?: (pref: string) => Promise<void> | void };
function pushPrefToMain(pref: string): void {
  try {
    const bridge = (globalThis as { window?: { electron?: { i18n?: ElectronI18nBridge } } }).window?.electron?.i18n;
    void bridge?.setReferenceNumbering?.(pref);
  } catch {
    /* main not available (tests, web preview) */
  }
}
pushPrefToMain(usePreferencesStore.getState().referenceNumbering); // allow-getstate: one-shot startup sync
let lastPushed = usePreferencesStore.getState().referenceNumbering; // allow-getstate: one-shot startup sync
usePreferencesStore.subscribe((state) => {
  if (state.referenceNumbering !== lastPushed) {
    lastPushed = state.referenceNumbering;
    pushPrefToMain(lastPushed);
  }
});

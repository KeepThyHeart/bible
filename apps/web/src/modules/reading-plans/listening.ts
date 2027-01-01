/**
 * Listening to a plan's day: hands the day to the audio player, which lives in the reader, and marks readings as
 * the player gets through them. The player's queue carries the day's tag (`planTag`), also in its saved place, so
 * a day picked up after a reload is still marked.
 */
import { unlockAudio } from '@bible/audio';
import type { Store } from '@bible/audio';
import { backToStudy, isAppActive } from '../../host/appHost';
import { eventBus } from '../../events/eventBus';
import { bibleStore } from '../../stores/bibleStore';
import { isEnabled } from '../../utils/featureFlags';
import { isMobileLayout } from '../../utils/isMobileLayout';
import { audioStore } from '../audio/audioStore';
import { planStore, todayIso } from './planStore';
import { contentOf, isDayDone, isReadingDone, parsePlanTag, planTag, readingFinished, readingStarted, toPassage } from './savedPlan';

export type ListenStatus =
  | { kind: 'idle' }
  | { kind: 'starting' | 'failed' | 'dayFinished'; key: string; day: number }
  /** The translation has no audio at all. */
  | { kind: 'noAudio'; key: string; day: number; translation: string }
  /** The day ran to its end, but the translation has no audio for these of its readings. */
  | { kind: 'missing'; key: string; day: number; translation: string; readings: number[] };

const BOOT_WAIT_MS = 20_000;
const SOURCE_WAIT_MS = 15_000;

/** What the reader's strip shows. In memory: after a reload Home and the plan page say where to go on. */
class ListenSession {
  status: ListenStatus = { kind: 'idle' };
  private readonly listeners = new Set<() => void>();
  set(status: ListenStatus): void {
    this.status = status;
    for (const fn of [...this.listeners]) fn();
  }
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
}
export const listenSession = new ListenSession();

/** Whether this site has audio at all; without it a plan is for reading. */
export const canListen = (): boolean => isEnabled('audio');

/** Resolves true once `ready()` holds, or false after `ms`. */
function until(store: Pick<Store, 'subscribe'>, ready: () => boolean, ms: number): Promise<boolean> {
  if (ready()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (ok: boolean): void => { off(); clearTimeout(timer); clearInterval(poll); resolve(ok); };
    const check = (): void => { if (ready()) finish(true); };
    const off = store.subscribe(check);
    const poll = setInterval(check, 250);
    const timer = setTimeout(() => finish(ready()), ms);
  });
}

/** Show the reader at a chapter, leaving whichever app is open. False when the chapter could not be shown. */
async function showInReader(book: number, chapter: number, verse?: number): Promise<boolean> {
  if (!isAppActive('study')) await backToStudy();
  // Opened for the first time, the reader restores its own place before it can be sent elsewhere.
  // (`versesModule` is set by any chapter that loaded, also one this translation does not have, which has no verses.)
  const ready = (): boolean => {
    const tab = bibleStore.getActiveTab();
    return isAppActive('study') && !!tab && !tab.loading && (tab.verses.length > 0 || tab.versesModule !== undefined || !!tab.loadError);
  };
  if (!(await until(bibleStore, ready, BOOT_WAIT_MS))) return false;
  // Just after opening, the reader also answers its own new URL by going back to where it was, which cancels
  // a move made meanwhile: ask again.
  let shown = false;
  for (let i = 0; i < 3 && !shown; i++) {
    await bibleStore.navigateTo(book, chapter, verse);
    const tab = bibleStore.getActiveTab();
    if (tab?.loadError) return false;
    shown = !!tab && !tab.loading && tab.book === book && tab.chapter === chapter;
  }
  eventBus.emit('pane:open', { paneId: 'bible' });
  return shown;
}

/** Open a reading to read it. */
export async function openReading(key: string, day: number, reading: number): Promise<void> {
  const plan = planStore.get(key);
  const r = plan && contentOf(plan)?.day(day)?.[reading];
  if (!r) return;
  const p = toPassage(r);
  await showInReader(p.book, p.chapter, p.verse);
}

let attempt = 0;
/** The readings the player had no audio for in the day it is playing, each with the translation that lacked it. */
interface Missing { tag: string; readings: Record<number, string> }
const MISSING_KEY = 'kth.readingPlans.missing';

/** Kept for the browser tab: the player goes on with its day after a reload, and so must this. */
function missingFor(tag: string): Missing {
  try {
    const d = JSON.parse(sessionStorage.getItem(MISSING_KEY) ?? 'null') as Missing | null;
    if (d?.tag === tag && typeof d.readings === 'object' && d.readings) return d;
  } catch { /* blocked or damaged */ }
  return { tag, readings: {} };
}

function keepMissing(next: Missing): void {
  missing = next;
  try { sessionStorage.setItem(MISSING_KEY, JSON.stringify(next)); } catch { /* it lasts as long as the page */ }
}

let missing: Missing = { tag: '', readings: {} };

/** What `p` gives within `ms`, or null. */
function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Listen to a day from one of its readings on. Call it straight from the tap: phones allow sound only then. */
export async function listenToDay(key: string, day: number, from: number): Promise<void> {
  const plan = planStore.get(key);
  const passages = (plan && contentOf(plan)?.day(day))?.map(toPassage) ?? [];
  const first = passages[from];
  if (!first) return;
  unlockAudio();
  const mine = ++attempt;
  const at = { key, day };
  keepMissing({ tag: planTag(key, day), readings: {} });
  const fail = (): void => { if (mine === attempt) listenSession.set({ kind: 'failed', ...at }); };
  listenSession.set({ kind: 'starting', ...at });
  try {
    if (!(await showInReader(first.book, first.chapter))) return fail();
    if (!(await until(audioStore, () => audioStore.enabled, BOOT_WAIT_MS))) return fail();
    const tab = bibleStore.getActiveTab();
    if (mine !== attempt || !tab) return;
    const translation = tab.moduleAbbr;
    await until(audioStore, () => audioStore.languageFor(translation) !== '', SOURCE_WAIT_MS);
    const sound = await within(audioStore.checkAvailability(translation), SOURCE_WAIT_MS);
    if (mine !== attempt) return;
    if (sound === 'none') { listenSession.set({ kind: 'noAudio', ...at, translation }); return; }
    if (sound !== 'ok') return fail();
    if (isMobileLayout()) audioStore.openPlayer();
    await audioStore.playPassages(tab.id, passages, from, { fixed: true, tag: planTag(key, day), announce: planStore.announce, deviceVoice: true });
    if (mine === attempt && listenSession.status.kind === 'starting') listenSession.set({ kind: 'idle' });
  } catch (err) {
    console.warn('[reading-plans] could not start listening', err);
    fail();
  }
}

/** The player stopped because the translation (just switched to, say) has no audio at all, or could not be asked. */
function sayWhyNothingPlays(at: { key: string; day: number }, translation: string): void {
  const mine = attempt;
  void audioStore.checkAvailability(translation).then((sound) => {
    if (mine !== attempt || audioStore.status !== 'idle') return;
    listenSession.set(sound === 'none' ? { kind: 'noAudio', ...at, translation } : { kind: 'failed', ...at });
  });
}

/** Mark readings as the player starts and finishes them, and say which ones it had no audio for. Returns the undo. */
export function trackListening(): () => void {
  return audioStore.onPassage((e) => {
    const at = parsePlanTag(e.tag);
    const plan = at && planStore.get(at.key);
    if (!plan) return;
    const ref = { day: at.day, reading: e.index };
    const content = contentOf(plan);
    const count = content?.day(at.day)?.length ?? 0;
    if (!content || e.index >= count) return;
    if (missing.tag !== e.tag) missing = missingFor(e.tag ?? '');
    if (e.type === 'started') {
      if (readingStarted(plan, ref) !== plan) planStore.update(at.key, (p) => readingStarted(p, ref));
      if (listenSession.status.kind !== 'idle') listenSession.set({ kind: 'idle' });
      return;
    }
    if (e.type === 'missing') {
      const translation = audioStore.playingModule ?? '';
      if (audioStore.availability(translation) === 'none') return sayWhyNothingPlays(at, translation);
      keepMissing({ tag: missing.tag, readings: { ...missing.readings, [e.index]: translation } });
    } else planStore.update(at.key, (p) => readingFinished(p, ref, todayIso()));
    const now = planStore.get(at.key);
    if (e.index !== count - 1 || !now) return;
    const readings = Object.keys(missing.readings).map(Number).filter((reading) => !isReadingDone(now, { day: at.day, reading }));
    const translation = [...new Set(readings.map((r) => missing.readings[r]))].join(', ');
    if (readings.length) listenSession.set({ kind: 'missing', ...at, translation, readings });
    else if (isDayDone(now, content, at.day)) listenSession.set({ kind: 'dayFinished', ...at });
  });
}

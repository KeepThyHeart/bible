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
import { contentOf, isDayDone, parsePlanTag, planTag, readingFinished, readingStarted, toPassage } from './savedPlan';

export type ListenStatus =
  | { kind: 'idle' }
  | { kind: 'starting' | 'failed' | 'noAudio' | 'dayFinished'; key: string; day: number };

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
  const ready = (): boolean => {
    const tab = bibleStore.getActiveTab();
    return isAppActive('study') && !!tab && !tab.loading && (tab.verses.length > 0 || !!tab.loadError);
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

/** Listen to a day from one of its readings on. Call it straight from the tap: phones allow sound only then. */
export async function listenToDay(key: string, day: number, from: number): Promise<void> {
  const plan = planStore.get(key);
  const passages = (plan && contentOf(plan)?.day(day))?.map(toPassage) ?? [];
  const first = passages[from];
  if (!first) return;
  unlockAudio();
  const mine = ++attempt;
  const at = { key, day };
  const fail = (kind: 'failed' | 'noAudio'): void => { if (mine === attempt) listenSession.set({ kind, ...at }); };
  listenSession.set({ kind: 'starting', ...at });
  try {
    if (!(await showInReader(first.book, first.chapter))) return fail('failed');
    if (!(await until(audioStore, () => audioStore.enabled, BOOT_WAIT_MS))) return fail('failed');
    const tab = bibleStore.getActiveTab();
    if (mine !== attempt || !tab) return;
    await until(audioStore, () => audioStore.availability(tab.moduleAbbr) !== 'unknown', SOURCE_WAIT_MS);
    if (mine !== attempt) return;
    const sound = audioStore.availability(tab.moduleAbbr);
    if (sound !== 'ok') return fail(sound === 'none' ? 'noAudio' : 'failed');
    if (isMobileLayout()) audioStore.openPlayer();
    await audioStore.playPassages(tab.id, passages, from, { fixed: true, tag: planTag(key, day), announce: planStore.announce });
    if (mine === attempt && listenSession.status.kind === 'starting') listenSession.set({ kind: 'idle' });
  } catch (err) {
    console.warn('[reading-plans] could not start listening', err);
    fail('failed');
  }
}

/** Mark readings as the player starts and finishes them. Returns the undo. */
export function trackListening(): () => void {
  return audioStore.onPassage((e) => {
    const at = parsePlanTag(e.tag);
    const plan = at && planStore.get(at.key);
    if (!plan) return;
    const ref = { day: at.day, reading: e.index };
    const content = contentOf(plan);
    if (!content || e.index >= (content.day(at.day)?.length ?? 0)) return;
    if (e.type === 'started') {
      if (readingStarted(plan, ref) !== plan) planStore.update(at.key, (p) => readingStarted(p, ref));
      if (listenSession.status.kind !== 'idle') listenSession.set({ kind: 'idle' });
      return;
    }
    planStore.update(at.key, (p) => readingFinished(p, ref, todayIso()));
    const last = e.index === (content.day(at.day)?.length ?? 0) - 1;
    const now = planStore.get(at.key);
    if (last && now && isDayDone(now, content, at.day)) listenSession.set({ kind: 'dayFinished', ...at });
  });
}

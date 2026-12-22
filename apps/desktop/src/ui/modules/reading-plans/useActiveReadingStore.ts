/**
 * The reading the user opened from a reading plan (task 0196): what the reader shows its "start of
 * reading" and "end of reading" blocks for. Opening a reading from the plan views calls `openPlanReading`,
 * which records it here and navigates the reader to its first verse. `info` is kept in step with the
 * plan service (marking read or unread anywhere, or a plan change, refreshes it).
 */
import { create } from 'zustand';
import { ReadingPlans } from '@bible/core/browser';
import { currentRolloverHour, getReadingPlanService } from './readingPlansAPI';
import { watchReadingDay } from './readingDayWatcher';
import { navigateToVerseInPrimary } from '../../stores/crossStoreBridge';
import { syncPanesWithVerse } from '../../stores/syncPanesWithVerse';
import { usePreferencesStore } from '../../stores/usePreferencesStore';
import { openApp } from '../../apps/appHost';
import { canUseReadingTab, clearReadingTabScope, openInReadingTab, readingTabTitle } from './planReadingTab';

export interface ActiveReadingRef {
  enrollmentId: string;
  day: number;
  index: number;
}

export interface ActiveReadingInfo extends ActiveReadingRef {
  planKey: string;
  planName: string;
  dayCount: number;
  /** Readings in this day (>1: a multi-passage day). */
  readingCount: number;
  reading: ReadingPlans.Reading;
  done: boolean;
  /** The next passage of the same day, else the first of the next day. */
  next: ReadingPlans.PlanReadingRef | null;
}

interface State {
  ref: ActiveReadingRef | null;
  info: ActiveReadingInfo | null;
  /** Record the reading and load its info (no navigation). */
  activate: (ref: ActiveReadingRef) => Promise<void>;
  refresh: () => Promise<void>;
  setDone: (done: boolean) => Promise<void>;
  clear: () => void;
}

let unsubscribe: (() => void) | null = null;
let subscribedService: ReadingPlans.ReadingPlanService | null = null;
let loadToken = 0;
let openedOn = '';
let stopDayWatch: (() => void) | null = null;

export const useActiveReadingStore = create<State>((set, get) => ({
  ref: null,
  info: null,
  activate: async (ref) => {
    set({ ref, info: null });
    const service = getReadingPlanService();
    if (subscribedService !== service) {
      unsubscribe?.();
      subscribedService = service;
      unsubscribe = service.subscribe((e) => { if (e.type === 'changed') void get().refresh(); });
    }
    // A new reading day ends the reading the user opened yesterday.
    openedOn = service.today();
    stopDayWatch ??= watchReadingDay(() => {
      // Focus ticks too: only a changed reading day ends the reading.
      if (getReadingPlanService().today() === openedOn) return;
      loadToken++;
      set({ ref: null, info: null });
    }, currentRolloverHour);
    await get().refresh();
  },
  refresh: async () => {
    const ref = get().ref;
    if (!ref) return;
    const token = ++loadToken;
    try {
      const service = getReadingPlanService();
      const detail = await service.detail(ref.enrollmentId);
      const progress = await service.dayProgress(ref.enrollmentId, ref.day);
      const reading = detail.plan.days[ref.day - 1]?.readings[ref.index];
      if (token !== loadToken || get().ref !== ref) return;
      if (!reading) { set({ info: null }); return; }
      set({
        info: {
          ...ref,
          planKey: detail.enrollment.planKey,
          planName: detail.enrollment.planName,
          dayCount: detail.plan.days.length,
          readingCount: detail.plan.days[ref.day - 1].readings.length,
          reading,
          done: progress.includes(ref.index),
          next: ReadingPlans.nextReadingAfter(detail.plan, ref.day, ref.index),
        },
      });
    } catch {
      // The enrollment is gone (removed) or unreadable: forget the reading.
      if (token === loadToken) set({ ref: null, info: null });
    }
  },
  setDone: async (done) => {
    const ref = get().ref;
    if (!ref) return;
    await getReadingPlanService().setReadingDone(ref.enrollmentId, ref.day, ref.index, done, 'reader');
    await get().refresh();
  },
  clear: () => { loadToken++; clearReadingTabScope(); set({ ref: null, info: null }); },
}));

/** A reading the reader draws banners for, with the plan facts they need. */
export interface ReaderReading extends ActiveReadingRef {
  planKey: string;
  planName: string;
  reading: ReadingPlans.Reading;
  done: boolean;
  /** One of today's readings (else one of a day near it, or one opened from a plan). */
  today: boolean;
  /** A reading of the day before today's. */
  previousDay: boolean;
  /** For a reading of another day: today's first unread reading, or null when today's are done. */
  todayDue: ReadingPlans.PlanReadingRef | null;
  /** Where "continue" goes; null when nothing is left to read in its day (or, before today's, in today's set). */
  next: ReadingPlans.PlanReadingRef | null;
  /** The plan day to go on with after its own (for "Read ahead"), or null at the plan's end. */
  nextDay: number | null;
}

const planSets = new WeakMap<readonly ReadingPlans.TodayView[], ReaderReading[]>();

/**
 * Today's readings of every active plan and those of the days near today (`TodayView.nearby`), ticked and unticked.
 * Computed once per `todays` array (the plan store replaces the array on each refresh).
 */
function planSetFor(todays: readonly ReadingPlans.TodayView[]): ReaderReading[] {
  let set = planSets.get(todays);
  if (!set) {
    set = todays.flatMap((view) => {
      const todaysOwn = ReadingPlans.todaysReadings(view);
      const near = (view.nearby ?? []).flatMap((d) => d.readings.map((r) => ({ day: d.day, index: r.index, reading: r.reading, done: r.done })));
      const unread = [...todaysOwn, ...near].filter((r) => !r.done);
      const todayDue = ReadingPlans.dueReadings(view)[0] ?? null;
      const nextDayAfter = (day: number) => {
        const days = unread.map((r) => r.day).filter((d) => d > day);
        if (days.length > 0) return Math.min(...days);
        return day < view.dayCount ? day + 1 : null;
      };
      const nextNear = (day: number, index: number): ReadingPlans.PlanReadingRef | null => {
        const own = near.filter((r) => r.day === day && !r.done && r.index !== index);
        const next = own.find((r) => r.index > index) ?? own[0]
          ?? (view.day !== null && day < view.day ? todaysOwn.find((r) => !r.done) : undefined);
        return next ? { day: next.day, index: next.index, reading: next.reading } : null;
      };
      const plan = { enrollmentId: view.enrollmentId, planKey: view.planKey, planName: view.planName };
      return [
        ...todaysOwn.map((r) => ({ ...plan, ...r, today: true, previousDay: false, todayDue: null, next: ReadingPlans.nextDueReading(view, r.day, r.index), nextDay: nextDayAfter(r.day) })),
        ...near.map((r) => ({ ...plan, ...r, today: false, previousDay: view.day !== null && r.day < view.day, todayDue, next: nextNear(r.day, r.index), nextDay: nextDayAfter(r.day) })),
      ];
    });
    planSets.set(todays, set);
  }
  return set;
}

/** The opened reading when no active plan has it at hand (reading far ahead or back). */
export function readerReadingOf(info: ActiveReadingInfo): ReaderReading {
  return {
    enrollmentId: info.enrollmentId, planKey: info.planKey, planName: info.planName, day: info.day, index: info.index,
    reading: info.reading, done: info.done, today: false, previousDay: false, todayDue: null,
    // It stops at its own day's last reading: never chain into the next day.
    next: info.next && info.next.day === info.day ? info.next : null, nextDay: info.day < info.dayCount ? info.day + 1 : null,
  };
}

export const isSameReading = (a: ActiveReadingRef, b: ActiveReadingRef): boolean =>
  a.enrollmentId === b.enrollmentId && a.day === b.day && a.index === b.index;

/** True when the reading shares at least one verse with the chapter. */
function overlapsChapter(r: ReadingPlans.Reading, book: number, chapter: number): boolean {
  return r.start <= ReadingPlans.vid(book, chapter, 999) && r.end >= ReadingPlans.vid(book, chapter, 0);
}

let lastLookup: { todays: unknown; info: unknown; book: number; chapter: number; out: ReaderReading[] } | null = null;

/**
 * The readings to draw banners for in a chapter, the opened one first. A reading of a day near today's stands aside
 * where the same plan has one of today's (or the opened one) in the chapter, so a chapter split over several days
 * does not fill with banners. The last answer is kept, as the per-verse slot asks for every verse of a chapter.
 */
export function readingsInChapter(
  todays: readonly ReadingPlans.TodayView[], info: ActiveReadingInfo | null, book: number, chapter: number,
): ReaderReading[] {
  if (lastLookup && lastLookup.todays === todays && lastLookup.info === info && lastLookup.book === book && lastLookup.chapter === chapter) {
    return lastLookup.out;
  }
  const set = planSetFor(todays);
  const all = info && !set.some((r) => isSameReading(r, info)) ? [...set, readerReadingOf(info)] : set;
  const here = all.filter((r) => overlapsChapter(r.reading, book, chapter));
  const opened = (r: ReaderReading) => !!info && isSameReading(r, info);
  const main = here.filter((r) => r.today || opened(r));
  const rest = here.filter((r) => !main.includes(r) && !main.some((m) => m.enrollmentId === r.enrollmentId));
  const out = [...main.filter(opened), ...main.filter((r) => !opened(r)), ...rest];
  lastLookup = { todays, info, book, chapter, out };
  return out;
}

/** Tick (or untick) a reading from the reader. The reading becomes the active one first, so its end block stays for undo. */
export async function markReadingFromReader(ref: ActiveReadingRef, done: boolean): Promise<void> {
  const store = useActiveReadingStore.getState(); // allow-getstate: event handler
  const cur = store.ref;
  if (!cur || cur.enrollmentId !== ref.enrollmentId || cur.day !== ref.day || cur.index !== ref.index) {
    await store.activate(ref);
  }
  await useActiveReadingStore.getState().setDone(done); // allow-getstate: event handler
}

function openInCurrentTab(start: number): void {
  navigateToVerseInPrimary(start);
  syncPanesWithVerse(start);
  void openApp('study');
}

/**
 * Open a plan reading at its first verse and remember it for the reader's blocks. Where it opens follows the
 * `readingPlanOpenIn` pref: a reusable reading tab ('tab', default) or the current Bible tab ('current', the
 * old behaviour, also the fallback when no tab can be made).
 */
export function openPlanReading(target: { enrollmentId: string; day: number; index: number; reading: ReadingPlans.Reading }): void {
  void useActiveReadingStore.getState().activate({ enrollmentId: target.enrollmentId, day: target.day, index: target.index }); // allow-getstate: event handler
  const start = target.reading.start;
  if (usePreferencesStore.getState().readingPlanOpenIn === 'tab' && canUseReadingTab()) { // allow-getstate: event handler
    void openInReadingTab(target, readingTabTitle(target.reading)).then((ok) => { if (!ok) openInCurrentTab(start); });
    return;
  }
  openInCurrentTab(start);
}

/** Tests only. */
export function resetActiveReadingForTests(): void {
  unsubscribe?.();
  unsubscribe = null;
  subscribedService = null;
  stopDayWatch?.();
  stopDayWatch = null;
  loadToken++;
  lastLookup = null;
  useActiveReadingStore.setState({ ref: null, info: null });
}

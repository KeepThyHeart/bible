/**
 * "Listen to today's reading" on desktop: starts the shared audio store on a plan day and, afterwards, works out what
 * to ask ("Mark today's reading as done?"). The pending record lives on this device only (localStorage, never synced).
 * Nothing is ticked here; the question's Confirm does that.
 */
import { ReadingPlans } from '@bible/core/browser';
import {
  PendingListenStore, PlanListenController, worthAsking,
  type AudioStore, type PendingListen,
} from '@bible/audio';
import { audioStore } from '../audio/audioState';
import { desktopReaderPort } from '../audio/desktopPorts';

export interface ListenDeps {
  controller: Pick<PlanListenController, 'start'>;
  /** The Bible tab the audio plays in, or null when none is open. */
  tabId: () => string | null;
}

let pendingStore: PendingListenStore | null = null;
let controller: PlanListenController | null = null;

/** The device-local pending record store (a no-op store when localStorage is blocked). */
export function getPendingListenStore(): PendingListenStore {
  if (!pendingStore) {
    let storage: Storage | null = null;
    try { storage = window.localStorage; } catch { storage = null; }
    pendingStore = new PendingListenStore(storage ?? { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  }
  return pendingStore;
}

export function defaultListenDeps(store: AudioStore = audioStore): ListenDeps {
  controller ??= new PlanListenController(store, getPendingListenStore());
  return { controller, tabId: () => desktopReaderPort.activeTab()?.id ?? null };
}

export type StartResult = 'started' | 'nothing' | 'noTab';

export async function startListening(
  view: ReadingPlans.TodayView,
  formatReading: (r: ReadingPlans.Reading) => string,
  deps: ListenDeps = defaultListenDeps(),
): Promise<StartResult> {
  if (ReadingPlans.listenItemsFor(view).length === 0) return 'nothing';
  const tabId = deps.tabId();
  if (!tabId) return 'noTab';
  return (await deps.controller.start({ tabId, view, formatReading })) ? 'started' : 'nothing';
}

export interface Confirmation {
  record: PendingListen;
  /** Only readings still unticked, in the record's order. */
  items: Array<{ reading: number; label: string; heard: boolean }>;
}

/**
 * The question to show for the pending record, or null. A record that is not worth asking about stays; a record whose
 * plan or day is gone, or whose readings are all ticked already, is dropped. Readings already ticked are left out.
 */
export async function loadConfirmation(
  service: ReadingPlans.ReadingPlanService,
  store: PendingListenStore,
): Promise<Confirmation | null> {
  const record = store.load();
  if (!worthAsking(record)) return null;
  try {
    const enrollment = (await service.enrollments()).find((e) => e.id === record.enrollmentId);
    if (!enrollment) { store.clear(); return null; }
    const plan = await service.planFor(enrollment);
    const dayReadings = plan.days[record.day - 1]?.readings;
    if (!dayReadings) { store.clear(); return null; }
    const ticked = new Set((await service.completions(record.enrollmentId)).filter((c) => c.day === record.day).map((c) => c.reading));
    const items = record.readings.filter((r) => r.reading < dayReadings.length && !ticked.has(r.reading));
    if (items.length === 0) { store.clear(); return null; }
    return { record, items: items.map((r) => ({ reading: r.reading, label: r.label, heard: r.heard })) };
  } catch {
    return null; // the plans could not be read just now: keep the record for the next look
  }
}

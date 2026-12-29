/**
 * "Listen to today's reading" on the web: the audio session, and the question asked afterwards.
 * Nothing is ever ticked here without the user's confirmation. What was heard sits in `localStorage` on this device
 * (never synced) until the user answers; `prepareConfirmation` re-checks it against the plan before it is shown.
 */
import { PlanListenController, PendingListenStore, worthAsking } from '@bible/audio';
import type { PendingListen } from '@bible/audio';
import type { ReadingPlans } from '@bible/core/browser';
import { audioStore } from '../audio/audioStore';

export interface ConfirmItem { reading: number; label: string; heard: boolean }
export interface ConfirmModel { enrollmentId: string; planName: string; day: number; items: ConfirmItem[] }

let store: PendingListenStore | null = null;
let controller: PlanListenController | null = null;

export function pendingStore(): PendingListenStore {
  store ??= new PendingListenStore(window.localStorage);
  return store;
}

export function listenController(): PlanListenController {
  controller ??= new PlanListenController(audioStore, pendingStore());
  return controller;
}

/** Tests only. */
export function resetListenForTests(): void {
  controller?.dispose();
  controller = null;
  store = null;
}

/** True while this device is still playing a listening session (the question waits for its end or a stop). */
export function sessionPlaying(): boolean {
  const s = audioStore.listSession;
  return !!s && !s.ended && audioStore.status !== 'idle';
}

/**
 * What to ask, or null when there is nothing to ask: no record, nothing heard, still playing, or the plan or day is
 * gone. Readings ticked since (here or on another device) are dropped; the record is cleared when nothing is left.
 */
export async function prepareConfirmation(service: ReadingPlans.ReadingPlanService, pending = pendingStore()): Promise<ConfirmModel | null> {
  const p: PendingListen | null = pending.load();
  if (!worthAsking(p) || sessionPlaying()) return null;
  try {
    const detail = await service.detail(p.enrollmentId);
    const day = detail.plan.days[p.day - 1];
    if (!day) { pending.clear(); return null; }
    const ticked = new Set(await service.dayProgress(p.enrollmentId, p.day));
    const items = p.readings.filter((r) => r.reading < day.readings.length && !ticked.has(r.reading))
      .map((r) => ({ reading: r.reading, label: r.label, heard: r.heard }));
    if (items.length === 0) { pending.clear(); return null; }
    return { enrollmentId: p.enrollmentId, planName: p.planName || detail.enrollment.planName, day: p.day, items };
  } catch {
    // The plan no longer exists (removed here or elsewhere): nothing to ask.
    pending.clear();
    return null;
  }
}

/** Tick what the user confirmed, then forget the record. On failure the record stays and the error is thrown. */
export async function confirmListen(
  service: ReadingPlans.ReadingPlanService, model: ConfirmModel, readings: number[], pending = pendingStore(),
): Promise<void> {
  await service.setReadingsDone(model.enrollmentId, model.day, readings, 'audio');
  pending.clear();
}

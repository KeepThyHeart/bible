import { Explore } from '@bible/core/browser';

/** A day as the pages need it (`Waiting` holds these). */
export function dayRefOf(ctl: Explore.ExploreController, day: number): Explore.DayRef {
  return { day, atMs: Explore.dayStartMs(day, ctl.tz) };
}

/** The Waiting value for a stage that could not be opened (null: nothing to say about time). */
export function stageErrorWaiting(ctl: Explore.ExploreController, badge: string, level: number, e: Explore.StageNotOpenError): Explore.Waiting | null {
  const stages = (ctl.badgeModel(badge)?.stages ?? []).filter((s) => s.level === level);
  const passed = stages.filter((s) => s.state === 'passed').length;
  if (e.state === 'waiting' && e.reason === 'weak' && e.opensDay !== undefined) {
    const open = stages.find((s) => s.state === 'open');
    const tr = open ? ctl.progress.tries.get(Explore.stageKey(badge, level, open.stage)) : undefined;
    return { kind: 'stageNotPassed', level, stage: open?.stage ?? 1, weak: tr?.weak ?? [], opens: dayRefOf(ctl, e.opensDay) };
  }
  if (e.state === 'waiting' && e.opensDay !== undefined) {
    const next = stages.find((s) => s.state === 'waiting');
    return { kind: 'stageNext', level, stage: next?.stage ?? passed + 1, passed, opens: dayRefOf(ctl, e.opensDay) };
  }
  if (e.state === 'locked' && e.reason) {
    const lk = stages.find((s) => s.state === 'locked');
    return { kind: 'stageLocked', level, stage: lk?.stage ?? passed + 1, reason: e.reason as 'sections' | 'reviews' | 'previous' | 'level' };
  }
  return null;
}

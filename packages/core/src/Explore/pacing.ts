/**
 * Pacing (design section 5): days, the daily limit on new sections, section reviews and badge stages.
 * Pure functions of the progress, a clock and a time-zone function; nothing is stored.
 *
 * A day is a calendar day in the device's time zone as it is when reading, starting at 04:00.
 * A row dated more than one day in the future never holds anything back: it is ignored for the daily
 * limit and its wait counts as over. `testing` skips every wait and the daily limit, not what a stage covers.
 */
import { earnedNow, levelReadinessWithReviews, ms, sectionStatus } from './rules';
import { sectionKey, stageKey } from './types';
import type { BadgeDef, ExploreProgress, LevelDef, StageDef } from './types';

export * from './scores';
export * from './stages';

export type Clock = number | string | Date;
/** Minutes east of UTC for an instant (so summer time is part of it). */
export type TzOffset = (utcMs: number) => number;

export const deviceTz: TzOffset = (utcMs) => -new Date(utcMs).getTimezoneOffset();
export const toMs = (c: Clock): number => (typeof c === 'number' ? c : c instanceof Date ? c.getTime() : Date.parse(c));

const DAY = 86_400_000;
const DAY_START = 4 * 3_600_000;
export const DAILY_NEW_SECTIONS = 2;
/** Days after the finish day on which section reviews 1, 2 and 3 are due. */
export const REVIEW_BASE_DAYS = [1, 3, 7] as const;
/** Least days after the review before. */
export const REVIEW_MIN_GAP = [0, 1, 2] as const;

/** The day number (days since 1970-01-01, local, days starting 04:00). 03:59 is still the day before. */
export function dayIndex(at: Clock, tz: TzOffset = deviceTz): number {
  const t = toMs(at);
  return Math.floor((t + tz(t) * 60_000 - DAY_START) / DAY);
}

/** The instant (UTC ms) a day starts: 04:00 local. */
export function dayStartMs(day: number, tz: TzOffset = deviceTz): number {
  const wall = day * DAY + DAY_START;
  const guess = wall - tz(wall) * 60_000;
  return wall - tz(guess) * 60_000;
}

/** More than one day after now: such a row holds nothing back. */
export const isFarFuture = (rowMs: number, nowMs: number) => rowMs - nowMs > DAY;

// ---------- daily limit ----------

/** Sections finished on `today` over all badges (rows in the far future are not counted). */
export function sectionsFinishedToday(progress: ExploreProgress, now: Clock, tz: TzOffset = deviceTz): number {
  const n = toMs(now);
  const today = dayIndex(n, tz);
  let c = 0;
  for (const row of progress.sections.values()) {
    const t = ms(row.at);
    if (isFarFuture(t, n)) continue;
    if (dayIndex(t, tz) === today) c++;
  }
  return c;
}

export interface StepOpen {
  /** False only for the section check of a section that would be a third one today. */
  open: boolean;
  finishedToday: number;
  /** The day (see `dayStartMs`) the held check opens. */
  opensDay?: number;
}

/**
 * Is the section check open? Two new sections may be finished a day; the check of a third is held until
 * the next day. Everything else is always open (so ask this for the check step only). A section already
 * done is never held. `section` (`badge/section` key as in `sectionKey`) is optional and used for that.
 */
export function checkStepOpen(progress: ExploreProgress, now: Clock, testing = false, tz: TzOffset = deviceTz, section?: { badge: string; section: string }): StepOpen {
  const finishedToday = sectionsFinishedToday(progress, now, tz);
  if (testing || finishedToday < DAILY_NEW_SECTIONS) return { open: true, finishedToday };
  if (section && progress.sections.has(sectionKey(section.badge, section.section))) return { open: true, finishedToday };
  return { open: false, finishedToday, opensDay: dayIndex(now, tz) + 1 };
}

// ---------- section reviews ----------

export type ReviewState = 'done' | 'due' | 'waiting' | 'future';
export interface ReviewDue {
  n: 1 | 2 | 3;
  /** The day it is due (earliest day it can be taken). */
  dueDay: number;
  /**
   * done: a review row exists. due: can be taken now. waiting: the earlier review is done and the wait is
   * not over (due on `dueDay`). future: the earlier review is not done yet.
   */
  state: ReviewState;
}
export interface SectionReviews { section: string; finishDay: number; reviews: ReviewDue[] }
export interface ReviewsOverview {
  sections: SectionReviews[];
  /** The soonest day a waiting review becomes due. */
  nextReviewDay?: number;
  /** Reviews that can be taken now. */
  dueCount: number;
}

/**
 * Reviews of every finished section that has steps: due 1, 3 and 7 days after the finish day, and at least
 * 1 and 2 days after the review before when that one was late. A section finished in the short version
 * (a `sections` row, no step rows) is reviewed from the row's date.
 */
export function sectionReviewsDue(def: BadgeDef, progress: ExploreProgress, now: Clock, testing = false, tz: TzOffset = deviceTz): ReviewsOverview {
  const n = toMs(now);
  const today = dayIndex(n, tz);
  const sections: SectionReviews[] = [];
  let next: number | undefined;
  let dueCount = 0;
  for (const sec of def.sections) {
    if (!sec.steps?.length) continue;
    const st = sectionStatus(def.key, sec, progress);
    if (st.state !== 'done' || !st.doneAt) continue;
    const doneMs = ms(st.doneAt);
    const finishDay = isFarFuture(doneMs, n) ? today - REVIEW_BASE_DAYS[2] : dayIndex(doneMs, tz);
    const reviews: ReviewDue[] = [];
    let prevDoneDay: number | undefined;
    let prevDone = true;
    for (let i = 0; i < 3; i++) {
      const k = (i + 1) as 1 | 2 | 3;
      const row = progress.reviews.get(`${def.key}/${sec.key}/${k}`);
      let due = finishDay + REVIEW_BASE_DAYS[i]!;
      if (prevDoneDay !== undefined) due = Math.max(due, prevDoneDay + REVIEW_MIN_GAP[i]!);
      let state: ReviewState;
      if (row) state = 'done';
      else if (!prevDone) state = 'future';
      else state = testing || due <= today ? 'due' : 'waiting';
      if (state === 'due') dueCount++;
      if (state === 'waiting') next = next === undefined ? due : Math.min(next, due);
      reviews.push({ n: k, dueDay: due, state });
      if (row) {
        const t = ms(row.at);
        prevDoneDay = isFarFuture(t, n) ? undefined : dayIndex(t, tz);
        prevDone = true;
      } else {
        prevDone = false;
        prevDoneDay = undefined;
      }
    }
    sections.push({ section: sec.key, finishDay, reviews });
  }
  return { sections, ...(next !== undefined ? { nextReviewDay: next } : {}), dueCount };
}

// ---------- badge stages ----------

export type StageState = 'passed' | 'locked' | 'waiting' | 'open';
export interface StageStatus {
  def: StageDef;
  stage: number;
  state: StageState;
  /** locked: why. sections = required or chosen sections not done; reviews = not enough section reviews; previous = the stage before is not passed; level = an earlier level is not earned. */
  reason?: 'sections' | 'reviews' | 'previous' | 'level';
  /** waiting: the day it opens (gapDays after the previous stage was passed). */
  opensDay?: number;
  /** open with an unpassed try: the day the weak parts come back (the day after the try), when still ahead. */
  weakOpensDay?: number;
}

/** The stages of a level (the badge review stages for level 1, the star review for the rest), in order. */
export function stageStatus(
  def: BadgeDef, level: LevelDef, progress: ExploreProgress, now: Clock, testing = false, tz: TzOffset = deviceTz, skipped?: ReadonlySet<string>,
): StageStatus[] {
  const stages = [...(level.stages ?? [])].sort((a, b) => a.stage - b.stage);
  const n = toMs(now);
  const today = dayIndex(n, tz);
  const awarded = earnedNow(def, level.level, progress);
  const out: StageStatus[] = [];
  let prevPassedAt: string | undefined;
  stages.forEach((sd, i) => {
    const row = progress.stages.get(stageKey(def.key, level.level, sd.stage));
    const base = { def: sd, stage: sd.stage };
    if (row || awarded) { out.push({ ...base, state: 'passed' }); prevPassedAt = row?.at; return; }
    if (i > 0 && out[i - 1]!.state !== 'passed') { out.push({ ...base, state: 'locked', reason: 'previous' }); return; }
    const ready = levelReadinessWithReviews(def, level, progress, sd.needsReviews, skipped);
    if (!ready.ready) {
      const plain = levelReadinessWithReviews(def, level, progress, 0, skipped);
      out.push({ ...base, state: 'locked', reason: !plain.inOrder ? 'level' : plain.ready ? 'reviews' : 'sections' });
      return;
    }
    if (i > 0 && !testing && prevPassedAt) {
      const t = ms(prevPassedAt);
      if (!isFarFuture(t, n)) {
        const opens = dayIndex(t, tz) + sd.gapDays;
        if (opens > today) { out.push({ ...base, state: 'waiting', opensDay: opens }); return; }
      }
    }
    const tr = progress.tries.get(stageKey(def.key, level.level, sd.stage));
    const weakOpens = tr && !testing && !isFarFuture(ms(tr.at), n) ? tryOpensDay(tr.at, tz) : undefined;
    out.push({ ...base, state: 'open', ...(weakOpens !== undefined && weakOpens > today ? { weakOpensDay: weakOpens } : {}) });
  });
  return out;
}

/** The day the weak parts of a failed try come back: the day after it. */
export function tryOpensDay(tryAt: Clock, tz: TzOffset = deviceTz): number {
  return dayIndex(tryAt, tz) + 1;
}

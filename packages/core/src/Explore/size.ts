/**
 * The size line of a badge (design sections 7 and 9), worked out from the module: nobody types it in.
 *
 * Minutes of a section = its steps' planned time x 1.1 (questions that return) + three section reviews.
 * The patch needs the required sections plus the average elective choice, and the badge review stages of
 * level 1. Silver adds level 2's electives and star review; gold takes every section and every stage.
 * Reading the passages is not counted. Weeks assume half an hour a day, five to seven days a week:
 * hours / 3.5 rounded up, and never under the shortest possible time (waits between reviews and stages,
 * two new sections a day).
 */
import { REVIEW_BASE_DAYS, DAILY_NEW_SECTIONS } from './pacing';
import type { BadgeDef, LevelDef, SectionDef } from './types';

export const RETURN_FACTOR = 1.1;
export const DEFAULT_STEP_MINUTES = 5;
export const DEFAULT_REVIEW_MINUTES = 8;
/** Minutes per activity of a section without steps (an older module). */
export const FALLBACK_ACTIVITY_MINUTES = 15;
/** Half an hour a day for seven days. */
export const HOURS_PER_WEEK = 3.5;

export interface SizeLine {
  /** Exact hours for the patch (average choice of electives), and the range over all choices. */
  patchHours: number;
  patchRange: { min: number; max: number };
  /** Undefined when the badge has no second level. */
  silverHours?: number;
  goldHours: number;
  /** Weeks for the patch. */
  weeks: number;
  /** The shortest possible time to the patch, in days. */
  minDays: number;
  /** The numbers the UI turns into words ("About 12 hours over 4 weeks"). */
  shown: { hours: number; weeks: number; silverHours?: number; goldHours: number };
}

export interface SizeOpts {
  /** A section review's minutes when the section does not say (default 8). */
  reviewMinutes?: number;
}

/** Minutes of learning and of its three reviews for one section. */
export function sectionMinutes(s: SectionDef, o: SizeOpts = {}): { learn: number; reviews: number } {
  if (s.steps?.length) {
    const per = s.minutes ? s.minutes / s.steps.length : DEFAULT_STEP_MINUTES;
    return { learn: s.steps.length * per * RETURN_FACTOR, reviews: 3 * (s.reviewMinutes ?? o.reviewMinutes ?? DEFAULT_REVIEW_MINUTES) };
  }
  return { learn: s.activities.length * FALLBACK_ACTIVITY_MINUTES * RETURN_FACTOR, reviews: 0 };
}

const total = (s: SectionDef, o: SizeOpts) => { const m = sectionMinutes(s, o); return m.learn + m.reviews; };
const stageMinutes = (l: LevelDef | undefined) => (l?.stages ?? []).reduce((a, s) => a + s.minutes, 0);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Minutes for a level's patch: required + k electives (avg, smallest k, largest k). */
function levelMinutes(def: BadgeDef, k: number, o: SizeOpts) {
  const required = sum(def.sections.filter((s) => s.required).map((s) => total(s, o)));
  const el = def.sections.filter((s) => !s.required).map((s) => total(s, o)).sort((a, b) => a - b);
  const n = Math.min(k, el.length);
  const avg = el.length ? sum(el) / el.length : 0;
  return {
    avg: required + avg * n,
    min: required + sum(el.slice(0, n)),
    max: required + sum(el.slice(el.length - n)),
    sections: def.sections.filter((s) => s.required).length + n,
    all: required + sum(el),
  };
}

export function sizeLine(def: BadgeDef, o: SizeOpts = {}): SizeLine {
  const levels = [...def.levels].sort((a, b) => a.level - b.level);
  const l1 = levels.find((l) => l.level === 1) ?? levels[0];
  const l2 = levels.find((l) => l.level === 2);
  const k1 = l1?.electives ?? 0;
  const patchStages = stageMinutes(l1);
  const p = levelMinutes(def, k1, o);
  const h = (min: number) => min / 60;
  const patchHours = h(p.avg + patchStages);
  const patchRange = { min: h(p.min + patchStages), max: h(p.max + patchStages) };
  const silverHours = l2 ? h(levelMinutes(def, l2.electives, o).avg + patchStages + stageMinutes(l2)) : undefined;
  const goldHours = h(levelMinutes(def, 0, o).all + sum(levels.map(stageMinutes)));
  // Shortest time: sections finished two a day, then every stage waits for its reviews and its gap.
  const lastSectionDay = Math.max(0, Math.ceil(p.sections / DAILY_NEW_SECTIONS) - 1);
  let day = lastSectionDay;
  let prev: number | undefined;
  for (const st of [...(l1?.stages ?? [])].sort((a, b) => a.stage - b.stage)) {
    const reviewDay = st.needsReviews > 0 ? lastSectionDay + REVIEW_BASE_DAYS[Math.min(st.needsReviews, 3) - 1]! : lastSectionDay;
    day = Math.max(reviewDay, prev === undefined ? 0 : prev + st.gapDays);
    prev = day;
  }
  const minDays = day + 1;
  const weeks = Math.max(1, Math.ceil(patchHours / HOURS_PER_WEEK), Math.ceil(minDays / 7));
  return {
    patchHours, patchRange, ...(silverHours !== undefined ? { silverHours } : {}), goldHours, weeks, minDays,
    shown: {
      hours: Math.round(patchHours), weeks,
      ...(silverHours !== undefined ? { silverHours: Math.round(silverHours) } : {}), goldHours: Math.round(goldHours),
    },
  };
}

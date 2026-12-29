/**
 * Explore rules (spec section 5): section states, electives and group minimums, level readiness
 * in order, "next" order, locked sections and the badge page's main button. Pure functions of a
 * definition and the validated progress. Stored awards never depend on the definition: nothing
 * here rewrites or revokes one.
 */
import { earnedThisRound } from './rounds';
import { LEVEL_NUMBERS, activityKey, awardKey, isKnownKind, reviewKey, sectionKey, stepKey } from './types';
import type { AwardRow, BadgeDef, ExploreProgress, LevelDef, LevelNo, SectionDef, StepDef } from './types';
import { sectionPlaces } from './places';

export type SectionState = 'done' | 'inProgress' | 'notStarted';

export interface SectionStatus {
  key: string;
  state: SectionState;
  /** Finished playable activities. */
  finished: number;
  /** Playable activities (known kinds). */
  total: number;
  /** No activity this app version can play (and not already done). */
  unplayable: boolean;
  /** Newest finish time among its activities. */
  lastActivityAt?: string;
  /** When it became done (its section row, else the newest activity or step). */
  doneAt?: string;
  /** A section with steps: how many of the first `n` (1..3) section reviews are done, counted from review 1 in order. */
  reviewsDone?: number;
  /** A short-version `sections` row, the definition now has steps, and none was played: "New steps are ready". */
  newStepsReady?: boolean;
  /** The section is played in steps (its definition has some). */
  stepped?: boolean;
}

/** Options for status and summary: step keys this language or version cannot play, and reviews each done section needs. */
export interface StatusOpts {
  /** Step keys (`step` or `section/step`) the controller found unplayable (fewer than 6 usable questions). They are not required. */
  skipped?: ReadonlySet<string>;
  /** A section counts as done only with this many section reviews (1..3). Applies to sections with steps only. */
  needsReviews?: number;
}

export const ms = (at: string) => Date.parse(at);

/** Keys of the activities this version can play. */
export function playableActivities(section: SectionDef): string[] {
  return [...new Set(section.activities.filter((a) => isKnownKind(a.kind)).map((a) => a.key))];
}

/** The steps that must be finished: all of them except the skipped ones. Empty for a section without steps. */
export function playableSteps(section: SectionDef, skipped?: ReadonlySet<string>): StepDef[] {
  return (section.steps ?? []).filter((s) => !skipped?.has(s.key) && !skipped?.has(`${section.key}/${s.key}`));
}

/** Reviews done in order from review 1 (a gap stops the count). */
export function reviewsDone(badge: string, section: string, progress: ExploreProgress): number {
  let n = 0;
  while (n < 3 && progress.reviews.has(reviewKey(badge, section, n + 1))) n++;
  return n;
}

/** Distinct playable kinds. */
export function playableKinds(section: SectionDef): string[] {
  return [...new Set(section.activities.map((a) => a.kind).filter(isKnownKind))];
}

/**
 * Done: a section row exists (so it stays done when repeated, or when the definition later gains
 * an activity) or every playable activity is finished. In progress: at least one finished.
 */
export function sectionStatus(badge: string, section: SectionDef, progress: ExploreProgress, opts: StatusOpts = {}): SectionStatus {
  if (section.steps && section.steps.length > 0) return steppedStatus(badge, section, progress, opts);
  const kinds = playableActivities(section);
  let finished = 0;
  let last: string | undefined;
  for (const k of kinds) {
    const row = progress.activities.get(activityKey(badge, section.key, k));
    if (!row) continue;
    finished++;
    if (!last || ms(row.at) > ms(last)) last = row.at;
  }
  // Activities of kinds no longer in the definition still show when the section row says done.
  const row = progress.sections.get(sectionKey(badge, section.key));
  const derivedDone = kinds.length > 0 && finished === kinds.length;
  const done = !!row || derivedDone;
  const state: SectionState = done ? 'done' : finished > 0 ? 'inProgress' : 'notStarted';
  return {
    key: section.key, state, finished, total: kinds.length,
    unplayable: kinds.length === 0 && !row,
    ...(last ? { lastActivityAt: last } : {}),
    ...(done ? { doneAt: row?.at ?? last } : {}),
  };
}

/**
 * A section with steps. Done: a section row exists (written when every playable step has a row; a
 * short-version row stays done) or every playable step has a row. In progress: one step row or a
 * `resume` row. `finished` and `total` count steps. The controller drops section rows without a single
 * step row before they get here (`sectionRowsWithoutSteps`).
 */
function steppedStatus(badge: string, section: SectionDef, progress: ExploreProgress, opts: StatusOpts): SectionStatus {
  const steps = playableSteps(section, opts.skipped);
  let finished = 0;
  let last: string | undefined;
  const bump = (at: string) => { if (!last || ms(at) > ms(last)) last = at; };
  for (const st of steps) {
    const row = progress.steps.get(stepKey(badge, section.key, st.key));
    if (!row) continue;
    finished++;
    bump(row.at);
  }
  const anyStepRow = (section.steps ?? []).some((st) => progress.steps.has(stepKey(badge, section.key, st.key)));
  // A step left part-way (one place per step; older rows one per section).
  const resume = sectionPlaces(progress, badge, section.key, (section.steps ?? []).map((st) => st.key))[0]?.row;
  if (resume) bump(resume.at);
  const row = progress.sections.get(sectionKey(badge, section.key));
  const derivedDone = steps.length > 0 && finished === steps.length;
  const done = !!row || derivedDone;
  const reviews = reviewsDone(badge, section.key, progress);
  const need = opts.needsReviews ?? 0;
  const state: SectionState = done && reviews >= need ? 'done' : done || finished > 0 || !!resume ? 'inProgress' : 'notStarted';

  return {
    key: section.key, state, finished, total: steps.length, unplayable: steps.length === 0 && !row, stepped: true, reviewsDone: reviews,
    ...(last ? { lastActivityAt: last } : {}),
    ...(done ? { doneAt: row?.at ?? last } : {}),
    ...(row && !anyStepRow ? { newStepsReady: true } : {}),
  };
}

/**
 * Section rows that are not a stepped completion: the section has steps now, but not one step row of it exists.
 * Only the older activity flow wrote such rows (a section was finished by one question per activity, or by
 * skipping activities the Bible version could not make); `finishStep` always writes the step rows first.
 * Returns plain `badge/section` keys.
 */
export function sectionRowsWithoutSteps(defs: readonly BadgeDef[], progress: ExploreProgress): string[] {
  const out: string[] = [];
  for (const def of defs) {
    for (const s of def.sections) {
      if (!s.steps?.length || !progress.sections.has(sectionKey(def.key, s.key))) continue;
      const prefix = `${sectionKey(def.key, s.key)}/`;
      if (![...progress.steps.keys()].some((k) => k.startsWith(prefix))) out.push(sectionKey(def.key, s.key));
    }
  }
  return out;
}

export interface BadgeSummary {
  sections: Map<string, SectionStatus>;
  /** Electives only (spec: totals count electives only). */
  electivesTotal: number;
  electivesDone: number;
  electivesInProgress: number;
  requiredTotal: number;
  requiredDone: number;
  /** Per group: done / in progress / total electives. */
  groups: Map<string, { done: number; inProgress: number; total: number }>;
}

export function summarize(def: BadgeDef, progress: ExploreProgress, opts: StatusOpts = {}): BadgeSummary {
  const sections = new Map<string, SectionStatus>();
  const groups = new Map<string, { done: number; inProgress: number; total: number }>();
  let electivesTotal = 0, electivesDone = 0, electivesInProgress = 0, requiredTotal = 0, requiredDone = 0;
  for (const s of def.sections) {
    const st = sectionStatus(def.key, s, progress, opts);
    sections.set(s.key, st);
    if (s.required) {
      requiredTotal++;
      if (st.state === 'done') requiredDone++;
      continue;
    }
    electivesTotal++;
    if (st.state === 'done') electivesDone++;
    if (st.state === 'inProgress') electivesInProgress++;
    if (s.group) {
      const g = groups.get(s.group) ?? { done: 0, inProgress: 0, total: 0 };
      g.total++;
      if (st.state === 'done') g.done++;
      if (st.state === 'inProgress') g.inProgress++;
      groups.set(s.group, g);
    }
  }
  return { sections, electivesTotal, electivesDone, electivesInProgress, requiredTotal, requiredDone, groups };
}

// ---------- levels ----------

export const sortedLevels = (def: BadgeDef): LevelDef[] => [...def.levels].sort((a, b) => a.level - b.level);

export function awardOf(def: BadgeDef, level: number, progress: ExploreProgress): AwardRow | undefined {
  return progress.awards.get(awardKey(def.key, level));
}

/** Earned in the present round (an award kept from before a clear shows, but the level is earned anew). */
export function earnedNow(def: BadgeDef, level: number, progress: ExploreProgress): boolean {
  return earnedThisRound(progress, awardKey(def.key, level));
}

/** Levels awarded, from stored awards (whatever the definition says today). */
export function awardedLevels(badge: string, progress: ExploreProgress): LevelNo[] {
  return LEVEL_NUMBERS.filter((l) => progress.awards.has(awardKey(badge, l)));
}

/** The next level to earn: the lowest defined level without an award. Null when all are earned. */
export function nextLevel(def: BadgeDef, progress: ExploreProgress): LevelDef | null {
  return sortedLevels(def).find((l) => !earnedNow(def, l.level, progress)) ?? null;
}

export interface LevelReadiness {
  level: LevelNo;
  awarded: boolean;
  ready: boolean;
  /** Every earlier defined level is awarded. */
  inOrder: boolean;
  requiredMissing: string[];
  electivesDone: number;
  electivesNeeded: number;
  /** Groups still short, with the electives missing. */
  groupsShort: Array<{ group: string; missing: number }>;
}

/**
 * A level is ready when every required section is done, at least `electives` electives are done,
 * and each group minimum is met (electives only), and every earlier level is awarded. A badge with
 * nothing done is never ready, so a review always has something to ask.
 */
export function levelReadiness(def: BadgeDef, level: LevelDef, progress: ExploreProgress, sum: BadgeSummary = summarize(def, progress)): LevelReadiness {
  const requiredMissing = def.sections.filter((s) => s.required && sum.sections.get(s.key)?.state !== 'done').map((s) => s.key);
  const groupsShort: Array<{ group: string; missing: number }> = [];
  for (const g of [...def.groups].sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key))) {
    const min = g.minimum[level.level] ?? 0;
    const have = sum.groups.get(g.key)?.done ?? 0;
    if (have < min) groupsShort.push({ group: g.key, missing: min - have });
  }
  const awarded = earnedNow(def, level.level, progress);
  const inOrder = sortedLevels(def).filter((l) => l.level < level.level).every((l) => earnedNow(def, l.level, progress));
  const anyDone = [...sum.sections.values()].some((s) => s.state === 'done');
  const ready = !awarded && inOrder && anyDone && requiredMissing.length === 0
    && sum.electivesDone >= level.electives && groupsShort.length === 0;
  return { level: level.level, awarded, ready, inOrder, requiredMissing, electivesDone: sum.electivesDone, electivesNeeded: level.electives, groupsShort };
}

/**
 * `levelReadiness` with "done" meaning done and at least `needsReviews` section reviews (sections with
 * steps only; others are unchanged). This is the rule for opening a badge review stage.
 */
export function levelReadinessWithReviews(
  def: BadgeDef, level: LevelDef, progress: ExploreProgress, needsReviews: number, skipped?: ReadonlySet<string>,
): LevelReadiness {
  return levelReadiness(def, level, progress, summarize(def, progress, { needsReviews, skipped }));
}

/** The level whose final review can be taken now, if any. */
export function readyLevel(def: BadgeDef, progress: ExploreProgress): LevelDef | null {
  const next = nextLevel(def, progress);
  return next && levelReadiness(def, next, progress).ready ? next : null;
}

// ---------- locks and "next" ----------

/** Locked: an unmet `locked` after-row and nothing started yet (a started section is never locked out). */
export function isLocked(_def: BadgeDef, section: SectionDef, sum: BadgeSummary): boolean {
  const st = sum.sections.get(section.key);
  if (st && st.state !== 'notStarted') return false;
  return section.after.some((a) => a.locked && sum.sections.get(a.section)?.state !== 'done' && sum.sections.has(a.section));
}

/** Unlocked advice: "Best after {section}" for after-rows not yet done. */
export function bestAfter(section: SectionDef, sum: BadgeSummary): string[] {
  return section.after
    .filter((a) => !a.locked && sum.sections.has(a.section) && sum.sections.get(a.section)!.state !== 'done')
    .map((a) => a.section);
}

const bySort = (a: SectionDef, b: SectionDef) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key);

/**
 * The unfinished, playable, unlocked sections in "next" order: required ones; then groups short of
 * the next level's minimum; then `sortOrder`.
 */
export function nextSections(def: BadgeDef, progress: ExploreProgress, sum: BadgeSummary = summarize(def, progress)): SectionDef[] {
  const lvl = nextLevel(def, progress);
  const short = new Set<string>();
  if (lvl) for (const g of levelReadiness(def, lvl, progress, sum).groupsShort) short.add(g.group);
  const candidates = def.sections.filter((s) => {
    const st = sum.sections.get(s.key)!;
    return st.state !== 'done' && !st.unplayable && !isLocked(def, s, sum);
  });
  const tier = (s: SectionDef) => (s.required ? 0 : s.group && short.has(s.group) ? 1 : 2);
  return candidates.sort((a, b) => tier(a) - tier(b) || bySort(a, b));
}

/** "Next": the first of `nextSections`. */
export function nextSection(def: BadgeDef, progress: ExploreProgress, sum: BadgeSummary = summarize(def, progress)): SectionDef | null {
  return nextSections(def, progress, sum)[0] ?? null;
}

/** The section to continue: in progress, most recently worked on first. */
export function continueSection(def: BadgeDef, sum: BadgeSummary): SectionDef | null {
  const list = def.sections.filter((s) => sum.sections.get(s.key)?.state === 'inProgress');
  list.sort((a, b) => ms(sum.sections.get(b.key)!.lastActivityAt!) - ms(sum.sections.get(a.key)!.lastActivityAt!) || bySort(a, b));
  return list[0] ?? null;
}

// ---------- the badge page's main button ----------

export interface BadgeAction {
  /** What the main button does: Continue, Start final review, Next, or nothing. */
  primary: { type: 'continue' | 'review' | 'next'; section?: string; level?: LevelNo } | null;
  /** Also offered: both a review and the next section when a review is ready and sections remain. */
  secondary: { type: 'review' | 'next'; section?: string; level?: LevelNo } | null;
}

export function badgeAction(def: BadgeDef, progress: ExploreProgress): BadgeAction {
  const sum = summarize(def, progress);
  const cont = continueSection(def, sum);
  const review = readyLevel(def, progress);
  const next = nextSection(def, progress, sum);
  const rv = review ? ({ type: 'review', level: review.level } as const) : null;
  const nx = next ? ({ type: 'next', section: next.key } as const) : null;
  if (cont) return { primary: { type: 'continue', section: cont.key }, secondary: rv };
  if (rv) return { primary: rv, secondary: nx };
  return { primary: nx, secondary: null };
}

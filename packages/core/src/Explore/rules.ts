/**
 * Explore rules (spec section 5): section states, electives and group minimums, level readiness
 * in order, "next" order, locked sections and the badge page's main button. Pure functions of a
 * definition and the validated progress. Stored awards never depend on the definition: nothing
 * here rewrites or revokes one.
 */
import { LEVEL_NUMBERS, activityKey, awardKey, isKnownKind, sectionKey } from './types';
import type { AwardRow, BadgeDef, ExploreProgress, LevelDef, LevelNo, SectionDef } from './types';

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
  /** When it became done (its section row, else the newest activity). */
  doneAt?: string;
}

export const ms = (at: string) => Date.parse(at);

/** Keys of the activities this version can play. */
export function playableActivities(section: SectionDef): string[] {
  return [...new Set(section.activities.filter((a) => isKnownKind(a.kind)).map((a) => a.key))];
}

/** Distinct playable kinds. */
export function playableKinds(section: SectionDef): string[] {
  return [...new Set(section.activities.map((a) => a.kind).filter(isKnownKind))];
}

/**
 * Done: a section row exists (so it stays done when repeated, or when the definition later gains
 * an activity) or every playable activity is finished. In progress: at least one finished.
 */
export function sectionStatus(badge: string, section: SectionDef, progress: ExploreProgress): SectionStatus {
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

export function summarize(def: BadgeDef, progress: ExploreProgress): BadgeSummary {
  const sections = new Map<string, SectionStatus>();
  const groups = new Map<string, { done: number; inProgress: number; total: number }>();
  let electivesTotal = 0, electivesDone = 0, electivesInProgress = 0, requiredTotal = 0, requiredDone = 0;
  for (const s of def.sections) {
    const st = sectionStatus(def.key, s, progress);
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

/** Levels awarded, from stored awards (whatever the definition says today). */
export function awardedLevels(badge: string, progress: ExploreProgress): LevelNo[] {
  return LEVEL_NUMBERS.filter((l) => progress.awards.has(awardKey(badge, l)));
}

/** The next level to earn: the lowest defined level without an award. Null when all are earned. */
export function nextLevel(def: BadgeDef, progress: ExploreProgress): LevelDef | null {
  return sortedLevels(def).find((l) => !awardOf(def, l.level, progress)) ?? null;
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
  const awarded = !!awardOf(def, level.level, progress);
  const inOrder = sortedLevels(def).filter((l) => l.level < level.level).every((l) => !!awardOf(def, l.level, progress));
  const anyDone = [...sum.sections.values()].some((s) => s.state === 'done');
  const ready = !awarded && inOrder && anyDone && requiredMissing.length === 0
    && sum.electivesDone >= level.electives && groupsShort.length === 0;
  return { level: level.level, awarded, ready, inOrder, requiredMissing, electivesDone: sum.electivesDone, electivesNeeded: level.electives, groupsShort };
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
 * "Next": the first unfinished, playable, unlocked section: required ones; then groups short of
 * the next level's minimum; then `sortOrder`.
 */
export function nextSection(def: BadgeDef, progress: ExploreProgress, sum: BadgeSummary = summarize(def, progress)): SectionDef | null {
  const lvl = nextLevel(def, progress);
  const short = new Set<string>();
  if (lvl) for (const g of levelReadiness(def, lvl, progress, sum).groupsShort) short.add(g.group);
  const candidates = def.sections.filter((s) => {
    const st = sum.sections.get(s.key)!;
    return st.state !== 'done' && !st.unplayable && !isLocked(def, s, sum);
  });
  const tier = (s: SectionDef) => (s.required ? 0 : s.group && short.has(s.group) ? 1 : 2);
  return candidates.sort((a, b) => tier(a) - tier(b) || bySort(a, b))[0] ?? null;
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

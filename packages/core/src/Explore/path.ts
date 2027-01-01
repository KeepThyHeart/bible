/**
 * What the badge page needs (design section 7): the list "To earn the patch" and the Continue target.
 * Pure. Exported through `workingOn.ts`.
 *
 * Shape:
 *
 *   BadgePath {
 *     level: 1 | 2 | 3,              // the level the list is for: the next one to earn
 *     items: PathItem[],             // in this order, an item only when it applies
 *     continue: ContinueTarget | null
 *   }
 *   PathItem =
 *     { kind: 'overview',       state, section }                   // the overview section, when the badge has one
 *     { kind: 'sections',       state, done, total }               // "4 of 5 sections" (without the overview)
 *     { kind: 'sectionReviews', state, done, total }               // "Section reviews: 7 of 18"
 *     { kind: 'stages',         state, passed, parts, minutes }    // "Badge review: 3 parts, about 40 min each"
 *   state: 'done' | 'partial' | 'todo'
 *   ContinueTarget =
 *     { type: 'step', section, step, resume: boolean }   // resume: a half-finished step to carry on
 *     { type: 'section', section }                       // a section without steps (older module)
 *     { type: 'review', section, n }                     // a section review that is due
 *     { type: 'stage', level, stage }                    // an open badge review stage
 *
 * Continue goes to: a half-finished step; then, once the level has the sections it needs, the stage that is open or a due
 * review; else the next step of the section in progress; else the first step of the next section; else a due review; else the stage
 * that is open. A section check held by the daily limit is skipped.
 */
import { checkStepOpen, deviceTz, sectionReviewsDue, stageStatus } from './pacing';
import type { Clock, TzOffset } from './pacing';
import { continueSection, levelReadiness, nextLevel, nextSections, playableSteps, sortedLevels, summarize } from './rules';
import { stepKey } from './types';
import type { BadgeDef, ExploreProgress, LevelDef, LevelNo, SectionDef, StepDef } from './types';
import { sectionPlaces, stepPlace } from './places';

export type PathState = 'done' | 'partial' | 'todo';
export type PathItem =
  | { kind: 'overview'; state: PathState; section: string }
  | { kind: 'sections'; state: PathState; done: number; total: number }
  | { kind: 'sectionReviews'; state: PathState; done: number; total: number }
  | { kind: 'stages'; state: PathState; passed: number; parts: number; minutes: number };
export type ContinueTarget =
  | { type: 'step'; section: string; step: string; resume: boolean }
  | { type: 'section'; section: string }
  | { type: 'review'; section: string; n: 1 | 2 | 3 }
  | { type: 'stage'; level: LevelNo; stage: number };
export interface BadgePath { level: LevelNo; items: PathItem[]; continue: ContinueTarget | null }

export interface PathOpts {
  testing?: boolean;
  tz?: TzOffset;
  skipped?: ReadonlySet<string>;
  /** The level to list; default the next one to earn (the lowest otherwise). */
  level?: LevelNo;
}

export const isOverviewSection = (s: SectionDef) => /(^|[._-])overview$/.test(s.key);
const state = (done: number, total: number): PathState => (total > 0 && done >= total ? 'done' : done > 0 ? 'partial' : 'todo');

/** The first step still to do in a section: by order, the check last, and only once the others are done. */
export function nextStepOf(badge: string, section: SectionDef, progress: ExploreProgress, skipped?: ReadonlySet<string>): StepDef | undefined {
  const todo = playableSteps(section, skipped).filter((s) => !progress.steps.has(stepKey(badge, section.key, s.key)))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const normal = todo.find((s) => s.stage !== 'check');
  return normal ?? todo[0];
}

export function badgePath(def: BadgeDef, progress: ExploreProgress, now: Clock, o: PathOpts = {}): BadgePath {
  const tz = o.tz ?? deviceTz;
  const testing = !!o.testing;
  const lvl: LevelDef = (o.level ? def.levels.find((l) => l.level === o.level) : undefined) ?? nextLevel(def, progress) ?? sortedLevels(def)[0]!;
  const sum = summarize(def, progress, { skipped: o.skipped });
  const status = (s: SectionDef) => sum.sections.get(s.key)!;
  const items: PathItem[] = [];

  const overview = def.sections.find((s) => s.required && isOverviewSection(s));
  if (overview) {
    const st = status(overview);
    items.push({ kind: 'overview', section: overview.key, state: st.state === 'done' ? 'done' : st.state === 'inProgress' ? 'partial' : 'todo' });
  }
  const required = def.sections.filter((s) => s.required && s !== overview);
  const electives = def.sections.filter((s) => !s.required);
  const k = Math.min(lvl.electives, electives.length);
  const doneEl = electives.filter((s) => status(s).state === 'done').length;
  const secDone = required.filter((s) => status(s).state === 'done').length + Math.min(doneEl, k);
  const secTotal = required.length + k;
  items.push({ kind: 'sections', state: state(secDone, secTotal), done: secDone, total: secTotal });

  const stages = [...(lvl.stages ?? [])].sort((a, b) => a.stage - b.stage);
  const kRev = Math.max(0, ...stages.map((s) => Math.min(3, s.needsReviews)));
  if (kRev > 0) {
    const count = (s: SectionDef) => Math.min(kRev, status(s).reviewsDone ?? 0);
    const base = [...(overview ? [overview] : []), ...required].reduce((a, s) => a + count(s), 0);
    const top = electives.map(count).sort((a, b) => b - a).slice(0, k).reduce((a, b) => a + b, 0);
    const total = (required.length + (overview ? 1 : 0) + k) * kRev;
    items.push({ kind: 'sectionReviews', state: state(base + top, total), done: Math.min(total, base + top), total });
  }
  const statuses = stageStatus(def, lvl, progress, now, testing, tz, o.skipped);
  if (stages.length) {
    const passed = statuses.filter((s) => s.state === 'passed').length;
    items.push({ kind: 'stages', state: state(passed, stages.length), passed, parts: stages.length, minutes: stages[0]!.minutes });
  }

  // ---- Continue ----
  const heldCheck = (s: SectionDef, st: StepDef) =>
    st.stage === 'check' && !checkStepOpen(progress, now, testing, tz, { badge: def.key, section: s.key }).open;
  const targetIn = (s: SectionDef): ContinueTarget | null => {
    if (!s.steps?.length) return { type: 'section', section: s.key };
    const step = nextStepOf(def.key, s, progress, o.skipped);
    if (!step || heldCheck(s, step)) return null;
    return { type: 'step', section: s.key, step: step.key, resume: !!stepPlace(progress, def.key, s.key, step.key) };
  };
  let target: ContinueTarget | null = null;
  // a half-finished step
  // The newest place left part-way in any open step of a section that is not done.
  const places = def.sections.filter((s) => s.steps?.length && status(s).state !== 'done')
    .flatMap((s) => sectionPlaces(progress, def.key, s.key, playableSteps(s, o.skipped).map((st) => st.key).filter((k) => !progress.steps.has(stepKey(def.key, s.key, k))))
      .map((p) => ({ section: s.key, ...p })))
    .sort((a, b) => Date.parse(b.row.at) - Date.parse(a.row.at));
  const latest = places[0];
  if (latest) target = { type: 'step', section: latest.section, step: latest.step, resume: true };
  const dueReview = (): ContinueTarget | null => {
    const due = sectionReviewsDue(def, progress, now, testing, tz).sections.map((s) => ({ s, r: s.reviews.find((x) => x.state === 'due') })).filter((x) => x.r)
      .sort((a, b) => a.r!.dueDay - b.r!.dueDay)[0];
    return due ? { type: 'review', section: due.s.section, n: due.r!.n } : null;
  };
  const openStage = (): ContinueTarget | null => {
    const open = statuses.find((s) => s.state === 'open');
    return open ? { type: 'stage', level: lvl.level, stage: open.stage } : null;
  };
  if (!target && levelReadiness(def, lvl, progress, sum).ready) target = openStage() ?? dueReview();
  if (!target) {
    const cur = continueSection(def, sum);
    target = cur ? targetIn(cur) : null;
  }
  if (!target) {
    for (const nxt of nextSections(def, progress, sum)) {
      target = targetIn(nxt);
      if (target) break;
    }
  }
  target ??= dueReview() ?? openStage();
  return { level: lvl.level, items, continue: target };
}

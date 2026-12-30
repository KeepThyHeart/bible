/**
 * View models for the Explore pages (design section 7): plain data, no words and no DOM. Where a page
 * needs a sentence ("Next review on Thursday") the model gives a structured value (`Waiting`, `UsefulNow`,
 * `DayRef`) and the page makes the words in its language.
 *
 *   homeModel()                 -> HomeModel     Working on cards (percent, what is useful now), Available cards (size line), top review line
 *   badgeModel(badge)           -> BadgeModel    size line, "to earn the patch" path, Continue, groups with section cards, stages, clear summary
 *   sectionModel(badge, section) -> SectionModel steps grouped by stage with state, best score, resume position, held-back day
 *
 * A module without steps (older content) gives `SectionModel.legacy` (the old activity flow) and cards with
 * `stepped: false`; its badge page works from the same models, and `homeModel`/`badgeModel` still list it.
 */
import type { ExploreBadge, SectionContent } from './content';
import { sectionReviewsDue, stageStatus, bestStepScore, checkStepOpen, dayStartMs, isPerfect, perfectSections, sectionScore, isSectionPerfect } from './pacing';
import type { StageState } from './pacing';
import { badgePath, nextStepOf } from './path';
import type { BadgePath, ContinueTarget } from './path';
import { clearSummary } from './rounds';
import type { ClearSummary } from './rounds';
import { awardedLevels, bestAfter, isLocked, playableSteps, summarize } from './rules';
import type { SectionState } from './rules';
import type { DueReview } from './reviewRun';
import { sectionMinutes, sizeLine } from './size';
import type { SizeLine } from './size';
import { continueStepOf } from './stepRun';
import { isPlayableWritten } from './runSupport';
import { planStep } from './steps';
import { estimateStepQuestions, isMadeSection, makeStepOf } from './madeRun';
import { isWorkingOn } from './workingOn';
import type { HomeLists } from './workingOn';
import { stageKey, stepKey } from './types';
import type { BadgeDef, SectionDef, StepStage } from './types';
import type { ExploreController, SectionFlow } from './controller';

/** A day, and when it starts (UTC ms), so a page can say "Thursday" in the device's time zone. */
export interface DayRef { day: number; atMs: number }

/** Why nothing can be done right now, as data. The page makes the sentence. */
export type Waiting =
  /** "Two sections finished today. The last step of this one opens tomorrow." */
  | { kind: 'thirdSection'; section: string; opens: DayRef }
  /** "Next review on Thursday." */
  | { kind: 'reviewNotDue'; section: string; n: 1 | 2 | 3; opens: DayRef }
  /** "Review ready." */
  | { kind: 'reviewReady'; section: string; n: 1 | 2 | 3; minutes: number }
  /** "Part 1 done. Part 2 opens on Friday." */
  | { kind: 'stageNext'; level: number; stage: number; passed: number; opens: DayRef }
  /** "Most of it is there. Two parts to go over again: ... The questions on them open tomorrow." */
  | { kind: 'stageNotPassed'; level: number; stage: number; weak: string[]; opens?: DayRef }
  /** A stage that is not open yet because something before it is missing. */
  | { kind: 'stageLocked'; level: number; stage: number; reason: 'sections' | 'reviews' | 'previous' | 'level' };

/** The one line under a Working on card. */
export type UsefulNow =
  | { kind: 'continue'; target: ContinueTarget }
  | { kind: 'review'; count: number; minutes: number }
  | { kind: 'wait'; waiting: Waiting }
  | { kind: 'start' }
  | { kind: 'done' };

export interface ReviewsLine { count: number; minutes: number; items: DueReview[] }

export interface WorkingCard {
  badge: string;
  /** 0-100: sections (60%), section reviews (20%) and badge stages (20%); parts the badge does not have are left out. */
  percent: number;
  sectionsDone: number;
  sectionsTotal: number;
  /** Sections begun but not finished. */
  sectionsBegun: number;
  useful: UsefulNow;
  highestLevel: number;
  goingAgain: boolean;
}
export interface AvailableCard { badge: string; difficulty?: string; size: SizeLine }
export interface EarnedCard { badge: string; highestLevel: number; goingAgain: boolean }

export interface HomeModel {
  /** As the old Home: the three lists of badge definitions. */
  lists: HomeLists;
  byKey: Map<string, ExploreBadge>;
  /** "N short reviews are ready, about M minutes"; null when none. */
  reviews: ReviewsLine | null;
  testing: boolean;
  workingOn: WorkingCard[];
  available: AvailableCard[];
  earned: EarnedCard[];
}

export type SectionCardState = SectionState | 'locked';
export type ReviewInfo =
  | { kind: 'none' }
  /** Review n can be taken now. */
  | { kind: 'ready'; n: 1 | 2 | 3; minutes: number }
  /** Review n is due on that day. */
  | { kind: 'next'; n: 1 | 2 | 3; opens: DayRef }
  | { kind: 'done' };

export interface SectionCard {
  key: string;
  group?: string;
  required: boolean;
  state: SectionCardState;
  /** The section has steps. */
  stepped: boolean;
  stepsDone: number;
  stepsTotal: number;
  minutes: number;
  /** Mean of the best step scores; undefined when no step was played. */
  best?: number;
  perfect: boolean;
  review: ReviewInfo;
  reviewsDone: number;
  /** A section finished in the short version: its steps are offered, not required. */
  newStepsReady: boolean;
  /** "Best after ..." advice: section keys. */
  bestAfter: string[];
  /** The section check is held back by the daily limit. */
  checkHeld: boolean;
}

export interface GroupModel { key: string; sortOrder: number; done: number; total: number; sections: SectionCard[] }

export interface StageModel {
  level: number;
  stage: number;
  minutes: number;
  mix: 'sections' | 'mixed' | 'book' | 'star';
  state: StageState;
  reason?: 'sections' | 'reviews' | 'previous' | 'level';
  opens?: DayRef;
  /** Weak sections of the last unpassed try. */
  weak: string[];
  weakOpens?: DayRef;
}

export interface BadgeModel {
  badge: string;
  difficulty?: string;
  size: SizeLine;
  /** Some section of the badge has steps. */
  stepped: boolean;
  path: BadgePath;
  continue: ContinueTarget | null;
  waiting: Waiting | null;
  groups: GroupModel[];
  /** Sections that belong to no group. */
  loose: SectionCard[];
  perfect: { perfect: number; total: number };
  stages: StageModel[];
  reviews: ReviewsLine | null;
  clear: ClearSummary;
  working: boolean;
  earnedLevels: number[];
  round: number;
  goingAgain: boolean;
  testing: boolean;
}

/** The string key of a made step's title: by stage and recipe; `order` reads `orderThoughts` for a list of thoughts. */
export function titleKeyOf(step: { stage: StepStage; recipe?: string }, listType?: 'events' | 'thoughts'): { titleKey: NonNullable<StepItem['titleKey']> } | Record<string, never> {
  switch (step.stage) {
    case 'understand': return { titleKey: step.recipe === 'closer' ? 'closer' : step.recipe === 'names' ? 'names' : listType === 'thoughts' ? 'orderThoughts' : 'order' };
    case 'connect': return { titleKey: 'connect' };
    case 'verses': return { titleKey: step.recipe === 'memory' ? 'memory' : 'help' };
    case 'check': return { titleKey: 'check' };
    default: return {};
  }
}

export interface StepItem {
  key: string;
  stage: StepStage;
  title?: string;
  /** Steps of the app-made content model have no written title: the app's string `explore.step.title.<titleKey>`. */
  titleKey?: 'order' | 'orderThoughts' | 'closer' | 'names' | 'connect' | 'help' | 'memory' | 'check';
  state: 'done' | 'inProgress' | 'open' | 'held' | 'afterOthers' | 'skipped';
  /** inProgress: "question 7/13". */
  resume?: { position: number; total: number };
  best?: number;
  perfect: boolean;
  minutes: number;
  /** Questions planned for the first run (0 when the section's content is not available). */
  questions: number;
  canTestOut: boolean;
  /** held: the day it opens. */
  opens?: DayRef;
}

export interface SectionModel {
  badge: string;
  section: string;
  stepped: boolean;
  /** A module without steps: the old flow. */
  legacy: SectionFlow | null;
  state: SectionCardState;
  stepsDone: number;
  stepsTotal: number;
  minutes: number;
  best?: number;
  perfect: boolean;
  stages: Array<{ stage: StepStage; steps: StepItem[] }>;
  /** Where Continue goes. */
  continue: { step: string; resume: boolean } | null;
  resume: { step: string; position: number; total: number; verdict: 'resume' | 'remake-made' | 'restart' } | null;
  waiting: Waiting | null;
  review: ReviewInfo;
  newStepsReady: boolean;
}

// ---------- helpers ----------

const dayRef = (c: ExploreController, day: number): DayRef => ({ day, atMs: dayStartMs(day, c.tz) });
const DEFAULT_STEP_MINUTES = 5;

function stepMinutes(sec: SectionDef): number {
  return sec.minutes && sec.steps?.length ? Math.max(1, Math.round(sec.minutes / sec.steps.length)) : DEFAULT_STEP_MINUTES;
}
function sectionTotalMinutes(sec: SectionDef): number {
  if (sec.minutes) return sec.minutes;
  return Math.round(sectionMinutes(sec).learn / 1.1);
}

function reviewsLine(items: DueReview[]): ReviewsLine | null {
  return items.length ? { count: items.length, minutes: items.reduce((a, r) => a + r.minutes, 0), items } : null;
}

function checkHeld(c: ExploreController, badge: string, sec: SectionDef): boolean {
  const step = nextStepOf(badge, sec, c.progress, c.skippedKeys(badge));
  if (!step || step.stage !== 'check') return false;
  return !checkStepOpen(c.progress, c.nowIso(), c.testing, c.tz, { badge, section: sec.key }).open;
}

function sectionCard(c: ExploreController, def: BadgeDef, sec: SectionDef, sum: ReturnType<typeof summarize>, rev: ReturnType<typeof sectionReviewsDue>): SectionCard {
  const st = sum.sections.get(sec.key)!;
  const skipped = c.skippedKeys(def.key);
  const stepped = !!sec.steps?.length;
  const locked = isLocked(def, sec, sum);
  const entry = rev.sections.find((r) => r.section === sec.key);
  let review: ReviewInfo = { kind: 'none' };
  if (entry) {
    const due = entry.reviews.find((r) => r.state === 'due');
    const waiting = entry.reviews.find((r) => r.state === 'waiting');
    if (due) review = { kind: 'ready', n: due.n, minutes: sec.reviewMinutes ?? 8 };
    else if (waiting) review = { kind: 'next', n: waiting.n, opens: dayRef(c, waiting.dueDay) };
    else if (entry.reviews.every((r) => r.state === 'done')) review = { kind: 'done' };
  }
  const score = stepped ? sectionScore(def.key, sec, c.progress, skipped) : undefined;
  return {
    key: sec.key, ...(sec.group ? { group: sec.group } : {}), required: sec.required,
    state: st.state === 'notStarted' && locked ? 'locked' : st.state,
    stepped, stepsDone: st.finished, stepsTotal: st.total, minutes: sectionTotalMinutes(sec),
    ...(score !== undefined ? { best: score } : {}),
    perfect: stepped && isSectionPerfect(def.key, sec, c.progress, skipped),
    review, reviewsDone: st.reviewsDone ?? 0, newStepsReady: !!st.newStepsReady,
    bestAfter: bestAfter(sec, sum), checkHeld: stepped && st.state !== 'done' && checkHeld(c, def.key, sec),
  };
}

/** Why nothing is open now: the first thing that is only a matter of time (or of something missing). */
function waitingFor(c: ExploreController, def: BadgeDef, path: BadgePath): Waiting | null {
  const now = c.nowIso();
  for (const sec of def.sections) {
    if (sec.steps?.length && checkHeld(c, def.key, sec)) {
      const open = checkStepOpen(c.progress, now, c.testing, c.tz, { badge: def.key, section: sec.key });
      if (!open.open && open.opensDay !== undefined) return { kind: 'thirdSection', section: sec.key, opens: dayRef(c, open.opensDay) };
    }
  }
  const rev = sectionReviewsDue(def, c.progress, now, c.testing, c.tz);
  let soonest: { section: string; n: 1 | 2 | 3; day: number } | undefined;
  for (const s of rev.sections) for (const r of s.reviews) if (r.state === 'waiting' && (!soonest || r.dueDay < soonest.day)) soonest = { section: s.section, n: r.n, day: r.dueDay };
  const lvl = def.levels.find((l) => l.level === path.level);
  if (lvl?.stages?.length) {
    const sts = stageStatus(def, lvl, c.progress, now, c.testing, c.tz, c.skippedKeys(def.key));
    const passed = sts.filter((s) => s.state === 'passed').length;
    const open = sts.find((s) => s.state === 'open');
    if (open?.weakOpensDay !== undefined) {
      const tr = c.progress.tries.get(stageKey(def.key, lvl.level, open.stage));
      return { kind: 'stageNotPassed', level: lvl.level, stage: open.stage, weak: tr?.weak ?? [], opens: dayRef(c, open.weakOpensDay) };
    }
    const wait = sts.find((s) => s.state === 'waiting');
    if (wait?.opensDay !== undefined) return { kind: 'stageNext', level: lvl.level, stage: wait.stage, passed, opens: dayRef(c, wait.opensDay) };
    if (soonest) return { kind: 'reviewNotDue', section: soonest.section, n: soonest.n, opens: dayRef(c, soonest.day) };
    const locked = sts.find((s) => s.state === 'locked' && s.reason);
    if (locked && passed < sts.length && locked.reason !== 'previous') return { kind: 'stageLocked', level: lvl.level, stage: locked.stage, reason: locked.reason! };
    return null;
  }
  if (soonest) return { kind: 'reviewNotDue', section: soonest.section, n: soonest.n, opens: dayRef(c, soonest.day) };
  return null;
}

/** 0-100 for the bar of a Working on card. */
function percentOf(c: ExploreController, def: BadgeDef, path: BadgePath): number {
  const lvl = def.levels.find((l) => l.level === path.level);
  const sum = summarize(def, c.progress, { skipped: c.skippedKeys(def.key) });
  const frac = (s: SectionDef): number => {
    const st = sum.sections.get(s.key)!;
    if (st.state === 'done') return 1;
    return st.total > 0 ? Math.min(1, st.finished / st.total) : 0;
  };
  const required = def.sections.filter((s) => s.required);
  const electives = def.sections.filter((s) => !s.required).map(frac).sort((a, b) => b - a).slice(0, lvl?.electives ?? 0);
  const fracs = [...required.map(frac), ...electives];
  const secPart = fracs.length ? fracs.reduce((a, b) => a + b, 0) / fracs.length : 0;
  const parts: Array<[number, number]> = [[secPart, 0.6]];
  const rev = path.items.find((i) => i.kind === 'sectionReviews');
  if (rev && rev.kind === 'sectionReviews' && rev.total > 0) parts.push([rev.done / rev.total, 0.2]);
  const stg = path.items.find((i) => i.kind === 'stages');
  if (stg && stg.kind === 'stages' && stg.parts > 0) parts.push([stg.passed / stg.parts, 0.2]);
  const w = parts.reduce((a, [, x]) => a + x, 0);
  return Math.min(100, Math.floor((100 * parts.reduce((a, [f, x]) => a + f * x, 0)) / w));
}

/** Continue, except a stage whose weak parts come back tomorrow (that is waiting, not a target). */
function continueOf(c: ExploreController, def: BadgeDef, path: BadgePath): ContinueTarget | null {
  const t = path.continue;
  if (t?.type !== 'stage') return t;
  const lvl = def.levels.find((l) => l.level === t.level);
  const st = lvl && stageStatus(def, lvl, c.progress, c.nowIso(), c.testing, c.tz, c.skippedKeys(def.key)).find((s) => s.stage === t.stage);
  return st?.weakOpensDay !== undefined ? null : t;
}

function usefulNow(c: ExploreController, def: BadgeDef, path: BadgePath, anything: boolean, dueForBadge: DueReview[]): UsefulNow {
  const t = continueOf(c, def, path);
  if (t) {
    if (t.type === 'review') return { kind: 'review', count: Math.max(1, dueForBadge.length), minutes: dueForBadge.reduce((a, r) => a + r.minutes, 0) };
    return { kind: 'continue', target: t };
  }
  const w = waitingFor(c, def, path);
  if (w) return { kind: 'wait', waiting: w };
  return { kind: anything ? 'done' : 'start' };
}

// ---------- builders ----------

export function buildHomeModel(c: ExploreController): HomeModel {
  const { lists, byKey } = c.home();
  const due = c.dueReviews();
  const goingAgain = (key: string) => !!c.progress.keptAwards && [...c.progress.keptAwards].some((k) => k.startsWith(`${key}/`));
  const workingOn = lists.workingOn.map((def): WorkingCard => {
    const path = badgePath(def, c.progress, c.nowIso(), { testing: c.testing, tz: c.tz, skipped: c.skippedKeys(def.key) });
    const sum = summarize(def, c.progress, { skipped: c.skippedKeys(def.key) });
    const secItem = path.items.find((i) => i.kind === 'sections');
    const anything = clearSummary(def, c.progress).anything;
    const forBadge = due.filter((d) => d.badge === def.key);
    return {
      badge: def.key, percent: percentOf(c, def, path),
      sectionsDone: secItem && secItem.kind === 'sections' ? secItem.done : 0, sectionsTotal: secItem && secItem.kind === 'sections' ? secItem.total : 0,
      sectionsBegun: [...sum.sections.values()].filter((s) => s.state === 'inProgress').length,
      useful: usefulNow(c, def, path, anything, forBadge),
      highestLevel: Math.max(0, ...awardedLevels(def.key, c.progress)), goingAgain: goingAgain(def.key),
    };
  });
  return {
    lists, byKey, reviews: reviewsLine(due), testing: c.testing, workingOn,
    available: lists.available.map((def) => ({ badge: def.key, ...(byKey.get(def.key)?.difficulty ? { difficulty: byKey.get(def.key)!.difficulty } : {}), size: sizeLine(def) })),
    earned: lists.earned.map((def) => ({ badge: def.key, highestLevel: Math.max(0, ...awardedLevels(def.key, c.progress)), goingAgain: goingAgain(def.key) })),
  };
}

export function buildBadgeModel(c: ExploreController, badgeKey: string): BadgeModel | null {
  const b = c.badge(badgeKey);
  if (!b) return null;
  const def = b.def;
  const skipped = c.skippedKeys(badgeKey);
  const path = badgePath(def, c.progress, c.nowIso(), { testing: c.testing, tz: c.tz, skipped });
  const sum = summarize(def, c.progress, { skipped });
  const rev = sectionReviewsDue(def, c.progress, c.nowIso(), c.testing, c.tz);
  const cards = new Map(def.sections.map((s) => [s.key, sectionCard(c, def, s, sum, rev)]));
  const sorted = (list: SectionDef[]) => [...list].sort((a, z) => a.sortOrder - z.sortOrder || a.key.localeCompare(z.key)).map((s) => cards.get(s.key)!);
  const groups: GroupModel[] = [...def.groups].sort((a, z) => a.sortOrder - z.sortOrder || a.key.localeCompare(z.key)).map((g) => {
    const secs = sorted(def.sections.filter((s) => s.group === g.key));
    return { key: g.key, sortOrder: g.sortOrder, done: secs.filter((s) => s.state === 'done').length, total: secs.length, sections: secs };
  });
  const known = new Set(def.groups.map((g) => g.key));
  const loose = sorted(def.sections.filter((s) => !s.group || !known.has(s.group)));
  const lvl = def.levels.find((l) => l.level === path.level);
  const stages: StageModel[] = lvl?.stages?.length
    ? stageStatus(def, lvl, c.progress, c.nowIso(), c.testing, c.tz, skipped).map((s) => ({
      level: lvl.level, stage: s.stage, minutes: s.def.minutes, mix: s.def.mix, state: s.state,
      ...(s.reason ? { reason: s.reason } : {}), ...(s.opensDay !== undefined ? { opens: dayRef(c, s.opensDay) } : {}),
      weak: c.progress.tries.get(stageKey(badgeKey, lvl.level, s.stage))?.weak ?? [],
      ...(s.weakOpensDay !== undefined ? { weakOpens: dayRef(c, s.weakOpensDay) } : {}),
    }))
    : [];
  const clear = clearSummary(def, c.progress);
  const forBadge = c.dueReviews().filter((d) => d.badge === badgeKey);
  const kept = c.progress.keptAwards && [...c.progress.keptAwards].some((k) => k.startsWith(`${badgeKey}/`));
  return {
    badge: badgeKey, ...(b.difficulty ? { difficulty: b.difficulty } : {}), size: sizeLine(def),
    stepped: def.sections.some((s) => !!s.steps?.length), path, continue: continueOf(c, def, path),
    waiting: waitingFor(c, def, path), groups, loose, perfect: perfectSections(def, c.progress, skipped), stages,
    reviews: reviewsLine(forBadge), clear, working: isWorkingOn(badgeKey, c.progress), earnedLevels: awardedLevels(badgeKey, c.progress),
    round: c.progress.restarts.get(badgeKey)?.round ?? 0, goingAgain: !!kept, testing: c.testing,
  };
}

export async function buildSectionModel(c: ExploreController, badgeKey: string, sectionKeyName: string): Promise<SectionModel | null> {
  const b = c.badge(badgeKey);
  const sec = b?.def.sections.find((s) => s.key === sectionKeyName);
  if (!b || !sec) return null;
  const def = b.def;
  const stepped = !!sec.steps?.length;
  if (!stepped) {
    const flow = c.sectionFlow(badgeKey, sectionKeyName);
    const st = c.sectionState(badgeKey, sec);
    return {
      badge: badgeKey, section: sectionKeyName, stepped: false, legacy: flow, state: st.state, stepsDone: st.finished, stepsTotal: st.total,
      minutes: sectionTotalMinutes(sec), perfect: false, stages: [], continue: null, resume: null, waiting: null, review: { kind: 'none' }, newStepsReady: false,
    };
  }
  await c.ensureSkips(badgeKey, sectionKeyName);
  const content: SectionContent | null = await c.sectionContent(badgeKey, sectionKeyName).catch(() => null);
  const skipped = c.skippedKeys(badgeKey);
  const sum = summarize(def, c.progress, { skipped });
  const rev = sectionReviewsDue(def, c.progress, c.nowIso(), c.testing, c.tz);
  const card = sectionCard(c, def, sec, sum, rev);
  const places = await c.stepPlaces(badgeKey, sectionKeyName);
  const resume = places[0] ?? null;
  const placeOf = (key: string) => places.find((p) => p.step === key);
  const steps = [...(sec.steps ?? [])].sort((a, z) => a.sortOrder - z.sortOrder);
  const open = checkStepOpen(c.progress, c.nowIso(), c.testing, c.tz, { badge: badgeKey, section: sectionKeyName });
  const othersDone = playableSteps(sec, skipped).filter((s) => s.stage !== 'check').every((s) => c.progress.steps.has(stepKey(badgeKey, sectionKeyName, s.key)));
  const items: StepItem[] = steps.map((s) => {
    const done = c.progress.steps.has(stepKey(badgeKey, sectionKeyName, s.key));
    const best = bestStepScore(badgeKey, sectionKeyName, s.key, c.progress);
    let state: StepItem['state'];
    if (skipped.has(`${sectionKeyName}/${s.key}`) || skipped.has(s.key)) state = 'skipped';
    else if (done) state = 'done';
    else if (placeOf(s.key)) state = 'inProgress';
    else if (s.stage === 'check' && !othersDone) state = 'afterOthers';
    else if (s.stage === 'check' && !open.open) state = 'held';
    else state = 'open';
    const written = content?.questions.filter((q) => q.step === s.key && isPlayableWritten(q)) ?? [];
    const review = s.fill.filter((f) => f.kind === 'review').reduce((n, f) => n + f.count, 0);
    const madeModel = isMadeSection(sec);
    const planned = content && madeModel ? estimateStepQuestions(s.stage, written.filter((q) => !q.spare).length) : content ? planStep({ written, fill: s.fill.filter((f) => f.kind !== 'review'), cap: 15 - review }).planned + review : 0;
    return {
      key: s.key, stage: s.stage, ...(b.strings.steps[`${sectionKeyName}/${s.key}`]?.title ? { title: b.strings.steps[`${sectionKeyName}/${s.key}`]!.title } : {}),
      ...(madeModel && !b.strings.steps[`${sectionKeyName}/${s.key}`]?.title ? titleKeyOf(makeStepOf(s, content), content?.list?.type) : {}),
      state, ...(state === 'inProgress' && placeOf(s.key) ? { resume: { position: placeOf(s.key)!.position, total: placeOf(s.key)!.total } } : {}),
      ...(best !== undefined ? { best } : {}), perfect: isPerfect(best), minutes: stepMinutes(sec), questions: planned,
      canTestOut: (state === 'open' || state === 'inProgress') && c.canTestOut(badgeKey, sectionKeyName, s.key),
      ...(state === 'held' && open.opensDay !== undefined ? { opens: dayRef(c, open.opensDay) } : {}),
    };
  });
  const byStage = new Map<StepStage, StepItem[]>();
  for (const it of items) byStage.set(it.stage, [...(byStage.get(it.stage) ?? []), it]);
  const cont = continueStepOf(c, badgeKey, sec, content);
  const held = items.find((i) => i.state === 'held');
  const waiting: Waiting | null = held?.opens
    ? { kind: 'thirdSection', section: sectionKeyName, opens: held.opens }
    : card.review.kind === 'next' ? { kind: 'reviewNotDue', section: sectionKeyName, n: card.review.n, opens: card.review.opens }
      : card.review.kind === 'ready' ? { kind: 'reviewReady', section: sectionKeyName, n: card.review.n, minutes: card.review.minutes } : null;
  return {
    badge: badgeKey, section: sectionKeyName, stepped: true, legacy: null, state: card.state, stepsDone: card.stepsDone, stepsTotal: card.stepsTotal,
    minutes: card.minutes, ...(card.best !== undefined ? { best: card.best } : {}), perfect: card.perfect,
    stages: [...byStage.entries()].map(([stage, list]) => ({ stage, steps: list })),
    continue: cont && !(held && held.key === cont.step) ? cont : null,
    resume, waiting, review: card.review, newStepsReady: card.newStepsReady,
  };
}

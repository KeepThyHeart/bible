/** What earns a level, and how far along the reader is: for the plain line on the badge page ("3 of 6 done"). Pure. */
import { ms, summarize, sortedLevels, earnedNow } from './rules';
import { stageStatus } from './pacing';
import type { Clock, TzOffset } from './pacing';
import type { BadgeDef, ExploreProgress, LevelDef, LevelNo } from './types';

export interface LevelNeeds {
  level: LevelNo;
  earned: boolean;
  /** Sections every reader does (the overview first). */
  required: Array<{ section: string; done: boolean }>;
  /** Sections of one's own choice: how many are needed, and how many of them count so far (a group short of its minimum keeps its places). */
  choose: number;
  chosen: number;
  /** "At least 2 from each group". */
  groups: Array<{ key: string; min: number; done: number }>;
  /** Required and chosen sections together: "3 of 6 done". */
  done: number;
  total: number;
  /** Short reviews of those sections: how many of them are needed before the badge review. */
  reviews: { done: number; total: number; each: number };
  /** The badge review (or star review). */
  review: { minutes: number; passed: boolean } | null;
  /** 0-100: sections 60, short reviews 20, badge review 20; parts the level does not have are left out. */
  percent: number;
}

export function levelNeeds(def: BadgeDef, lvl: LevelDef, progress: ExploreProgress, now: Clock, o: { testing?: boolean; tz?: TzOffset; skipped?: ReadonlySet<string> } = {}): LevelNeeds {
  const sum = summarize(def, progress, { skipped: o.skipped });
  const st = (k: string) => sum.sections.get(k)!;
  const required = [...def.sections].filter((s) => s.required).sort((a, b) => a.sortOrder - b.sortOrder);
  const electives = def.sections.filter((s) => !s.required);
  const choose = Math.min(lvl.electives, electives.length);
  const doneIn = (g: string) => electives.filter((s) => s.group === g && st(s.key).state === 'done').length;
  const groups = [...def.groups].sort((a, b) => a.sortOrder - b.sortOrder).map((g) => ({ key: g.key, min: g.minimum[lvl.level] ?? 0, done: doneIn(g.key) })).filter((g) => g.min > 0);
  const held = groups.reduce((a, g) => a + g.min, 0);
  const kept = groups.reduce((a, g) => a + Math.min(g.min, g.done), 0);
  const doneAll = electives.filter((s) => st(s.key).state === 'done').length;
  const chosen = kept + Math.min(Math.max(0, choose - held), doneAll - kept);
  const reqDone = required.filter((s) => st(s.key).state === 'done').length;
  const total = required.length + choose;
  const stages = [...(lvl.stages ?? [])].sort((a, b) => a.stage - b.stage);
  const each = Math.max(0, ...stages.map((s) => Math.min(3, s.needsReviews)));
  const count = (k: string) => (st(k).state === 'done' ? Math.min(each, st(k).reviewsDone ?? 0) : 0);
  const best = electives.map((s) => count(s.key)).sort((a, b) => b - a).slice(0, choose);
  const reviews = { done: required.reduce((a, s) => a + count(s.key), 0) + best.reduce((a, b) => a + b, 0), total: each * total, each };
  const earned = earnedNow(def, lvl.level, progress);
  const passed = stages.length ? stageStatus(def, lvl, progress, now, !!o.testing, o.tz, o.skipped).filter((s) => s.state === 'passed').length : 0;
  const frac = (k: string) => { const s = st(k); return s.state === 'done' ? 1 : s.total > 0 ? Math.min(1, s.finished / s.total) : 0; };
  const parts: Array<[number, number]> = [];
  // As `chosen`: a group short of its minimum keeps its places, so more of another group does not fill them.
  const byFrac = [...electives].sort((a, b) => frac(b.key) - frac(a.key));
  const places = groups.flatMap((g) => byFrac.filter((s) => s.group === g.key).slice(0, g.min));
  const fracs = [...required, ...places, ...byFrac.filter((s) => !places.includes(s)).slice(0, Math.max(0, choose - places.length))].map((s) => frac(s.key));
  if (fracs.length) parts.push([fracs.reduce((a, b) => a + b, 0) / fracs.length, 0.6]);
  if (reviews.total) parts.push([reviews.done / reviews.total, 0.2]);
  if (stages.length) parts.push([passed / stages.length, 0.2]);
  const w = parts.reduce((a, [, x]) => a + x, 0);
  return {
    level: lvl.level, earned, required: required.map((s) => ({ section: s.key, done: st(s.key).state === 'done' })), choose, chosen, groups,
    done: reqDone + chosen, total, reviews,
    review: stages.length ? { minutes: stages.reduce((a, s) => a + s.minutes, 0), passed: passed === stages.length } : null,
    percent: earned ? 100 : w ? Math.min(99, Math.floor((100 * parts.reduce((a, [f, x]) => a + f * x, 0)) / w)) : 0,
  };
}

/** Every level of a badge, in order. */
export const badgeNeeds = (def: BadgeDef, progress: ExploreProgress, now: Clock, o: Parameters<typeof levelNeeds>[4] = {}): LevelNeeds[] =>
  sortedLevels(def).map((l) => levelNeeds(def, l, progress, now, o));

/** When anything was last done in a badge (a place left in a step included); undefined: never. */
export function lastTouched(badge: string, progress: ExploreProgress): number | undefined {
  let at: number | undefined;
  for (const m of [progress.activities, progress.steps, progress.best, progress.reviews, progress.stages, progress.resume, progress.runs] as Array<Map<string, { at: string }>>) {
    for (const [k, row] of m) if (k.startsWith(`${badge}/`)) at = Math.max(at ?? -Infinity, ms(row.at));
  }
  return at;
}

/**
 * "Working on" is worked out from events, never stored (spec sections 5 and 7).
 * Events of a badge: Work on this (`badges` row on), a finished activity, step, section review,
 * badge stage or a stored best score put it on (a `restarts` row does not); Stop (`badges`
 * row off) or an award take it off. The newest event decides. Ties go to "off": an award or Stop
 * stamped the same instant as an activity wins, which is also the order they happen in.
 * The list is ordered by the newest "on" event, most recent first.
 */
import { awardedLevels, ms, summarize } from './rules';
import type { BadgeSummary } from './rules';
import type { BadgeDef, ExploreProgress } from './types';

export interface BadgeEvents {
  /** Newest event that puts the badge on (activity or Work on this). */
  lastOn?: string;
  /** Newest event that takes it off (award or Stop). */
  lastOff?: string;
  /** Newest activity. */
  lastActivity?: string;
}

const newer = (a: string | undefined, b: string) => (a === undefined || ms(b) > ms(a) ? b : a);

export function badgeEvents(badge: string, progress: ExploreProgress): BadgeEvents {
  const out: BadgeEvents = {};
  const prefix = `${badge}/`;
  for (const [k, row] of progress.activities) {
    if (!k.startsWith(prefix)) continue;
    out.lastActivity = newer(out.lastActivity, row.at);
    out.lastOn = newer(out.lastOn, row.at);
  }
  for (const m of [progress.steps, progress.reviews, progress.stages, progress.best] as Array<Map<string, { at: string }>>) {
    for (const [k, row] of m) {
      if (!k.startsWith(prefix)) continue;
      out.lastActivity = newer(out.lastActivity, row.at);
      out.lastOn = newer(out.lastOn, row.at);
    }
  }
  const flag = progress.badges.get(badge);
  if (flag) {
    if (flag.on) out.lastOn = newer(out.lastOn, flag.at);
    else out.lastOff = newer(out.lastOff, flag.at);
  }
  for (const [k, row] of progress.awards) {
    if (k.startsWith(prefix)) out.lastOff = newer(out.lastOff, row.at);
  }
  return out;
}

export function isWorkingOn(badge: string, progress: ExploreProgress): boolean {
  const e = badgeEvents(badge, progress);
  if (e.lastOn === undefined) return false;
  return e.lastOff === undefined || ms(e.lastOn) > ms(e.lastOff);
}

export interface HomeLists {
  workingOn: BadgeDef[];
  earned: BadgeDef[];
  available: BadgeDef[];
}

/**
 * The three lists. Working on: on, newest first. Earned: every badge with at least one award,
 * always (newest award first); may also be in Working on. Available: neither. Badges keep the
 * given order otherwise.
 */
export function homeLists(defs: readonly BadgeDef[], progress: ExploreProgress): HomeLists {
  const index = new Map(defs.map((d, i) => [d.key, i]));
  const workingOn = defs.filter((d) => isWorkingOn(d.key, progress)).sort((a, b) => {
    const x = ms(badgeEvents(a.key, progress).lastOn!);
    const y = ms(badgeEvents(b.key, progress).lastOn!);
    return y - x || index.get(a.key)! - index.get(b.key)!;
  });
  const lastAward = (d: BadgeDef) => Math.max(...[...progress.awards].filter(([k]) => k.startsWith(`${d.key}/`)).map(([, r]) => ms(r.at)));
  const earned = defs.filter((d) => awardedLevels(d.key, progress).length > 0)
    .sort((a, b) => lastAward(b) - lastAward(a) || index.get(a.key)! - index.get(b.key)!);
  const used = new Set([...workingOn, ...earned].map((d) => d.key));
  const available = defs.filter((d) => !used.has(d.key));
  return { workingOn, earned, available };
}

export interface BadgeCard {
  badge: string;
  /** Electives done / in progress / total. */
  done: number;
  inProgress: number;
  total: number;
  highestLevel: number;
  summary: BadgeSummary;
}

export function badgeCard(def: BadgeDef, progress: ExploreProgress): BadgeCard {
  const summary = summarize(def, progress);
  const levels = awardedLevels(def.key, progress);
  return {
    badge: def.key, done: summary.electivesDone, inProgress: summary.electivesInProgress, total: summary.electivesTotal,
    highestLevel: levels.length ? Math.max(...levels) : 0, summary,
  };
}

export * from './path';

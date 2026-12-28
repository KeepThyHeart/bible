/**
 * Rounds: "Clear progress and start again" (design section 6). Pure helpers; the store applies them.
 *
 * A badge's progress keys carry its round in the badge part: round 0 is `kth.genesis` (as always),
 * round n > 0 is `kth.genesis~n`. A `restarts` row (`kth.genesis/1`, `{ at, awards }`) starts a round.
 * The present round is the highest restart number found (no rows: 0).
 *
 * Reading rule: a row counts when it belongs to the present round, or to an earlier round and its
 * `at` is later than the newest restart's `at` (work done offline elsewhere after the clear).
 * Award rows count from every round at or after the newest restart that removed awards.
 */
import { LEVEL_NUMBERS, awardKey } from './types';
import type { BadgeDef, ExploreProgress, RestartInfo } from './types';

/** The badge part of a progress key for a round. */
export function roundBadge(badge: string, round: number): string {
  return round > 0 ? `${badge}~${round}` : badge;
}

/** Split `kth.genesis~2` into `{ badge: 'kth.genesis', round: 2 }`. A plain key is round 0. */
export function splitRoundBadge(part: string): { badge: string; round: number } | null {
  const m = /^(.+)~(\d+)$/.exec(part);
  if (!m) return part.length > 0 && !part.includes('~') ? { badge: part, round: 0 } : null;
  const round = Number(m[2]);
  return round >= 1 ? { badge: m[1]!, round } : null;
}

/** `restarts` key `kth.genesis/1` to `{ badge, round }`; round >= 1. */
export function parseRestartKey(key: string): { badge: string; round: number } | null {
  const p = key.split('/');
  if (p.length !== 2 || !p[0] || !/^[1-9]\d*$/.test(p[1]!) || p[0].includes('~')) return null;
  return { badge: p[0], round: Number(p[1]) };
}
export const restartKey = (badge: string, round: number) => `${badge}/${round}`;

/** What the reading rule needs per badge. */
export interface RoundInfo {
  /** Highest restart number found (0: never cleared). */
  round: number;
  /** The newest `at` among the badge's restart rows (ms), and as the row wrote it. */
  at: number;
  atIso: string;
  /** Highest restart number whose row says `awards: true` (0: none): award rows of earlier rounds are removed. */
  awardsFrom: number;
}

export type RoundTable = Map<string, RoundInfo>;

/** Work out every badge's rounds from raw `restarts` rows (malformed rows are skipped by the caller). */
export function resolveRounds(rows: Array<{ badge: string; round: number; at: string; awards: boolean }>): RoundTable {
  const out: RoundTable = new Map();
  for (const r of rows) {
    const cur = out.get(r.badge) ?? { round: 0, at: -Infinity, atIso: r.at, awardsFrom: 0 };
    cur.round = Math.max(cur.round, r.round);
    if (Date.parse(r.at) >= cur.at) { cur.at = Date.parse(r.at); cur.atIso = r.at; }
    if (r.awards) cur.awardsFrom = Math.max(cur.awardsFrom, r.round);
    out.set(r.badge, cur);
  }
  return out;
}

export const presentRound = (t: RoundTable, badge: string): number => t.get(badge)?.round ?? 0;

/** Does a row of `round` with time `at` (ms) count for `badge`? */
export function rowCounts(t: RoundTable, badge: string, round: number, atMs: number): boolean {
  const info = t.get(badge);
  if (!info) return round === 0;
  if (round >= info.round) return round === info.round;
  return atMs > info.at;
}

/** Does an award row of `round` count? Awards of rounds before the newest award-removing restart do not. */
export function awardCounts(t: RoundTable, badge: string, round: number): boolean {
  const info = t.get(badge);
  return !info || round >= info.awardsFrom;
}

/** The RestartInfo handed out in `progress.restarts`. */
export function restartInfoOf(info: RoundInfo, rows: Array<{ round: number; at: string; awards: boolean }>): RestartInfo {
  const top = rows.filter((r) => r.round === info.round).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  return { round: info.round, at: info.atIso, awards: top?.awards ?? false };
}

/** A progress object as the store hands it out: awards kept from an earlier round are also listed here. */
export type RoundedProgress = ExploreProgress & {
  /** `badge/level` awards that exist only from earlier rounds. They show, but the level is earned anew. */
  keptAwards?: Set<string>;
};

/** Is this award earned in the present round (not merely kept from an earlier one)? */
export function earnedThisRound(progress: RoundedProgress, awardKeyStr: string): boolean {
  return progress.awards.has(awardKeyStr) && !progress.keptAwards?.has(awardKeyStr);
}

export interface ClearSummary {
  /** Steps with a finished row (old activities when the badge has no steps rows). */
  finishedSteps: number;
  /** Sections with any step, section, activity, review or resume row. */
  sectionsTouched: number;
  hasAwards: boolean;
  awardedLevels: number[];
  /** True when there is something to clear (the button is hidden otherwise). */
  anything: boolean;
}

/** What the confirmation dialog says it removes ("31 finished steps in 4 sections"). */
export function clearSummary(def: BadgeDef, progress: ExploreProgress): ClearSummary {
  const prefix = `${def.key}/`;
  const touched = new Set<string>();
  const sectionOf = (key: string) => key.slice(prefix.length).split('/')[0]!;
  const own = (m: Map<string, unknown>) => [...m.keys()].filter((k) => k.startsWith(prefix));
  let finishedSteps = 0;
  for (const k of own(progress.steps)) { finishedSteps++; touched.add(sectionOf(k)); }
  const stepRows = finishedSteps;
  for (const k of own(progress.activities)) { if (stepRows === 0) finishedSteps++; touched.add(sectionOf(k)); }
  for (const m of [progress.sections, progress.resume, progress.best, progress.reviews, progress.runs, progress.misses]) {
    for (const k of own(m)) {
      const s = sectionOf(k);
      if (def.sections.some((x) => x.key === s)) touched.add(s);
    }
  }
  const levels = LEVEL_NUMBERS.filter((l) => progress.awards.has(awardKey(def.key, l)));
  const stageRows = own(progress.stages).length + own(progress.tries).length;
  return {
    finishedSteps, sectionsTouched: touched.size, hasAwards: levels.length > 0, awardedLevels: levels,
    anything: finishedSteps > 0 || touched.size > 0 || stageRows > 0 || levels.length > 0,
  };
}

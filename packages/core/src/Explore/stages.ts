/**
 * Review selection and badge-stage scoring on ids only (design section 5). Pure: no question text.
 */

/** FNV-1a, 32 bit: a stable hash of a question id. */
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** Which of the three section reviews (1..3) a question belongs to: nothing is stored to avoid repeats. */
export const reviewPartOf = (id: string): 1 | 2 | 3 => ((hashId(id) % 3) + 1) as 1 | 2 | 3;

export interface ReviewPoolItem { id: string; tier: number; harder?: boolean }

/**
 * The questions of one section review. The pool is split in three by `reviewPartOf`. Order of choice:
 * missed questions first (up to half of `count`, rounded down), then questions of this review's part, then
 * of later parts, then (only when still short) of earlier parts; within each group harder forms first, then
 * higher tier, then the hash. Returns ids in that order, at most `count`.
 */
export function pickReviewQuestions(o: {
  pool: ReviewPoolItem[]; misses: ReadonlySet<string>; reviewNo: 1 | 2 | 3; count: number;
}): string[] {
  const rank = (a: ReviewPoolItem, b: ReviewPoolItem) =>
    Number(!!b.harder) - Number(!!a.harder) || b.tier - a.tier || hashId(a.id) - hashId(b.id) || (a.id < b.id ? -1 : 1);
  const seen = new Set<string>();
  const items = o.pool.filter((p) => !seen.has(p.id) && seen.add(p.id));
  const out: string[] = [];
  const used = new Set<string>();
  const take = (list: ReviewPoolItem[], max: number) => {
    for (const p of [...list].sort(rank)) {
      if (out.length >= o.count || max <= 0) return;
      if (used.has(p.id)) continue;
      used.add(p.id); out.push(p.id); max--;
    }
  };
  take(items.filter((p) => o.misses.has(p.id)), Math.floor(o.count / 2));
  const fresh = items.filter((p) => !used.has(p.id));
  const part = (p: ReviewPoolItem) => reviewPartOf(p.id);
  take(fresh.filter((p) => part(p) === o.reviewNo), Infinity);
  take(fresh.filter((p) => part(p) > o.reviewNo), Infinity);
  take(fresh.filter((p) => part(p) < o.reviewNo), Infinity);
  return out;
}

/**
 * A review cannot be failed: it is done when each question has been right once. A wrong answer sends
 * the question to the end of the queue. `answers` are in the order given: [id, right].
 */
export function reviewProgress(ids: readonly string[], answers: ReadonlyArray<readonly [string, boolean]>): {
  queue: string[]; done: boolean; /** first answers of each id that were right */ firstTryRight: number; asked: number;
} {
  const queue = [...ids];
  const first = new Map<string, boolean>();
  for (const [id, right] of answers) {
    const at = queue.indexOf(id);
    if (at < 0) continue;
    if (!first.has(id)) first.set(id, right);
    queue.splice(at, 1);
    if (!right) queue.push(id);
  }
  return { queue, done: queue.length === 0, firstTryRight: [...first.values()].filter(Boolean).length, asked: ids.length };
}

// ---------- badge stages ----------

export const STAGE_PASS_PERCENT = 80;
export const STAGE_SECTION_FLOOR_PERCENT = 60;
/** A weak section comes back with at least this many questions. */
export const WEAK_MIN_QUESTIONS = 8;

export interface StagePart { section: string; right: number; asked: number }
export interface StageScore {
  right: number; asked: number; percent: number;
  /** 80% overall on the first try and no section under 60%. */
  passed: boolean;
  /** Sections under 80%. */
  weak: string[];
}

const pct = (right: number, asked: number) => (asked > 0 ? Math.floor((100 * right) / asked) : 0);

/** Score of a first try of a stage, from its parts (one per section, or one part for a mixed stage). */
export function scoreStage(parts: readonly StagePart[]): StageScore {
  const asked = parts.reduce((a, p) => a + p.asked, 0);
  const right = parts.reduce((a, p) => a + p.right, 0);
  const real = parts.filter((p) => p.asked > 0);
  const percent = pct(right, asked);
  const passed = asked > 0 && percent >= STAGE_PASS_PERCENT && real.every((p) => pct(p.right, p.asked) >= STAGE_SECTION_FLOOR_PERCENT);
  return { right, asked, percent, passed, weak: real.filter((p) => pct(p.right, p.asked) < STAGE_PASS_PERCENT).map((p) => p.section) };
}

export interface StageTry { weak: string[]; scores: Record<string, [number, number]> }

/**
 * The state after a try. First try (`previous` undefined): `scoreStage`. Later tries: only sections under
 * 80% were asked; a section that had reached 80% earlier keeps its score, the others take the new one; the
 * stage passes when every section is at 80% or more. `weak` is empty when passed.
 */
export function stageAfterTry(previous: StageTry | undefined, parts: readonly StagePart[]): { passed: boolean; weak: string[]; scores: Record<string, [number, number]> } {
  if (!previous) {
    const s = scoreStage(parts);
    return { passed: s.passed, weak: s.passed ? [] : s.weak, scores: Object.fromEntries(parts.filter((p) => p.asked > 0).map((p) => [p.section, [p.right, p.asked] as [number, number]])) };
  }
  const scores: Record<string, [number, number]> = { ...previous.scores };
  for (const p of parts) {
    if (p.asked <= 0) continue;
    const old = previous.scores[p.section];
    if (old && pct(old[0], old[1]) >= STAGE_PASS_PERCENT) continue;
    scores[p.section] = [p.right, p.asked];
  }
  const weak = Object.entries(scores).filter(([, [r, a]]) => pct(r, a) < STAGE_PASS_PERCENT).map(([k]) => k);
  return { passed: weak.length === 0, weak, scores };
}

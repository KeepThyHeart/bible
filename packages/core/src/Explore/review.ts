/**
 * Final review selection and scoring (spec section 5). Picks which sections and activity kinds
 * are asked, and scores a finished attempt. Building the actual questions comes later, from each
 * pick's `(section, kind, slot)`; `slot` numbers repeats of the same section and kind so the
 * generator can avoid repeating an item. Randomness is injected, so tests are deterministic.
 *
 * Reading of the spec where it is loose:
 *  - Level 1 means `level === 1`: every done section gets one question as far as the count
 *    allows (required first), then more questions spread round-robin.
 *  - Higher levels: `round(count / 2)` questions from electives done after the newest award,
 *    the rest from any done section, unpicked sections first.
 *  - A section can supply at most {@link PER_KIND_CAP} questions per playable kind, so a review
 *    from few sections can end up shorter than the count.
 *  - A drawn section with a review rule is topped up to the rule's question count, even if the
 *    review then has more questions than the count; the pass mark itself does not change.
 *  - A pass needs the overall mark and every drawn section's own rule. The mark is capped at the
 *    number of questions actually asked.
 */
import { shuffled } from '../Exercises/rng';
import type { Rng } from '../Exercises/rng';
import { playableKinds, ms, summarize, sortedLevels } from './rules';
import type { BadgeSummary } from './rules';
import { DEFAULT_REVIEW_PASS, DEFAULT_REVIEW_QUESTIONS } from './types';
import type { AwardRow, BadgeDef, ExploreProgress, LevelDef, LevelNo, SectionDef } from './types';

export const PER_KIND_CAP = 2;

export interface ReviewPick {
  section: string;
  kind: string;
  /** 0 for the first question of this section and kind, 1 for the next, ... */
  slot: number;
}

export interface ReviewPlan {
  badge: string;
  level: LevelNo;
  picks: ReviewPick[];
  /** The mark to pass, capped at `picks.length`. */
  pass: number;
  /** Rules of drawn sections: at least `correct` of their questions right. */
  sectionRules: Array<{ section: string; questions: number; correct: number }>;
}

/** The level's question count and pass mark: the level's, else the badge's, else 10 and 8. */
export function reviewSettings(def: BadgeDef, level: LevelDef): { questions: number; pass: number } {
  return {
    questions: level.questions ?? def.questions ?? DEFAULT_REVIEW_QUESTIONS,
    pass: level.pass ?? def.pass ?? DEFAULT_REVIEW_PASS,
  };
}

export function planReview(def: BadgeDef, progress: ExploreProgress, levelNo: LevelNo, rng: Rng, sum: BadgeSummary = summarize(def, progress)): ReviewPlan | null {
  const level = sortedLevels(def).find((l) => l.level === levelNo);
  if (!level) return null;
  const { questions, pass } = reviewSettings(def, level);
  const done = def.sections.filter((s) => sum.sections.get(s.key)?.state === 'done' && playableKinds(s).length > 0);
  if (!done.length) return { badge: def.key, level: levelNo, picks: [], pass: 0, sectionRules: [] };

  const required = done.filter((s) => s.required);
  const electives = done.filter((s) => !s.required);
  const counts = new Map<string, number>();
  const order: SectionDef[] = [];
  const capOf = (s: SectionDef) => playableKinds(s).length * PER_KIND_CAP;

  /** Spread `want` questions over the pools, in priority order, one per section per pass. */
  const draw = (pools: SectionDef[][], want: number) => {
    let left = want;
    for (let limit = 1; left > 0 && limit <= PER_KIND_CAP * 4; limit++) {
      for (const pool of pools) {
        for (const s of shuffled(pool, rng)) {
          if (left <= 0) return;
          const n = counts.get(s.key) ?? 0;
          if (n >= limit || n >= capOf(s)) continue;
          if (n === 0) order.push(s);
          counts.set(s.key, n + 1);
          left--;
        }
      }
    }
  };

  if (levelNo === 1) {
    draw([required, electives], questions);
  } else {
    const lastAward = Math.max(-Infinity, ...[...progress.awards].filter(([k]) => k.startsWith(`${def.key}/`)).map(([, r]) => ms(r.at)));
    const recent = electives.filter((s) => ms(sum.sections.get(s.key)!.doneAt!) > lastAward);
    const half = Math.round(questions / 2);
    draw([recent], half);
    const got = [...counts.values()].reduce((a, b) => a + b, 0);
    draw([required, electives], questions - got);
  }

  // Section rules: top up drawn sections to their own minimum.
  const sectionRules: ReviewPlan['sectionRules'] = [];
  for (const s of order) {
    if (!s.review) continue;
    const n = Math.max(counts.get(s.key) ?? 0, s.review.questions);
    counts.set(s.key, n);
    sectionRules.push({ section: s.key, questions: n, correct: Math.min(s.review.correct, n) });
  }

  // Assign kinds: least used for the section first, then least used overall, then random.
  const kindUse = new Map<string, number>();
  const pairUse = new Map<string, number>();
  const picks: ReviewPick[] = [];
  for (const s of order) {
    const kinds = playableKinds(s);
    for (let i = 0; i < (counts.get(s.key) ?? 0); i++) {
      const pairs = (k: string) => pairUse.get(`${s.key}\n${k}`) ?? 0;
      const best = shuffled(kinds, rng).sort((a, b) => pairs(a) - pairs(b) || (kindUse.get(a) ?? 0) - (kindUse.get(b) ?? 0))[0]!;
      picks.push({ section: s.key, kind: best, slot: pairs(best) });
      pairUse.set(`${s.key}\n${best}`, pairs(best) + 1);
      kindUse.set(best, (kindUse.get(best) ?? 0) + 1);
    }
  }
  const finalPicks = shuffled(picks, rng);
  return { badge: def.key, level: levelNo, picks: finalPicks, pass: Math.min(pass, finalPicks.length), sectionRules };
}

export interface ReviewResult {
  score: number;
  questions: number;
  pass: number;
  passed: boolean;
  /** Sections with at least one question missed on the first try, in plan order. */
  missedSections: string[];
  /** Section rules not met. */
  failedRules: Array<{ section: string; needed: number; got: number }>;
}

/** Score a review. `firstTry[i]` is whether pick `i` was right on the first try; a missing entry is wrong. */
export function scoreReview(plan: ReviewPlan, firstTry: readonly boolean[]): ReviewResult {
  const right = new Map<string, number>();
  const missed: string[] = [];
  let score = 0;
  plan.picks.forEach((p, i) => {
    if (firstTry[i] === true) {
      score++;
      right.set(p.section, (right.get(p.section) ?? 0) + 1);
    } else if (!missed.includes(p.section)) missed.push(p.section);
  });
  const failedRules = plan.sectionRules
    .filter((r) => (right.get(r.section) ?? 0) < r.correct)
    .map((r) => ({ section: r.section, needed: r.correct, got: right.get(r.section) ?? 0 }));
  const questions = plan.picks.length;
  return { score, questions, pass: plan.pass, passed: questions > 0 && score >= plan.pass && failedRules.length === 0, missedSections: missed, failedRules };
}

/** The award row for a passed review, or null. Stored as is; later definition changes never touch it. */
export function awardFor(def: BadgeDef, plan: ReviewPlan, result: ReviewResult, at: string): AwardRow | null {
  if (!result.passed) return null;
  return {
    at, version: def.version, sections: [...new Set(plan.picks.map((p) => p.section))],
    score: result.score, questions: result.questions, pass: result.pass,
  };
}

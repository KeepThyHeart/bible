/** "I know this part" (design section 3): 8 harder questions, 7 right on the first try finishes the step. */
import type { PlayQuestion } from '../play';
import { mulberry32, shuffled } from '../../Exercises/rng';
import { composeRun, isTyped } from './composer';

export const TEST_OUT_SIZE = 8;
export const TEST_OUT_MIN = 6;
export const TEST_OUT_PASS = 7;
export const TEST_OUT_CAP = 90;

const hasBank = (q: PlayQuestion) => q.form === 'blanks' && q.help === 'bank';

/**
 * The questions of a test-out, ordered like a run, or null when fewer than 6 fit (then the step cannot
 * be tested out). Tiers 2-3 first, typed forms preferred, tier 1 only to fill up; nothing with a word bank.
 */
export function testOutSet(pool: PlayQuestion[], seed: number): PlayQuestion[] | null {
  const rng = mulberry32(seed);
  const ok = pool.filter((q) => !hasBank(q));
  const rank = (q: PlayQuestion) => (q.tier >= 2 ? 0 : 1) * 2 + (isTyped(q) ? 0 : 1);
  const picked = shuffled(ok, rng).map((q, i) => ({ q, i })).sort((a, b) => rank(a.q) - rank(b.q) || a.i - b.i).slice(0, TEST_OUT_SIZE).map((x) => x.q);
  if (picked.length < TEST_OUT_MIN) return null;
  return composeRun({ own: picked, seed }).map((x) => x.q);
}

export interface TestOutResult { passed: boolean; right: number; total: number; score: number; missedIds: string[] }

/** `results`: one entry per question of the set, firstTry as reported by the question. */
export function evaluateTestOut(results: Array<{ id: string; firstTry: boolean }>): TestOutResult {
  const total = results.length;
  const right = results.filter((r) => r.firstTry).length;
  const need = Math.ceil((total * TEST_OUT_PASS) / TEST_OUT_SIZE);
  return {
    passed: total >= TEST_OUT_MIN && right >= need,
    right, total,
    score: total === 0 ? 0 : Math.min(TEST_OUT_CAP, Math.floor((100 * right) / total)),
    missedIds: results.filter((r) => !r.firstTry).map((r) => r.id),
  };
}

/** One attempt per step per day. `dayIndex` turns an ISO time into the day number (owned by pacing). */
export function testOutAllowed(lastAttemptAtIso: string | undefined, nowIso: string, dayIndex: (iso: string) => number): boolean {
  return lastAttemptAtIso === undefined || dayIndex(lastAttemptAtIso) !== dayIndex(nowIso);
}

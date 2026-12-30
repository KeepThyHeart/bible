/**
 * Order of one step run (design section 3 item 2) and the carry-in placement (item 3).
 * Greedy: each position takes the first candidate that keeps the rules; when none can, rules are
 * relaxed in this order: verse spacing, kind runs, then tier order. Every input question appears
 * exactly once and the loop is bounded.
 */
import type { PlayQuestion } from '../play';
import type { VerseRange } from '../types';
import { mulberry32, shuffled } from '../../Exercises/rng';

export interface ComposedItem { q: PlayQuestion; carry: boolean }

export const CARRY_POSITIONS = [2, 6, 10]; // zero-based: positions 3, 7 and 11
export const MAX_CARRY = 3;
export const MAX_STEP_QUESTIONS = 15;

/** Typed answers: a typed choice, or blanks typed out (tap and more are buttons, not typing). */
export function isTyped(q: PlayQuestion): boolean {
  if (q.form === 'choice') return q.mode === 'typed';
  if (q.form === 'blanks') return q.help === 'none' || q.help === 'verse' || q.help === 'letters';
  return false;
}

/** What spreads in a run: the maker of a made question, else its kind. */
const kindOf = (q: PlayQuestion): string => q.maker ?? q.kind;

const slow = (q: PlayQuestion) => q.form === 'match' || q.form === 'sequence';

function overlap(a: VerseRange[], b: VerseRange[]): boolean {
  return a.some((x) => b.some((y) => x.start <= y.end && y.start <= x.end));
}

/** Its answer stands in the text of its verse. */
const inText = (q: PlayQuestion) => q.form === 'blanks' || q.form === 'slips' || q.maker === 'who_said' || q.maker === 'number';

/** `printed`: no question whose answer stands in a verse right after a question that showed that verse. */
interface Rules { adj: boolean; kinds: boolean; verse: boolean; window: boolean; printed: boolean }
const ATTEMPTS: Rules[] = [
  { adj: true, kinds: true, verse: true, window: true, printed: true },
  { adj: true, kinds: true, verse: true, window: false, printed: true },
  { adj: true, kinds: true, verse: false, window: true, printed: true },
  { adj: true, kinds: true, verse: false, window: false, printed: true },
  { adj: true, kinds: false, verse: false, window: false, printed: true },
  { adj: false, kinds: false, verse: false, window: false, printed: true },
  { adj: false, kinds: false, verse: false, window: false, printed: false },
];

function allows(c: PlayQuestion, placed: PlayQuestion[], r: Rules, noTyped: boolean): boolean {
  const n = placed.length;
  if (noTyped && n === 0 && isTyped(c)) return false;
  if (r.adj && n > 0 && slow(c) && slow(placed[n - 1]!)) return false;
  if (r.printed && n > 0 && inText(c) && overlap(c.verses, placed[n - 1]!.verses)) return false;
  if (r.kinds && n > 1 && kindOf(placed[n - 1]!) === kindOf(c) && kindOf(placed[n - 2]!) === kindOf(c)) return false;
  if (r.verse) for (let k = 1; k <= 2 && n - k >= 0; k++) if (overlap(c.verses, placed[n - k]!.verses)) return false;
  return true;
}

function candidates(rest: PlayQuestion[]): Array<{ q: PlayQuestion; i: number }> {
  const count = new Map<string, number>();
  for (const q of rest) count.set(kindOf(q), (count.get(kindOf(q)) ?? 0) + 1);
  // Lowest tier first, then the kind with most left (spreads kinds), then the shuffled order.
  return rest.map((q, i) => ({ q, i })).sort((a, b) => a.q.tier - b.q.tier || (count.get(kindOf(b.q))! - count.get(kindOf(a.q))!) || a.i - b.i);
}

/** Depth-first search for a whole order under one rule set; gives up after `budget` steps. */
function search(rest: PlayQuestion[], out: PlayQuestion[], r: Rules, budget: { n: number }): boolean {
  if (rest.length === 0) return true;
  const minTier = Math.min(...rest.map((q) => q.tier));
  for (const c of candidates(rest)) {
    if (r.window && c.q.tier !== minTier) continue;
    if (!allows(c.q, out, r, true)) continue;
    if (budget.n-- <= 0) return false;
    out.push(c.q);
    const next = rest.filter((_, i) => i !== c.i);
    if (search(next, out, r, budget)) return true;
    out.pop();
    if (budget.n <= 0) return false;
  }
  return false;
}

/** Order the own questions of a run. Not used for carry-ins (see {@link composeRun}). */
export function orderQuestions(own: PlayQuestion[], seed: number): PlayQuestion[] {
  const rng = mulberry32(seed);
  const start = shuffled(own, rng);
  for (const r of ATTEMPTS.slice(0, 5)) {
    const out: PlayQuestion[] = [];
    if (search(start, out, r, { n: 4000 })) return out;
  }
  // Nothing fits (or the search ran out): greedy with the rules relaxed position by position.
  const rest = start.slice();
  const out: PlayQuestion[] = [];
  while (rest.length > 0) {
    const minTier = Math.min(...rest.map((q) => q.tier));
    const cands = candidates(rest);
    let pick = -1;
    for (const r of ATTEMPTS) {
      const hit = cands.find((c) => (!r.window || c.q.tier === minTier) && allows(c.q, out, r, true));
      if (hit) { pick = hit.i; break; }
    }
    if (pick < 0) pick = 0; // everything left is typed and nothing is placed: nothing better exists
    out.push(rest.splice(pick, 1)[0]!);
  }
  return out;
}

/**
 * The run: own questions in order, with up to three carry-ins placed at positions 3, 7 and 11
 * (earlier when the run is shorter). A carry-in with the id of an own question is dropped.
 */
export function composeRun(input: { own: PlayQuestion[]; carry?: PlayQuestion[]; seed: number }): ComposedItem[] {
  const ordered = orderQuestions(input.own.slice(0, MAX_STEP_QUESTIONS), input.seed);
  const out: ComposedItem[] = ordered.map((q) => ({ q, carry: false }));
  const ids = new Set(ordered.map((q) => q.id));
  const carry: PlayQuestion[] = [];
  for (const q of input.carry ?? []) if (!ids.has(q.id) && !carry.some((c) => c.id === q.id) && carry.length < MAX_CARRY) carry.push(q);
  carry.forEach((q, i) => out.splice(Math.min(CARRY_POSITIONS[i]!, out.length), 0, { q, carry: true }));
  return out;
}

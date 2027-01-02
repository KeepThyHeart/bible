/**
 * The fewest moves that put a shown order right, for the arrows after a wrong Check.
 *
 * `given[i]` is the right place (0..n-1) of the card shown at i. Some cards stay (they are in the right order among
 * themselves); the others move. Neighbors that are also neighbors in the right order (v, v+1, ...) move as one block.
 */
export interface Move {
  /** Shown position of the block's first card, and how many cards it holds. */
  from: number;
  len: number;
  /** Right place of the block's first card. */
  place: number;
  /** Between which staying cards it belongs: after the `gap`-th staying card (0 = before the first). */
  gap: number;
  /** Shown positions of the staying cards on either side of the gap (null at the ends of the list). */
  after: number | null;
  before: number | null;
  /** Where the arrow lands: the list boundary (0..n, "before shown card `tip`") inside the gap that is nearest to the block. */
  tip: number;
  /** The block belongs further down the list than where it is. */
  down: boolean;
  /** Its turn among the moves into the same gap (1 first), and how many go there. */
  order: number;
  sharing: number;
}

export interface OrderPlan {
  /** True for the cards that stay. */
  stay: boolean[];
  moves: Move[];
}

/** Above this many cards the staying set is the longest rising run, not the best of all sets. */
const EXACT_MAX = 12;

function blocksOf(given: number[], stay: boolean[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < given.length; i++) {
    if (stay[i]) continue;
    const last = out[out.length - 1];
    if (last && last[0] + last[1] === i && given[i] === given[i - 1]! + 1) last[1]++;
    else out.push([i, 1]);
  }
  return out;
}

/** The moves for one choice of staying cards (shown positions, rising right places). */
function planFor(given: number[], stayIdx: number[]): OrderPlan {
  const n = given.length;
  const stay = given.map((_, i) => stayIdx.includes(i));
  const moves = blocksOf(given, stay).map(([from, len]): Move => {
    const place = given[from]!;
    const gap = stayIdx.filter((i) => given[i]! < place).length;
    const after = gap > 0 ? stayIdx[gap - 1]! : null;
    const before = gap < stayIdx.length ? stayIdx[gap]! : null;
    const lo = after === null ? 0 : after + 1, hi = before === null ? n : before;
    const end = from + len;
    const dist = (b: number) => (b <= from ? from - b : b - end);
    let tip = -1;
    for (let b = lo; b <= hi; b++) {
      // Boundaries touching the block itself would be an arrow to where it already is.
      const own = b === from || b === end;
      const bestOwn = tip === from || tip === end;
      if (tip < 0 || (bestOwn && !own) || (own === bestOwn && dist(b) < dist(tip))) tip = b;
    }
    return { from, len, place, gap, after, before, tip, down: tip > from, order: 1, sharing: 1 };
  });
  for (const m of moves) {
    const same = moves.filter((o) => o.gap === m.gap).sort((a, b) => a.place - b.place);
    m.order = same.indexOf(m) + 1;
    m.sharing = same.length;
  }
  for (const first of moves.filter((m) => m.order === 1 && m.sharing > 1)) {
    const same = moves.filter((m) => m.gap === first.gap).sort((a, b) => a.order - b.order);
    if (same.every((m, i) => i === 0 || same[i - 1]!.tip <= m.tip)) continue;
    // The tips stand in the wrong order between cards that move away themselves: all of them land on one boundary.
    const lo = first.after === null ? 0 : first.after + 1, hi = first.before === null ? n : first.before;
    const own = (b: number) => same.filter((m) => b === m.from || b === m.from + m.len).length;
    const far = (b: number) => same.reduce((t, m) => t + Math.min(Math.abs(m.from - b), Math.abs(b - m.from - m.len)), 0);
    const tip = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).sort((a, b) => own(a) - own(b) || far(a) - far(b) || a - b)[0]!;
    for (const m of same) { m.tip = tip; m.down = tip > m.from; }
  }
  return { stay, moves };
}

/** Lower is better: moves, cards moved, travel of the arrows, moves that share a gap. */
function cost(plan: OrderPlan): number[] {
  const cards = plan.moves.reduce((t, m) => t + m.len, 0);
  const travel = plan.moves.reduce((t, m) => t + (m.tip <= m.from ? m.from - m.tip : m.tip - m.from - m.len), 0);
  return [plan.moves.length, cards, travel, plan.moves.filter((m) => m.sharing > 1).length];
}

function lower(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return false;
}

function longestRising(given: number[]): number[] {
  const tails: number[] = [], prev: number[] = [];
  given.forEach((v, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (given[tails[mid]!]! < v) lo = mid + 1; else hi = mid; }
    prev[i] = lo > 0 ? tails[lo - 1]! : -1;
    tails[lo] = i;
  });
  const out: number[] = [];
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) out.unshift(i);
  return out;
}

/** Ties all the way down go to the set found first: staying cards taken from the start of the list. */
export function orderMoves(given: number[]): OrderPlan {
  if (given.length > EXACT_MAX) return planFor(given, longestRising(given));
  let best: OrderPlan | null = null, bestCost: number[] = [];
  const walk = (at: number, chosen: number[]) => {
    if (at === given.length) {
      const plan = planFor(given, chosen), c = cost(plan);
      if (!best || lower(c, bestCost)) { best = plan; bestCost = c; }
      return;
    }
    const top = chosen.length ? given[chosen[chosen.length - 1]!]! : -1;
    if (given[at]! > top) walk(at + 1, [...chosen, at]);
    walk(at + 1, chosen);
  };
  walk(0, []);
  return best ?? { stay: [], moves: [] };
}

/** The order that results from carrying out the moves: the card at each position of the result, as shown positions. */
export function applyMoves(given: number[], plan: OrderPlan): number[] {
  const moved = new Set<number>();
  plan.moves.forEach((m) => { for (let k = 0; k < m.len; k++) moved.add(m.from + k); });
  const kept = given.map((_, i) => i).filter((i) => !moved.has(i));
  const out: number[] = [];
  for (let g = 0; g <= kept.length; g++) {
    plan.moves.filter((m) => m.gap === g).sort((a, b) => a.order - b.order).forEach((m) => { for (let k = 0; k < m.len; k++) out.push(m.from + k); });
    if (g < kept.length) out.push(kept[g]!);
  }
  return out;
}

/**
 * A side of the list (0 start edge, 1 end edge) for each move so that no two arrows on one side cover the same stretch
 * or land on the same boundary, or null when that cannot be done. Each arrow covers the boundaries from the block to its tip.
 */
export function assignSides(moves: Move[]): Array<0 | 1> | null {
  const span = moves.map((m) => [Math.min(m.from, m.tip), Math.max(m.from + m.len, m.tip)] as const);
  const sides: Array<0 | 1> = moves.map(() => 0);
  const placed: number[][] = [[], []];
  const byStart = moves.map((_, i) => i).sort((a, b) => span[a]![0] - span[b]![0] || span[a]![1] - span[b]![1]);
  for (const i of byStart) {
    const side = ([0, 1] as const).find((s) => placed[s]!.every((j) => moves[j]!.tip !== moves[i]!.tip && (span[j]![1] <= span[i]![0] || span[i]![1] <= span[j]![0])));
    if (side === undefined) return null;
    sides[i] = side;
    placed[side]!.push(i);
  }
  return sides;
}

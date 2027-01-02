import { applyMoves, assignSides, orderMoves } from './orderMoves';

const rising = (n: number) => Array.from({ length: n }, (_, i) => i);

/** Fewest moves by trying every set of staying cards: the rest are blocks of neighbors with right places v, v+1, ... */
function fewest(p: number[]): number {
  let best = Infinity;
  for (let mask = 0; mask < 1 << p.length; mask++) {
    const kept = p.filter((_, i) => mask & (1 << i));
    if (kept.some((v, i) => i > 0 && v < kept[i - 1]!)) continue;
    let blocks = 0;
    p.forEach((v, i) => {
      if (mask & (1 << i)) return;
      const joins = i > 0 && !(mask & (1 << (i - 1))) && p[i - 1] === v - 1;
      if (!joins) blocks++;
    });
    best = Math.min(best, blocks);
  }
  return best;
}

const perms = (n: number): number[][] => n === 0 ? [[]] : perms(n - 1).flatMap((p) => Array.from({ length: n }, (_, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]));

describe('orderMoves', () => {
  it('needs no move for the right order', () => {
    expect(orderMoves(rising(6)).moves).toEqual([]);
    expect(orderMoves([]).moves).toEqual([]);
  });

  it('lets the arrows into one gap land in the order of the cards', () => {
    for (const n of [3, 4, 5, 6]) for (const p of perms(n)) {
      const { moves } = orderMoves(p);
      for (const a of moves) for (const b of moves) if (a.gap === b.gap && a.order < b.order) expect(a.tip, p.join()).toBeLessThanOrEqual(b.tip);
    }
    expect(orderMoves([2, 0, 4, 3, 1]).moves.filter((m) => m.sharing > 1).length).toBeGreaterThan(0);
  });

  it('moves only the two strays among ten cards with two runs in order', () => {
    // Runs 0-3 and 5-8 are right relative to each other; 9 sits first and 4 last.
    const given = [9, 0, 1, 2, 3, 5, 6, 7, 8, 4];
    const plan = orderMoves(given);
    expect(plan.moves).toHaveLength(2);
    expect(plan.stay.filter(Boolean)).toHaveLength(8);
    const [a, b] = plan.moves;
    expect([a!.from, a!.len, a!.after, a!.before]).toEqual([0, 1, 8, null]);
    expect([b!.from, b!.len, b!.after, b!.before]).toEqual([9, 1, 4, 5]);
    expect(applyMoves(given, plan)).toEqual(given.map((_, i) => i).sort((x, y) => given[x]! - given[y]!));
  });

  it('moves a swapped pair of blocks as one move', () => {
    const plan = orderMoves([3, 4, 5, 0, 1, 2]);
    expect(plan.moves).toHaveLength(1);
    expect(plan.moves[0]!.len).toBe(3);
  });

  it('puts the last card first and the first last in one move each way', () => {
    expect(orderMoves([5, 0, 1, 2, 3, 4]).moves).toHaveLength(1);
    expect(orderMoves([1, 2, 3, 4, 5, 0]).moves).toHaveLength(1);
  });

  it('counts an adjacent swap as one move', () => {
    expect(orderMoves([1, 0, 2, 3]).moves).toHaveLength(1);
    expect(orderMoves([0, 2, 1, 3]).moves).toHaveLength(1);
  });

  it('says which of two moves into one gap goes first', () => {
    // 0 and 3 stay at the ends; 2 and 1 both belong between them, apart from each other.
    const given = [2, 0, 3, 1];
    const plan = orderMoves(given);
    const shared = plan.moves.filter((m) => m.sharing === 2);
    expect(shared).toHaveLength(2);
    expect(shared.sort((a, b) => a.place - b.place).map((m) => m.order)).toEqual([1, 2]);
    expect(applyMoves(given, plan).map((i) => given[i])).toEqual([0, 1, 2, 3]);
  });

  it('needs n-1 moves for a full reversal', () => {
    for (let n = 2; n <= 7; n++) expect(orderMoves(rising(n).reverse()).moves).toHaveLength(n - 1);
  });

  it('has a right result and the fewest moves for every order of up to 6 cards', () => {
    for (let n = 1; n <= 6; n++) {
      for (const p of perms(n)) {
        const plan = orderMoves(p);
        expect(applyMoves(p, plan).map((i) => p[i])).toEqual(rising(n));
        expect(plan.moves.length).toBe(fewest(p));
      }
    }
  });

  it('keeps a right result for random longer orders, including past the exact search', () => {
    let seed = 7;
    const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
    for (let t = 0; t < 200; t++) {
      const n = 2 + Math.floor(rnd() * 20);
      const p = rising(n);
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j]!, p[i]!]; }
      const plan = orderMoves(p);
      expect(applyMoves(p, plan).map((i) => p[i])).toEqual(rising(n));
      for (const m of plan.moves) expect(m.tip).toBeGreaterThanOrEqual(0);
    }
  });

  it('lands the arrow inside its gap, next to the block', () => {
    const given = [9, 0, 1, 2, 3, 5, 6, 7, 8, 4];
    const [a, b] = orderMoves(given).moves;
    expect(a!.tip).toBe(9);
    expect(b!.tip).toBe(5);
  });
});

describe('assignSides', () => {
  it('gives arrows that cover the same stretch different sides', () => {
    const sides = assignSides(orderMoves([6, 0, 1, 2, 3, 4, 5]).moves.concat(orderMoves([1, 2, 3, 4, 5, 6, 0]).moves));
    expect(sides).toEqual([0, 1]);
  });

  it('puts two arrows that land on one boundary on different sides', () => {
    const plan = orderMoves([4, 0, 1, 5, 6, 2, 3]);
    const sides = assignSides(plan.moves)!;
    expect(plan.moves[0]!.tip).toBe(plan.moves[1]!.tip);
    expect(sides[0]).not.toBe(sides[1]);
  });

  it('gives up when three arrows cover one stretch', () => {
    expect(assignSides(orderMoves([2, 0, 6, 4, 5, 1, 3]).moves)).toBeNull();
  });
});

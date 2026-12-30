import { describe, expect, it } from 'vitest';
import type { PlayQuestion } from '../play';
import type { WrittenQuestion } from '../content';
import { mulberry32 } from '../../Exercises/rng';
import {
  StepSession, chooseReplayPool, composeRun, evaluateTestOut, isTyped, materialize, planStep, resumeCompat, rightPosition,
  testOutAllowed, testOutSet, updateCarryList, variety, type MaterializeContext,
} from '../steps';
import { playChoice, stepQuestions } from './helpers';

const written = stepQuestions('a');
const ctx = (seed: number, extra: Partial<MaterializeContext> = {}): MaterializeContext => ({ rng: mulberry32(seed), ...extra });
const play = (qs: WrittenQuestion[], seed = 1, extra: Partial<MaterializeContext> = {}): PlayQuestion[] =>
  qs.map((q, i) => materialize(q, ctx(seed + i, extra))).filter((q): q is PlayQuestion => !!q);
const stepOne = written.filter((q) => q.step === 'one');
const own8 = play(stepOne);
const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id);
const blanks = (id: string, o: Partial<Extract<PlayQuestion, { form: 'blanks' }>> = {}): PlayQuestion => ({
  form: 'blanks', id, kind: 'blanks', tier: 2, verses: [{ start: 1001003, end: 1001003 }], tokens: [{ text: 'a' }, { blank: 0 }], blanks: ['b'], help: 'bank', bank: ['b', 'c'], ...o,
});
const many = (n: number, o: Partial<Extract<PlayQuestion, { form: 'choice' }>> = {}) =>
  Array.from({ length: n }, (_, i) => playChoice(`c${i + 1}`, { verses: [{ start: 1002000 + i * 10, end: 1002000 + i * 10 }], tier: 1 + (i % 3), ...o }));

/** Play a session with a scripted answer function; returns the sequence of ids asked. */
function run(s: StepSession, answer: (id: string, n: number) => boolean, limit = 200): string[] {
  const asked: string[] = [];
  const seen = new Map<string, number>();
  while (s.current() && asked.length < limit) {
    const q = s.current()!;
    const n = (seen.get(q.id) ?? 0) + 1;
    seen.set(q.id, n);
    asked.push(q.id);
    s.answer({ firstTry: answer(q.id, n) });
    s.next();
  }
  return asked;
}

describe('materialize', () => {
  it('every written kind materializes; the id is the written key', () => {
    const forms = new Set(own8.map((q) => q.form));
    expect([...forms].sort()).toEqual(['choice', 'match', 'sequence', 'statement']);
    expect(ids(own8)).toEqual(stepOne.map((q) => q.key));
    for (const q of own8) { expect(q.why).toBeTruthy(); expect(q.verses.length).toBe(1); }
  });
  it('is deterministic for a seed and shuffles with another', () => {
    const q = stepOne[0]!;
    expect(materialize(q, ctx(5))).toEqual(materialize(q, ctx(5)));
    const outs = new Set(Array.from({ length: 12 }, (_, s) => JSON.stringify((materialize(q, ctx(s)) as { choices: string[] }).choices)));
    expect(outs.size).toBeGreaterThan(1);
  });
  it('keeps the right choice and the text', () => {
    for (let s = 0; s < 20; s++) {
      const m = materialize(stepOne[0]!, ctx(s)) as Extract<PlayQuestion, { form: 'choice' }>;
      expect(m.choices[m.correct]).toBe(stepOne[0]!.body!.right);
      expect(new Set(m.choices).size).toBe(4);
    }
  });
  it('the right position never repeats three times running', () => {
    const q = stepOne[0]!;
    const history: number[] = [];
    for (let s = 0; s < 200; s++) {
      const m = materialize(q, ctx(s, { history }))!;
      history.push(rightPosition(m)!);
    }
    for (let i = 2; i < history.length; i++) expect(history[i] === history[i - 1] && history[i] === history[i - 2]).toBe(false);
    expect(new Set(history).size).toBe(4);
  });
  it('typed form only when asked and available; it is harder', () => {
    const q = stepOne[0]!;
    const t = materialize(q, ctx(1, { typed: true })) as Extract<PlayQuestion, { form: 'choice' }>;
    expect(t.mode).toBe('typed'); expect(t.typed).toEqual(q.body!.typed); expect(t.harder).toBe(true); expect(isTyped(t)).toBe(true);
    expect((materialize(q, ctx(1)) as { mode?: string }).mode).toBeUndefined();
    const noTyped = { ...q, body: { ...q.body!, typed: undefined } };
    expect((materialize(noTyped, ctx(1, { typed: true })) as { mode?: string }).mode).toBeUndefined();
  });
  it('left out without words, an unknown kind or broken data', () => {
    const q = stepOne[0]!;
    expect(materialize({ ...q, body: undefined }, ctx(1))).toBeNull();
    expect(materialize({ ...q, kind: 'mystery' }, ctx(1))).toBeNull();
    expect(materialize({ ...q, body: { ...q.body!, wrong: [] } }, ctx(1))).toBeNull();
    const tf = stepOne[1]!;
    expect(materialize({ ...tf, data: { ...tf.data, answer: undefined } }, ctx(1))).toBeNull();
  });
  it('shown verses and the spare right side of a match', () => {
    const shown = [{ id: 1001001, text: 'Some words.' }];
    expect(materialize(stepOne[0]!, ctx(1, { shown }))!.show).toEqual(shown);
    const m = stepOne[3]!;
    const plain = materialize(m, ctx(1)) as Extract<PlayQuestion, { form: 'match' }>;
    expect(plain.spareRight).toBeUndefined();
    const own = m.body!.pairs!.map((p) => p[1]);
    const sp = materialize(m, ctx(1, { help: 'spareRight', rightPool: [...own, 'Other one', 'Other two'] })) as Extract<PlayQuestion, { form: 'match' }>;
    expect(sp.spareRight).toHaveLength(1);
    expect(own).not.toContain(sp.spareRight![0]);
    expect(sp.pairs.map((p) => p.join('|')).sort()).toEqual(m.body!.pairs!.map((p) => p.join('|')).sort());
  });
});

describe('composer', () => {
  const all = play(written.filter((q) => q.step === 'check'), 3, { typed: false });
  it('same seed, same order; another seed differs', () => {
    expect(ids(composeRun({ own: all, seed: 4 }).map((x) => x.q))).toEqual(ids(composeRun({ own: all, seed: 4 }).map((x) => x.q)));
    const orders = new Set(Array.from({ length: 8 }, (_, s) => ids(composeRun({ own: all, seed: s }).map((x) => x.q)).join()));
    expect(orders.size).toBeGreaterThan(1);
  });
  it('rules hold on a normal pool over many seeds', () => {
    for (let seed = 0; seed < 60; seed++) {
      const qs = composeRun({ own: all, seed }).map((x) => x.q);
      expect(qs.length).toBe(all.length);
      expect(qs[0]!.tier).toBe(1);
      const third = Math.ceil(qs.length / 3);
      expect(qs.slice(0, third).every((q) => q.tier < 3)).toBe(true);
      for (let i = 1; i < qs.length; i++) {
        expect(['match', 'sequence'].includes(qs[i]!.form) && ['match', 'sequence'].includes(qs[i - 1]!.form)).toBe(false);
        if (i > 1) expect(qs[i]!.kind === qs[i - 1]!.kind && qs[i]!.kind === qs[i - 2]!.kind).toBe(false);
      }
    }
  });
  it('nothing typed first; same verse at least three apart', () => {
    const typed = [...many(6), blanks('b1', { help: 'none' }), blanks('b2', { help: 'letters' }), blanks('b3', { help: 'verse', tier: 1 }), playChoice('t1', { mode: 'typed', typed: ['x'], tier: 1 })];
    for (let seed = 0; seed < 40; seed++) {
      const qs = composeRun({ own: typed, seed }).map((x) => x.q);
      expect(isTyped(qs[0]!)).toBe(false);
    }
    const kinds = ['choice', 'place', 'who_said'] as const;
    const same = Array.from({ length: 8 }, (_, i) => playChoice(`s${i}`, { verses: [{ start: 1001000 + (i % 4), end: 1001000 + (i % 4) }], kind: kinds[i % 3] }));
    for (let seed = 0; seed < 20; seed++) {
      const qs = composeRun({ own: same, seed }).map((x) => x.q);
      for (let i = 0; i < qs.length; i++) for (let k = 1; k <= 2 && i - k >= 0; k++) expect(qs[i]!.verses[0]!.start).not.toBe(qs[i - k]!.verses[0]!.start);
    }
  });
  it('relaxes but never drops or repeats a question', () => {
    const awkward: PlayQuestion[][] = [
      Array.from({ length: 10 }, (_, i) => ({ ...(own8.find((q) => q.form === 'match')!), id: `m${i}` })),
      Array.from({ length: 9 }, (_, i) => blanks(`t${i}`, { help: 'none' })),
      Array.from({ length: 15 }, (_, i) => playChoice(`x${i}`, { verses: [{ start: 1001001, end: 1001001 }] })),
      [playChoice('one')],
      [],
    ];
    for (const own of awkward) for (let seed = 0; seed < 5; seed++) {
      const got = ids(composeRun({ own, seed }).map((x) => x.q));
      expect([...got].sort()).toEqual(ids(own).sort());
    }
  });
  it('carry-in: at most 3, at positions 3, 7 and 11, own ones are not repeated', () => {
    const own = many(13);
    const carry = [playChoice('k1'), playChoice('k2'), playChoice('k3'), playChoice('k4'), playChoice('c2')];
    const run = composeRun({ own, carry, seed: 2 });
    expect(run).toHaveLength(16);
    const at = run.map((x, i) => (x.carry ? i + 1 : 0)).filter(Boolean);
    expect(at).toEqual([3, 7, 11]);
    expect(run.filter((x) => x.carry).map((x) => x.q.id)).toEqual(['k1', 'k2', 'k3']);
    expect(run.filter((x) => !x.carry).map((x) => x.q.id).sort()).toEqual(ids(own).sort());
    const short = composeRun({ own: many(4), carry: [playChoice('k1'), playChoice('k2'), playChoice('k3')], seed: 2 });
    expect(short).toHaveLength(7);
  });
  it('a run asks 15 at most', () => {
    expect(composeRun({ own: many(20), seed: 1 })).toHaveLength(15);
  });
});

describe('session', () => {
  const mk = (o: Partial<ConstructorParameters<typeof StepSession>[0]> = {}) => new StepSession({ stepKey: 'one', seed: 7, own: many(10), ...o });

  it('all right: done after one pass, perfect, counter 1..n', () => {
    const s = mk();
    const positions: number[] = [];
    while (s.current()) { positions.push(s.counter().position); expect(s.answer({ firstTry: true })).toEqual({ right: true, returnsLater: false }); s.next(); }
    expect(positions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(s.phase).toBe('done');
    const r = s.result();
    expect(r).toMatchObject({ ownRight: 10, ownAsked: 10, score: 100, perfect: true, missedIds: [], carryAnswered: [] });
  });
  it('same seed same run; replay of answers gives the same step', () => {
    const a = run(mk(), (id, n) => !(id === 'c3' && n === 1));
    const b = run(mk(), (id, n) => !(id === 'c3' && n === 1));
    expect(a).toEqual(b);
    expect(a.length).toBe(11);
  });
  it('a miss returns after at least 4 others, reshuffled, at most twice', () => {
    const s = mk({ own: many(14) });
    const target = s.current()!.id; // the first question: plenty of questions left after it
    const asked = run(s, (id) => id !== target);
    const at = asked.map((id, i) => (id === target ? i : -1)).filter((i) => i >= 0);
    expect(at).toHaveLength(3); // first time + two returns
    expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(5);
    expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(5);
    const r = s.result();
    expect(r.missedIds).toEqual([target]);
    expect(r.ownRight).toBe(13);
    expect(r.score).toBe(92);
    expect(s.phase).toBe('done'); // 11 of 12 is above 80%
  });
  it('a return is shown reshuffled and via regenerate when given', () => {
    const seen: string[] = [];
    const s = mk({ own: many(8), regenerate: (q, attempt) => { seen.push(`${q.id}:${attempt}`); return { ...q, ask: `again ${attempt}` } as PlayQuestion; } });
    const first = s.current()!;
    s.answer({ firstTry: false });
    expect(s.answer({ firstTry: true })).toEqual({ right: false, returnsLater: false }); // second answer on the same question is ignored
    s.next();
    const asked: PlayQuestion[] = [];
    while (s.current()) { asked.push(s.current()!); s.answer({ firstTry: true }); s.next(); }
    expect(seen).toEqual([`${first.id}:1`]);
    expect(asked.find((q) => q.id === first.id)).toMatchObject({ ask: 'again 1' });
  });
  it('the question on screen does not change under a miss: the remade one comes with the return', () => {
    const s = mk({ own: many(8), regenerate: (q, attempt) => ({ ...q, ask: `again ${attempt}` } as PlayQuestion) });
    const first = s.current()!;
    s.answer({ firstTry: false });
    expect(s.current()).toBe(first);
  });
  it('without regenerate a choice is reshuffled and still correct', () => {
    const s = mk({ own: [playChoice('only', { choices: ['w', 'x', 'y', 'z'], correct: 2 })] });
    s.answer({ firstTry: false }); s.next();
    const q = s.current() as Extract<PlayQuestion, { form: 'choice' }>;
    expect(q.choices[q.correct]).toBe('y');
  });
  it('a question missed three times is left and counts as missed', () => {
    const s = mk({ own: many(10) });
    const asked = run(s, (id) => id !== 'c1' && id !== 'c2'); // two always wrong: 8 of 10 = 80%, passes
    expect(asked.filter((id) => id === 'c1')).toHaveLength(3);
    expect(s.phase).toBe('done');
    expect(s.result()).toMatchObject({ ownRight: 8, score: 80 });
  });
  it('under 80%: a few more with only the open ones, until 80%', () => {
    const s = mk({ own: many(10) });
    const open = new Set(['c1', 'c2', 'c3']);
    let round = 0;
    const asked = run(s, (id, n) => { if (!open.has(id)) return true; if (n === 1) return false; return id === 'c1' || round > 0; });
    expect(asked.length).toBeGreaterThan(10);
    expect(s.phase).toBe('done');
    const r = s.result();
    expect(r.ownRight).toBe(7);
    expect(r.score).toBe(70); // returns and "a few more" never raise it
    expect(r.perfect).toBe(false);
    expect([...r.missedIds].sort()).toEqual(['c1', 'c2', 'c3']);
    void round;
  });
  it('phase is "more" with open questions only', () => {
    const s = mk({ own: many(10) });
    const bad = new Set(['c1', 'c2', 'c3']);
    let sawMore = false;
    const openAsked: string[] = [];
    let n = 0;
    while (s.current() && n++ < 300) {
      const q = s.current()!;
      if (s.phase === 'more') { sawMore = true; openAsked.push(q.id); }
      s.answer({ firstTry: !bad.has(q.id) || s.phase === 'more' && openAsked.length > 4 });
      s.next();
    }
    expect(sawMore).toBe(true);
    expect(openAsked.every((id) => bad.has(id))).toBe(true);
    expect(s.phase).toBe('done');
  });
  it('carry-in is not scored, stays on the list when missed, leaves when right', () => {
    const s = mk({ own: many(8), carry: [playChoice('k1'), playChoice('k2')] });
    const asked = run(s, (id) => id !== 'k1');
    expect(asked.filter((x) => x === 'k1').length).toBe(3);
    const r = s.result();
    expect(r).toMatchObject({ ownAsked: 8, ownRight: 8, score: 100, perfect: true, carryAnswered: expect.arrayContaining(['k1', 'k2']) });
    expect(r.missedIds).toEqual(['k1']);
    expect(updateCarryList(['k1', 'k2', 'z9'], r)).toEqual(['k1', 'z9']);
    // The total holds the carry-ins (review questions) from the start.
    expect(s.counter().total).toBe(10);
  });
  it('score counts first tries only, with returns', () => {
    const s = mk({ own: many(10) });
    run(s, (id, n) => !(['c1', 'c2'].includes(id) && n === 1));
    expect(s.result()).toMatchObject({ ownRight: 8, ownAsked: 10, score: 80, perfect: false });
    expect(s.missedFirstTry().sort()).toEqual(['c1', 'c2']);
  });
  it('a replay writes no carry list and is otherwise the same', () => {
    const s = mk({ replay: true });
    run(s, (id, n) => !(id === 'c1' && n === 1));
    expect(s.missedFirstTry()).toEqual([]);
    expect(s.result().missedIds).toEqual([]);
    expect(s.result().score).toBe(90);
  });
  it('an empty step is done at once', () => {
    const s = mk({ own: [] });
    expect(s.current()).toBeNull(); expect(s.phase).toBe('done');
  });
  it('resume at every position: snapshot, new session, restore, identical remaining sequence', () => {
    const script = (id: string, n: number) => !(['c2', 'c5', 'c6'].includes(id) && n <= 2) && !(id === 'k1' && n === 1);
    const opts = () => ({ stepKey: 'one', seed: 11, own: many(11), carry: [playChoice('k1'), playChoice('k2')] });
    const full = new StepSession(opts());
    const sequence: string[] = [];
    const counts = new Map<string, number>();
    const snaps: Array<{ done: Array<[string, 0 | 1]>; at: number; counter: { position: number; total: number } }> = [];
    while (full.current()) {
      const id = full.current()!.id;
      sequence.push(id);
      const n = (counts.get(id) ?? 0) + 1; counts.set(id, n);
      snaps.push({ done: full.snapshot().done, at: sequence.length - 1, counter: full.counter() });
      full.answer({ firstTry: script(id, n) });
      full.next();
    }
    expect(snaps.length).toBeGreaterThan(14);
    for (const sn of snaps) {
      const s2 = new StepSession({ ...opts(), restore: sn.done });
      expect(s2.counter()).toEqual(sn.counter);
      const rest: string[] = [];
      const c2 = new Map<string, number>();
      for (const [id] of sn.done) c2.set(id, (c2.get(id) ?? 0) + 1);
      while (s2.current()) {
        const id = s2.current()!.id; rest.push(id);
        const n = (c2.get(id) ?? 0) + 1; c2.set(id, n);
        s2.answer({ firstTry: script(id, n) }); s2.next();
      }
      expect(rest).toEqual(sequence.slice(sn.at));
      expect(s2.result()).toEqual(full.result());
    }
  });
  it('restore ignores answers for questions that are gone', () => {
    const s = mk({ restore: [['nope', 1], [mk().current()!.id, 1]] });
    expect(s.counter().position).toBe(2);
  });
  it('resume row has the stored fields', () => {
    const s = mk(); s.answer({ firstTry: true });
    expect(s.toResumeRow({ at: 't', revision: 1, bible: 'kjv' })).toEqual({
      at: 't', step: 'one', seed: 7, revision: 1, bible: 'kjv', done: [[expect.any(String), 1]], ids: expect.any(Array), carry: [], total: s.counter().total,
    });
  });
});

describe('resumeCompat', () => {
  const row = { revision: 1, bible: 'kjv', done: [['q001', 1], ['q002', 0], ['blanks.1', 1]] as Array<[string, 0 | 1]> };
  it('same content: resume; a changed revision or a missing written question: restart; only the Bible changed: made anew', () => {
    const base = { revision: 1, bible: 'kjv', writtenIds: ['q001', 'q002', 'q003'] };
    expect(resumeCompat(row, base)).toBe('resume');
    expect(resumeCompat(row, { ...base, revision: 2 })).toBe('restart');
    expect(resumeCompat(row, { ...base, bible: 'web' })).toBe('remake-made');
    expect(resumeCompat(row, { ...base, writtenIds: ['q002'] })).toBe('restart');
  });

  it('a stored made id that can no longer be made restarts the step', () => {
    const base = { revision: 1, bible: 'kjv', writtenIds: ['q001', 'q002'] };
    expect(resumeCompat(row, { ...base, madeOk: () => true })).toBe('resume');
    expect(resumeCompat(row, { ...base, madeOk: (id) => !id.startsWith('blanks.1') })).toBe('restart');
    const old = { ...row, done: [['next.1008004', 1], ['q001', 1]] as Array<[string, 0 | 1]> };
    expect(resumeCompat(old, { ...base, madeOk: (id) => !id.startsWith('next.') })).toBe('restart');
    // The stored ids of the run count too, not only the answered ones.
    expect(resumeCompat({ ...row, ids: ['q001', 'tells.e11'] }, { ...base, madeOk: (id) => !id.startsWith('tells.') })).toBe('restart');
  });
});

describe('test-out', () => {
  const pool = play(written.filter((q) => q.step === 'check'), 9, { typed: true });
  it('picks 8 of tier 2-3 without a word bank; typed forms first', () => {
    const withBank = [...pool, blanks('bk', { help: 'bank', tier: 3 })];
    const set = testOutSet(withBank, 1)!;
    expect(set).toHaveLength(8);
    expect(set.some((q) => q.id === 'bk')).toBe(false);
    expect(set.filter((q) => q.tier >= 2).length).toBe(Math.min(8, withBank.filter((q) => q.tier >= 2 && q.id !== 'bk').length));
    expect(isTyped(set[0]!)).toBe(false);
    expect(ids(testOutSet(withBank, 1)!)).toEqual(ids(set));
    const typedCount = set.filter(isTyped).length;
    expect(typedCount).toBeGreaterThan(0);
  });
  it('falls back to tier 1 and gives up under 6', () => {
    const t1 = many(8).map((q) => ({ ...q, tier: 1 }));
    expect(testOutSet(t1, 1)).toHaveLength(8);
    expect(testOutSet(t1.slice(0, 6), 1)).toHaveLength(6);
    expect(testOutSet(t1.slice(0, 5), 1)).toBeNull();
    expect(testOutSet([...t1.slice(0, 5), blanks('bk')], 1)).toBeNull();
  });
  it('passes with 7 of 8 first-try right; score capped at 90; misses go to the carry list', () => {
    const res = (right: number) => Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, firstTry: i < right }));
    expect(evaluateTestOut(res(8))).toMatchObject({ passed: true, score: 90, missedIds: [] });
    expect(evaluateTestOut(res(7))).toMatchObject({ passed: true, score: 87, missedIds: ['q7'] });
    expect(evaluateTestOut(res(6))).toMatchObject({ passed: false, score: 75 });
    expect(evaluateTestOut(res(6).slice(0, 6).map((r) => ({ ...r, firstTry: true }))).passed).toBe(true);
    expect(evaluateTestOut([])).toMatchObject({ passed: false, score: 0 });
  });
  it('one attempt per day', () => {
    const day = (iso: string) => Math.floor((Date.parse(iso) - 4 * 3600_000) / 86400_000);
    expect(testOutAllowed(undefined, '2026-01-02T10:00:00Z', day)).toBe(true);
    expect(testOutAllowed('2026-01-02T05:00:00Z', '2026-01-02T23:00:00Z', day)).toBe(false);
    expect(testOutAllowed('2026-01-02T05:00:00Z', '2026-01-03T05:00:00Z', day)).toBe(true);
  });
});

describe('replay and plan', () => {
  const item = (id: string, hasHarder = false) => ({ id, tier: 1, hasHarder });
  it('unused questions first, spare ones lead, then harder forms; written repeat when the pool is used up', () => {
    const w = ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => item(x, x === 'e'));
    const p = chooseReplayPool({ written: w, spare: [item('s1'), item('s2')], madeSeedsUsed: 2, lastRunIds: ['a', 'b', 'c', 'e'], seed: 1 });
    expect(p.ids.slice(0, 2).sort()).toEqual(['s1', 's2']);
    expect(p.ids.slice(2, 4).sort()).toEqual(['d', 'f']);
    expect(p.ids[4]).toBe('e');
    expect(p.harder).toEqual(['e']);
    expect(p.madeVariant).toBe(3);
    const used = chooseReplayPool({ written: w, spare: [], madeSeedsUsed: 0, lastRunIds: w.map((x) => x.id), seed: 1 });
    expect(used.ids.sort()).toEqual(w.map((x) => x.id).sort());
    expect(chooseReplayPool({ written: w, spare: [], madeSeedsUsed: 0, lastRunIds: [], seed: 1, limit: 4 }).ids).toHaveLength(4);
    expect(chooseReplayPool({ written: w, spare: [], madeSeedsUsed: 0, lastRunIds: [], seed: 5 })).toEqual(chooseReplayPool({ written: w, spare: [], madeSeedsUsed: 0, lastRunIds: [], seed: 5 }));
  });
  it('a step with too little text is skipped; made kinds fill up to 6', () => {
    const noText = (n: number) => stepOne.slice(0, n).map((q) => ({ ...q, body: undefined }));
    const full = planStep({ written: stepOne, fill: [{ kind: 'blanks', count: 2, help: 'bank' }] });
    expect(full).toMatchObject({ status: 'ok', planned: 10 });
    expect(full.writtenKeys).toHaveLength(8);
    const some = planStep({ written: [...noText(5), ...stepOne.slice(5)], fill: [{ kind: 'blanks', count: 1 }] });
    expect(some.writtenKeys).toHaveLength(3);
    expect(some.status).toBe('ok');
    expect(some.fill.reduce((n, f) => n + f.count, 0)).toBe(3); // topped up to 6
    expect(planStep({ written: noText(8), fill: [{ kind: 'blanks', count: 2 }] }).fill[0]!.count).toBe(6);
    expect(planStep({ written: noText(8), fill: [], madeAvailable: 4 }).status).toBe('skip');
    expect(planStep({ written: noText(8), fill: [], madeAvailable: 6 }).status).toBe('ok');
    const spare = [{ ...stepOne[0]!, key: 'q900', spare: true }];
    const sp = planStep({ written: [...stepOne, ...spare], fill: [] });
    expect(sp.spareKeys).toEqual(['q900']);
    expect(sp.writtenKeys).not.toContain('q900');
  });
  it('variety counts kinds', () => {
    expect(variety(own8)).toEqual({ kinds: { choice: 2, truefalse: 2, sequence: 2, match: 2 }, distinct: 4 });
  });
});

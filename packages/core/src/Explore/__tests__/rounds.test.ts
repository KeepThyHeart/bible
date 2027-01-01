import { describe, expect, it } from 'vitest';
import { ExploreProgressStore, parseProgress } from '../store';
import type { ExploreRecordPort } from '../store';
import { clearSummary, roundBadge, splitRoundBadge } from '../rounds';
import { nextLevel, levelReadiness } from '../rules';
import { memoryPort, stepBadge } from './helpers';

const B = 'kth.test';
const def = stepBadge();
const secA = def.sections[0]!;
const at = (min: number, day = 1) => `2026-02-${String(day).padStart(2, '0')}T10:${String(min).padStart(2, '0')}:00Z`;

type Port = ReturnType<typeof memoryPort>;
/** A device: its own rows, and a store with a fixed clock. */
function device(clock = at(0)) {
  const port = memoryPort();
  return { port, store: new ExploreProgressStore(port, () => clock) };
}
/** Sync: every row to the other side; per key the row with the later `at` wins. Both ways. */
function sync(a: Port, b: Port) {
  const merged = new Map(a.rows);
  for (const [k, r] of b.rows) {
    const cur = merged.get(k);
    const t = (x: typeof r) => Date.parse((x.value as { at?: string })?.at ?? '1970-01-01T00:00:00Z');
    if (!cur || t(r) > t(cur)) merged.set(k, r);
  }
  for (const p of [a, b]) { p.rows.clear(); for (const [k, r] of merged) p.rows.set(k, JSON.parse(JSON.stringify(r))); }
}
const keys = (p: Port) => [...p.rows.keys()].sort();
const award = (n: number) => ({ at: at(n), version: 1, sections: ['a'], score: 9, questions: 10, pass: 8 });

describe('round keys', () => {
  it('splits and builds the badge part', () => {
    expect(roundBadge(B, 0)).toBe(B);
    expect(roundBadge(B, 2)).toBe(`${B}~2`);
    expect(splitRoundBadge(`${B}~2`)).toEqual({ badge: B, round: 2 });
    expect(splitRoundBadge(B)).toEqual({ badge: B, round: 0 });
    expect(splitRoundBadge(`${B}~0`)).toBeNull();
    expect(splitRoundBadge('')).toBeNull();
  });
});

describe('old rows parse as before', () => {
  it('rows written by the earlier store functions load the same, with plain keys', async () => {
    const { port, store } = device();
    const old = (await import('./helpers')).section('x', { activities: [{ key: 'order', kind: 'order' }, { key: 'blanks', kind: 'blanks' }] });
    await store.finishActivity(B, old, 'order', 1, at(1));
    await store.finishActivity(B, old, 'blanks', 1, at(2));
    await store.addAward(B, 1, award(3));
    expect(keys(port)).toEqual(['activities\nkth.test/x/blanks', 'activities\nkth.test/x/order', 'awards\nkth.test/1', 'sections\nkth.test/x']);
    expect(port.rows.get('awards\nkth.test/1')!.value).toEqual(award(3));
    const p = await store.load();
    expect([...p.activities.keys()].sort()).toEqual(['kth.test/x/blanks', 'kth.test/x/order']);
    expect(p.sections.get('kth.test/x')).toEqual({ at: at(2), version: 1 });
    expect(p.awards.get('kth.test/1')).toEqual(award(3));
    expect(p.restarts.size).toBe(0);
    expect(p.keptAwards).toBeUndefined();
  });
  it('an award may carry stages; a malformed stages value is dropped', () => {
    const good = parseProgress({ awards: [{ key: `${B}/1`, value: { ...award(1), stages: [{ right: 8, asked: 10 }] } }] });
    expect(good.awards.get(`${B}/1`)!.stages).toEqual([{ right: 8, asked: 10 }]);
    expect(parseProgress({ awards: [{ key: `${B}/1`, value: { ...award(1), stages: [{ right: 'x' }] } }] }).awards.get(`${B}/1`)!.stages).toBeUndefined();
  });
  it('malformed rows of the new collections are ignored', () => {
    const p = parseProgress({
      steps: [{ key: `${B}/a/one`, value: { at: at(1), version: 1, how: 'played' } }, { key: `${B}/a/two`, value: { at: at(1), version: 1, how: 'dunno' } }, { key: `${B}/a`, value: { at: at(1), how: 'played' } }],
      best: [{ key: `${B}/a/one/90`, value: { at: at(1), right: 9, asked: 10 } }, { key: `${B}/a/one/x`, value: { at: at(1), right: 9, asked: 10 } }, { key: `${B}/a/two/80`, value: { at: at(1), right: 9, asked: 5 } }],
      reviews: [{ key: `${B}/a/4`, value: { at: at(1), version: 1, right: 1, asked: 2 } }, { key: `${B}/a/2`, value: { at: at(1), version: 1, right: 1, asked: 2 } }],
      stages: [{ key: `${B}/1/2`, value: { at: at(1), version: 1, right: 1, asked: 2, sections: ['a'] } }, { key: `${B}/1/3`, value: { at: at(1), version: 1, right: 1, asked: 2 } }],
      tries: [{ key: `${B}/1/2`, value: { at: at(1), weak: ['a'], scores: { a: [1, 2] } } }, { key: `${B}/1/3`, value: { at: at(1), weak: ['a'], scores: { a: [1] } } }],
      misses: [{ key: `${B}/a/q1`, value: { at: at(1), wrong: 1, right: 0 } }, { key: `${B}/a/q2`, value: { wrong: 1, right: 0 } }],
      resume: [{ key: `${B}/a`, value: { at: at(1), step: 'one', seed: 5, revision: 1, bible: 'KJV', done: [['q1', 1]] } }, { key: `${B}/1/2`, value: { at: at(1), step: 'one', seed: 5, revision: 1, bible: 'KJV', done: [['q1', 3]] } }],
      runs: [{ key: `${B}/a/one`, value: { at: at(1), n: 2, last: ['q1'] } }, { key: `${B}/a/two`, value: { at: at(1), n: -1, last: [] } }],
      restarts: [{ key: `${B}/0`, value: { at: at(1), awards: false } }, { key: `${B}/x`, value: { at: at(1), awards: false } }],
    });
    expect([...p.steps.keys()]).toEqual([`${B}/a/one`]);
    expect([...p.best.keys()]).toEqual([`${B}/a/one`]);
    expect([...p.reviews.keys()]).toEqual([`${B}/a/2`]);
    expect([...p.stages.keys()]).toEqual([`${B}/1/2`]);
    expect([...p.tries.keys()]).toEqual([`${B}/1/2`]);
    expect([...p.misses.keys()]).toEqual([`${B}/a/q1`]);
    expect([...p.resume.keys()]).toEqual([`${B}/a`]);
    expect([...p.runs.keys()]).toEqual([`${B}/a/one`]);
    expect(p.restarts.size).toBe(0);
  });
  it('a resume row keeps answers of every kind: missed, right, right after a look at the Study sheet', () => {
    const p = parseProgress({ resume: [{ key: `${B}/a/one`, value: { at: at(1), step: 'one', seed: 5, revision: 1, bible: 'KJV', done: [['q1', 0], ['q2', 1], ['q3', 2]] } }] });
    expect(p.resume.get(`${B}/a/one`)!.done).toEqual([['q1', 0], ['q2', 1], ['q3', 2]]);
  });
  it('test rows keep their flag', () => {
    const p = parseProgress({ steps: [{ key: `${B}/a/one`, value: { at: at(1), version: 1, how: 'played', test: true } }] });
    expect(p.steps.get(`${B}/a/one`)!.test).toBe(true);
  });
});

describe('writing steps, reviews and stages', () => {
  it('finishStep keeps the first finish and writes the section row with the last step', async () => {
    const { port, store } = device();
    expect(await store.finishStep(B, secA, 'one', 2, 'played', { at: at(1) })).toEqual({ step: true, section: false });
    expect(await store.finishStep(B, secA, 'one', 2, 'tested', { at: at(9) })).toEqual({ step: false, section: false });
    await store.finishStep(B, secA, 'two', 2, 'played', { at: at(2) });
    expect(await store.finishStep(B, secA, 'check', 2, 'played', { at: at(3) })).toEqual({ step: true, section: true });
    await store.finishStep(B, secA, 'check', 2, 'played', { at: at(8) });
    const p = await store.load();
    expect(p.steps.get(`${B}/a/one`)).toEqual({ at: at(1), version: 2, how: 'played' });
    expect(p.sections.get(`${B}/a`)!.at).toBe(at(3));
    expect([...port.rows.keys()].filter((k) => k.startsWith('sections')).length).toBe(1);
  });
  it('a skipped step is not required', async () => {
    const { store } = device();
    const skipped = new Set(['two']);
    await store.finishStep(B, secA, 'one', 2, 'played', { at: at(1), skipped });
    const r = await store.finishStep(B, secA, 'check', 2, 'played', { at: at(2), skipped });
    expect(r.section).toBe(true);
  });
  it('the test flag is written, and deleteTestRows removes only those', async () => {
    const { store } = device();
    store.setTesting(true);
    await store.finishStep(B, secA, 'one', 2, 'played', { at: at(1), test: true });
    await store.saveBest(B, 'a', 'one', 5, 10, { at: at(1), test: true });
    expect((await store.load()).steps.get(`${B}/a/one`)!.test).toBe(true);
    store.setTesting(false);
    await store.finishStep(B, secA, 'two', 2, 'played', { at: at(2) });
    expect((await store.load()).steps.has(`${B}/a/one`)).toBe(false);
    expect(await store.hasTestRows()).toBe(true);
    expect(await store.deleteTestRows()).toBe(2);
    expect(await store.hasTestRows()).toBe(false);
    const p = await store.load();
    expect([...p.steps.keys()]).toEqual([`${B}/a/two`]);
    expect(p.best.size).toBe(0);
  });
  it('reviews and stages are a union: the first row is kept', async () => {
    const { store } = device();
    expect(await store.addReview(B, 'a', 1, { right: 8, asked: 10 }, 2, { at: at(1) })).toBe(true);
    expect(await store.addReview(B, 'a', 1, { right: 10, asked: 10 }, 2, { at: at(2) })).toBe(false);
    expect(await store.addReview(B, 'a', 4, { right: 1, asked: 1 }, 2)).toBe(false);
    expect(await store.addStage(B, 1, 1, { right: 20, asked: 24, sections: ['a', 'b'] }, 2, { at: at(3) })).toBe(true);
    expect(await store.addStage(B, 1, 1, { right: 24, asked: 24, sections: ['a'] }, 2, { at: at(4) })).toBe(false);
    const p = await store.load();
    expect(p.reviews.get(`${B}/a/1`)!.right).toBe(8);
    expect(p.stages.get(`${B}/1/1`)!.sections).toEqual(['a', 'b']);
  });
  it('tries, resume and runs are last write; delete removes them', async () => {
    const { store } = device();
    await store.saveTry(B, 1, 1, { weak: ['a'], scores: { a: [3, 8] } }, { at: at(1) });
    await store.saveTry(B, 1, 1, { weak: [], scores: { a: [7, 8] } }, { at: at(2) });
    await store.saveResume(B, 'a', { step: 'one', seed: 3, revision: 1, bible: 'KJV', done: [['q1', 1]] }, { at: at(3) });
    await store.saveResume(B, '1/1', { step: '', seed: 3, revision: 1, bible: 'KJV', done: [] }, { at: at(3) });
    await store.saveRun(B, 'a', 'one', { n: 1, last: ['q1'] }, { at: at(4) });
    await store.saveRun(B, 'a', 'one', { n: 2, last: ['q2'] }, { at: at(5) });
    let p = await store.load();
    expect(p.tries.get(`${B}/1/1`)!.weak).toEqual([]);
    expect(p.resume.get(`${B}/a`)!.done).toEqual([['q1', 1]]);
    expect(p.resume.has(`${B}/1/1`)).toBe(true);
    expect(p.runs.get(`${B}/a/one`)!.n).toBe(2);
    await store.deleteTry(B, 1, 1); await store.deleteResume(B, 'a'); await store.deleteResume(B, '1/1');
    p = await store.load();
    expect(p.tries.size + p.resume.size).toBe(0);
  });
  it('misses: wrong counts up; a right answer settles the question and deletes the row', async () => {
    const { store } = device();
    await store.setMiss(B, 'a', 'q1', 'right'); // never missed: nothing
    expect((await store.load()).misses.size).toBe(0);
    await store.setMiss(B, 'a', 'q1', 'wrong', { at: at(1) });
    await store.setMiss(B, 'a', 'q1', 'wrong', { at: at(2) });
    expect((await store.load()).misses.get(`${B}/a/q1`)).toMatchObject({ wrong: 2, right: 0 });
    await store.setMiss(B, 'a', 'q1', 'right', { at: at(3) });
    expect((await store.load()).misses.get(`${B}/a/q1`)).toMatchObject({ wrong: 2, right: 1 });
    await store.setMiss(B, 'a', 'q1', 'right', { at: at(4) });
    expect((await store.load()).misses.size).toBe(0);
    await store.setMiss(B, 'a', 'q2', 'wrong');
    await store.clearMiss(B, 'a', 'q2');
    expect((await store.load()).misses.size).toBe(0);
  });
});

describe('best scores', () => {
  it('only a higher score writes; a lower or equal replay writes nothing', async () => {
    const { port, store } = device();
    expect(await store.saveBest(B, 'a', 'one', 11, 13, { at: at(1) })).toBe(true);
    const writes = port.writes;
    expect(await store.saveBest(B, 'a', 'one', 10, 13, { at: at(2) })).toBe(false);
    expect(await store.saveBest(B, 'a', 'one', 11, 13, { at: at(3) })).toBe(false);
    expect(port.writes).toBe(writes);
    expect(await store.saveBest(B, 'a', 'one', 13, 13, { at: at(4) })).toBe(true);
    expect(keys(port)).toEqual(['best\nkth.test/a/one/100', 'best\nkth.test/a/one/84']);
    const p = await store.load();
    expect(p.best.get(`${B}/a/one`)).toEqual({ at: at(4), right: 13, asked: 13 });
  });
  it('merges to the highest in either order', () => {
    const rows = [
      { key: `${B}/a/one/84`, value: { at: at(9), right: 11, asked: 13 } },
      { key: `${B}/a/one/92`, value: { at: at(1), right: 12, asked: 13 } },
      { key: `${B}/a/one/70`, value: { at: at(20), right: 7, asked: 10 } },
    ];
    for (const order of [rows, [...rows].reverse(), [rows[1]!, rows[2]!, rows[0]!]]) {
      expect(parseProgress({ best: order }).best.get(`${B}/a/one`)).toEqual({ at: at(1), right: 12, asked: 13 });
    }
  });
  it('two devices that both play: after a sync the highest shows, whichever syncs first', async () => {
    const a = device(); const b = device();
    await a.store.saveBest(B, 'a', 'one', 8, 10, { at: at(1) });
    await b.store.saveBest(B, 'a', 'one', 10, 10, { at: at(2) });
    sync(a.port, b.port);
    expect((await a.store.load()).best.get(`${B}/a/one`)!.right).toBe(10);
    expect(await a.store.saveBest(B, 'a', 'one', 9, 10)).toBe(false);
  });
  it('a tested-out score is capped (see testedScore) and a later full run can raise it', async () => {
    const { testedScore } = await import('../scores');
    const { store } = device();
    const t = testedScore(8, 8);
    expect(t.score).toBe(90);
    await store.saveBest(B, 'a', 'one', t.right, t.asked, { at: at(1) });
    await store.saveBest(B, 'a', 'one', 10, 10, { at: at(2) });
    const best = (await store.load()).best.get(`${B}/a/one`)!;
    expect(best.right / best.asked).toBe(1);
  });
});

describe('clear and start again', () => {
  async function seed(d: ReturnType<typeof device>, n = 5) {
    await d.store.finishStep(B, secA, 'one', 2, 'played', { at: at(n) });
    await d.store.saveBest(B, 'a', 'one', 9, 10, { at: at(n) });
    await d.store.addReview(B, 'a', 1, { right: 5, asked: 5 }, 2, { at: at(n) });
    await d.store.saveResume(B, 'a', { step: 'two', seed: 1, revision: 1, bible: 'KJV', done: [] }, { at: at(n) });
  }
  it('clears one badge: rows are deleted, the badge goes on, the next work uses round 1', async () => {
    const d = device(at(10));
    await seed(d);
    await d.store.finishStep('kth.other', { ...secA }, 'one', 2, 'played', { at: at(5) });
    const r = await d.store.clearBadge(B, { awards: false });
    expect(r).toEqual({ round: 1, at: at(10) });
    const p = await d.store.load();
    expect([...p.steps.keys()]).toEqual(['kth.other/a/one']); // other badge untouched
    expect(p.best.size + p.reviews.size + p.resume.size).toBe(0);
    expect(p.restarts.get(B)).toEqual({ round: 1, at: at(10), awards: false });
    expect(p.badges.get(B)!.on).toBe(true);
    await d.store.finishStep(B, secA, 'one', 2, 'played', { at: at(11) });
    expect(d.port.rows.has('steps\nkth.test~1/a/one')).toBe(true);
    expect([...(await d.store.load()).steps.keys()].sort()).toEqual(['kth.other/a/one', 'kth.test/a/one']);
    expect((await d.store.presentRound(B))).toBe(1);
  });
  it('the marker time is the later of now and the newest row of the badge', async () => {
    const d = device(at(10));
    await seed(d, 40);
    expect((await d.store.clearBadge(B, { awards: false })).at).toBe(at(40));
  });
  it('old rows from a second device stay gone; its later work is kept', async () => {
    const a = device(at(20)); const b = device(at(0));
    await seed(a, 5); await seed(b, 6);
    sync(a.port, b.port);
    await a.store.clearBadge(B, { awards: false }); // at(20)
    // b, offline, finishes another step after the clear (round 0 key, at after the marker) and an old one
    await b.store.finishStep(B, secA, 'two', 2, 'played', { at: at(30) });
    await b.store.saveBest(B, 'a', 'two', 7, 10, { at: at(30) });
    sync(a.port, b.port);
    const p = await a.store.load();
    expect([...p.steps.keys()]).toEqual([`${B}/a/two`]); // old step one is gone, the later one stays
    expect(p.best.get(`${B}/a/two`)!.right).toBe(7);
    expect(p.best.has(`${B}/a/one`)).toBe(false);
    expect(p.reviews.size).toBe(0);
    const p2 = await b.store.load();
    expect([...p2.steps.keys()]).toEqual([`${B}/a/two`]);
  });
  it('an old row that returns from elsewhere is ignored and deleted at the next load', async () => {
    const a = device(at(20));
    await seed(a, 5);
    const stale = new Map(a.port.rows);
    await a.store.clearBadge(B, { awards: false });
    for (const [k, r] of stale) a.port.rows.set(k, r); // synced back in
    expect((await a.store.load()).steps.size).toBe(0);
    expect([...a.port.rows.keys()].filter((k) => k.startsWith('steps'))).toEqual([]);
  });
  it('both devices clear: both write round 1 and their new work adds up', async () => {
    const a = device(at(20)); const b2 = device(at(22));
    await seed(a, 5); // both start from the same rows
    for (const [k, r] of a.port.rows) b2.port.rows.set(k, JSON.parse(JSON.stringify(r)));
    await a.store.clearBadge(B, { awards: false });
    await b2.store.clearBadge(B, { awards: false });
    expect(await a.store.presentRound(B)).toBe(1);
    expect(await b2.store.presentRound(B)).toBe(1);
    await a.store.finishStep(B, secA, 'one', 2, 'played', { at: at(30) });
    await b2.store.finishStep(B, secA, 'two', 2, 'played', { at: at(31) });
    sync(a.port, b2.port);
    const p = await a.store.load();
    expect([...p.steps.keys()].sort()).toEqual([`${B}/a/one`, `${B}/a/two`]);
    expect(p.restarts.get(B)!.round).toBe(1);
    expect([...a.port.rows.keys()].filter((k) => k.startsWith('restarts'))).toEqual(['restarts\nkth.test/1']);
  });
  it('clearing twice starts round 2 and removes round 1', async () => {
    const d = device(at(10));
    await seed(d);
    await d.store.clearBadge(B, { awards: false });
    await d.store.finishStep(B, secA, 'one', 2, 'played', { at: at(11) });
    const d2 = new ExploreProgressStore(d.port, () => at(12));
    expect((await d2.clearBadge(B, { awards: false })).round).toBe(2);
    const p = await d2.load();
    expect(p.steps.size).toBe(0);
    expect(p.restarts.get(B)!.round).toBe(2);
    await d2.finishStep(B, secA, 'two', 2, 'played', { at: at(13) });
    expect(d.port.rows.has('steps\nkth.test~2/a/two')).toBe(true);
    expect([...d.port.rows.keys()].filter((k) => k.startsWith('steps'))).toEqual(['steps\nkth.test~2/a/two']);
  });
  it('awards are kept unless asked to remove them; kept ones show, the level is earned anew', async () => {
    const d = device(at(10));
    await seed(d);
    await d.store.addAward(B, 1, award(6));
    await d.store.clearBadge(B, { awards: false });
    let p = await d.store.load();
    expect(p.awards.has(`${B}/1`)).toBe(true);
    expect(p.keptAwards!.has(`${B}/1`)).toBe(true);
    expect(nextLevel(def, p)!.level).toBe(1);
    expect(levelReadiness(def, def.levels[0]!, p).awarded).toBe(false);
    expect(await d.store.addAward(B, 1, award(15))).toBe(true); // earned again, present round
    expect(d.port.rows.has('awards\nkth.test~1/1')).toBe(true);
    p = await d.store.load();
    expect(p.awards.get(`${B}/1`)!.at).toBe(at(6)); // the first one is the one shown
    expect(p.keptAwards).toBeUndefined();
    // now with the checkbox
    await d.store.clearBadge(B, { awards: true, at: at(20) });
    p = await d.store.load();
    expect(p.awards.size).toBe(0);
    // an old award coming back from another device stays out
    d.port.rows.set(`awards\n${B}/1`, { collection: 'awards', key: `${B}/1`, value: award(25) });
    expect((await d.store.load()).awards.size).toBe(0);
    // and a new award in the new round counts
    await d.store.addAward(B, 1, award(40));
    expect((await d.store.load()).awards.get(`${B}/1`)!.at).toBe(at(40));
  });
  it('a failed save changes nothing', async () => {
    const d = device(at(10));
    await seed(d);
    const before = keys(d.port);
    const broken: ExploreRecordPort = {
      list: (c) => d.port.list(c), remove: (r) => d.port.remove(r),
      put: async () => { throw new Error('disk full'); },
    };
    await expect(new ExploreProgressStore(broken, () => at(10)).clearBadge(B, { awards: true })).rejects.toThrow('disk full');
    expect(keys(d.port)).toEqual(before);
    expect((await d.store.load()).steps.size).toBe(1);
  });
  it('keysFor lists every key of a badge across rounds', async () => {
    const d = device(at(10));
    await seed(d);
    await d.store.clearBadge(B, { awards: false });
    await d.store.finishStep(B, secA, 'one', 2, 'played', { at: at(11) });
    const list = await d.store.keysFor(B);
    expect(list.map((r) => r.key).sort()).toEqual(['kth.test/1', 'kth.test~1/a/one']);
  });
  it('clearSummary counts finished steps, sections touched and awards', async () => {
    const d = device(at(10));
    await d.store.finishStep(B, secA, 'one', 2, 'played', { at: at(1) });
    await d.store.finishStep(B, secA, 'two', 2, 'played', { at: at(2) });
    await d.store.finishStep(B, def.sections[1]!, 'one', 2, 'played', { at: at(3) });
    await d.store.addAward(B, 1, award(4));
    const s = clearSummary(def, await d.store.load());
    expect(s).toEqual({ finishedSteps: 3, sectionsTouched: 2, hasAwards: true, awardedLevels: [1], anything: true });
    await d.store.clearBadge(B, { awards: true });
    expect(clearSummary(def, await d.store.load()).anything).toBe(false);
  });
});

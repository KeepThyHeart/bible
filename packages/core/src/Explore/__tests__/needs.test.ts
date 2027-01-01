/** What a level needs and how far along the reader is; Home's tiles and Continue; the Study sheet's model. */
import { describe, expect, it } from 'vitest';
import { levelNeeds, badgeNeeds, nextChoice } from '../needs';
import { emptyProgress } from '../types';
import type { BadgeDef } from '../types';
import { B as MB, madeOpts } from './madeHarness';
import { exploreBadge, harness, makeClock, playOut } from './controllerHarness';
import { badge, finish, FIXTURE_STAGES, memoryPort, stepBadge } from './helpers';
import { id, outlineList, TEXT } from './makeFixture';

const NOW = '2026-03-02T10:00:00Z';
const def = (o: Partial<BadgeDef> = {}) => badge({ levels: [{ level: 1, electives: 3 }, { level: 2, electives: 6 }], ...o });
const needs = (d: BadgeDef, done: string[], level = 1) => levelNeeds(d, d.levels.find((l) => l.level === level)!, finish(emptyProgress(), d, done), NOW);

describe('what a level needs', () => {
  it('counts the required section and the electives to choose, and is at 0 when nothing is done', () => {
    const n = needs(def(), []);
    expect(n).toMatchObject({ level: 1, earned: false, choose: 3, chosen: 0, done: 0, total: 4, percent: 0, review: null });
    expect(n.required).toEqual([{ section: 's1', done: false }]);
    expect(n.groups.map((g) => [g.key, g.min, g.done])).toEqual([['g1', 1, 0], ['g2', 1, 0]]);
  });

  it('counts finished sections toward the total, electives only up to what is chosen', () => {
    const d = def();
    expect(needs(d, ['s1', 's2', 's6'])).toMatchObject({ done: 3, total: 4, chosen: 2 });
    const all = needs(d, ['s1', 's2', 's3', 's6', 's7']);
    expect(all).toMatchObject({ chosen: 3, done: 4, total: 4 }); // a fourth elective does not count
  });

  it('a group short of its minimum keeps its places: three from one group are not three of three', () => {
    const n = needs(def(), ['s1', 's2', 's3', 's4']);
    expect(n.groups.map((g) => g.done)).toEqual([3, 0]);
    expect(n.chosen).toBe(2); // one place is kept for the other group
    expect(n.done).toBe(3);
    expect(n.total).toBe(4);
  });

  it('percent counts sections only when the level has no reviews or stages', () => {
    const d = def();
    expect(needs(d, ['s1']).percent).toBe(25);
    expect(needs(d, ['s1', 's2', 's6', 's7']).percent).toBe(99); // never 100 before the award
  });

  it('percent follows the places a group keeps, not just any three electives', () => {
    // Three of four sections count: the other group's place is still open.
    expect(needs(def(), ['s1', 's2', 's3', 's4']).percent).toBeLessThan(99);
  });

  it('with reviews and stages: sections 60, short reviews 20, badge review 20; the review line names minutes', () => {
    const d = stepBadge({ levels: [{ level: 1, electives: 1, stages: FIXTURE_STAGES }, { level: 2, electives: 2 }] });
    const p = emptyProgress();
    for (const s of ['a', 'b']) for (const k of ['one', 'two', 'check']) p.steps.set(`${d.key}/${s}/${k}`, { at: NOW, version: 1, how: 'played' });
    const n = levelNeeds(d, d.levels[0]!, p, NOW);
    expect(n).toMatchObject({ done: 2, total: 2, percent: 60, review: { minutes: 75, passed: false } });
    expect(n.reviews).toEqual({ done: 0, total: 6, each: 3 });
    p.reviews.set(`${d.key}/a/1`, { at: NOW, version: 1, right: 1, asked: 1 });
    p.reviews.set(`${d.key}/b/1`, { at: NOW, version: 1, right: 1, asked: 1 });
    const later = levelNeeds(d, d.levels[0]!, p, NOW);
    expect(later.reviews.done).toBe(2);
    expect(later.percent).toBe(66); // 60 + 20 * 2/6
  });

  it('is 100 once earned, and lists every level in order', () => {
    const d = def();
    const p = finish(emptyProgress(), d, ['s1', 's2', 's6', 's7']);
    p.awards.set(`${d.key}/1`, { at: NOW, version: 1, sections: ['s1'], score: 9, questions: 10, pass: 8 });
    expect(levelNeeds(d, d.levels[0]!, p, NOW)).toMatchObject({ earned: true, percent: 100 });
    expect(badgeNeeds(d, p, NOW).map((n) => [n.level, n.earned])).toEqual([[1, true], [2, false]]);
  });
});

describe('what to choose next', () => {
  // s1 is required; s2-s5 are group g1, the others g2 (at least one from each for the patch).
  const next = (done: string[], level = 1, d = def()) => nextChoice(d, needs(d, done, level), (k) => done.includes(k));
  const inGroup = (g: string) => def().sections.filter((s) => s.group === g && !s.required).map((s) => s.key);

  it('nothing done: the required section and a free choice, each group short by its minimum', () => {
    const c = next([]);
    expect(c).toMatchObject({ required: ['s1'], choose: 3, free: 1, all: false });
    expect(c.groups).toEqual([{ key: 'g1', more: 1 }, { key: 'g2', more: 1 }]);
    expect(c.counts.sort()).toEqual(['s1', ...inGroup('g1'), ...inGroup('g2')].sort());
  });

  it('one minimum met and only the other group left: only its sections count now', () => {
    const [a, b, e] = inGroup('g1');
    const c = next(['s1', a!, b!, e!]);
    expect(c).toMatchObject({ required: [], choose: 1, free: 0, groups: [{ key: 'g2', more: 1 }] });
    expect(c.counts.sort()).toEqual(inGroup('g2').sort());
  });

  it('every section for the level done: nothing to choose, nothing counts', () => {
    expect(next(['s1', inGroup('g1')[0]!, inGroup('g2')[0]!, inGroup('g2')[1]!])).toMatchObject({ choose: 0, counts: [], groups: [] });
  });

  it('a later level without minimums: every section left counts; when none is to spare it says all', () => {
    const d = def(), done = ['s1', inGroup('g1')[0]!, inGroup('g2')[0]!, inGroup('g2')[1]!];
    const c = next(done, 2, d);
    // Two are asked from each group here; one of the second is done.
    expect(c).toMatchObject({ choose: 3 });
    expect(c.free + c.groups.reduce((a, g) => a + g.more, 0)).toBe(3);
    const left = d.sections.filter((s) => !s.required && !done.includes(s.key)).map((s) => s.key);
    expect(c.counts.sort()).toEqual(left.sort());
    expect(c.all).toBe(left.length <= 3);
    expect(next(d.sections.slice(0, d.sections.length - 1).map((s) => s.key), 2, { ...d, levels: [{ level: 1, electives: 3 }, { level: 2, electives: d.sections.length - 1 }] }).all).toBe(true);
  });
});

describe("Home: the badges' tiles and Continue", () => {
  const twoBadges = () => {
    const a = { ...stepBadge(), key: 'kth.a' }, b = { ...stepBadge(), key: 'kth.b' };
    const c = { ...stepBadge(), key: 'kth.c' };
    return { a, b, c, extra: { loadBadges: async () => [exploreBadge(a), exploreBadge(b), exploreBadge(c)] } };
  };

  it('starts with every badge not started, in the order given, and nothing to continue', async () => {
    const { a, extra } = twoBadges();
    const h = await harness({ def: a, extra });
    const home = h.ctl.homeModel();
    expect(home.tiles.map((t) => [t.badge, t.state, t.percent])).toEqual([['kth.a', 'notStarted', 0], ['kth.b', 'notStarted', 0], ['kth.c', 'notStarted', 0]]);
    expect(home.continue).toBeNull();
    expect(home.waiting).toBeNull();
    expect(home.reviews).toBeNull();
  });

  it('puts badges in progress first, the latest first; Continue goes to the one touched last', async () => {
    const { a, extra } = twoBadges();
    const h = await harness({ def: a, extra });
    const play = async (badgeKey: string, step: string) => { const r = await h.ctl.openStep(badgeKey, 'a', step); await playOut(r); await r.finish(); };
    await play('kth.b', 'one');
    h.clock.plusMinutes(10);
    await play('kth.c', 'one');
    const home = h.ctl.homeModel();
    expect(home.tiles.map((t) => [t.badge, t.state])).toEqual([['kth.c', 'inProgress'], ['kth.b', 'inProgress'], ['kth.a', 'notStarted']]);
    expect(home.continue).toMatchObject({ badge: 'kth.c', target: { type: 'step', section: 'a', step: 'two' } });
    expect(home.continue!.place).toBeUndefined();
  });

  it('Continue names a step left part-way, with the questions answered and the total', async () => {
    const { a, extra } = twoBadges();
    const h = await harness({ def: a, extra });
    const run = await h.ctl.openStep('kth.a', 'a', 'one');
    for (let i = 0; i < 3; i++) { run.answer({ firstTry: true }); run.next(); }
    await run.settled();
    const c = h.ctl.homeModel().continue!;
    expect(c).toMatchObject({ badge: 'kth.a', target: { type: 'step', section: 'a', step: 'one', resume: true }, place: { done: 3, total: run.counter().total } });
  });

  it('an earned badge comes after those in progress and before those not started', async () => {
    const port = memoryPort();
    const { a, extra } = twoBadges();
    await port.put([{ collection: 'awards', key: 'kth.c/1', value: { at: '2026-02-01T10:00:00Z', version: 2, sections: ['a'], score: 9, questions: 10, pass: 8 } }]);
    const h = await harness({ def: a, extra, port, clock: makeClock() });
    const r = await h.ctl.openStep('kth.b', 'a', 'one'); await playOut(r); await r.finish();
    expect(h.ctl.homeModel().tiles.map((t) => [t.badge, t.state, t.level])).toEqual([['kth.b', 'inProgress', 0], ['kth.c', 'earned', 1], ['kth.a', 'notStarted', 0]]);
  });
});

describe('the Study sheet', () => {
  const withList = () => {
    const o = madeOpts();
    return harness({ ...o, content: (b, s) => ({ ...o.content!(b, s)!, list: outlineList() }) });
  };

  it('gives the outline by parts with the verses of each line, the parts of the passage, the key verses', async () => {
    const h = await withList();
    const m = (await h.ctl.studyModel(MB, 'a', 'b'))!;
    expect(m.listType).toBe('events');
    expect(m.outline.map((g) => [g.key, g.title, g.items.length])).toEqual([['g1', 'The building', 3], ['g2', 'The warning', 3], ['g3', 'The waters', 3], ['g4', 'The shelter', 3]]);
    expect(m.outline[1]!.items[0]).toEqual({ key: 'e04', text: 'Corad warns of the flood', verseStart: id(4), verseEnd: id(4) });
    expect(m.parts.map((p) => [p.key, p.current])).toEqual([['a', false], ['b', true], ['c', false]]);
    expect(m.parts[1]!.ranges).toEqual([{ start: id(3), end: id(4) }]);
    expect(m.keyVerses).toEqual([{ start: id(1), end: id(1) }, { start: id(4), end: id(4) }]);
    expect(m.connected).toEqual([]);
  });

  it('a list without parts is one part without a title; no list, no outline; no step opened, no current part', async () => {
    const h = await harness(madeOpts());
    const m = (await h.ctl.studyModel(MB, 'a'))!;
    expect(m.outline).toHaveLength(1);
    expect(m.outline[0]!.title).toBeUndefined();
    expect(m.outline[0]!.items.length).toBeGreaterThan(2);
    expect(m.parts.some((p) => p.current)).toBe(false);
    const none = await harness({ ...madeOpts(), content: (b, s) => ({ ...madeOpts().content!(b, s)!, list: undefined }) });
    expect((await none.ctl.studyModel(MB, 'a'))!.outline).toEqual([]);
    expect(await h.ctl.studyModel(MB, 'nope')).toBeNull();
    expect(await h.ctl.studyModel('kth.none', 'a')).toBeNull();
  });

  it('reads a passage in order, in the version in use', async () => {
    const h = await harness(madeOpts());
    const vs = await h.ctl.passage([{ start: id(2), end: id(4) }]);
    expect(vs.map((v) => v.id)).toEqual([id(2), id(3), id(4)]);
    expect(vs.map((v) => v.text)).toEqual([TEXT[2], TEXT[3], TEXT[4]]);
    expect(vs[0]!.rich?.length).toBeGreaterThan(0);
  });
});

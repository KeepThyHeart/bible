import { describe, expect, it } from 'vitest';
import { awardFor, planReview, reviewSettings, scoreReview } from '../review';
import { award, badge, emptyProgress, finish, section, seq, T } from './helpers';

const def = badge();
const keysOf = (picks: Array<{ section: string }>) => picks.map((p) => p.section);

describe('review plan', () => {
  it('uses the level count, else the badge, else 10 and 8', () => {
    expect(reviewSettings(def, def.levels[0]!)).toEqual({ questions: 10, pass: 8 });
    expect(reviewSettings({ ...def, questions: 6, pass: 5 }, def.levels[0]!)).toEqual({ questions: 6, pass: 5 });
    expect(reviewSettings({ ...def, questions: 6, pass: 5 }, { level: 1, electives: 1, questions: 4, pass: 3 })).toEqual({ questions: 4, pass: 3 });
  });
  it('level 1, few sections: every section is asked, extra questions spread, kinds mixed, no pick repeated', () => {
    const p = finish(emptyProgress(), def, ['s1', 's2', 's3', 's6']);
    const plan = planReview(def, p, 1, seq(3))!;
    expect(plan.picks).toHaveLength(10);
    const per = new Map<string, number>();
    keysOf(plan.picks).forEach((k) => per.set(k, (per.get(k) ?? 0) + 1));
    expect([...per.keys()].sort()).toEqual(['s1', 's2', 's3', 's6']);
    expect(Math.max(...per.values()) - Math.min(...per.values())).toBeLessThanOrEqual(1);
    const ids = plan.picks.map((x) => `${x.section}/${x.kind}/${x.slot}`);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(plan.picks.map((x) => x.kind)).size).toBe(2);
    expect(plan.pass).toBe(8);
  });
  it('level 1, many sections: required first, count respected', () => {
    const big = badge({ questions: 5, pass: 4 });
    const p = finish(emptyProgress(), big, big.sections.map((s) => s.key));
    for (let seed = 1; seed < 20; seed++) {
      const plan = planReview(big, p, 1, seq(seed))!;
      expect(plan.picks).toHaveLength(5);
      expect(keysOf(plan.picks)).toContain('s1');
      expect(new Set(keysOf(plan.picks)).size).toBe(5);
    }
  });
  it('is deterministic for the same rng and varies with another', () => {
    const p = finish(emptyProgress(), def, def.sections.map((s) => s.key));
    expect(planReview(def, p, 1, seq(7))).toEqual(planReview(def, p, 1, seq(7)));
    expect(planReview(def, p, 1, seq(7))).not.toEqual(planReview(def, p, 1, seq(8)));
  });
  it('higher level: about half from electives finished since the last award', () => {
    const p = finish(emptyProgress(), def, ['s1', 's2', 's3', 's4', 's6', 's7'], 1);
    award(p, def, 1, 20);
    finish(p, def, ['s5', 's8', 's9', 's10'], 30); // recent
    for (let seed = 1; seed < 15; seed++) {
      const plan = planReview(def, p, 2, seq(seed))!;
      const recent = plan.picks.filter((x) => ['s5', 's8', 's9', 's10'].includes(x.section)).length;
      expect(plan.picks).toHaveLength(10);
      expect(recent).toBeGreaterThanOrEqual(5);
      expect(keysOf(plan.picks)).toContain('s1'); // unpicked sections come first for the rest, required among them
    }
  });
  it('higher level with nothing new falls back to older sections; a section finished before the award is not recent', () => {
    const p = finish(emptyProgress(), def, ['s1', 's2', 's3', 's6'], 1);
    award(p, def, 1, 20);
    const plan = planReview(def, p, 2, seq(2))!;
    expect(plan.picks.length).toBeGreaterThan(0);
    expect(new Set(keysOf(plan.picks)).size).toBe(4);
  });
  it('section review rules top up the drawn section and are carried into the plan', () => {
    const d = badge();
    d.sections[1] = { ...d.sections[1]!, review: { questions: 3, correct: 2 } };
    const p = finish(emptyProgress(), d, ['s1', 's2', 's3']);
    const plan = planReview(d, p, 1, seq(1))!;
    expect(plan.sectionRules).toEqual([{ section: 's2', questions: Math.max(3, plan.picks.filter((x) => x.section === 's2').length), correct: 2 }]);
    expect(plan.picks.filter((x) => x.section === 's2').length).toBeGreaterThanOrEqual(3);
    const notDrawn = planReview({ ...d, questions: 1, pass: 1 }, finish(emptyProgress(), d, ['s1', 's2']), 1, seq(1))!;
    expect(notDrawn.sectionRules).toEqual([]); // s2 not drawn: its rule does not apply
  });
  it('unknown level, nothing done and unplayable sections give no questions', () => {
    expect(planReview(def, emptyProgress(), 3 as 3, seq())!.picks).toHaveLength(0);
    expect(planReview({ ...def, levels: [] }, emptyProgress(), 1, seq())).toBeNull();
    const d = badge({ sections: [section('a', { activities: [{ key: 'x', kind: 'sing' }] })] });
    expect(planReview(d, finish(emptyProgress(), d, ['a']), 1, seq())!.picks).toHaveLength(0);
  });
});

describe('scoring', () => {
  const p = finish(emptyProgress(), def, ['s1', 's2', 's3', 's6']);
  const plan = planReview(def, p, 1, seq(3))!;
  it('only first-try answers count; pass at the mark, fail below', () => {
    const all = plan.picks.map(() => true);
    expect(scoreReview(plan, all)).toMatchObject({ score: 10, passed: true, missedSections: [] });
    const eight = all.map((_, i) => i >= 2);
    expect(scoreReview(plan, eight)).toMatchObject({ score: 8, passed: true });
    const seven = all.map((_, i) => i >= 3);
    const r = scoreReview(plan, seven);
    expect(r).toMatchObject({ score: 7, passed: false });
    expect(r.missedSections.length).toBeGreaterThan(0);
    expect(scoreReview(plan, [])).toMatchObject({ score: 0, passed: false });
  });
  it('a section rule can fail an otherwise passing review', () => {
    const d = badge();
    d.sections[1] = { ...d.sections[1]!, review: { questions: 2, correct: 2 } };
    const pl = planReview(d, finish(emptyProgress(), d, ['s1', 's2', 's3', 's6']), 1, seq(5))!;
    const miss = pl.picks.map((x) => x.section !== 's2' || x.slot > 0 ? true : false);
    const r = scoreReview(pl, miss);
    const s2Right = pl.picks.filter((x) => x.section === 's2' && x.slot > 0).length;
    expect(r.failedRules).toEqual([{ section: 's2', needed: 2, got: s2Right }]);
    expect(r.passed).toBe(false);
    expect(scoreReview(pl, pl.picks.map(() => true)).passed).toBe(true);
  });
  it('an empty plan never passes; the mark is capped at the questions asked', () => {
    expect(scoreReview({ ...plan, picks: [], pass: 0 }, []).passed).toBe(false);
    const d = badge();
    const one = planReview(d, finish(emptyProgress(), d, ['s1']), 1, seq())!;
    expect(one.picks).toHaveLength(4);
    expect(one.pass).toBe(4);
    expect(scoreReview(one, [true, true, true, true]).passed).toBe(true);
  });
  it('award row records the drawn sections and the score; nothing for a fail', () => {
    const r = scoreReview(plan, plan.picks.map(() => true));
    const row = awardFor(def, plan, r, T(40))!;
    expect(row).toMatchObject({ at: T(40), version: 1, score: 10, questions: 10, pass: 8 });
    expect(row.sections.sort()).toEqual(['s1', 's2', 's3', 's6']);
    expect(awardFor(def, plan, scoreReview(plan, []), T(40))).toBeNull();
  });
});

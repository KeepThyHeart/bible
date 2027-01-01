import { describe, expect, it } from 'vitest';
import {
  TESTED_CAP, hashId, isPerfect, perfectSections, pickReviewQuestions, reviewPartOf, reviewProgress, scoreStage, sectionScore, stageAfterTry,
  stepScore, testedScore,
} from '../pacing';
import { sectionStatus } from '../rules';
import { emptyProgress } from '../types';
import { stepBadge } from './helpers';

const B = 'kth.test';
const def = stepBadge();

describe('scores', () => {
  it('step score is whole percent rounded down', () => {
    expect(stepScore(11, 13)).toBe(84);
    expect(stepScore(13, 13)).toBe(100);
    expect(stepScore(0, 10)).toBe(0);
    expect(stepScore(0, 0)).toBe(0);
    expect(stepScore(2, 3)).toBe(66);
  });
  it('testing out is capped at 90 and the stored numbers say so', () => {
    expect(testedScore(8, 8)).toEqual({ right: 9, asked: 10, score: 90 });
    expect(stepScore(testedScore(8, 8).right, testedScore(8, 8).asked)).toBe(TESTED_CAP);
    expect(testedScore(7, 8)).toEqual({ right: 7, asked: 8, score: 87 });
  });
  it('perfect is 100', () => {
    expect(isPerfect(100)).toBe(true);
    expect(isPerfect(99)).toBe(false);
    expect(isPerfect(undefined)).toBe(false);
  });
  it('section score: mean of played steps rounded down; none played, none; skipped left out', () => {
    const p = emptyProgress();
    const a = def.sections[0]!;
    expect(sectionScore(B, a, p)).toBeUndefined();
    p.best.set(`${B}/a/one`, { at: 'x', right: 10, asked: 10 });
    p.best.set(`${B}/a/two`, { at: 'x', right: 8, asked: 10 });
    expect(sectionScore(B, a, p)).toBe(90);
    p.best.set(`${B}/a/check`, { at: 'x', right: 5, asked: 10 });
    expect(sectionScore(B, a, p)).toBe(76); // (100+80+50)/3 = 76.6
    expect(sectionScore(B, a, p, new Set(['check']))).toBe(90);
  });
  it('N of M sections perfect needs the section done and every step at 100', () => {
    const p = emptyProgress();
    for (const s of ['one', 'two', 'check']) p.best.set(`${B}/a/${s}`, { at: 'x', right: 10, asked: 10 });
    expect(perfectSections(def, p)).toEqual({ perfect: 0, total: 3 }); // not done
    for (const s of ['one', 'two', 'check']) p.steps.set(`${B}/a/${s}`, { at: 'x', version: 1, how: 'played' });
    expect(perfectSections(def, p)).toEqual({ perfect: 1, total: 3 });
    p.best.set(`${B}/a/two`, { at: 'x', right: 9, asked: 10 });
    expect(perfectSections(def, p).perfect).toBe(0);
  });
});

describe('stepped section status', () => {
  const a = def.sections[0]!;
  it('done with a section row; in progress with a step row or a resume row; counts steps', () => {
    const p = emptyProgress();
    expect(sectionStatus(B, a, p)).toMatchObject({ state: 'notStarted', finished: 0, total: 3 });
    p.resume.set(`${B}/a`, { at: '2026-01-01T00:00:00Z', step: 'one', seed: 1, revision: 1, bible: 'KJV', done: [] });
    expect(sectionStatus(B, a, p).state).toBe('inProgress');
    p.resume.clear();
    p.steps.set(`${B}/a/one`, { at: '2026-01-01T00:00:00Z', version: 1, how: 'played' });
    expect(sectionStatus(B, a, p)).toMatchObject({ state: 'inProgress', finished: 1, total: 3 });
    for (const s of ['two', 'check']) p.steps.set(`${B}/a/${s}`, { at: '2026-01-02T00:00:00Z', version: 1, how: 'played' });
    expect(sectionStatus(B, a, p)).toMatchObject({ state: 'done', doneAt: '2026-01-02T00:00:00Z' });
  });
  it('a skipped step is not required; a section row alone stays done (carryOver fills its steps)', () => {
    const p = emptyProgress();
    p.steps.set(`${B}/a/one`, { at: '2026-01-01T00:00:00Z', version: 1, how: 'played' });
    p.steps.set(`${B}/a/check`, { at: '2026-01-01T00:00:00Z', version: 1, how: 'played' });
    expect(sectionStatus(B, a, p, { skipped: new Set(['two']) })).toMatchObject({ state: 'done', total: 2 });
    const q = emptyProgress();
    q.sections.set(`${B}/a`, { at: '2025-01-01T00:00:00Z', version: 1 });
    expect(sectionStatus(B, a, q)).toMatchObject({ state: 'done', finished: 0, doneAt: '2025-01-01T00:00:00Z' });
    q.steps.set(`${B}/a/one`, { at: '2026-01-01T00:00:00Z', version: 1, how: 'played' });
    expect(sectionStatus(B, a, q)).toMatchObject({ state: 'done', finished: 1 });
  });
  it('needsReviews turns a done section into in progress until its reviews are there', () => {
    const p = emptyProgress();
    p.sections.set(`${B}/a`, { at: '2026-01-01T00:00:00Z', version: 1 });
    expect(sectionStatus(B, a, p, { needsReviews: 2 }).state).toBe('inProgress');
    p.reviews.set(`${B}/a/1`, { at: 'x', version: 1, right: 1, asked: 1 });
    expect(sectionStatus(B, a, p, { needsReviews: 2 }).state).toBe('inProgress');
    p.reviews.set(`${B}/a/2`, { at: 'x', version: 1, right: 1, asked: 1 });
    expect(sectionStatus(B, a, p, { needsReviews: 2 })).toMatchObject({ state: 'done', reviewsDone: 2 });
  });
});

describe('review questions', () => {
  const pool = Array.from({ length: 60 }, (_, i) => ({ id: `q${String(i + 1).padStart(3, '0')}`, tier: 1 + (i % 3), harder: i % 5 === 0 }));
  it('the hash split is stable and roughly even', () => {
    expect(hashId('q001')).toBe(hashId('q001'));
    expect(reviewPartOf('q001')).toBe(reviewPartOf('q001'));
    const counts = [0, 0, 0];
    for (const p of pool) counts[reviewPartOf(p.id) - 1]!++;
    expect(Math.min(...counts)).toBeGreaterThan(10);
  });
  it('three reviews share no question when nothing was missed', () => {
    const pick = (n: 1 | 2 | 3) => pickReviewQuestions({ pool, misses: new Set(), reviewNo: n, count: 12 });
    const [r1, r2, r3] = [pick(1), pick(2), pick(3)];
    for (const r of [r1, r2, r3]) { expect(r).toHaveLength(12); expect(new Set(r).size).toBe(12); }
    expect(r1.filter((id) => r2.includes(id) || r3.includes(id))).toEqual([]);
    expect(r2.filter((id) => r3.includes(id))).toEqual([]);
    expect(r1.every((id) => reviewPartOf(id) === 1)).toBe(true);
  });
  it('missed questions come first, at most half, and harder forms first among the rest', () => {
    const misses = new Set(pool.filter((p) => reviewPartOf(p.id) !== 2).slice(0, 20).map((p) => p.id));
    const r = pickReviewQuestions({ pool, misses, reviewNo: 2, count: 10 });
    expect(r.slice(0, 5).every((id) => misses.has(id))).toBe(true);
    expect(r.filter((id) => misses.has(id)).length).toBe(5);
    const rest = r.slice(5);
    expect(rest.every((id) => reviewPartOf(id) === 2 && !misses.has(id))).toBe(true);
    const harder = new Map(pool.map((p) => [p.id, !!p.harder]));
    const firstEasy = rest.findIndex((id) => !harder.get(id));
    expect(rest.slice(firstEasy < 0 ? rest.length : firstEasy).some((id) => harder.get(id))).toBe(false);
  });
  it('a small pool tops up from other parts and never repeats a question', () => {
    const small = pool.slice(0, 6);
    const r = pickReviewQuestions({ pool: small, misses: new Set(), reviewNo: 1, count: 10 });
    expect(r).toHaveLength(6);
    expect(new Set(r).size).toBe(6);
    expect(pickReviewQuestions({ pool: [], misses: new Set(), reviewNo: 1, count: 5 })).toEqual([]);
  });
  it('is deterministic', () => {
    const a = pickReviewQuestions({ pool, misses: new Set(['q003']), reviewNo: 3, count: 8 });
    const b = pickReviewQuestions({ pool: [...pool].reverse(), misses: new Set(['q003']), reviewNo: 3, count: 8 });
    expect(a).toEqual(b);
  });
  it('a review is done when each question has been right once; a miss returns at the end', () => {
    const ids = ['a', 'b', 'c'];
    expect(reviewProgress(ids, []).queue).toEqual(ids);
    let r = reviewProgress(ids, [['a', true], ['b', false]]);
    expect(r).toMatchObject({ queue: ['c', 'b'], done: false, firstTryRight: 1 });
    r = reviewProgress(ids, [['a', true], ['b', false], ['c', true], ['b', false], ['b', true]]);
    expect(r).toMatchObject({ queue: [], done: true, firstTryRight: 2, asked: 3 });
  });
});

describe('badge stage scoring', () => {
  it('passes on 80% overall with no section under 60%', () => {
    const s = scoreStage([{ section: 'a', right: 9, asked: 10 }, { section: 'b', right: 7, asked: 10 }, { section: 'c', right: 8, asked: 10 }]);
    expect(s).toMatchObject({ right: 24, asked: 30, percent: 80, passed: true, weak: ['b']});
  });
  it('fails with a section under 60% even at 80% overall', () => {
    const s = scoreStage([{ section: 'a', right: 10, asked: 10 }, { section: 'b', right: 10, asked: 10 }, { section: 'c', right: 5, asked: 10 }, { section: 'd', right: 10, asked: 10 }]);
    expect(s.percent).toBe(87);
    expect(s.passed).toBe(false);
    expect(s.weak).toEqual(['c']);
  });
  it('fails under 80% overall', () => {
    expect(scoreStage([{ section: 'a', right: 7, asked: 10 }, { section: 'b', right: 8, asked: 10 }]).passed).toBe(false);
    expect(scoreStage([]).passed).toBe(false);
  });
  it('a first try that passes leaves no weak parts', () => {
    const r = stageAfterTry(undefined, [{ section: 'a', right: 9, asked: 10 }, { section: 'b', right: 7, asked: 10 }]);
    expect(r).toEqual({ passed: true, weak: [], scores: { a: [9, 10], b: [7, 10] } });
  });
  it('only weak parts come back; the parts that were right stay right', () => {
    const first = stageAfterTry(undefined, [{ section: 'a', right: 9, asked: 10 }, { section: 'b', right: 5, asked: 10 }, { section: 'c', right: 6, asked: 10 }]);
    expect(first.passed).toBe(false);
    expect(first.weak).toEqual(['b', 'c']);
    const second = stageAfterTry(first, [{ section: 'b', right: 8, asked: 10 }, { section: 'c', right: 5, asked: 8 }]);
    expect(second.passed).toBe(false);
    expect(second.weak).toEqual(['c']);
    expect(second.scores).toEqual({ a: [9, 10], b: [8, 10], c: [5, 8] });
    // a right part asked again does not change
    const third = stageAfterTry(second, [{ section: 'a', right: 1, asked: 8 }, { section: 'c', right: 7, asked: 8 }]);
    expect(third).toEqual({ passed: true, weak: [], scores: { a: [9, 10], b: [8, 10], c: [7, 8] } });
  });
});

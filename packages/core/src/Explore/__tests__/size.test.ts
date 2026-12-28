import { describe, expect, it } from 'vitest';
import { badgePath, isOverviewSection, nextStepOf } from '../path';
import { sectionMinutes, sizeLine } from '../size';
import { emptyProgress } from '../types';
import type { BadgeDef, SectionDef } from '../types';
import { section, stepBadge, stepsOf } from './helpers';

const B = 'kth.test';
const sec = (key: string, steps: number, minutes: number, review: number, required = false): SectionDef =>
  section(key, { required, steps: Array.from({ length: steps }, (_, i) => ({ ...stepsOf()[0]!, key: `s${i}` })), minutes, reviewMinutes: review, activities: [] });

describe('size line', () => {
  it('a section is steps x 5 minutes x 1.1 plus three reviews', () => {
    expect(sectionMinutes(sec('x', 10, 50, 8)).learn).toBeCloseTo(55);
    expect(sectionMinutes(sec('x', 10, 50, 8)).reviews).toBe(24);
    const m = sectionMinutes(sec('y', 4, 0, 5));
    expect(m.learn).toBeCloseTo(4 * 5 * 1.1);
    expect(m.reviews).toBe(15);
  });
  it('a section without steps counts 15 minutes an activity and no reviews', () => {
    expect(sectionMinutes(section('old', { activities: [{ key: 'a', kind: 'order' }, { key: 'b', kind: 'blanks' }] }))).toEqual({ learn: 33, reviews: 0 });
  });
  it('hours, weeks and the shortest time for a three-stage badge', () => {
    // 1 required of 60 steps-minutes, 4 electives of 60: each (60*1.1 + 24) = 90 min; stages 3 x 40 = 120
    const def: BadgeDef = {
      key: B, version: 1, groups: [],
      levels: [{ level: 1, electives: 3, stages: [
        { stage: 1, minutes: 40, mix: 'sections', help: 'bank', needsReviews: 1, gapDays: 0 },
        { stage: 2, minutes: 40, mix: 'mixed', help: 'letters', needsReviews: 2, gapDays: 2 },
        { stage: 3, minutes: 40, mix: 'book', help: 'none', needsReviews: 3, gapDays: 2 },
      ] }, { level: 2, electives: 4, stages: [{ stage: 1, minutes: 30, mix: 'star', help: 'none', needsReviews: 3, gapDays: 0 }] }],
      sections: [sec('overview', 12, 60, 8, true), sec('a', 12, 60, 8), sec('b', 12, 60, 8), sec('c', 12, 60, 8), sec('d', 12, 60, 8)],
    };
    const s = sizeLine(def);
    const each = 60 * 1.1 + 24;
    expect(s.patchHours).toBeCloseTo((each * 4 + 120) / 60, 6); // 4 sections at 90 minutes + stages
    expect(s.patchRange.min).toBeCloseTo(s.patchHours, 6); // all electives equal
    expect(s.shown.hours).toBe(Math.round(s.patchHours));
    expect(s.silverHours).toBeCloseTo((each * 5 + 120 + 30) / 60, 6);
    expect(s.goldHours).toBeCloseTo((each * 5 + 150) / 60, 6);
    // 4 sections, two a day: last finish day 1; reviews at +7 -> day 8; stage gaps: 1+..., day 8 -> 9 days
    expect(s.minDays).toBe(9);
    expect(s.weeks).toBe(Math.max(Math.ceil(s.patchHours / 3.5), 2));
  });
  it('never under the shortest possible time', () => {
    const def = stepBadge({ levels: [{ level: 1, electives: 1, stages: [
      { stage: 1, minutes: 5, mix: 'sections', help: 'bank', needsReviews: 1, gapDays: 0 },
      { stage: 2, minutes: 5, mix: 'mixed', help: 'letters', needsReviews: 3, gapDays: 14 },
    ] }] });
    const s = sizeLine(def);
    expect(s.patchHours).toBeLessThan(3.5);
    expect(s.minDays).toBeGreaterThanOrEqual(15);
    expect(s.weeks).toBe(Math.ceil(s.minDays / 7));
    expect(s.silverHours).toBeUndefined();
  });
  it('a Genesis-like badge lands near 12 hours over 4 weeks and about 10 days at the least', () => {
    const rows: Array<[string, number, number, number, boolean]> = [
      ['overview', 12, 60, 8, true], ['creation', 14, 70, 10, true], ['fall', 14, 70, 10, false], ['cain-abel', 9, 45, 8, false],
      ['flood', 17, 85, 10, true], ['babel', 6, 30, 5, false], ['abram', 16, 80, 10, false], ['offering', 9, 45, 8, false],
      ['jacob-esau', 16, 80, 10, false], ['jacob-journey', 17, 85, 10, false], ['joseph', 18, 90, 10, false],
    ];
    const def: BadgeDef = {
      key: B, version: 1, groups: [],
      levels: [{ level: 1, electives: 3, stages: [
        { stage: 1, minutes: 40, mix: 'sections', help: 'bank', needsReviews: 1, gapDays: 0 },
        { stage: 2, minutes: 40, mix: 'mixed', help: 'letters', needsReviews: 2, gapDays: 2 },
        { stage: 3, minutes: 40, mix: 'book', help: 'none', needsReviews: 3, gapDays: 2 },
      ] }],
      sections: rows.map(([k, n, m, r, req]) => sec(k, n, m, r, req)),
    };
    const s = sizeLine(def);
    expect(s.shown.hours).toBeGreaterThanOrEqual(11);
    expect(s.shown.hours).toBeLessThanOrEqual(14);
    expect(s.shown.weeks).toBe(Math.ceil(s.patchHours / 3.5));
    expect(s.minDays).toBeGreaterThanOrEqual(9);
    expect(s.minDays).toBeLessThanOrEqual(11);
  });
});

describe('badge path', () => {
  const def = stepBadge();
  const now = '2026-05-10T12:00:00Z';
  const step = (p: ReturnType<typeof emptyProgress>, s: string, k: string) => p.steps.set(`${B}/${s}/${k}`, { at: '2026-05-01T10:00:00Z', version: 1, how: 'played' });
  it('overview is recognised by key', () => {
    expect(isOverviewSection(section('overview'))).toBe(true);
    expect(isOverviewSection(section('genesis.overview'))).toBe(true);
    expect(isOverviewSection(section('flood'))).toBe(false);
  });
  it('a new badge continues with the first step of the first section', () => {
    const path = badgePath(def, emptyProgress(), now, { tz: () => 0 });
    expect(path.continue).toEqual({ type: 'step', section: 'a', step: 'one', resume: false });
    expect(path.items.map((i) => i.kind)).toEqual(['sections', 'sectionReviews', 'stages']);
    expect(path.items[0]).toMatchObject({ done: 0, total: 2, state: 'todo' });
    expect(path.items[1]).toMatchObject({ done: 0, total: 6 });
    expect(path.items[2]).toMatchObject({ parts: 3, passed: 0, minutes: 25 });
  });
  it('a half-finished step wins; the check comes last', () => {
    const p = emptyProgress();
    step(p, 'a', 'one');
    p.resume.set(`${B}/a`, { at: '2026-05-02T10:00:00Z', step: 'two', seed: 1, revision: 1, bible: 'KJV', done: [] });
    expect(badgePath(def, p, now, { tz: () => 0 }).continue).toEqual({ type: 'step', section: 'a', step: 'two', resume: true });
    p.resume.clear();
    expect(badgePath(def, p, now, { tz: () => 0 }).continue).toEqual({ type: 'step', section: 'a', step: 'two', resume: false });
    step(p, 'a', 'two');
    expect(badgePath(def, p, now, { tz: () => 0 }).continue).toEqual({ type: 'step', section: 'a', step: 'check', resume: false });
  });
  it('a check held by the daily limit is skipped for the next section', () => {
    const p = emptyProgress();
    step(p, 'a', 'one'); step(p, 'a', 'two');
    p.sections.set('kth.x/1', { at: '2026-05-10T08:00:00Z', version: 1 });
    p.sections.set('kth.x/2', { at: '2026-05-10T09:00:00Z', version: 1 });
    expect(badgePath(def, p, now, { tz: () => 0 }).continue).toEqual({ type: 'step', section: 'b', step: 'one', resume: false });
    expect(badgePath(def, p, now, { tz: () => 0, testing: true }).continue).toEqual({ type: 'step', section: 'a', step: 'check', resume: false });
  });
  it('after the sections: a due review, then an open stage', () => {
    const p = emptyProgress();
    for (const s of ['a', 'b']) p.sections.set(`${B}/${s}`, { at: '2026-05-01T10:00:00Z', version: 1 });
    for (const s of ['a', 'b', 'c']) p.sections.set(`${B}/${s}`, { at: '2026-05-01T10:00:00Z', version: 1 });
    const t = badgePath(def, p, now, { tz: () => 0 });
    expect(t.continue).toEqual({ type: 'review', section: 'a', n: 1 });
    for (const s of ['a', 'b', 'c']) p.reviews.set(`${B}/${s}/1`, { at: '2026-05-02T10:00:00Z', version: 1, right: 5, asked: 5 });
    expect(badgePath(def, p, '2026-05-02T12:00:00Z', { tz: () => 0 }).continue).toEqual({ type: 'stage', level: 1, stage: 1 });
    expect(badgePath(def, p, now, { tz: () => 0 }).items.find((i) => i.kind === 'sectionReviews')).toMatchObject({ done: 2, total: 6 });
  });
  it('nextStepOf puts the check last', () => {
    const p = emptyProgress();
    expect(nextStepOf(B, def.sections[0]!, p)!.key).toBe('one');
  });
});

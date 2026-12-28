import { describe, expect, it } from 'vitest';
import {
  checkStepOpen, dayIndex, dayStartMs, sectionReviewsDue, sectionsFinishedToday, stageStatus, tryOpensDay,
} from '../pacing';
import type { TzOffset } from '../pacing';
import { parseProgress } from '../store';
import { emptyProgress } from '../types';
import type { BadgeDef, ExploreProgress, StageDef } from '../types';
import { FIXTURE_STAGES, stepBadge } from './helpers';

const B = 'kth.test';
const utc: TzOffset = () => 0;
const east = (m: number): TzOffset => () => m;
/** Europe-like: +60 until 2026-03-29T01:00Z, then +120. */
const euro: TzOffset = (t) => (t < Date.UTC(2026, 2, 29, 1) ? 60 : 120);
const iso = (d: string, hm = '12:00') => `${d}T${hm}:00Z`;
const dayOf = (d: string, hm = '12:00', tz = utc) => dayIndex(iso(d, hm), tz);

describe('days', () => {
  it('start at 04:00: 03:59 is still yesterday', () => {
    expect(dayOf('2026-03-10', '03:59')).toBe(dayOf('2026-03-09', '23:00'));
    expect(dayOf('2026-03-10', '04:00')).toBe(dayOf('2026-03-09', '23:00') + 1);
    expect(dayOf('2026-03-10', '04:00')).toBe(dayOf('2026-03-10', '23:59'));
  });
  it('follows the zone of the device', () => {
    // 02:59Z is 03:59 local in +60: still the day before; 03:00Z is 04:00 local.
    expect(dayOf('2026-03-10', '02:59', east(60))).toBe(dayOf('2026-03-09', '12:00', east(60)));
    expect(dayOf('2026-03-10', '03:00', east(60))).toBe(dayOf('2026-03-09', '12:00', east(60)) + 1);
  });
  it('a summer-time change moves the boundary with the clock on the wall', () => {
    // Before the change 04:00 local is 03:00Z; after it, 02:00Z.
    expect(dayOf('2026-03-28', '02:59', euro)).toBe(dayOf('2026-03-27', '12:00', euro));
    expect(dayOf('2026-03-28', '03:00', euro)).toBe(dayOf('2026-03-27', '12:00', euro) + 1);
    expect(dayOf('2026-03-29', '01:59', euro)).toBe(dayOf('2026-03-28', '12:00', euro)); // 02:59 local, same day
    expect(dayOf('2026-03-30', '01:59', euro)).toBe(dayOf('2026-03-29', '12:00', euro)); // 03:59 local after the change
    expect(dayOf('2026-03-30', '02:00', euro)).toBe(dayOf('2026-03-29', '12:00', euro) + 1);
    // a late evening and the small hours after are one day, across the change
    expect(dayOf('2026-03-28', '21:00', euro)).toBe(dayOf('2026-03-29', '01:30', euro));
  });
  it('dayStartMs is 04:00 local', () => {
    const d = dayOf('2026-03-10', '12:00', east(120));
    expect(new Date(dayStartMs(d, east(120))).toISOString()).toBe('2026-03-10T02:00:00.000Z');
    const e = dayOf('2026-03-30', '12:00', euro);
    expect(new Date(dayStartMs(e, euro)).toISOString()).toBe('2026-03-30T02:00:00.000Z');
    expect(dayIndex(dayStartMs(e, euro), euro)).toBe(e);
    expect(dayIndex(dayStartMs(e, euro) - 1, euro)).toBe(e - 1);
  });
});

function withSections(rows: Array<[string, string]>): ExploreProgress {
  return parseProgress({ sections: rows.map(([k, at]) => ({ key: k, value: { at, version: 1 } })) });
}

describe('daily limit', () => {
  const now = iso('2026-05-10', '15:00');
  it('holds back the check of a third section, across badges', () => {
    const p = withSections([[`${B}/a`, iso('2026-05-10', '08:00')], ['kth.other/x', iso('2026-05-10', '09:00')]]);
    expect(sectionsFinishedToday(p, now, utc)).toBe(2);
    const r = checkStepOpen(p, now, false, utc);
    expect(r.open).toBe(false);
    expect(r.opensDay).toBe(dayIndex(now, utc) + 1);
    expect(checkStepOpen(p, now, true, utc).open).toBe(true); // testing
    expect(checkStepOpen(p, iso('2026-05-11', '04:00'), false, utc).open).toBe(true); // next day
    expect(checkStepOpen(p, now, false, utc, { badge: B, section: 'a' }).open).toBe(true); // already done: not held
  });
  it('one section a day leaves everything open', () => {
    expect(checkStepOpen(withSections([[`${B}/a`, iso('2026-05-10', '08:00')]]), now, false, utc).open).toBe(true);
  });
  it('rows from two devices both count (four may be finished)', () => {
    const dev1 = [{ key: `${B}/a`, value: { at: iso('2026-05-10', '08:00'), version: 1 } }];
    const dev2 = [{ key: `${B}/b`, value: { at: iso('2026-05-10', '09:00'), version: 1 } }];
    const p = parseProgress({ sections: [...dev1, ...dev2] });
    expect(checkStepOpen(p, now, false, utc).open).toBe(false);
    const four = parseProgress({ sections: ['a', 'b', 'c', 'd'].map((k, i) => ({ key: `${B}/${k}`, value: { at: iso('2026-05-10', `0${5 + i}:00`), version: 1 } })) });
    expect(sectionsFinishedToday(four, now, utc)).toBe(4);
  });
  it('days are read in the zone of the device now', () => {
    const rows: Array<[string, string]> = [[`${B}/a`, iso('2026-05-10', '10:00')], [`${B}/b`, iso('2026-05-10', '20:00')]];
    const p = withSections(rows);
    const at = iso('2026-05-10', '22:00');
    expect(sectionsFinishedToday(p, at, utc)).toBe(2);
    // moved east (+600): the rows are 20:00 on the 10th and 06:00 on the 11th; now is 08:00 on the 11th
    expect(sectionsFinishedToday(p, at, east(600))).toBe(1);
    // moved west (-480): 02:00 and 12:00 on the 10th; now 14:00 the 10th. The first is before 04:00: yesterday
    expect(sectionsFinishedToday(p, at, east(-480))).toBe(1);
  });
  it('a row dated 2030 and a clock set back a year do not hold anything back', () => {
    const future = withSections([[`${B}/a`, '2030-01-01T10:00:00Z'], [`${B}/b`, '2030-01-01T11:00:00Z'], [`${B}/c`, iso('2026-05-10', '08:00')]]);
    expect(sectionsFinishedToday(future, now, utc)).toBe(1);
    expect(checkStepOpen(future, now, false, utc).open).toBe(true);
    const back = withSections([[`${B}/a`, iso('2026-05-10', '08:00')], [`${B}/b`, iso('2026-05-10', '09:00')]]);
    expect(checkStepOpen(back, iso('2025-05-10', '10:00'), false, utc).open).toBe(true);
  });
  it('a row less than a day ahead still counts (small clock skew)', () => {
    const p = withSections([[`${B}/a`, iso('2026-05-10', '16:00')], [`${B}/b`, iso('2026-05-10', '17:00')]]);
    expect(checkStepOpen(p, now, false, utc).open).toBe(false);
  });
});

const def = stepBadge();
/** Section a finished (short-version style row) at `at`. */
function doneSections(at: Record<string, string>, reviews: Record<string, string> = {}): ExploreProgress {
  const p = emptyProgress();
  for (const [s, t] of Object.entries(at)) p.sections.set(`${B}/${s}`, { at: t, version: 1 });
  for (const [k, t] of Object.entries(reviews)) p.reviews.set(`${B}/${k}`, { at: t, version: 1, right: 5, asked: 5 });
  return p;
}
const days = (r: ReturnType<typeof sectionReviewsDue>, s = 'a') => r.sections.find((x) => x.section === s)!.reviews;

describe('section reviews', () => {
  it('are due 1, 3 and 7 days after the finish day', () => {
    const p = doneSections({ a: iso('2026-05-10', '08:00') });
    const base = dayIndex(iso('2026-05-10'), utc);
    const r = sectionReviewsDue(def, p, iso('2026-05-10', '20:00'), false, utc);
    expect(days(r)).toEqual([
      { n: 1, dueDay: base + 1, state: 'waiting' }, { n: 2, dueDay: base + 3, state: 'future' }, { n: 3, dueDay: base + 7, state: 'future' },
    ]);
    expect(r.nextReviewDay).toBe(base + 1);
    expect(r.dueCount).toBe(0);
    const tomorrow = sectionReviewsDue(def, p, iso('2026-05-11', '10:00'), false, utc);
    expect(days(tomorrow)[0]!.state).toBe('due');
    expect(tomorrow.dueCount).toBe(1);
    expect(tomorrow.nextReviewDay).toBeUndefined();
  });
  it('a section not done has none; a section without steps has none', () => {
    const old = { ...def, sections: [{ ...def.sections[0]!, steps: undefined }, def.sections[1]!] } as BadgeDef;
    const p = doneSections({ a: iso('2026-05-10', '08:00') });
    expect(sectionReviewsDue(old, p, iso('2026-05-20'), false, utc).sections).toEqual([]);
  });
  it('a done review makes the next wait at least 1 and 2 days after it (late reviews keep their gaps)', () => {
    const f = dayIndex(iso('2026-05-10'), utc);
    // review 1 taken late, on day f+5 -> review 2 due f+6 (not f+3); taken on f+6 -> review 3 due f+8 (not f+7)
    const p = doneSections({ a: iso('2026-05-10', '08:00') }, { 'a/1': iso('2026-05-15', '10:00'), 'a/2': iso('2026-05-16', '10:00') });
    const r = days(sectionReviewsDue(def, p, iso('2026-05-16', '12:00'), false, utc));
    expect(r.map((x) => x.dueDay)).toEqual([f + 1, f + 6, f + 8]);
    expect(r.map((x) => x.state)).toEqual(['done', 'done', 'waiting']);
    // review 2 on time: still the base days
    const q = doneSections({ a: iso('2026-05-10', '08:00') }, { 'a/1': iso('2026-05-11', '10:00') });
    expect(days(sectionReviewsDue(def, q, iso('2026-05-12'), false, utc)).map((x) => x.dueDay)).toEqual([f + 1, f + 3, f + 7]);
  });
  it('a late section waits only for its base days when the earlier review was long ago', () => {
    const p = doneSections({ a: iso('2026-05-10', '08:00') }, { 'a/1': iso('2026-05-11', '10:00') });
    const r = sectionReviewsDue(def, p, iso('2026-07-01'), false, utc);
    expect(days(r).map((x) => x.state)).toEqual(['done', 'due', 'future']);
  });
  it('testing skips the waits but a review still needs the one before it', () => {
    const p = doneSections({ a: iso('2026-05-10', '08:00') });
    const r = sectionReviewsDue(def, p, iso('2026-05-10', '09:00'), true, utc);
    expect(days(r).map((x) => x.state)).toEqual(['due', 'future', 'future']);
  });
  it('a short-version section is reviewed from its row date', () => {
    const p = doneSections({ b: iso('2026-01-02') });
    const r = sectionReviewsDue(def, p, iso('2026-05-10'), false, utc);
    expect(days(r, 'b').map((x) => x.state)).toEqual(['due', 'future', 'future']);
  });
  it('a row dated 2030 or a clock set back: the wait counts as over', () => {
    const p = doneSections({ a: '2030-05-10T08:00:00Z' }, { 'a/1': '2030-05-11T08:00:00Z' });
    const r = days(sectionReviewsDue(def, p, iso('2026-05-10'), false, utc));
    expect(r.map((x) => x.state)).toEqual(['done', 'due', 'future']);
    const back = doneSections({ a: iso('2026-05-10') });
    expect(days(sectionReviewsDue(def, back, iso('2025-05-10'), false, utc))[0]!.state).toBe('due');
  });
  it('several sections: nextReviewDay is the soonest wait', () => {
    const p = doneSections({ a: iso('2026-05-10', '08:00'), b: iso('2026-05-12', '08:00') });
    const base = dayIndex(iso('2026-05-10'), utc);
    const r = sectionReviewsDue(def, p, iso('2026-05-12', '20:00'), false, utc);
    expect(r.dueCount).toBe(1); // a review 1
    expect(r.nextReviewDay).toBe(base + 3); // b's review 1 (finished on f+2); a's review 2 is 'future'
  });
});

/** Sections a and b done; reviews 1..n done for both, at day offsets given. */
function ready(reviewsEach: number, extra: Partial<ExploreProgress> = {}): ExploreProgress {
  const p = emptyProgress();
  for (const s of ['a', 'b']) {
    p.sections.set(`${B}/${s}`, { at: iso('2026-05-01'), version: 1 });
    for (let n = 1; n <= reviewsEach; n++) p.reviews.set(`${B}/${s}/${n}`, { at: iso('2026-05-02'), version: 1, right: 5, asked: 5 });
  }
  return Object.assign(p, extra);
}
const passed = (_stage: number, at: string) => ({ at, version: 1, right: 20, asked: 24, sections: ['a', 'b'] });
const lvl1 = def.levels[0]!;
const states = (p: ExploreProgress, now: string, testing = false, level = lvl1, d = def) => stageStatus(d, level, p, now, testing, utc).map((s) => s.state);

describe('badge stages', () => {
  it('are locked until the level\'s sections are done and each has enough reviews', () => {
    const none = emptyProgress();
    const s0 = stageStatus(def, lvl1, none, iso('2026-05-10'), false, utc);
    expect(s0.map((s) => [s.state, s.reason])).toEqual([['locked', 'sections'], ['locked', 'previous'], ['locked', 'previous']]);
    const noReviews = stageStatus(def, lvl1, ready(0), iso('2026-05-10'), false, utc);
    expect(noReviews[0]).toMatchObject({ state: 'locked', reason: 'reviews' });
    expect(states(ready(1), iso('2026-05-10'))).toEqual(['open', 'locked', 'locked']);
  });
  it('opens each later stage gapDays after the previous one was passed (3 stages)', () => {
    const p = ready(3);
    p.stages.set(`${B}/1/1`, passed(1, iso('2026-05-10', '10:00')));
    const d10 = dayIndex(iso('2026-05-10'), utc);
    const st = stageStatus(def, lvl1, p, iso('2026-05-10', '20:00'), false, utc);
    expect(st.map((s) => s.state)).toEqual(['passed', 'waiting', 'locked']);
    expect(st[1]!.opensDay).toBe(d10 + 2);
    expect(states(p, iso('2026-05-11', '12:00'))).toEqual(['passed', 'waiting', 'locked']);
    expect(states(p, iso('2026-05-12', '12:00'))).toEqual(['passed', 'open', 'locked']);
    p.stages.set(`${B}/1/2`, passed(2, iso('2026-05-12', '12:00')));
    expect(states(p, iso('2026-05-13'))).toEqual(['passed', 'passed', 'waiting']);
    expect(states(p, iso('2026-05-14', '12:00'))).toEqual(['passed', 'passed', 'open']);
    expect(states(p, iso('2026-05-13'), true)).toEqual(['passed', 'passed', 'open']); // testing
  });
  it('a stage needing more reviews stays locked while one is missing, whatever the day', () => {
    const p = ready(2);
    p.stages.set(`${B}/1/1`, passed(1, iso('2026-05-02')));
    const st = stageStatus(def, lvl1, p, iso('2026-06-01'), false, utc);
    expect(st.map((s) => s.state)).toEqual(['passed', 'open', 'locked']);
    expect(st[2]!.reason).toBe('previous');
    p.stages.set(`${B}/1/2`, passed(2, iso('2026-06-01')));
    expect(stageStatus(def, lvl1, p, iso('2026-06-10'), false, utc)[2]).toMatchObject({ state: 'locked', reason: 'reviews' });
    for (const s of ['a', 'b']) p.reviews.set(`${B}/${s}/3`, { at: iso('2026-06-05'), version: 1, right: 5, asked: 5 });
    expect(stageStatus(def, lvl1, p, iso('2026-06-10'), false, utc)[2]).toMatchObject({ state: 'open' });
  });
  it('uses what the data says for two stages (rows 1 and 3)', () => {
    const two: StageDef[] = [
      { stage: 1, minutes: 25, mix: 'sections', help: 'bank', needsReviews: 1, gapDays: 0 },
      { stage: 2, minutes: 25, mix: 'book', help: 'none', needsReviews: 3, gapDays: 2 },
    ];
    const d2 = stepBadge({ levels: [{ level: 1, electives: 1, stages: two }, def.levels[1]!] });
    const l = d2.levels[0]!;
    const p = ready(1);
    expect(states(p, iso('2026-05-10'), false, l, d2)).toEqual(['open', 'locked']);
    p.stages.set(`${B}/1/1`, passed(1, iso('2026-05-10')));
    expect(stageStatus(d2, l, p, iso('2026-05-20'), false, utc)[1]).toMatchObject({ state: 'locked', reason: 'reviews' });
    const q = ready(3); q.stages.set(`${B}/1/1`, passed(1, iso('2026-05-10', '10:00')));
    expect(states(q, iso('2026-05-11'), false, l, d2)).toEqual(['passed', 'waiting']);
    expect(states(q, iso('2026-05-12', '10:00'), false, l, d2)).toEqual(['passed', 'open']);
  });
  it('required and chosen sections: an elective short of the level keeps it locked', () => {
    const p = emptyProgress();
    p.sections.set(`${B}/a`, { at: iso('2026-05-01'), version: 1 });
    for (let n = 1; n <= 3; n++) p.reviews.set(`${B}/a/${n}`, { at: iso('2026-05-02'), version: 1, right: 5, asked: 5 });
    expect(stageStatus(def, lvl1, p, iso('2026-06-01'), false, utc)[0]).toMatchObject({ state: 'locked', reason: 'sections' });
    expect(stageStatus(def, lvl1, p, iso('2026-06-01'), true, utc)[0]).toMatchObject({ state: 'locked', reason: 'sections' }); // testing skips time only
  });
  it('the star level uses its own single stage and needs the first level earned', () => {
    const lvl2 = def.levels[1]!;
    const p = ready(3);
    expect(stageStatus(def, lvl2, p, iso('2026-06-01'), false, utc)[0]).toMatchObject({ state: 'locked', reason: 'level' });
    p.awards.set(`${B}/1`, { at: iso('2026-05-20'), version: 1, sections: ['a'], score: 9, questions: 10, pass: 8 });
    p.sections.set(`${B}/c`, { at: iso('2026-05-01'), version: 1 });
    for (let n = 1; n <= 3; n++) p.reviews.set(`${B}/c/${n}`, { at: iso('2026-05-02'), version: 1, right: 5, asked: 5 });
    expect(stageStatus(def, lvl2, p, iso('2026-06-01'), false, utc)[0].state).toBe('open');
  });
  it('after a try that failed the weak parts open the next day', () => {
    const p = ready(1);
    p.tries.set(`${B}/1/1`, { at: iso('2026-05-10', '10:00'), weak: ['a'], scores: { a: [3, 8] } });
    const st = stageStatus(def, lvl1, p, iso('2026-05-10', '12:00'), false, utc)[0]!;
    expect(st).toMatchObject({ state: 'open', weakOpensDay: dayIndex(iso('2026-05-10'), utc) + 1 });
    expect(tryOpensDay(iso('2026-05-10', '10:00'), utc)).toBe(dayIndex(iso('2026-05-10'), utc) + 1);
    expect(stageStatus(def, lvl1, p, iso('2026-05-11', '12:00'), false, utc)[0]!.weakOpensDay).toBeUndefined();
    expect(stageStatus(def, lvl1, p, iso('2026-05-10', '12:00'), true, utc)[0]!.weakOpensDay).toBeUndefined();
  });
  it('a stage passed in the future (clock) does not hold the next one', () => {
    const p = ready(3);
    p.stages.set(`${B}/1/1`, passed(1, '2030-01-01T00:00:00Z'));
    expect(states(p, iso('2026-05-10'))).toEqual(['passed', 'open', 'locked']);
  });
  it('FIXTURE_STAGES are the 0 / 2 / 2 day pattern', () => {
    expect(FIXTURE_STAGES.map((s) => s.gapDays)).toEqual([0, 2, 2]);
  });
});

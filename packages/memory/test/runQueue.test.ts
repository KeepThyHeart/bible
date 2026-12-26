/** The timed run (task 0287): practice settings, Auto and Custom queues, the clock, and the run flow. */
// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { runQueue, runCounts, runKey } from '../src/core/today';
import {
  DEFAULT_PRACTICE_SETTINGS, normalizePracticeSettings, parsePracticeSettings, practiceBlocked,
  renameInPracticeSettings, resolvePracticeLists,
} from '../src/core/practiceSettings';
import { PracticeClock } from '../src/ui/practiceClock';
import { nextFlowTarget, flowRemaining } from '../src/ui/flows';
import { makePassageView, makeRung, NOW, DAY } from './helpers/planFactory';

/** A learned verse: every rung level 4, due `dueIn` ms from now. */
function learned(id: number, dueIn: number, list = 1) {
  const rungs = ['ordering', 'refmatch', 'blanks', 'firstletters', 'refprovide', 'recite'].map((r) =>
    makeRung(r, { level: 4, attempts: 3, dueAt: NOW + dueIn, lastPractisedAt: NOW - 5 * DAY, firstPractisedAt: NOW - 20 * DAY, applicable: r !== 'refmatch' && r !== 'refprovide' || true }),
  );
  return makePassageView({ id, collectionId: list, rungs, wellLearned: true });
}
/** A verse being learned: started, level 1, not due. */
function learning(id: number, list = 1) {
  const rungs = ['ordering', 'refmatch', 'blanks', 'firstletters', 'refprovide', 'recite'].map((r) =>
    makeRung(r, { level: 1, attempts: 1, dueAt: NOW + DAY, lastPractisedAt: NOW - 3 * DAY, firstPractisedAt: NOW - 3 * DAY }),
  );
  return makePassageView({ id, collectionId: list, rungs });
}
const fresh = (id: number, list = 1) =>
  makePassageView({ id, collectionId: list, rungs: ['ordering', 'refmatch', 'blanks', 'firstletters', 'refprovide', 'recite'].map((r) => makeRung(r)) });

const auto = { ...DEFAULT_PRACTICE_SETTINGS };
const custom = (over = {}) => ({ ...DEFAULT_PRACTICE_SETTINGS, mode: 'custom', ...over });

describe('practice settings', () => {
  it('defaults, and ignores junk', () => {
    expect(parsePracticeSettings(undefined)).toEqual(DEFAULT_PRACTICE_SETTINGS);
    expect(parsePracticeSettings('{nope')).toEqual(DEFAULT_PRACTICE_SETTINGS);
    expect(normalizePracticeSettings({ minutes: 7, mode: 'custom', verses: 'x', activities: ['blanks', 'nope'], lists: ['A', 3] })).toEqual({
      minutes: 10, mode: 'custom', verses: 'both', activities: ['blanks'], lists: ['A'],
    });
  });
  it('lists match by name ignoring case; unknown names are ignored; none left means all', () => {
    const lists = [{ id: 1, name: 'Psalms' }, { id: 2, name: 'John' }];
    expect([...resolvePracticeLists({ lists: ['psalms'] }, lists)]).toEqual([1]);
    expect([...resolvePracticeLists({ lists: ['psalms', 'gone'] }, lists)]).toEqual([1]);
    expect([...resolvePracticeLists({ lists: ['gone'] }, lists)].sort()).toEqual([1, 2]);
    expect([...resolvePracticeLists({ lists: null }, lists)].sort()).toEqual([1, 2]);
    expect(resolvePracticeLists({ lists: [] }, lists).size).toBe(0);
  });
  it('a rename follows, and blocked states are reported', () => {
    expect(renameInPracticeSettings(custom({ lists: ['Psalms'] }), 'psalms', 'Songs').lists).toEqual(['Songs']);
    expect(practiceBlocked(custom({ activities: [] }))).toBe('activities');
    expect(practiceBlocked(custom({ lists: [] }))).toBe('lists');
    expect(practiceBlocked(auto)).toBeNull();
  });
});

describe('PracticeClock', () => {
  it('counts only while running and expires at the budget', () => {
    const c = new PracticeClock(600_000);
    c.resume(1000);
    expect(c.usedAt(61_000)).toBe(60_000);
    c.pause(61_000);
    expect(c.usedAt(500_000)).toBe(60_000); // paused: no time passes
    c.resume(500_000);
    expect(c.expiredAt(500_000 + 539_999)).toBe(false);
    expect(c.expiredAt(500_000 + 540_000)).toBe(true);
    expect(c.remainingAt(500_000 + 900_000)).toBe(0);
    c.resume(1); // a second resume does not restart it
    expect(c.running).toBe(true);
  });
});

describe('Auto', () => {
  const pool = [fresh(1), fresh(2), fresh(3), fresh(4), learning(5), learned(6, -1000), learned(7, 10 * DAY)];
  it('due reviews first, then up to three new, then learning, then more new; learned-not-due left alone', () => {
    const ids = runQueue(pool, NOW, { settings: auto }).map((i) => i.passageId);
    expect(ids).toEqual([6, 1, 2, 3, 5, 4]);
    expect(ids).not.toContain(7);
  });
  it('a verse comes up once; visited ones are skipped', () => {
    const q = runQueue(pool, NOW, { settings: auto, visited: new Set([runKey(6, 'blanks'), runKey(1, 'ordering')]) });
    expect(q.map((i) => i.passageId)).toEqual([2, 3, 4, 5]); // (in a real run the practised new verse also counts as started today)
    expect(new Set(q.map((i) => i.passageId)).size).toBe(q.length);
  });
  it('skips paused lists on Home, but a list page uses its own paused list', () => {
    const p = [fresh(1, 1), fresh(2, 2)];
    expect(runQueue(p, NOW, { settings: auto, paused: new Set([2]) }).map((i) => i.passageId)).toEqual([1]);
    expect(runQueue(p, NOW, { settings: auto, paused: new Set([2]), listId: 2 }).map((i) => i.passageId)).toEqual([2]);
  });
  it('counts verses, not passages', () => {
    const p = [makePassageView({ id: 1, verseCount: 5, rungs: fresh(1).rungs }), learned(6, -1000)];
    expect(runCounts(p, NOW, { settings: auto })).toEqual({ review: 1, new: 5, more: 0 });
  });
});

describe('Custom', () => {
  const pool = [fresh(1), fresh(2), fresh(3), fresh(4), learning(5), learned(6, -1000), learned(7, 10 * DAY)];
  const ids = (settings, extra = {}) => [...new Set(runQueue(pool, NOW, { settings, ...extra }).map((i) => i.passageId))];
  it('Review and new: due, learning, new, then learned', () => {
    expect(ids(custom())).toEqual([6, 5, 1, 2, 3, 4, 7]); // no daily cap on new verses here
  });
  it('Review only: due, then other learned verses', () => {
    expect(ids(custom({ verses: 'review' }))).toEqual([6, 7]);
  });
  it('New verses only: three new, then learning, then more new', () => {
    expect(ids(custom({ verses: 'new' }))).toEqual([1, 2, 3, 5, 4]);
  });
  it('one item per checked activity that applies; an unchecked one never appears', () => {
    const q = runQueue([fresh(1)], NOW, { settings: custom({ activities: ['firstletters', 'ordering'] }) });
    expect(q.map((i) => i.rung)).toEqual(['ordering', 'firstletters']);
    const skipOne = runQueue([fresh(1)], NOW, { settings: custom({ activities: ['firstletters', 'ordering'] }), visited: new Set([runKey(1, 'ordering')]) });
    expect(skipOne.map((i) => i.rung)).toEqual(['firstletters']);
  });
  it('an activity that does not apply is skipped', () => {
    const v = fresh(1);
    v.rungs.find((r) => r.rung === 'ordering').applicable = false;
    expect(runQueue([v], NOW, { settings: custom({ activities: ['ordering', 'blanks'] }) }).map((i) => i.rung)).toEqual(['blanks']);
  });
  it('only the chosen lists, paused ones included when chosen', () => {
    const p = [fresh(1, 1), fresh(2, 2)];
    expect([...new Set(runQueue(p, NOW, { settings: custom(), lists: new Set([2]), paused: new Set([2]) }).map((i) => i.passageId))]).toEqual([2]);
  });
});

describe('the run flow', () => {
  const plan = (passages, lists = [{ id: 1, name: 'Default', passageCount: 1, verseCount: 1 }]) => ({ lists, passages, scope: 'all' });
  const flow = (over = {}) => ({ kind: 'run', settings: auto, done: [], clock: new PracticeClock(600_000), ...over });
  it('serves the first item and counts what is left', () => {
    const p = plan([learned(6, -1000), fresh(1)]);
    expect(nextFlowTarget(p, flow(), NOW, Math.random, { startedToday: 0 })?.passageId).toBe(6);
    expect(flowRemaining(p, flow(), NOW, { startedToday: 0 })).toBe(2);
    expect(nextFlowTarget(p, flow({ done: [runKey(6, 'blanks')] }), NOW, Math.random, { startedToday: 0 })?.passageId).toBe(1);
  });
  it('nothing left is null', () => {
    expect(nextFlowTarget(plan([]), flow(), NOW)).toBeNull();
  });
});

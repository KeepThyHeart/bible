import { describe, expect, it } from 'vitest';
import { awardedLevels, badgeAction, bestAfter, isLocked, levelReadiness, nextLevel, nextSection, readyLevel, sectionStatus, summarize } from '../rules';
import { badgeEvents, homeLists, isWorkingOn, badgeCard } from '../workingOn';
import { award, badge, emptyProgress, finish, section, T } from './helpers';

const def = badge();
const lvl = (n: number) => def.levels.find((l) => l.level === n)!;

describe('section state', () => {
  it('not started, in progress, done', () => {
    const p = emptyProgress();
    expect(sectionStatus('kth.test', def.sections[1]!, p).state).toBe('notStarted');
    p.activities.set('kth.test/s2/order', { at: T(1), version: 1 });
    const st = sectionStatus('kth.test', def.sections[1]!, p);
    expect([st.state, st.finished, st.total]).toEqual(['inProgress', 1, 2]);
    p.activities.set('kth.test/s2/blanks', { at: T(2), version: 1 });
    expect(sectionStatus('kth.test', def.sections[1]!, p)).toMatchObject({ state: 'done', doneAt: T(2) });
  });
  it('a done section stays done when the definition gains an activity', () => {
    const p = finish(emptyProgress(), def, ['s2']);
    const grown = { ...def.sections[1]!, activities: [...def.sections[1]!.activities, { key: 'odd', kind: 'odd' }] };
    expect(sectionStatus('kth.test', grown, p).state).toBe('done');
  });
  it('unknown kinds are not playable; a section with none is unplayable', () => {
    const s = section('x', { activities: [{ key: 'a', kind: 'sing' }] });
    expect(sectionStatus('kth.test', s, emptyProgress())).toMatchObject({ unplayable: true, total: 0, state: 'notStarted' });
  });
});

describe('level readiness', () => {
  it('needs required, enough electives and each group minimum', () => {
    const p = emptyProgress();
    finish(p, def, ['s2', 's3', 's4']); // 3 electives all in g1, s1 (required) missing
    let r = levelReadiness(def, lvl(1), p);
    expect(r.ready).toBe(false);
    expect(r.requiredMissing).toEqual(['s1']);
    expect(r.groupsShort).toEqual([{ group: 'g2', missing: 1 }]);
    finish(p, def, ['s1']);
    expect(levelReadiness(def, lvl(1), p).ready).toBe(false); // g2 short
    finish(p, def, ['s6']);
    r = levelReadiness(def, lvl(1), p);
    expect(r.ready).toBe(true);
    expect(readyLevel(def, p)?.level).toBe(1);
  });
  it('levels are earned in order', () => {
    const p = emptyProgress();
    finish(p, def, ['s1', 's2', 's3', 's6', 's7', 's8', 's4', 's9', 's5']);
    expect(levelReadiness(def, lvl(2), p).inOrder).toBe(false);
    expect(levelReadiness(def, lvl(2), p).ready).toBe(false);
    expect(readyLevel(def, p)?.level).toBe(1);
    award(p, def, 1, 50);
    expect(nextLevel(def, p)?.level).toBe(2);
    expect(readyLevel(def, p)?.level).toBe(2);
  });
  it('a level is ready at exactly the electives needed, not before', () => {
    const p = finish(emptyProgress(), def, ['s1', 's2', 's6']);
    expect(levelReadiness(def, lvl(1), p).ready).toBe(false);
    finish(p, def, ['s3']);
    expect(levelReadiness(def, lvl(1), p).ready).toBe(true);
  });
  it('a badge with no groups works, and nothing done is never ready', () => {
    const d = badge({ groups: [], sections: def.sections.map((s) => ({ ...s, group: undefined })) });
    const p = emptyProgress();
    expect(readyLevel({ ...d, levels: [{ level: 1, electives: 0 }], sections: [] }, p)).toBeNull();
    finish(p, d, ['s1', 's2', 's3', 's4']);
    expect(levelReadiness(d, d.levels[0]!, p).ready).toBe(true);
  });
  it('awards survive a definition that adds, removes or changes sections', () => {
    const p = finish(emptyProgress(), def, ['s1', 's2', 's3', 's6']);
    award(p, def, 1, 10, ['s1', 's2']);
    const changed = badge({ version: 2, sections: def.sections.filter((s) => s.key !== 's2').concat(section('s11', { sortOrder: 11 })), levels: [{ level: 1, electives: 9 }] });
    expect(awardedLevels('kth.test', p)).toEqual([1]);
    expect(p.awards.get('kth.test/1')!.sections).toEqual(['s1', 's2']);
    expect(nextLevel(changed, p)).toBeNull();
    const sum = summarize(changed, p);
    expect(sum.sections.has('s2')).toBe(false);
    expect(sum.electivesDone).toBe(2); // the lost section no longer counts
    expect(homeLists([changed], p).earned).toHaveLength(1);
    expect(badgeAction(changed, p).primary?.type).toBe('next');
  });
});

describe('next order and locks', () => {
  it('required first, then groups short of the next level, then sort order', () => {
    const p = emptyProgress();
    expect(nextSection(def, p)?.key).toBe('s1');
    finish(p, def, ['s1', 's2', 's3', 's4']); // g1 minimum met, g2 short
    expect(nextSection(def, p)?.key).toBe('s6');
    finish(p, def, ['s6']);
    expect(nextSection(def, p)?.key).toBe('s5'); // nothing short now: sort order
  });
  it('after level 2 is next, level-2 minimums drive the order', () => {
    const p = finish(emptyProgress(), def, ['s1', 's2', 's3', 's6']);
    award(p, def, 1, 50);
    expect(nextSection(def, p)?.key).toBe('s7'); // g1 has 2 of 2; g2 has 1 of 2
  });
  it('locked sections are skipped until the one they wait on is done; unlocked ones advise', () => {
    const d = badge();
    d.sections[1] = { ...d.sections[1]!, after: [{ section: 's3', locked: true }] };
    d.sections[2] = { ...d.sections[2]!, after: [{ section: 's5', locked: false }] };
    const p = finish(emptyProgress(), d, ['s1']);
    const sum = summarize(d, p);
    expect(isLocked(d, d.sections[1]!, sum)).toBe(true);
    expect(isLocked(d, d.sections[2]!, sum)).toBe(false);
    expect(bestAfter(d.sections[2]!, sum)).toEqual(['s5']);
    expect(nextSection(d, p)?.key).toBe('s3');
    finish(p, d, ['s3']);
    expect(isLocked(d, d.sections[1]!, summarize(d, p))).toBe(false);
  });
  it('a started section is never locked out; a lock on a removed section is ignored', () => {
    const d = badge();
    d.sections[1] = { ...d.sections[1]!, after: [{ section: 'gone', locked: true }, { section: 's3', locked: true }] };
    const p = emptyProgress();
    p.activities.set('kth.test/s2/order', { at: T(1), version: 1 });
    expect(isLocked(d, d.sections[1]!, summarize(d, p))).toBe(false);
  });
  it('a locked cycle blocks only itself', () => {
    const d = badge();
    d.sections[1] = { ...d.sections[1]!, after: [{ section: 's3', locked: true }] };
    d.sections[2] = { ...d.sections[2]!, after: [{ section: 's2', locked: true }] };
    expect(nextSection(d, emptyProgress())?.key).toBe('s1');
    expect(nextSection(d, finish(emptyProgress(), d, ['s1']))?.key).toBe('s4');
  });
});

describe('main button', () => {
  it('continue first, then review, then next; review plus next when both', () => {
    const p = emptyProgress();
    expect(badgeAction(def, p)).toEqual({ primary: { type: 'next', section: 's1' }, secondary: null });
    p.activities.set('kth.test/s2/order', { at: T(5), version: 1 });
    p.activities.set('kth.test/s3/order', { at: T(7), version: 1 });
    expect(badgeAction(def, p).primary).toEqual({ type: 'continue', section: 's3' }); // newest
    finish(p, def, ['s1', 's2', 's3', 's4', 's6']);
    expect(badgeAction(def, p)).toEqual({ primary: { type: 'review', level: 1 }, secondary: { type: 'next', section: 's5' } });
    p.activities.set('kth.test/s5/order', { at: T(9), version: 1 });
    expect(badgeAction(def, p)).toEqual({ primary: { type: 'continue', section: 's5' }, secondary: { type: 'review', level: 1 } });
  });
  it('nothing is offered when every level is earned and every section done', () => {
    const p = finish(emptyProgress(), def, def.sections.map((s) => s.key));
    award(p, def, 1, 50); award(p, def, 2, 51); award(p, def, 3, 52);
    expect(badgeAction(def, p)).toEqual({ primary: null, secondary: null });
  });
});

describe('working on, worked out from events', () => {
  const act = (p: ReturnType<typeof emptyProgress>, at: string, k = 'kth.test/s1/order') => p.activities.set(k, { at, version: 1 });
  it('an activity puts it on; Stop and an award take it off; later events win in any insertion order', () => {
    const p = emptyProgress();
    act(p, T(5));
    p.badges.set('kth.test', { on: false, at: T(3) });
    expect(isWorkingOn('kth.test', p)).toBe(true);
    p.badges.set('kth.test', { on: false, at: T(6) });
    expect(isWorkingOn('kth.test', p)).toBe(false);
    act(p, T(8), 'kth.test/s2/order'); // a finished activity after Stop
    expect(isWorkingOn('kth.test', p)).toBe(true);
    award(p, def, 1, 9);
    expect(isWorkingOn('kth.test', p)).toBe(false);
    p.badges.set('kth.test', { on: true, at: T(10) }); // Keep working
    expect(isWorkingOn('kth.test', p)).toBe(true);
  });
  it('Stop after an award keeps it off; Work on this after Stop puts it on without any activity', () => {
    const p = emptyProgress();
    award(p, def, 1, 5);
    p.badges.set('kth.test', { on: false, at: T(6) });
    expect(isWorkingOn('kth.test', p)).toBe(false);
    p.badges.set('kth.test', { on: true, at: T(7) });
    expect(isWorkingOn('kth.test', p)).toBe(true);
  });
  it('equal timestamps from two devices: off wins, deterministically', () => {
    const p = emptyProgress();
    act(p, T(5));
    p.badges.set('kth.test', { on: false, at: T(5) });
    expect(isWorkingOn('kth.test', p)).toBe(false);
    const q = emptyProgress();
    act(q, T(5));
    award(q, def, 1, 5);
    expect(isWorkingOn('kth.test', q)).toBe(false);
  });
  it('compares instants, not strings', () => {
    const p = emptyProgress();
    act(p, '2026-01-01T10:00:00+02:00'); // 08:00Z
    p.badges.set('kth.test', { on: false, at: '2026-01-01T09:00:00Z' });
    expect(isWorkingOn('kth.test', p)).toBe(false);
  });
  it('a badge never touched is not working on; events of other badges do not leak', () => {
    const p = emptyProgress();
    act(p, T(1), 'kth.testing/s1/order');
    expect(badgeEvents('kth.test', p)).toEqual({});
    expect(isWorkingOn('kth.test', p)).toBe(false);
  });
  it('three lists: newest first; earned always; earned with levels left can be in both', () => {
    const a = badge({ key: 'a' }), b = badge({ key: 'b' }), c = badge({ key: 'c' }), d = badge({ key: 'd' });
    const p = emptyProgress();
    p.activities.set('a/s1/order', { at: T(1), version: 1 });
    p.activities.set('b/s1/order', { at: T(4), version: 1 });
    p.badges.set('c', { on: true, at: T(3) });
    p.awards.set('d/1', { at: T(2), version: 1, sections: ['s1'], score: 9, questions: 10, pass: 8 });
    p.badges.set('d', { on: true, at: T(6) });
    const l = homeLists([a, b, c, d], p);
    expect(l.workingOn.map((x) => x.key)).toEqual(['d', 'b', 'c', 'a']);
    expect(l.earned.map((x) => x.key)).toEqual(['d']);
    expect(l.available).toEqual([]);
    p.badges.set('d', { on: false, at: T(7) });
    p.badges.set('a', { on: false, at: T(8) });
    const l2 = homeLists([a, b, c, d], p);
    expect(l2.workingOn.map((x) => x.key)).toEqual(['b', 'c']);
    expect(l2.available.map((x) => x.key)).toEqual(['a']);
  });
  it('card counts electives only', () => {
    const p = finish(emptyProgress(), def, ['s1', 's2']);
    p.activities.set('kth.test/s3/order', { at: T(2), version: 1 });
    expect(badgeCard(def, p)).toMatchObject({ done: 1, inProgress: 1, total: 9, highestLevel: 0 });
  });
});

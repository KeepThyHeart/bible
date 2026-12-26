import { describe, expect, it } from 'vitest';
import { ExploreProgressStore, parseProgress } from '../store';
import { homeLists, isWorkingOn } from '../workingOn';
import { badge, memoryPort, section, T } from './helpers';

const def = badge();
const s1 = def.sections[0]!;

describe('store', () => {
  it('first finish wins: activity, section and award rows are never overwritten', async () => {
    const port = memoryPort();
    const st = new ExploreProgressStore(port);
    expect(await st.finishActivity('kth.test', s1, 'order', 1, T(1))).toEqual({ activity: true, section: false });
    expect(await st.finishActivity('kth.test', s1, 'order', 2, T(9))).toEqual({ activity: false, section: false });
    expect(await st.finishActivity('kth.test', s1, 'blanks', 1, T(3))).toEqual({ activity: true, section: true });
    await st.finishActivity('kth.test', s1, 'blanks', 1, T(8)); // repeat: no second section row
    const p = await st.load();
    expect(p.activities.get('kth.test/s1/order')!.at).toBe(T(1));
    expect(p.sections.get('kth.test/s1')!.at).toBe(T(3));
    const row = { at: T(5), version: 1, sections: ['s1'], score: 9, questions: 10, pass: 8 };
    expect(await st.addAward('kth.test', 1, row)).toBe(true);
    expect(await st.addAward('kth.test', 1, { ...row, at: T(6), score: 10 })).toBe(false);
    expect((await st.load()).awards.get('kth.test/1')!.score).toBe(9);
  });
  it('respects a row another device wrote after load', async () => {
    const port = memoryPort();
    const st = new ExploreProgressStore(port);
    await st.load();
    port.rows.set('activities\nkth.test/s1/order', { collection: 'activities', key: 'kth.test/s1/order', value: { at: T(0), version: 1 } });
    expect((await st.finishActivity('kth.test', s1, 'order', 1, T(5))).activity).toBe(false);
  });
  it('writes at once, one row per thing', async () => {
    const port = memoryPort();
    await new ExploreProgressStore(port).finishActivity('kth.test', s1, 'order', 1, T(1));
    expect(port.writes).toBe(1);
    expect(port.rows.size).toBe(1);
  });
  it('a section with an unknown activity kind is finished by its other activities', async () => {
    const port = memoryPort();
    const sec = section('x', { activities: [{ key: 'order', kind: 'order' }, { key: 'sing', kind: 'sing' }] });
    const r = await new ExploreProgressStore(port).finishActivity('kth.test', sec, 'order', 1, T(1));
    expect(r.section).toBe(true);
  });
  it('a section with no known activity never writes a section row', async () => {
    const port = memoryPort();
    const sec = section('x', { activities: [{ key: 'sing', kind: 'sing' }] });
    expect((await new ExploreProgressStore(port).finishActivity('kth.test', sec, 'sing', 1, T(1))).section).toBe(false);
  });
  it('ignores malformed rows', () => {
    const good = { at: T(1), version: 1 };
    const p = parseProgress({
      activities: [{ key: 'b/s/a', value: good }, { key: 'b/s', value: good }, { key: 'b/s/a/x', value: good }, { key: 'b//a', value: good },
        { key: 'b/s/bad', value: { at: 'yesterday' } }, { key: 'b/s/nul', value: null }, { key: 'b/s/str', value: 'x' }, { key: 'b/s/noat', value: { version: 1 } }],
      sections: [{ key: 'b/s', value: good }, { key: 'b', value: good }],
      awards: [
        { key: 'b/1', value: { ...good, sections: ['s'], score: 8, questions: 10, pass: 8 } },
        { key: 'b/4', value: { ...good, sections: ['s'], score: 8, questions: 10, pass: 8 } },
        { key: 'b/2', value: { ...good, sections: ['s'], score: 11, questions: 10, pass: 8 } },
        { key: 'b/3', value: { ...good, sections: 'no', score: 8, questions: 10, pass: 8 } },
      ],
      badges: [{ key: 'b', value: { on: true, at: T(1) } }, { key: 'c', value: { on: 'yes', at: T(1) } }, { key: 'd', value: { on: false } }],
    });
    expect([...p.activities.keys()]).toEqual(['b/s/a']);
    expect([...p.sections.keys()]).toEqual(['b/s']);
    expect([...p.awards.keys()]).toEqual(['b/1']);
    expect([...p.badges.keys()]).toEqual(['b']);
  });
  it('Stop then Work on this keeps every activity, section and award', async () => {
    const port = memoryPort();
    const st = new ExploreProgressStore(port);
    await st.finishActivity('kth.test', s1, 'order', 1, T(1));
    await st.finishActivity('kth.test', s1, 'blanks', 1, T(2));
    await st.addAward('kth.test', 1, { at: T(3), version: 1, sections: ['s1'], score: 9, questions: 10, pass: 8 });
    const before = await st.load();
    await st.setBadgeOn('kth.test', false, T(4));
    expect(isWorkingOn('kth.test', await st.load())).toBe(false);
    await st.setBadgeOn('kth.test', true, T(5));
    const after = await st.load();
    expect(isWorkingOn('kth.test', after)).toBe(true);
    expect(after.activities).toEqual(before.activities);
    expect(after.sections).toEqual(before.sections);
    expect(after.awards).toEqual(before.awards);
    expect(homeLists([def], after).earned).toHaveLength(1);
  });
  it('settings: missing or malformed means same as the Bible app', async () => {
    const port = memoryPort();
    const st = new ExploreProgressStore(port);
    expect(await st.loadSettings()).toEqual({});
    await st.saveSettings({ bible: 'ESV' });
    expect(await st.loadSettings()).toEqual({ bible: 'ESV' });
    port.rows.set('settings\ncurrent', { collection: 'settings', key: 'current', value: { bible: 5 } });
    expect(await st.loadSettings()).toEqual({});
  });
});

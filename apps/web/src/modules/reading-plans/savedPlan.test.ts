import { beforeEach, describe, expect, it } from 'vitest';
import { ReadingPlans as RP } from '@bible/core/browser';
import * as S from './savedPlan';
import { PlanStore } from './planStore';
import { PLANS_STORAGE_KEY } from './storageKey';

const MON = '2027-01-04';
const base = { key: 'chronological-1y', version: 1 };
const start = (day = 1, schedule?: Parameters<typeof S.startPlan>[3]) => S.startPlan(base, day, MON, schedule);
const content = S.contentOf(base)!;
const doDay = (p: S.SavedPlan, ...days: number[]) => S.markDays(p, content, days, MON);

describe('where to go on', () => {
  it('is the next day not listened to, whatever the date', () => {
    const p = doDay(start(47), 47, 48, 50);
    expect(S.nextDay(p, content)).toBe(49);
    expect(S.listenedThrough(p, content)).toBe(48);
    expect(S.scheduledDay(p, content, RP.addDays(MON, 10))).toBe(57);
    expect(S.nextDay(p, content)).toBe(49);
  });
  it('a finished plan has no next day', () => {
    expect(S.nextDay(doDay(start(365), 365), content)).toBeNull();
    expect(S.scheduledDay(start(360), content, RP.addDays(MON, 900))).toBe(365);
  });
});

describe('catching up', () => {
  it('counts the days not listened to, and days before the start are not missed', () => {
    const p = doDay(start(47), 48);
    expect(S.missedDays(p, content, MON)).toEqual([]);
    expect(S.missedDays(p, content, RP.addDays(MON, 4))).toEqual([47, 49, 50]);
  });
  it('rest days do not count', () => {
    const p = start(1, { pacing: 'fixed', readingDays: [1, 2, 3, 4, 5] });
    expect(S.scheduledDay(p, content, '2027-01-10')).toBe(5); // Sunday: still Friday's day
    expect(S.scheduledDay(p, content, '2027-01-11')).toBe(6);
  });
  it('a flexible plan is never behind', () => {
    expect(S.missedDays(start(1, { pacing: 'flexible', readingDays: [1] }), content, '2027-06-01')).toEqual([]);
  });
  it('moving the dates keeps what was listened to', () => {
    const later = RP.addDays(MON, 9);
    const p = S.moveDatesToNext(doDay(start(), 1, 2), content, later);
    expect(S.missedDays(p, content, later)).toEqual([]);
    expect(S.nextDay(p, content)).toBe(3);
  });
  it('going back to a day lets it be heard again', () => {
    const p = S.goToDay(doDay(start(), 1, 2, 3, 4), 3, MON);
    expect(S.nextDay(p, content)).toBe(3);
    expect(S.isDayDone(p, content, 2)).toBe(true);
  });
});

describe('tentative', () => {
  const a = { day: 1, reading: 0 };
  const b = { day: 2, reading: 0 };
  it('counts as done until taken back, and settles when another reading starts', () => {
    const p = S.readingFinished(start(), a, MON);
    expect(S.isReadingDone(p, a) && S.isTentative(p, a)).toBe(true);
    expect(S.isReadingDone(S.markReading(p, a, false, MON), a)).toBe(false);
    expect(S.readingStarted(p, a).tentative).toEqual(a);
    expect(S.readingStarted(p, b).tentative).toBeNull();
    expect(S.markReading(p, a, true, MON).tentative).toBeNull();
  });
  it('hearing a settled reading again does not make it tentative', () => {
    expect(S.readingFinished(S.markReading(start(), a, true, MON), a, MON).tentative).toBeNull();
  });
});

describe('passages', () => {
  it('whole chapters have no verses; anything else names first and last', () => {
    expect(S.toPassage({ start: 1001001, end: 1003024 })).toEqual({ book: 1, chapter: 1, endChapter: 3 });
    expect(S.toPassage({ start: 1001001, end: 1001005 })).toEqual({ book: 1, chapter: 1, verse: 1, endVerse: 5 });
    expect(S.toPassage({ start: 43003016, end: 43003016 })).toEqual({ book: 43, chapter: 3, verse: 16, endVerse: 16 });
    expect(S.toPassage({ start: 1001005, end: 1002003 })).toEqual({ book: 1, chapter: 1, verse: 5, endChapter: 2, endVerse: 3 });
  });
  it('tags round-trip', () => {
    expect(S.parsePlanTag(S.planTag('c-0011aaff', 12))).toEqual({ key: 'c-0011aaff', day: 12 });
    for (const t of [undefined, '', 'plan:x', 'other:x:1']) expect(S.parsePlanTag(t)).toBeNull();
  });
  it('finds the day of a passage', () => {
    const day = S.findDayOfVerse(content, 9009001)!;
    expect(content.day(day)!.some((r) => r.start <= 9009001 && r.end >= 9009001)).toBe(true);
  });
});

describe('links', () => {
  const stock = (day: number, today = day) => RP.parsePlanRoute(`s/chronological-1y/1/${day}/f7f/${today}`)!;
  const ch = (n: number): RP.Reading => ({ start: RP.vid(1, n, 1), end: RP.vid(1, n, RP.versesInChapter(1, n)) });
  const custom = (day: number, chapters: number[]): RP.PlanLink => ({
    kind: 'custom', id: '00aa11bb', name: 'Mine', dayCount: 30, firstDay: day, day, today: day, pacing: 'fixed',
    readingDays: [...RP.ALL_WEEKDAYS], days: chapters.map((n) => [ch(n)]),
  });

  it('a first scan starts at the day, with the desktop schedule', () => {
    const r = S.openLink(stock(47, 49), undefined, MON);
    expect(r.kind).toBe('saved');
    if (r.kind === 'saved') expect(S.missedDays(r.plan, content, MON)).toEqual([47, 48]);
  });
  it('asks only when the places differ', () => {
    const here = doDay(start(47), 47, 48);
    expect(S.openLink(stock(49), here, MON).kind).toBe('saved');
    const r = S.openLink(stock(52), here, MON);
    expect(r).toMatchObject({ kind: 'choose', here: 49, link: 52 });
    if (r.kind === 'choose') {
      expect(S.nextDay(r.kept, content)).toBe(49);
      expect(S.nextDay(r.moved, content)).toBe(52);
      expect(S.isDayDone(r.moved, content, 48)).toBe(true);
    }
  });
  it('an unknown plan is reported', () => {
    expect(S.openLink(RP.parsePlanRoute('s/nope/1/1/x')!, undefined, MON).kind).toBe('unknown');
  });
  it('a later scan of a custom plan adds days and keeps what was listened to, except in days that changed', () => {
    const first = S.openLink(custom(1, [1, 2, 3]), undefined, MON);
    if (first.kind !== 'saved') throw new Error('expected saved');
    const c1 = S.contentOf(first.plan)!;
    expect(c1.day(4)).toBeNull();
    const heard = S.markDays(first.plan, c1, [1, 2, 3], MON);
    expect(S.nextDay(heard, c1)).toBe(4);
    const second = S.openLink(custom(4, [4, 5]), heard, MON);
    expect(second.kind).toBe('saved');
    if (second.kind === 'saved') expect([S.nextDay(second.plan, S.contentOf(second.plan)!), Object.keys(second.plan.custom!.days)]).toEqual([4, ['1', '2', '3', '4', '5']]);
    const edited = S.openLink(custom(3, [40, 4]), heard, MON);
    expect(edited.kind).toBe('saved');
    if (edited.kind === 'saved') expect(edited.plan.done[3]).toBeUndefined();
  });
});

describe('PlanStore', () => {
  beforeEach(() => localStorage.clear());
  it('survives a reload, tentative included', () => {
    new PlanStore().put(S.readingFinished(start(), { day: 1, reading: 0 }, MON));
    expect(new PlanStore().current).toEqual(S.readingFinished(start(), { day: 1, reading: 0 }, MON));
  });
  it('two tabs do not undo each other', () => {
    const a = new PlanStore();
    a.put(start());
    const b = new PlanStore();
    a.update(base.key, (p) => doDay(p, 1));
    b.update(base.key, (p) => doDay(p, 2));
    expect(Object.keys(new PlanStore().current!.done)).toEqual(['1', '2']);
  });
  it('drops damaged records and works without storage', () => {
    localStorage.setItem(PLANS_STORAGE_KEY, JSON.stringify({ v: 1, current: 'x', plans: { a: { key: '../x' }, b: start(), c: { ...start(), key: 'c-1', custom: { name: 'x', dayCount: 3, days: { 1: [{ start: 5, end: 6 }] } } } } }));
    expect(new PlanStore().list()).toEqual([start()]);
    localStorage.setItem(PLANS_STORAGE_KEY, '{oops');
    expect(new PlanStore().list()).toEqual([]);
    const none = new PlanStore(null);
    none.put(start());
    none.update(base.key, (p) => doDay(p, 1));
    expect(none.current?.done[1]).toBeDefined();
  });
});

import { describe, expect, it } from 'vitest';
import * as RP from './index';
import type { PlanDefinition, Reading } from './types';

const base = 'https://bible.keepthyheart.com';
const ALL = [0, 1, 2, 3, 4, 5, 6] as const;
const enr = (planKey: string, pacing: 'fixed' | 'flexible' = 'fixed') => ({ id: 'e1', planKey, pacing, readingDays: [...ALL] });
const routeOf = (url: string) => url.split('#/@plans/')[1];
const whole = (book: number, from: number, to = from): Reading => ({ start: RP.vid(book, from, 1), end: RP.vid(book, to, RP.versesInChapter(book, to)) });
const user = (days: Reading[][], name = 'My plan'): PlanDefinition => ({ key: 'user:x', version: 1, name, source: 'user', days: days.map((readings) => ({ readings })) });

describe('reading plan links', () => {
  it.each(RP.stockPlanIds())('stock plan %s: every day round-trips and fits a QR code', (id) => {
    const plan = RP.getStockPlan(`stock:${id}`)!;
    for (let day = 1; day <= plan.days.length; day++) {
      const r = RP.buildPlanLink({ base, plan, enrollment: enr(`stock:${id}@1`), name: plan.name, day, today: Math.min(plan.days.length, day + 2) })!;
      expect(r.link.kind).toBe('stock');
      expect(r.url.length).toBeLessThanOrEqual(80);
      const parsed = RP.parsePlanRoute(routeOf(r.url))!;
      expect(parsed).toEqual(r.link);
      expect(RP.resolveStockLink(parsed as RP.StockPlanLink)).toBe(plan);
    }
  });

  it('carries the schedule, and a flexible plan is never behind', () => {
    const plan = RP.getStockPlan('stock:nt-90')!;
    const fixed = RP.buildPlanLink({ base, plan, enrollment: { ...enr('stock:nt-90'), readingDays: [1, 3] }, name: 'x', day: 4, today: 9 })!;
    expect(RP.parsePlanRoute(routeOf(fixed.url))).toMatchObject({ pacing: 'fixed', readingDays: [1, 3], day: 4, today: 9 });
    const flexible = RP.buildPlanLink({ base, plan, enrollment: enr('stock:nt-90', 'flexible'), name: 'x', day: 4, today: 9 })!;
    expect(RP.parsePlanRoute(routeOf(flexible.url))).toMatchObject({ pacing: 'flexible', day: 4, today: 4 });
  });

  it('an unknown stock plan, version or day parses but does not resolve', () => {
    for (const r of ['s/nope/1/1/x', 's/nt-90/99/1/x', 's/nt-90/1/91/x', 's/nt-90/1/1/f7f/91']) {
      const link = RP.parsePlanRoute(r) as RP.StockPlanLink;
      expect(link, r).not.toBeNull();
      expect(RP.resolveStockLink(link), r).toBeNull();
    }
  });

  it('a custom plan carries at least a week at four readings a day', () => {
    const days = Array.from({ length: 40 }, (_, i) => [whole(1, i + 1), whole(40, (i % 28) + 1), whole(19, i + 1), whole(20, (i % 31) + 1)]);
    const r = RP.buildPlanLink({ base, plan: user(days), enrollment: enr('user:x'), name: 'My plan', day: 12, today: 14 })!;
    expect(r.url.length).toBeLessThanOrEqual(RP.PLAN_LINK_MAX_BYTES);
    expect(r.lastDay - 12 + 1).toBeGreaterThanOrEqual(7);
    const link = RP.parsePlanRoute(routeOf(r.url)) as RP.CustomPlanLink;
    expect(link).toEqual(r.link);
    expect(link.days).toEqual(days.slice(11, r.lastDay));
  });

  it('keeps verse ranges, stops at the plan end and at 14 days', () => {
    const verses: Reading = { start: 19119001, end: 19119024 };
    const across: Reading = { start: 1001005, end: 1002003 };
    const r = RP.buildPlanLink({ base, plan: user([[verses, across], [whole(65, 1)]]), enrollment: enr('user:x'), name: 'ж'.repeat(40), day: 1, today: 1 })!;
    const link = RP.parsePlanRoute(routeOf(r.url)) as RP.CustomPlanLink;
    expect(link.days).toEqual([[verses, across], [whole(65, 1)]]);
    expect(link.name).toBe(`${'ж'.repeat(10)}…`);
    const long = RP.buildPlanLink({ base, plan: user(Array.from({ length: 50 }, (_, i) => [whole(1, i + 1)])), enrollment: enr('user:x'), name: 'P', day: 1, today: 1 })!;
    expect(long.lastDay).toBe(14);
  });

  it('an old version of a stock plan travels as its days', () => {
    const plan = { ...RP.getStockPlan('stock:nt-90')!, version: 99 };
    expect(RP.buildPlanLink({ base, plan, enrollment: enr('stock:nt-90@99'), name: 'NT', day: 1, today: 1 })!.link.kind).toBe('custom');
  });

  it('is null when one day does not fit', () => {
    const day = Array.from({ length: 50 }, () => ({ start: 19119001, end: 19119024 }));
    expect(RP.buildPlanLink({ base, plan: user([day]), enrollment: enr('user:x'), name: 'P', day: 1, today: 1 })).toBeNull();
  });

  it('rejects damaged and hostile links', () => {
    const good = routeOf(RP.buildPlanLink({ base, plan: user([[whole(1, 1)], [whole(1, 2)]]), enrollment: enr('user:x'), name: 'P', day: 1, today: 1 })!.url);
    expect(RP.parsePlanRoute(good)).not.toBeNull();
    for (let i = 2; i < good.length - 1; i++) {
      const bad = good.slice(0, i) + (good[i] === 'A' ? 'B' : 'A') + good.slice(i + 1);
      expect(RP.parsePlanRoute(bad), bad).toBeNull();
    }
    for (const r of ['', 's', 'c/', 'c/!!', 'c/AAAA', good.slice(0, -2), `${good}AA`, 's/nt-90/1/0/x', 's/nt-90/1/1/f00', 's/nt-90/1/1/fff', 's/NT/1/1/x', `c/${'A'.repeat(5000)}`]) {
      expect(RP.parsePlanRoute(r), r).toBeNull();
    }
  });
});

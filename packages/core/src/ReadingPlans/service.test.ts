import { describe, expect, it } from 'vitest';
import { MemoryUserDb } from '../UserData/MemoryUserDb';
import { UserDataReadingPlanStore, READING_PLANS_OWNER, COMPLETIONS_COLLECTION, SNAPSHOTS_COLLECTION } from './store';
import type { PlanDay } from './types';
import { ReadingPlanService } from './service';
import type { ReadingPlanEvent } from './service';
import { RecordingReminderPort } from './reminders';
import { booksRange, vid } from './versification';
import { planToIcs } from './ics';
import { ReadingPlanDataError } from './validate';

function setup(start = new Date(2026, 9, 1, 12, 0)) {
  const db = new MemoryUserDb();
  const store = new UserDataReadingPlanStore(db.items);
  let now = start;
  let n = 0;
  const reminders = new RecordingReminderPort();
  const service = new ReadingPlanService(store, { now: () => now, newId: () => `id${++n}`, reminders });
  const events: ReadingPlanEvent[] = [];
  service.subscribe((e) => events.push(e));
  return { db, store, service, events, reminders, setNow: (d: Date) => { now = d; } };
}

describe('ReadingPlanService', () => {
  it('lists the stock library and user plans', async () => {
    const { service } = setup();
    const before = await service.library();
    expect(before.some((p) => p.key === 'stock:mcheyne')).toBe(true);
    const plan = await service.createPlan({ name: 'Romans', scope: [booksRange(45)], order: 'canonical', pace: { by: 'days', days: 16 }, split: 'chapter' });
    expect(plan.key).toBe('user:id1');
    expect((await service.library()).at(-1)).toMatchObject({ key: 'user:id1', dayCount: 16, source: 'user' });
  });

  it('knows the days around today, up to the first unread one', async () => {
    const { service } = setup();
    const e = await service.startPlan('stock:gospels-30');
    const nearby = async () => (await service.todayViews())[0].nearby!.map((d) => d.day);
    expect(await nearby()).toEqual([2]);
    for (const day of [1, 2, 3, 4]) await service.setDayDone(e.id, day, true);
    const [view] = await service.todayViews();
    expect(view.day).toBe(1);
    expect(view.nearby!.map((d) => [d.day, d.readings.every((r) => r.done)])).toEqual([[2, true], [4, true], [5, false]]);
  });

  it('snapshots a stock plan when started and tracks progress', async () => {
    const { service, db, events } = setup();
    const e = await service.startPlan('stock:gospels-30', { pacing: 'fixed' });
    expect(e.planKey).toBe('stock:gospels-30@1');
    expect(db.items.get(READING_PLANS_OWNER, SNAPSHOTS_COLLECTION, 'stock:gospels-30@1')).toBeDefined();
    expect(e.startDate).toBe('2026-10-01');

    const [today] = await service.todayViews();
    expect(today).toMatchObject({ day: 1, behindBy: 0, dayDone: false });
    await service.setDayDone(e.id, 1, true);
    expect(events.map((x) => x.type)).toEqual(['changed', 'changed', 'readingCompleted', 'dayCompleted']);
    expect(db.items.list(READING_PLANS_OWNER, COMPLETIONS_COLLECTION).map((i) => i.itemKey)).toEqual(['id1/1/0']);
    const detail = await service.detail(e.id);
    expect(detail.stats.daysDone).toBe(1);
    expect(detail.statuses[0]).toBe('done');
  });

  it('shows "behind" on a fixed plan, shifts it and switches to flexible', async () => {
    const { service, setNow } = setup();
    const e = await service.startPlan('stock:gospels-30', { pacing: 'fixed' });
    setNow(new Date(2026, 9, 5, 12, 0));
    expect((await service.todayViews())[0]).toMatchObject({ day: 1, focusKind: 'nextUnread', scheduledToday: 5, behindBy: 4, missedDays: [1, 2, 3, 4] });
    const shifted = await service.shiftSchedule(e.id);
    expect(shifted.startDate).toBe('2026-10-05');
    expect((await service.todayViews())[0]).toMatchObject({ day: 1, behindBy: 0 });
    setNow(new Date(2026, 9, 9, 12, 0));
    await service.switchToFlexible(e.id);
    expect((await service.todayViews())[0]).toMatchObject({ day: 1, behindBy: 0, pacing: 'flexible' });
  });

  it('completes a plan and reopens it when a day is unticked', async () => {
    const { service, events } = setup();
    const plan = await service.createPlan({ name: 'Jude', scope: [booksRange(65)], order: 'canonical', pace: { by: 'days', days: 3 }, split: 'verse' });
    const e = await service.startPlan(plan.key);
    for (const d of [1, 2, 3]) await service.setDayDone(e.id, d, true);
    expect(events.some((x) => x.type === 'planCompleted')).toBe(true);
    expect((await service.enrollments())[0].status).toBe('completed');
    expect(await service.todayViews()).toEqual([]);
    await service.setReadingDone(e.id, 2, 0, false);
    expect((await service.enrollments())[0].status).toBe('active');
  });

  it('deletes a plan in use: the enrollment keeps its days and progress', async () => {
    const { service, db } = setup();
    const plan = await service.createPlan({ name: 'Ruth', scope: [booksRange(8)], order: 'canonical', pace: { by: 'days', days: 4 }, split: 'chapter' });
    const e = await service.startPlan(plan.key);
    await service.setDayDone(e.id, 1, true);
    await service.deletePlan(plan.key);
    expect((await service.library()).some((p) => p.key === plan.key)).toBe(false);
    const d = await service.detail(e.id);
    expect(d.plan.days).toHaveLength(4);
    expect(d.stats.daysDone).toBe(1);
    await service.removeEnrollment(e.id);
    expect(db.items.list(READING_PLANS_OWNER, COMPLETIONS_COLLECTION)).toEqual([]);
  });

  it('refuses to delete stock plans', async () => {
    const { service } = setup();
    await expect(service.deletePlan('stock:mcheyne')).rejects.toThrow(ReadingPlanDataError);
  });

  it('hands reminders to the reminder port', async () => {
    const { service, reminders } = setup();
    const e = await service.startPlan('stock:nt-90', { readingDays: [1, 2, 3, 4, 5] });
    await service.updateEnrollment(e.id, { reminder: { time: '07:30' } });
    expect(reminders.rules).toEqual([{ enrollmentId: e.id, planName: 'New Testament in 90 days', time: '07:30', days: [1, 2, 3, 4, 5] }]);
    await service.updateEnrollment(e.id, { status: 'paused' });
    expect(reminders.rules).toEqual([]);
  });

  it('provides the reading scope for the quiz', async () => {
    const { service } = setup();
    const e = await service.startPlan('stock:mcheyne');
    const [scope] = await service.getTodayScope();
    expect(scope).toMatchObject({ enrollmentId: e.id, day: 1, done: false });
    expect(scope.readings).toHaveLength(4);
    expect(await service.getDayScope(e.id, 2)).toMatchObject({ day: 2 });
    expect(await service.getDayScope('nope', 1)).toBeNull();
  });

  it('exports an iCalendar file', async () => {
    const { service } = setup();
    const e = await service.startPlan('stock:gospels-30', { pacing: 'fixed' });
    const d = await service.detail(e.id);
    const ics = planToIcs(d.plan, d.enrollment, [], { formatReading: (r) => String(r.start), today: '2026-10-01', alarmTime: '07:00' });
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(30);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261001');
    expect(ics).toContain('TRIGGER;RELATED=START:PT7H0M');
  });
});

describe('ics escaping', () => {
  it('escapes semicolons and folds by UTF-8 octets', async () => {
    const { service } = setup();
    const e = await service.startPlan('stock:mcheyne', { pacing: 'fixed' });
    const d = await service.detail(e.id);
    const ics = planToIcs(d.plan, d.enrollment, [], { formatReading: () => 'Бытие 1', today: '2026-10-01', title: 'План чтения Библии на год' });
    expect(ics).toContain('\\; ');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});

describe('pause and resume', () => {
  it('resuming a fixed plan restarts the schedule from today', async () => {
    const { service, setNow } = setup();
    const e = await service.startPlan('stock:gospels-30', { pacing: 'fixed' });
    await service.setDayDone(e.id, 1, true);
    await service.pause(e.id);
    expect(await service.todayViews()).toEqual([]);
    setNow(new Date(2026, 9, 20, 12, 0));
    await service.resume(e.id);
    expect((await service.todayViews())[0]).toMatchObject({ day: 2, behindBy: 0 });
  });
});

describe('hand-made plans (savePlan)', () => {
  const single = (b: number, c: number, v: number) => ({ start: vid(b, c, v), end: vid(b, c, v) });
  const days = (): PlanDay[] => [
    { readings: [{ start: vid(1, 1, 1), end: vid(1, 1, 31) }, single(43, 3, 16), { start: vid(19, 23, 1), end: vid(19, 23, 6) }] },
    { readings: [single(20, 3, 5)] },
  ];

  it('creates a user plan with several passages a day', async () => {
    const { service } = setup();
    const plan = await service.savePlan({ name: '  My plan ', description: 'Mine', days: days() });
    expect(plan).toMatchObject({ key: 'user:id1', version: 1, source: 'user', name: 'My plan', description: 'Mine' });
    expect(plan.spec).toBeUndefined();
    expect(plan.days[0].readings).toHaveLength(3);
    expect(await service.getPlan(plan.key)).toEqual(plan);
    expect((await service.library()).at(-1)).toMatchObject({ key: plan.key, dayCount: 2 });
  });

  it('rejects bad input', async () => {
    const { service } = setup();
    const bad = (input: Parameters<typeof service.savePlan>[0]) => expect(service.savePlan(input)).rejects.toThrow(ReadingPlanDataError);
    await bad({ name: '   ', days: days() });
    await bad({ name: 'x', days: [] });
    await bad({ name: 'x', days: [{ readings: [] }] });
    await bad({ name: 'x', days: [{ readings: [{ start: vid(1, 1, 5), end: vid(1, 1, 2) }] }] });
    await bad({ name: 'x', days: [{ readings: [{ start: vid(1, 1, 1), end: vid(2, 1, 1) }] }] });
    await bad({ name: 'x', days: [{ readings: [{ start: 1, end: 2 }] }] });
    await bad({ name: 'x', key: 'stock:mcheyne', days: days() });
    await bad({ name: 'x', key: 'user:nope', days: days() });
  });

  it('an edit keeps the description and the tracks of a built plan', async () => {
    const { service } = setup();
    const built = await service.createPlan({
      name: 'Two tracks', description: 'OT and NT', scope: [], order: 'canonical', pace: { by: 'days', days: 2 }, split: 'chapter',
      tracks: [{ id: 'ot', name: 'Old', scope: [booksRange(8)] }, { id: 'nt', name: 'New', scope: [booksRange(65)] }],
    });
    expect(built.days[0].readings.some((r) => r.track === 'nt')).toBe(true);
    const edited = await service.savePlan({ key: built.key, name: 'Two tracks', days: built.days.slice(0, 1) });
    expect(edited.description).toBe('OT and NT');
    expect(edited.tracks).toEqual(built.tracks);
    expect(edited.days[0].readings).toEqual(built.days[0].readings);
    expect(edited.spec).toBeUndefined();
    // An explicit empty description clears it; an unknown track label is dropped.
    const cleared = await service.savePlan({
      key: built.key, name: 'Two tracks', description: '', days: [{ readings: [{ start: vid(1, 1, 1), end: vid(1, 1, 3), track: 'gone' }] }],
    });
    expect(cleared.description).toBeUndefined();
    expect(cleared.days[0].readings[0]).toEqual({ start: vid(1, 1, 1), end: vid(1, 1, 3) });
  });

  it('snapshots on start; editing later never moves the reader', async () => {
    const { service, events } = setup();
    const plan = await service.savePlan({ name: 'Mine', days: days() });
    const e = await service.startPlan(plan.key);
    expect(e.planKey).toBe('user:id1@1');
    await service.setDayDone(e.id, 1, true);
    events.length = 0;
    const edited = await service.savePlan({ key: plan.key, name: 'Mine v2', days: [{ readings: [single(1, 1, 1)] }] });
    expect(edited).toMatchObject({ key: plan.key, version: 2, name: 'Mine v2' });
    expect(events).toEqual([{ type: 'changed' }]);
    const d = await service.detail(e.id);
    expect(d.plan.days).toHaveLength(2);
    expect(d.stats.daysDone).toBe(1);
    expect((await service.library()).at(-1)).toMatchObject({ key: plan.key, version: 2, dayCount: 1 });
    const e2 = await service.startPlan(plan.key);
    expect(e2.planKey).toBe('user:id1@2');
    expect((await service.detail(e2.id)).plan.days).toHaveLength(1);
  });

  it('drops the builder spec when a built plan is edited by hand', async () => {
    const { service } = setup();
    const built = await service.createPlan({ name: 'Ruth', scope: [booksRange(8)], order: 'canonical', pace: { by: 'days', days: 4 }, split: 'chapter' });
    expect(built.spec).toBeDefined();
    const edited = await service.savePlan({ key: built.key, name: 'Ruth', days: built.days });
    expect(edited.spec).toBeUndefined();
  });

  describe('legacy enrollments pointing at the bare user key', () => {
    async function legacy() {
      const ctx = setup();
      const plan = await ctx.service.savePlan({ name: 'Old', days: days() });
      const e = {
        id: 'legacy', planKey: plan.key, planVersion: 1, planName: 'Old', startDate: '2026-10-01', pacing: 'flexible' as const,
        readingDays: [0, 1, 2, 3, 4, 5, 6] as never, status: 'active' as const, createdAt: '2026-10-01T00:00:00Z',
      };
      await ctx.store.putEnrollment(e);
      await ctx.service.setDayDone('legacy', 1, true);
      return { ...ctx, plan };
    }

    it('keeps its days and completions after an edit', async () => {
      const { service, plan } = await legacy();
      await service.savePlan({ key: plan.key, name: 'Old', days: [{ readings: [single(1, 1, 1)] }] });
      const d = await service.detail('legacy');
      expect(d.enrollment.planKey).toBe('user:id1@1');
      expect(d.plan.days).toHaveLength(2);
      expect(d.stats.daysDone).toBe(1);
    });

    it('keeps its days and completions after the plan is deleted', async () => {
      const { service, plan } = await legacy();
      await service.deletePlan(plan.key);
      const d = await service.detail('legacy');
      expect(d.plan.days).toHaveLength(2);
      expect(d.stats.daysDone).toBe(1);
    });
  });
});

describe('naming a followed plan', () => {
  it('takes a name at the start and later; blank means the plan\'s own name', async () => {
    const { service } = setup();
    const e = await service.startPlan('stock:gospels-30', { name: '  Family reading ' });
    expect(e.planName).toBe('Family reading');
    expect((await service.updateEnrollment(e.id, { planName: 'With Anna' })).planName).toBe('With Anna');
    expect((await service.updateEnrollment(e.id, { planName: '  ' })).planName).toBe('With Anna');
    expect((await service.startPlan('stock:gospels-30', { name: ' ' })).planName).toBe('The Gospels in 30 days');
  });
});

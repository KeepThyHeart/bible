import { describe, expect, it, vi } from 'vitest';
import type { RuleSource, NotificationSettings } from '@bible/core/browser';
import {
  NativeReadingPlanReminderPort,
  createNativeReminders,
  fireId,
  planFires,
  type LocalNotificationItem,
  type LocalNotificationsLike,
} from './nativeReminders';

const ALL = [0, 1, 2, 3, 4, 5, 6] as const;
const NOW = Date.UTC(2026, 11, 16, 0, 0, 0); // UTC zone in tests
const daily = (id = 'app:votd', times: string[] = ['08:00']): RuleSource => ({
  kind: 'rules',
  id,
  label: id,
  defaultEnabled: true,
  plan: () => ({ slots: times.map((time, i) => ({ id: `s${i}`, kind: 'fixed' as const, time, days: [...ALL] })) }),
  render: async (ctx) => ({ title: 't', body: `at ${ctx.fire.date}`, target: { kind: 'verse', verseId: 43003016 } }),
});
const settings = (over: Partial<NotificationSettings> = {}): NotificationSettings =>
  ({ enabled: true, sources: {}, ...over }) as NotificationSettings;

function fakePlugin(permission = 'granted') {
  const pending: LocalNotificationItem[] = [];
  const p = {
    checkPermissions: vi.fn(async () => ({ display: permission })),
    requestPermissions: vi.fn(async () => { permission = 'granted'; return { display: permission }; }),
    getPending: vi.fn(async () => ({ notifications: pending.map((n) => ({ id: n.id, extra: n.extra })) })),
    cancel: vi.fn(async (o: { notifications: Array<{ id: number }> }) => {
      for (const { id } of o.notifications) { const i = pending.findIndex((n) => n.id === id); if (i >= 0) pending.splice(i, 1); }
    }),
    schedule: vi.fn(async (o: { notifications: LocalNotificationItem[] }) => {
      for (const n of o.notifications) { const i = pending.findIndex((x) => x.id === n.id); if (i >= 0) pending.splice(i, 1); pending.push(n); }
    }),
    addListener: vi.fn(),
  };
  return { p: p as unknown as LocalNotificationsLike, raw: p, pending };
}

describe('planFires', () => {
  it('covers 14 days of a daily slot, none in the past', () => {
    const f = planFires([daily()], settings(), NOW, 'UTC');
    expect(f).toHaveLength(14);
    expect(f[0].fire.at).toBe(NOW + 8 * 3600_000);
    expect(f.every((x) => x.fire.at >= NOW)).toBe(true);
  });
  it('caps at 64, earliest first', () => {
    const times = Array.from({ length: 10 }, (_, i) => `${String(6 + i).padStart(2, '0')}:00`);
    const f = planFires([daily('a', times)], settings(), NOW, 'UTC');
    expect(f).toHaveLength(64);
    expect(f[63].fire.at).toBeLessThan(NOW + 14 * 86_400_000);
    expect([...f].sort((a, b) => a.fire.at - b.fire.at)).toEqual(f);
  });
  it('skips disabled sources and a master switch off', () => {
    expect(planFires([daily()], settings({ sources: { 'app:votd': { enabled: false } } }), NOW, 'UTC')).toHaveLength(0);
    expect(planFires([daily()], settings({ enabled: false }), NOW, 'UTC')).toHaveLength(0);
  });
  it('prefers the user plan', () => {
    const user = { slots: [{ id: 'u', kind: 'fixed' as const, time: '20:00', days: [1] as never }] };
    const f = planFires([daily()], settings({ sources: { 'app:votd': { enabled: true, plan: user } } }), NOW, 'UTC');
    expect(f.length).toBeGreaterThanOrEqual(2);
    expect(f.length).toBeLessThanOrEqual(3);
  });
});

describe('stable ids', () => {
  it('same input, same id; different instants differ; positive int32', () => {
    expect(fireId('a', 1000)).toBe(fireId('a', 1000));
    expect(fireId('a', 1000)).not.toBe(fireId('a', 2000));
    expect(fireId('a', 1000)).not.toBe(fireId('b', 1000));
    const id = fireId('app:votd', NOW);
    expect(id).toBeGreaterThan(0);
    expect(id).toBeLessThanOrEqual(0x7fffffff);
  });
});

describe('createNativeReminders', () => {
  const boot = async (plugin: LocalNotificationsLike, extra: Parameters<typeof createNativeReminders>[0] = {}) => {
    const r = createNativeReminders({ plugin, now: () => NOW, ...extra });
    await r.start({ sources: [daily()], settings: () => settings(), timeZone: () => 'UTC' });
    return r;
  };

  it('schedules 14 notifications with stable ids and the target', async () => {
    const { p, pending } = fakePlugin();
    await boot(p);
    expect(pending).toHaveLength(14);
    expect(pending[0].id).toBe(fireId('app:votd', NOW + 8 * 3600_000));
    expect(pending[0].schedule?.at?.getTime()).toBe(NOW + 8 * 3600_000);
    expect(pending[0].extra?.target).toEqual({ kind: 'verse', verseId: 43003016 });
    expect(pending[0].extra?.owner).toBe('rules');
  });

  it('rescheduling is idempotent (same ids) and replaces stale ones', async () => {
    const { p, pending, raw } = fakePlugin();
    const r = await boot(p);
    const ids = pending.map((n) => n.id).sort();
    await r.reschedule();
    expect(pending.map((n) => n.id).sort()).toEqual(ids);
    expect(raw.cancel).toHaveBeenCalled();
  });

  it('uses renderFire when it answers, and drops null content', async () => {
    const { p, pending } = fakePlugin();
    await boot(p, {
      renderFire: async (_s, f) => (f.date.endsWith('17') ? null : { title: 'x', body: f.date }),
    });
    expect(pending).toHaveLength(13);
    expect(pending[0].body).toBe(pending[0].body.slice(0, 10));
  });

  it('schedules nothing without permission, and a toggle off cancels everything', async () => {
    const denied = fakePlugin('denied');
    await boot(denied.p);
    expect(denied.pending).toHaveLength(0);

    const { p, pending } = fakePlugin();
    let on = true;
    const r = createNativeReminders({ plugin: p, now: () => NOW });
    await r.start({ sources: [daily()], settings: () => settings({ enabled: on }), timeZone: () => 'UTC' });
    expect(pending).toHaveLength(14);
    on = false;
    await r.refresh();
    expect(pending).toHaveLength(0);
  });

  it('requestPermission schedules after a grant', async () => {
    const f = fakePlugin('prompt');
    const r = await boot(f.p);
    expect(f.pending).toHaveLength(0);
    expect(await r.requestPermission()).toBe('granted');
    await r.reschedule();
    expect(f.pending).toHaveLength(14);
  });

  it('a tap routes the target', async () => {
    const f = fakePlugin();
    const open = vi.fn();
    await boot(f.p, { openTarget: open });
    const cb = f.raw.addListener.mock.calls[0][1];
    cb({ notification: { extra: { target: { kind: 'verse', verseId: 1001001 } } } });
    cb({ notification: { extra: {} } });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith({ kind: 'verse', verseId: 1001001 });
  });

  it('is a no-op without the plugin', async () => {
    const r = createNativeReminders({ plugin: null });
    await r.start({ sources: [daily()], settings: () => settings(), timeZone: () => 'UTC' });
    expect(r.capabilities().permission).toBe('unsupported');
    expect(await r.requestPermission()).toBe('unsupported');
  });
});

describe('NativeReadingPlanReminderPort', () => {
  it('schedules weekly repeats per reading day with Capacitor weekdays', async () => {
    const { p, pending } = fakePlugin();
    const port = new NativeReadingPlanReminderPort({ plugin: p });
    expect(port.available).toBe(true);
    await port.sync([{ enrollmentId: 'e1', planName: 'Gospels', time: '07:30', days: [1, 3, 0] }]);
    expect(pending).toHaveLength(3);
    const weekdays = pending.map((n) => n.schedule?.on?.weekday).sort();
    expect(weekdays).toEqual([1, 2, 4]);
    expect(pending[0].schedule?.on).toMatchObject({ hour: 7, minute: 30 });
    expect(pending[0].schedule?.at).toBeUndefined();
  });

  it('replaces only reading-plan reminders and leaves rule ones alone', async () => {
    const f = fakePlugin();
    await createNativeReminders({ plugin: f.p, now: () => NOW }).start({ sources: [daily()], settings: () => settings(), timeZone: () => 'UTC' });
    const port = new NativeReadingPlanReminderPort({ plugin: f.p });
    await port.sync([{ enrollmentId: 'e1', planName: 'P', time: '07:00', days: [1] }]);
    await port.sync([{ enrollmentId: 'e1', planName: 'P', time: '09:00', days: [2] }]);
    expect(f.pending.filter((n) => n.extra?.owner === 'rules')).toHaveLength(14);
    const plan = f.pending.filter((n) => n.extra?.owner === 'plan');
    expect(plan).toHaveLength(1);
    expect(plan[0].schedule?.on).toMatchObject({ weekday: 3, hour: 9 });
    await port.sync([]);
    expect(f.pending.filter((n) => n.extra?.owner === 'plan')).toHaveLength(0);
  });

  it('is unavailable without the plugin', async () => {
    const port = new NativeReadingPlanReminderPort({ plugin: null });
    expect(port.available).toBe(false);
    await expect(port.sync([])).resolves.toBeUndefined();
  });
});

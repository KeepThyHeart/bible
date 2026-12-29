/** Reading-plan rows (`user_data_item`, owner app:reading-plans) sync between two devices, through the real store. */
import { describe, it, expect } from 'vitest';
import { UserDataRepository } from '../../../Data/Repositories/UserDataRepository';
import { ReadingPlanService } from '../../../ReadingPlans/service';
import { UserDataReadingPlanStore } from '../../../ReadingPlans/store';
import { FakeServer, cloneAccount, makeDevice, testAccount, type Device } from './harness';

const svc = (d: Device) => new ReadingPlanService(new UserDataReadingPlanStore(new UserDataRepository(d.db)));

describe('reading plans sync (user_data_item)', () => {
  it('an enrollment and the readings ticked by audio reach the other device, and ticks go back', async () => {
    const server = new FakeServer();
    const u = testAccount();
    const a = makeDevice(server, 1, u);
    const b = makeDevice(server, 2, cloneAccount(u));
    const pa = svc(a); const pb = svc(b);
    const e = await pa.startPlan('stock:psalms-proverbs-31');
    await pa.setReadingsDone(e.id, 1, [0, 1], 'audio');
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect((await pb.enrollments()).map((x) => x.id)).toEqual([e.id]);
    expect((await pb.todayViews())[0]).toMatchObject({ day: 1, dayDone: true });
    // Back the other way: B unticks one reading, A sees it.
    await pb.setReadingDone(e.id, 1, 0, false);
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect((await pa.todayViews())[0].readings.map((r) => r.done)).toEqual([false, true]);
    // A ticks it again while B has not synced yet; B catches up afterwards.
    await pa.setReadingDone(e.id, 1, 0, true);
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect((await pb.todayViews())[0].readings.map((r) => r.done)).toEqual([true, true]);
  });
});

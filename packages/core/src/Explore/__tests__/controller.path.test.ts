import { describe, expect, it } from 'vitest';
import type { StageRun } from '../reviewRun';
import { harness, playOut, playSection } from './controllerHarness';

const B = 'kth.test';

async function stage(run: StageRun) {
  for (let q = run.current(); q; q = run.current()) { run.answer({ firstTry: true }); run.next(); }
  return run.finish();
}

describe('the whole path on the fixture badge (fake clock)', () => {
  it('sections, three reviews at their days, three stages with gaps, then the award', async () => {
    const h = await harness();
    const { ctl, clock } = h;
    expect(ctl.homeModel().tiles.map((t) => [t.badge, t.state])).toEqual([[B, 'notStarted']]);
    await ctl.workOn(B);

    // Day 0 (Mon 2 Mar): two sections; the model says what is useful now.
    expect(ctl.homeModel().tiles[0]!.percent).toBe(0);
    expect((await ctl.sectionModel(B, 'a'))!.continue).toEqual({ step: 'one', resume: false });
    await playSection(ctl, B, 'a');
    expect(ctl.homeModel().tiles[0]).toMatchObject({ badge: B, state: 'inProgress' });
    expect(ctl.badgeModel(B)!.continue).toMatchObject({ type: 'step', section: 'b' });
    await playSection(ctl, B, 'b');
    expect(ctl.badgeModel(B)!.path.items.find((i) => i.kind === 'sections')).toMatchObject({ done: 2, total: 2 });

    // Day 1: review 1 of both, then stage 1.
    clock.plusDays(1);
    expect(ctl.homeModel().reviews).toMatchObject({ count: 2, minutes: 10 });
    const sitting = ctl.openDueReviews();
    for (let r = await sitting.next(); r; r = await sitting.next()) { await playOut(r); await r.finish(); }
    expect(ctl.badgeModel(B)!.stages[0]).toMatchObject({ state: 'open' });
    expect((await stage(await ctl.openStage(B, 1, 1))).passed).toBe(true);
    expect(ctl.badgeModel(B)!.stages.map((s) => s.state)).toEqual(['passed', 'locked', 'locked']);
    await expect(ctl.openStage(B, 1, 2)).rejects.toMatchObject({ state: 'locked' });

    // Day 3: review 2 (1 day after the finish day + 3), then stage 2 (two days after stage 1).
    clock.plusDays(1);
    expect(ctl.dueReviews()).toHaveLength(0);
    clock.plusDays(1);
    expect(ctl.dueReviews().map((d) => `${d.section}${d.n}`)).toEqual(['a2', 'b2']);
    for (const s of ['a', 'b']) { const r = await ctl.openSectionReview(B, s); await playOut(r); await r.finish(); }
    expect((await stage(await ctl.openStage(B, 1, 2))).passed).toBe(true);

    // Review 3 is due on day 7 only; stage 3 waits for it.
    clock.plusDays(2);
    expect(ctl.dueReviews()).toHaveLength(0);
    await expect(ctl.openStage(B, 1, 3)).rejects.toMatchObject({ state: 'locked', reason: 'reviews' });
    clock.plusDays(2);
    expect(ctl.dueReviews().map((d) => `${d.section}${d.n}`)).toEqual(['a3', 'b3']);
    for (const s of ['a', 'b']) { const r = await ctl.openSectionReview(B, s); await playOut(r); await r.finish(); }
    const last = await stage(await ctl.openStage(B, 1, 3));
    expect(last.passed).toBe(true);
    expect(last.award).toMatchObject({ stages: [expect.anything(), expect.anything(), expect.anything()] });

    // Awarded: the badge is off Working on, and the award is stored.
    expect(h.port.rows.has(`awards\n${B}/1`)).toBe(true);
    expect(ctl.homeModel().tiles[0]!.needs).toMatchObject({ level: 2, earned: false }); // the next level is silver
    expect(ctl.homeModel().tiles[0]).toMatchObject({ badge: B, state: 'earned', level: 1 });
    expect(ctl.badgeModel(B)!.earnedLevels).toEqual([1]);

    // A second device reads the same thing.
    const c2 = await h.another();
    expect(c2.homeModel().tiles.filter((t) => t.state === 'earned')).toHaveLength(1);
    expect(c2.progress.stages.size).toBe(3);
  });
});

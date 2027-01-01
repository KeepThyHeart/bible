import { describe, expect, it } from 'vitest';
import type { StageRun } from '../reviewRun';
import { ReviewNotDueError, StageNotOpenError } from '../reviewRun';
import { harness, playOut, playSection } from './controllerHarness';
import type { Harness } from './controllerHarness';

const B = 'kth.test';

async function twoSections(h: Harness) {
  await playSection(h.ctl, B, 'a');
  await playSection(h.ctl, B, 'b');
}

/** Answer a stage run: wrong for the sections in `bad` (every question), right otherwise. */
async function playStage(run: StageRun, bad: ReadonlySet<string> = new Set()) {
  for (let q = run.current(); q; q = run.current()) { run.answer({ firstTry: !bad.has(run.currentSection()!) }); run.next(); }
  return run.finish();
}

describe('section reviews', () => {
  it('is not due on the day, due the next day; it cannot be failed; a miss returns at the end', async () => {
    const h = await harness();
    await twoSections(h);
    await expect(h.ctl.openSectionReview(B, 'a')).rejects.toBeInstanceOf(ReviewNotDueError);
    expect(h.ctl.dueReviews()).toHaveLength(0);
    h.clock.plusDays(1);
    expect(h.ctl.dueReviews().map((d) => `${d.section}${d.n}`)).toEqual(['a1', 'b1']);
    const run = await h.ctl.openSectionReview(B, 'a');
    expect(run.n).toBe(1);
    expect(run.minutes).toBe(5);
    expect(run.total).toBe(9); // 5 minutes, 18 questions per 10 minutes
    const firstId = run.current()!.id;
    let n = 0;
    let missed = 0;
    for (let q = run.current(); q; q = run.current()) {
      const wrong = q.id === firstId && missed === 0;
      if (wrong) missed++;
      const fb = run.answer({ firstTry: !wrong });
      expect(fb.returnsLater).toBe(wrong);
      run.next();
      n++;
    }
    expect(n).toBe(10);
    expect(run.finished).toBe(true);
    const out = await run.finish();
    expect(out).toMatchObject({ right: 8, asked: 9 });
    expect(h.port.rows.has(`reviews\n${B}/a/1`)).toBe(true);
    expect(h.port.rows.get(`misses\n${B}/a/${firstId}`)).toBeTruthy();
    // The next review waits for its day.
    await expect(h.ctl.openSectionReview(B, 'a')).rejects.toBeInstanceOf(ReviewNotDueError);
  });

  it('several due reviews are one sitting over all badges', async () => {
    const h = await harness();
    await twoSections(h);
    h.clock.plusDays(1);
    const sitting = h.ctl.openDueReviews();
    expect(sitting.total).toBe(2);
    expect(sitting.minutes).toBe(10);
    let runs = 0;
    for (let r = await sitting.next(); r; r = await sitting.next()) { await playOut(r); await r.finish(); runs++; }
    expect(runs).toBe(2);
    expect(h.ctl.dueReviews()).toHaveLength(0);
    expect(h.ctl.homeModel().reviews).toBeNull();
  });

  it('testing skips the wait', async () => {
    const h = await harness();
    await playSection(h.ctl, B, 'a');
    expect(await h.ctl.enableTesting('nope')).toBe(false);
    expect(await h.ctl.enableTesting('open-sesame')).toBe(true);
    expect(h.ctl.dueReviews()).toHaveLength(1);
    const run = await h.ctl.openSectionReview(B, 'a');
    await playOut(run);
    await run.finish();
    expect(h.port.rows.get(`test~reviews\n${B}/a/1`)!.value).toMatchObject({ test: true });
  });
});

describe('badge stages', () => {
  async function readyForStage1(h: Harness) {
    await twoSections(h);
    h.clock.plusDays(1);
    for (const s of ['a', 'b']) { const r = await h.ctl.openSectionReview(B, s); await playOut(r); await r.finish(); }
  }

  it('is locked until the section reviews are done, then open', async () => {
    const h = await harness();
    await twoSections(h);
    await expect(h.ctl.openStage(B, 1, 1)).rejects.toBeInstanceOf(StageNotOpenError);
    h.clock.plusDays(1);
    const a = await h.ctl.openSectionReview(B, 'a'); await playOut(a); await a.finish();
    await expect(h.ctl.openStage(B, 1, 1)).rejects.toMatchObject({ state: 'locked', reason: 'reviews' });
    const b = await h.ctl.openSectionReview(B, 'b'); await playOut(b); await b.finish();
    const run = await h.ctl.openStage(B, 1, 1);
    expect(run.total).toBeGreaterThan(40);
    expect(run.block()).toMatchObject({ n: 1, of: Math.ceil(run.total / 12), position: 1, size: 12 });
  });

  it('a stage passes at 80% and 60% in each section; a weak section comes back alone the next day', async () => {
    const h = await harness();
    await readyForStage1(h);
    const run = await h.ctl.openStage(B, 1, 1);
    expect(new Set(run.sections)).toEqual(new Set(['a', 'b']));
    const out = await playStage(run, new Set(['b']));
    expect(out).toMatchObject({ passed: false, weak: ['b'] });
    expect(h.port.rows.has(`tries\n${B}/1/1`)).toBe(true);
    expect(h.port.rows.has(`stages\n${B}/1/1`)).toBe(false);
    expect(out.weakOpensDay).toBeGreaterThan(0);
    // Not today.
    await expect(h.ctl.openStage(B, 1, 1)).rejects.toMatchObject({ state: 'waiting', reason: 'weak' });
    // Practise now: free, nothing stored.
    const practise = await h.ctl.openStage(B, 1, 1, { practise: true });
    expect(practise.sections).toEqual(['b']);
    const triesBefore = JSON.stringify(h.port.rows.get(`tries\n${B}/1/1`));
    const po = await playStage(practise);
    expect(po.practise).toBe(true);
    expect(JSON.stringify(h.port.rows.get(`tries\n${B}/1/1`))).toBe(triesBefore);
    // Next day: only b, at least 8 questions.
    h.clock.plusDays(1);
    const again = await h.ctl.openStage(B, 1, 1);
    expect(again.sections).toEqual(['b']);
    expect(again.total).toBeGreaterThanOrEqual(8);
    const o2 = await playStage(again);
    expect(o2.passed).toBe(true);
    expect(h.port.rows.has(`stages\n${B}/1/1`)).toBe(true);
    expect(h.port.rows.has(`tries\n${B}/1/1`)).toBe(false);
  });

  it('can be left between blocks and continued on a fresh controller', async () => {
    const h = await harness();
    await readyForStage1(h);
    const run = await h.ctl.openStage(B, 1, 1);
    for (let i = 0; i < 12; i++) { run.answer({ firstTry: true }); run.next(); }
    expect(run.block().canLeave).toBe(true);
    await run.settled();
    const expectId = run.current()!.id;
    const c2 = await h.another();
    const back = await c2.openStage(B, 1, 1);
    expect(back.resumed).toBe(true);
    expect(back.current()!.id).toBe(expectId);
    expect(back.block().n).toBe(2);
    const out = await playStage(back);
    expect(out.passed).toBe(true);
  });
});

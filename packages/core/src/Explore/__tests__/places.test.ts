/** Round 3: a step's fixed total (carry-ins included) and one kept place per step. */
import { describe, expect, it } from 'vitest';
import { harness, playOut } from './controllerHarness';
import { stepPlace } from '../places';
import type { StepRun } from '../stepRun';

const B = 'kth.test';

/** Answer `k` questions (wrong where `wrong(i)`), wait for the rows. */
async function answer(run: StepRun, k: number, wrong: (i: number) => boolean = () => false): Promise<void> {
  for (let i = 0; i < k && run.current(); i++) { run.answer({ firstTry: !wrong(i) }); run.next(); }
  await run.settled();
}

/** The rest of a run's question ids when every answer is right. */
function rest(run: StepRun): string[] {
  const out: string[] = [];
  for (let q = run.current(); q && out.length < 200; q = run.current()) { out.push(q.id); run.answer({ firstTry: true }); run.next(); }
  return out;
}

describe('fixed step total', () => {
  it('counts the carry-ins from the first question, and misses never move the bar back or the total up', async () => {
    const h = await harness();
    const one = await h.ctl.openStep(B, 'a', 'one');
    await answer(one, 5, (i) => i < 4);
    await playOut(one);
    await one.finish();
    const two = await h.ctl.openStep(B, 'a', 'two');
    const total = two.counter().total;
    let carry = 0;
    let own = 0;
    let lastDone = 0;
    let lastPos = 0;
    let n = 0;
    for (let q = two.current(); q && n < 200; q = two.current(), n++) {
      const c = two.counter();
      expect(c.total).toBe(total);
      expect(c.done).toBeGreaterThanOrEqual(lastDone);
      expect(c.position).toBeGreaterThanOrEqual(lastPos);
      expect(c.position).toBeLessThanOrEqual(total);
      lastDone = c.done; lastPos = c.position;
      if (two.info()!.carry && !two.info()!.returning) carry++;
      if (!two.info()!.carry && !two.info()!.returning) own++;
      // Miss every third question once: it comes back later.
      two.answer({ firstTry: !(n % 3 === 0 && !two.info()!.returning) });
      two.next();
    }
    expect(carry).toBe(3);
    expect(total).toBe(own + carry);
    expect(two.counter().done).toBe(total);
  });
});

describe('one place per step', () => {
  it('leaving step one part-way for step two keeps both places; each resumes exactly', async () => {
    const h = await harness();
    const one = await h.ctl.openStep(B, 'a', 'one');
    await answer(one, 3, (i) => i === 1);
    const oneNext = one.current()!.id;
    const oneCounter = one.counter();
    h.clock.plusMinutes(2);
    const two = await h.ctl.openStep(B, 'a', 'two');
    await answer(two, 2);
    expect(h.port.rows.has(`resume\n${B}/a/one`)).toBe(true);
    expect(h.port.rows.has(`resume\n${B}/a/two`)).toBe(true);

    // Another device (or a reload): the section lists both as partly done, the latest first.
    const c2 = await h.another();
    const m = (await c2.sectionModel(B, 'a'))!;
    const items = m.stages.flatMap((g) => g.steps);
    expect(items.find((s) => s.key === 'one')).toMatchObject({ state: 'inProgress', resume: { position: 3, total: oneCounter.total } });
    expect(items.find((s) => s.key === 'two')).toMatchObject({ state: 'inProgress', resume: { position: 2 } });
    expect(m.continue).toEqual({ step: 'two', resume: true });
    const bm = c2.badgeModel(B)!;
    const card = [...bm.groups.flatMap((g) => g.sections), ...bm.loose].find((s) => s.key === 'a');
    expect(card?.state).toBe('inProgress');
    expect(bm.continue).toMatchObject({ type: 'step', section: 'a', step: 'two', resume: true });

    const back = await c2.openStep(B, 'a', 'one');
    expect(back.resumed).toBe(true);
    expect(back.current()!.id).toBe(oneNext);
    expect(back.counter()).toEqual(oneCounter);
    await playOut(back);
    const out = await back.finish();
    // The miss before leaving still counts: the best score is not raised by the resume.
    expect(out.score).toBeLessThan(100);
    expect(h.port.rows.has(`resume\n${B}/a/one`)).toBe(false);
    expect(h.port.rows.has(`resume\n${B}/a/two`)).toBe(true);
  });

  it('finishing another step in between does not change the resumed run', async () => {
    const h = await harness();
    const two = await h.ctl.openStep(B, 'a', 'two');
    await answer(two, 4, (i) => i === 0);
    const counter = two.counter();
    // Step one finished with misses: a fresh run of two would now get carry-ins.
    const one = await h.ctl.openStep(B, 'a', 'one');
    await answer(one, 5, (i) => i < 4);
    await playOut(one);
    await one.finish();
    const fresh = await (await h.another()).openStep(B, 'a', 'two');
    expect(fresh.resumed).toBe(true);
    expect(fresh.counter()).toEqual(counter);
    const expected = rest(two);
    expect(rest(fresh)).toEqual(expected);
  });

  it('a place stored by the earlier code (one row per section) still resumes, and finishing removes it', async () => {
    const h = await harness();
    const two = await h.ctl.openStep(B, 'a', 'two');
    await answer(two, 3);
    const nextId = two.current()!.id;
    const row = h.port.rows.get(`resume\n${B}/a/two`) as { value: Record<string, unknown> } | undefined;
    expect(row).toBeDefined();
    const { ids: _i, carry: _c, total: _t, ...old } = (row as { value: Record<string, unknown> }).value;
    void _i; void _c; void _t;
    await h.port.remove([{ collection: 'resume', key: `${B}/a/two` }]);
    await h.port.put([{ collection: 'resume', key: `${B}/a`, value: old }]);
    const c2 = await h.another();
    expect(stepPlace(c2.progress, B, 'a', 'two')).toBeDefined();
    const b = await c2.openStep(B, 'a', 'two');
    expect(b.resumed).toBe(true);
    expect(b.current()!.id).toBe(nextId);
    await playOut(b);
    await b.finish();
    expect(h.port.rows.has(`resume\n${B}/a`)).toBe(false);
    expect(h.port.rows.has(`resume\n${B}/a/two`)).toBe(false);
  });

  it('start over forgets the place; clearing the badge removes every place', async () => {
    const h = await harness();
    const one = await h.ctl.openStep(B, 'a', 'one');
    await answer(one, 3);
    const two = await h.ctl.openStep(B, 'a', 'two');
    await answer(two, 2);
    await h.ctl.startStepOver(B, 'a', 'one');
    expect(h.port.rows.has(`resume\n${B}/a/one`)).toBe(false);
    expect((await h.ctl.openStep(B, 'a', 'one')).resumed).toBe(false);
    expect((await h.ctl.stepPlaces(B, 'a')).map((p) => p.step)).toEqual(['two']);
    await h.ctl.clearBadge(B, { awards: false });
    expect([...h.port.rows.keys()].filter((k) => k.startsWith('resume\n'))).toEqual([]);
    expect(await h.ctl.stepPlaces(B, 'a')).toEqual([]);
    expect((await h.ctl.openStep(B, 'a', 'two')).resumed).toBe(false);
  });
});

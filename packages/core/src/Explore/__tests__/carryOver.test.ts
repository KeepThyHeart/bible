/** Stored progress read against today's steps: old section rows, merged steps, finished sections, old stage numbers. */
import { describe, expect, it } from 'vitest';
import { carryOver, sectionRowsWithoutSteps } from '../carryOver';
import { stageStatus } from '../pacing';
import { sectionStatus } from '../rules';
import { emptyProgress } from '../types';
import type { BadgeDef, ExploreProgress, StepDef } from '../types';
import { makeClock, harness, playOut } from './controllerHarness';
import { memoryPort, stepBadge } from './helpers';

const B = 'kth.test';
const step = (key: string, stage: StepDef['stage'], o: Partial<StepDef> = {}): StepDef => ({ key, stage, sortOrder: 0, ranges: [], fill: [], ...o });
/** Section `a`: the order, two closer looks (one of them took the place of an old one), the key verses (took the place of `keys`), the Review. */
function defOf(): BadgeDef {
  const d = stepBadge();
  const steps = [step('order', 'outline'), step('one', 'know', { was: ['lantern'] }), step('two', 'know', { was: ['harbor-a', 'harbor-b'] }), step('verses', 'verses', { was: ['keys'] }), step('check', 'check')]
    .map((s, i) => ({ ...s, sortOrder: i + 1 }));
  d.sections = d.sections.map((s) => ({ ...s, steps }));
  return d;
}
const at = (n: number) => `2026-02-${String(n).padStart(2, '0')}T10:00:00Z`;
const row = (n: number) => ({ at: at(n), version: 1, how: 'played' as const });
const put = (p: ExploreProgress, kind: 'steps' | 'best', key: string, n: number, v: { right: number; asked: number } = { right: 9, asked: 10 }) => {
  if (kind === 'steps') p.steps.set(`${B}/a/${key}`, row(n)); else p.best.set(`${B}/a/${key}`, { at: at(n), ...v });
};
const status = (p: ExploreProgress, d = defOf()) => sectionStatus(B, d.sections[0]!, p);

describe('a section row of the older flow', () => {
  it('counts only when a step row is as old as it or older', () => {
    const d = defOf();
    const p = emptyProgress();
    p.sections.set(`${B}/a`, { at: at(5), version: 1 });
    // No step row at all: the row is not a completion.
    expect(sectionRowsWithoutSteps([d], p)).toEqual([`${B}/a`]);
    carryOver([d], p);
    expect(p.sections.has(`${B}/a`)).toBe(false);
    expect(status(p).state).toBe('notStarted');
  });

  it('(a) an old-flow row plus one newly finished step is not done: it showed green before', () => {
    const d = defOf();
    const p = emptyProgress();
    p.sections.set(`${B}/a`, { at: at(5), version: 1 });
    put(p, 'steps', 'order', 20); // finished later, with today's steps
    carryOver([d], p);
    expect(p.sections.has(`${B}/a`)).toBe(false);
    expect(status(p)).toMatchObject({ state: 'inProgress', finished: 1, total: 5 });
    expect(p.steps.size).toBe(1); // nothing was filled in for the other steps
  });

  it('a row with a step row as old or older is a real completion and stays', () => {
    const d = defOf();
    const p = emptyProgress();
    put(p, 'steps', 'check', 3);
    p.sections.set(`${B}/a`, { at: at(5), version: 1 });
    expect(sectionRowsWithoutSteps([d], p)).toEqual([]);
    carryOver([d], p);
    expect(status(p).state).toBe('done');
  });

  it('the controller shows such a section as started, not done', async () => {
    const port = memoryPort();
    await port.put([{ collection: 'sections', key: `${B}/a`, value: { at: '2026-02-20T10:00:00Z', version: 1 } }]);
    const h = await harness({ port, clock: makeClock(), def: defOf() });
    const run = await h.ctl.openStep(B, 'a', 'one');
    await playOut(run);
    await run.finish();
    const model = h.ctl.badgeModel(B)!;
    const card = model.loose.concat(...model.groups.flatMap((g) => g.sections)).find((s) => s.key === 'a')!;
    expect(card.state).toBe('inProgress');
    expect(card.stepsDone).toBe(1);
    expect(h.ctl.progress.sections.has(`${B}/a`)).toBe(false);
    expect(port.rows.has(`sections\n${B}/a`)).toBe(true); // ignored, never rewritten
  });
});

describe('a step that took the place of older ones', () => {
  it('(b) is done only when all the old ones were', () => {
    const d = defOf();
    const p = emptyProgress();
    put(p, 'steps', 'harbor-a', 1);
    carryOver([d], p);
    expect(p.steps.has(`${B}/a/two`)).toBe(false);
    put(p, 'steps', 'harbor-b', 2);
    carryOver([d], p);
    expect(p.steps.get(`${B}/a/two`)!.at).toBe(at(2)); // the later row
  });

  it('(b) adds the scores of the old steps up, and a better own score stays', () => {
    const d = defOf();
    const p = emptyProgress();
    put(p, 'steps', 'harbor-a', 1); put(p, 'steps', 'harbor-b', 2);
    put(p, 'best', 'harbor-a', 1, { right: 8, asked: 10 }); put(p, 'best', 'harbor-b', 2, { right: 6, asked: 10 });
    carryOver([d], p);
    expect(p.best.get(`${B}/a/two`)).toMatchObject({ right: 14, asked: 20, at: at(2) });
    // A higher score already earned in the new step is kept.
    const q = emptyProgress();
    put(q, 'steps', 'harbor-a', 1); put(q, 'steps', 'harbor-b', 2);
    put(q, 'best', 'harbor-a', 1, { right: 8, asked: 10 }); put(q, 'best', 'harbor-b', 2, { right: 6, asked: 10 });
    put(q, 'best', 'two', 9, { right: 10, asked: 10 });
    carryOver([d], q);
    expect(q.best.get(`${B}/a/two`)).toMatchObject({ right: 10, asked: 10 });
  });

  it('one old score missing gives no summed score', () => {
    const d = defOf();
    const p = emptyProgress();
    put(p, 'best', 'harbor-a', 1, { right: 8, asked: 10 });
    carryOver([d], p);
    expect(p.best.has(`${B}/a/two`)).toBe(false);
  });

  it('a step of today with its own row is never replaced', () => {
    const d = defOf();
    const p = emptyProgress();
    put(p, 'steps', 'one', 7); put(p, 'steps', 'lantern', 1);
    carryOver([d], p);
    expect(p.steps.get(`${B}/a/one`)!.at).toBe(at(7));
  });
});

describe('a section finished under the old step list', () => {
  function finished() {
    const p = emptyProgress();
    for (const k of ['lantern', 'keys', 'check']) put(p, 'steps', k, 5);
    put(p, 'best', 'lantern', 5, { right: 8, asked: 10 }); put(p, 'best', 'keys', 5, { right: 9, asked: 10 }); put(p, 'best', 'check', 5, { right: 10, asked: 10 });
    p.sections.set(`${B}/a`, { at: at(6), version: 1 });
    return p;
  }

  it('(c) stays done with every step done and its best score', () => {
    const d = defOf();
    const p = finished();
    carryOver([d], p);
    expect(status(p, d)).toMatchObject({ state: 'done', finished: 5, total: 5 });
    for (const s of d.sections[0]!.steps!) expect(p.steps.has(`${B}/a/${s.key}`), s.key).toBe(true);
    expect(p.best.get(`${B}/a/one`)).toMatchObject({ right: 8, asked: 10 });
    expect(p.best.get(`${B}/a/verses`)).toMatchObject({ right: 9, asked: 10 });
    expect(p.best.get(`${B}/a/check`)).toMatchObject({ right: 10, asked: 10 });
  });

  it('(c) steps of today with no old one to read a score from show done without a score', () => {
    const d = defOf();
    const p = finished();
    carryOver([d], p);
    expect(p.steps.get(`${B}/a/order`)).toMatchObject({ how: 'played' });
    expect(p.best.has(`${B}/a/order`)).toBe(false);
  });

  it('(c) is the same on a second pass', () => {
    const d = defOf();
    const p = finished();
    carryOver([d], p);
    const once = JSON.stringify([...p.steps], (_k, v) => v);
    carryOver([d], p);
    expect(JSON.stringify([...p.steps])).toBe(once);
  });

  it('a section not finished shows no steps as done that were not', () => {
    const d = defOf();
    const p = emptyProgress();
    put(p, 'steps', 'lantern', 5);
    carryOver([d], p);
    expect(p.steps.has(`${B}/a/one`)).toBe(true); // `was` all done
    expect(p.steps.has(`${B}/a/verses`)).toBe(false);
    expect(status(p, d).state).toBe('inProgress');
  });
});

describe('an old level whose stages were numbered 1 and 2, now one stage numbered 4', () => {
  const stageRow = (n: number) => ({ at: at(n), version: 1, right: 9, asked: 10, sections: ['a'] });
  function oneStage(): BadgeDef {
    const d = defOf();
    d.levels = [{ level: 1, electives: 1, stages: [{ stage: 4, minutes: 20, mix: 'book', help: 'none', needsReviews: 1, gapDays: 0 }] }, d.levels[1]!];
    return d;
  }

  it('(d) the passed stages 1 and 2 give no award and stage 4 is still to do', () => {
    const d = oneStage();
    const p = emptyProgress();
    p.stages.set(`${B}/1/1`, stageRow(10)); p.stages.set(`${B}/1/2`, stageRow(11));
    const st = stageStatus(d, d.levels[0]!, p, '2026-03-01T10:00:00Z');
    expect(st.map((s) => s.stage)).toEqual([4]);
    expect(st[0]!.state).not.toBe('passed');
  });

  it('(d) the badge model lists stage 4, no award is written, and an award earned before stays', async () => {
    const port = memoryPort();
    await port.put([
      { collection: 'stages', key: `${B}/1/1`, value: stageRow(10) }, { collection: 'stages', key: `${B}/1/2`, value: stageRow(11) },
      { collection: 'awards', key: `${B}/1`, value: { at: at(12), version: 1, sections: ['a'], score: 9, questions: 10, pass: 8, stages: [{ right: 9, asked: 10 }, { right: 9, asked: 10 }] } },
    ]);
    const h = await harness({ port, clock: makeClock(), def: oneStage() });
    expect(h.ctl.progress.awards.has(`${B}/1`)).toBe(true);
    expect(h.ctl.badgeModel(B)!.earnedLevels).toEqual([1]);
    // Without that award: nothing is awarded by itself.
    const fresh = memoryPort();
    await fresh.put([{ collection: 'stages', key: `${B}/1/1`, value: stageRow(10) }, { collection: 'stages', key: `${B}/1/2`, value: stageRow(11) }]);
    const g = await harness({ port: fresh, clock: makeClock(), def: oneStage() });
    expect(g.ctl.progress.awards.size).toBe(0);
    expect(fresh.rows.has(`awards\n${B}/1`)).toBe(false);
    expect(g.ctl.badgeModel(B)!.stages.map((s) => s.stage)).toEqual([4]);
    expect(g.ctl.badgeModel(B)!.stages[0]!.state).not.toBe('passed');
  });
});

describe('a half-done old step', () => {
  it('(e) starts over: its place is not the place of the step that took over', async () => {
    const port = memoryPort();
    await port.put([{ collection: 'resume', key: `${B}/a/keys`, value: { at: '2026-03-01T10:00:00Z', step: 'keys', seed: 3, revision: 1, bible: 'KJV', done: [['q1', 1], ['q2', 0]], ids: ['q1', 'q2', 'q3'], total: 3 } }]);
    const h = await harness({ port, clock: makeClock(), def: defOf() });
    expect(await h.ctl.resumeInfo(B, 'a')).toBeNull();
    const model = (await h.ctl.sectionModel(B, 'a'))!;
    expect(model.resume).toBeNull();
    expect(model.stages.flatMap((s) => s.steps).find((s) => s.key === 'verses')!.state).not.toBe('inProgress');
    const run = await h.ctl.openStep(B, 'a', 'verses');
    expect(run.resumed).toBe(false);
    expect(run.counter()).toMatchObject({ position: 1, done: 0 });
  });
});

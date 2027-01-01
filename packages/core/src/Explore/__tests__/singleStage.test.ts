/** A badge review that is the level's only stage: numbered 4, misses first, drawn from all of the content. */
import { describe, expect, it } from 'vitest';
import { hash3 } from '../make/lex';
import { STAGE_MISS_SHARE } from '../madeRun';
import type { BadgeDef } from '../types';
import { harness, playOut } from './controllerHarness';
import { B, def, madeOpts } from './madeHarness';
import { id } from './makeFixture';

const single = (): BadgeDef => {
  const d = def();
  d.levels = [{ level: 1, electives: 1, stages: [{ stage: 4, minutes: 12, mix: 'sections', help: 'letters', needsReviews: 1, gapDays: 0 }] }];
  return d;
};
async function ready(d: BadgeDef) {
  const h = await harness({ ...madeOpts(), def: d });
  for (const s of ['a', 'b']) {
    for (const st of d.sections.find((x) => x.key === s)!.steps!) { const r = await h.ctl.openStep(B, s, st.key); await playOut(r); await r.finish(); }
  }
  h.clock.plusDays(1);
  for (const s of ['a', 'b']) { const r = await h.ctl.openSectionReview(B, s); await playOut(r); await r.finish(); }
  return h;
}
const ids = (r: { current(): { id: string } | null; answer(a: { firstTry: boolean }): unknown; next(): unknown }): string[] => {
  const out: string[] = [];
  for (let q = r.current(); q; q = r.current()) { out.push(q.id); r.answer({ firstTry: true }); r.next(); }
  return out;
};

describe('a badge review numbered 4', () => {
  it('is the only stage to open, passes, and earns the patch', async () => {
    const h = await ready(single());
    expect(h.ctl.badgeModel(B)!.stages.map((s) => [s.stage, s.state])).toEqual([[4, 'open']]);
    await expect(h.ctl.openStage(B, 1, 1)).rejects.toThrow();
    const run = await h.ctl.openStage(B, 1, 4);
    ids(run);
    const out = await run.finish();
    expect(out.passed).toBe(true);
    expect(out.award).not.toBeNull();
    expect(h.port.rows.has(`stages\n${B}/1/4`)).toBe(true);
    expect(h.port.rows.has(`awards\n${B}/1`)).toBe(true);
  });

  it('asks the unsettled misses first, at most a third of it', async () => {
    const h = await ready(single());
    const wanted = [1, 2, 3, 4, 5, 6].map((n) => `blanks.${id(n)}.tap.1`);
    for (const m of wanted) h.ctl.progress.misses.set(`${B}/a/${m}`, { at: h.clock.iso(), wrong: 1, right: 1 });
    const run = await h.ctl.openStage(B, 1, 4);
    const got = ids(run);
    const lead = got.findIndex((i) => !wanted.includes(i));
    expect(lead).toBeGreaterThan(0);
    expect(lead).toBeLessThanOrEqual(Math.ceil(got.length * STAGE_MISS_SHARE) + 1);
    expect(got.slice(0, lead).every((i) => wanted.includes(i))).toBe(true);
  });

  it('draws from all of the content when it is the only stage, and from its third when there are three', async () => {
    const parts = async (d: BadgeDef, stage: number) => {
      const h = await ready(d);
      const run = await h.ctl.openStage(B, 1, stage);
      return new Set(ids(run).filter((i) => /^(blanks|slips|number|place)\./.test(i)).map((i) => hash3(i.split('.')[1]!)));
    };
    const three = def();
    const oneStage = await parts(single(), 4);
    const firstOfThree = await parts(three, 1);
    expect(firstOfThree.size).toBe(1);
    expect(oneStage.size).toBeGreaterThan(1);
  });

  it('goes on with the very questions it began with, also when a miss was added in between', async () => {
    const h = await ready(single());
    const run = await h.ctl.openStage(B, 1, 4);
    const all: string[] = [];
    for (let k = 0; k < 3; k++) { all.push(run.current()!.id); run.answer({ firstTry: true }); run.next(); }
    const next = run.current()!.id;
    await run.settled();
    await h.ctl.store.setMiss(B, 'a', `blanks.${id(3)}.tap.1`, 'wrong', { at: h.clock.iso() });
    await h.ctl.refresh();
    const again = await h.ctl.openStage(B, 1, 4);
    expect(again.resumed).toBe(true);
    expect(again.counter().position).toBe(4);
    expect(again.current()!.id).toBe(next);
    expect(again.total).toBe(run.total);
  });

  it('is where Continue goes once the level has its sections, not to another section', async () => {
    const d = single();
    d.sections = [...d.sections, { ...d.sections.find((s) => s.key === 'b')!, key: 'c', required: false, sortOrder: 9 }];
    const h = await ready(d);
    expect(h.ctl.badgeModel(B)!.continue).toEqual({ type: 'stage', level: 1, stage: 4 });
    expect(h.ctl.homeModel().continue).toMatchObject({ badge: B, target: { type: 'stage' } });
  });
});

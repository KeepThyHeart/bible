/** The controller over the made-model section: tests of the runs. */
import { describe, expect, it } from 'vitest';
import { isMadeSection } from '../madeRun';
import { titleKeyOf } from '../models';
import type { PlayQuestion } from '../play';
import { rangesContain } from '../ranges';
import { harness, playOut } from './controllerHarness';
import type { Harness } from './controllerHarness';
import { B, catalog, content, def, made, steps } from './madeHarness';
import { ENGLISH_PROMPTS, promptsFrom } from '../make';
import { UUID, textPort } from './makeFixture';

async function playAll(h: Harness, section = 'a', keys = steps().map((s) => s.key)) {
  for (const k of keys) { const r = await h.ctl.openStep(B, section, k); await playOut(r); await r.finish(); }
}
const ids = (r: { current(): PlayQuestion | null; answer(a: { firstTry: boolean }): unknown; next(): unknown }, n = 99): string[] => {
  const out: string[] = [];
  for (let q = r.current(); q && out.length < n; q = r.current()) { out.push(q.id); r.answer({ firstTry: true }); r.next(); }
  return out;
};

describe('a made section', () => {
  it('has steps without fills', () => {
    expect(isMadeSection(def().sections[0]!)).toBe(true);
  });

  it('plays a know step with made questions that carry prompts and ids; finishes it', async () => {
    const h = await made();
    const run = await h.ctl.openStep(B, 'a', 'a');
    expect(run.skipped).toBe(false);
    const seen: PlayQuestion[] = [];
    for (let q = run.current(); q; q = run.current()) { seen.push(q); run.answer({ firstTry: true }); run.next(); }
    expect(seen.length).toBeGreaterThanOrEqual(5);
    expect(seen.length).toBeLessThanOrEqual(7); // a part of two verses
    expect(new Set(seen.map((q) => q.id)).size).toBe(seen.length);
    for (const q of seen) { expect(q.maker, q.id).toBeTruthy(); expect(q.prompt, q.id).toBeTruthy(); expect(q.id).toContain('.'); }
    for (const q of seen) expect(q.verses.length, q.id).toBeGreaterThan(0);
    const out = await run.finish();
    expect(out).toMatchObject({ newStep: true, perfect: true, score: 100 });
    expect(h.ctl.progress.steps.has(`${B}/a/a`)).toBe(true);
  });

  it('adds the written questions of the step first, then made ones', async () => {
    const h = await made({ written: true });
    const run = await h.ctl.openStep(B, 'a', 'a');
    const all = ids(run);
    expect(all.filter((i) => /^q\d+$/.test(i))).toHaveLength(3);
    expect(all.length).toBeGreaterThanOrEqual(5);
  });

  it('a miss brings the same question back with the same id', async () => {
    const h = await made();
    const run = await h.ctl.openStep(B, 'a', 'a');
    const firstId = run.current()!.id;
    run.answer({ firstTry: false });
    run.next();
    const seen: string[] = [];
    for (let q = run.current(); q; q = run.current()) { seen.push(q.id); run.answer({ firstTry: true }); run.next(); }
    expect(seen.filter((i) => i === firstId)).toHaveLength(1);
    expect(run.result().missedIds).toEqual([firstId]);
  });

  it('a resumed run asks the same questions with the same ids as the run it continues', async () => {
    const a = await made();
    const r1 = await a.ctl.openStep(B, 'a', 'a');
    const asked: string[] = [];
    for (let n = 0; n < 4; n++) { asked.push(r1.current()!.id); r1.answer({ firstTry: n !== 1 }); r1.next(); }
    await r1.settled();
    const b = await harness({ def: def(), port: a.port, clock: a.clock, content: (_x, s) => content(s), extra: { text: textPort(), loadCatalog: async () => catalog, prompts: promptsFrom(ENGLISH_PROMPTS), bibleUuid: () => UUID } });
    const r2 = await b.ctl.openStep(B, 'a', 'a');
    expect(r2.resumed).toBe(true);
    expect(r2.seed).toBe(r1.seed);
    // The resumed run is at the place where the first stopped, and goes on with the same questions.
    expect(r2.current()!.id).toBe(r1.current()!.id);
    expect(r2.counter()).toEqual(r1.counter());
    const rest1: string[] = [], rest2: string[] = [];
    for (let q = r1.current(); q; q = r1.current()) { rest1.push(q.id); r1.answer({ firstTry: true }); r1.next(); }
    for (let q = r2.current(); q; q = r2.current()) { rest2.push(q.id); r2.answer({ firstTry: true }); r2.next(); }
    expect(rest2).toEqual(rest1);
    expect(asked).toHaveLength(4);
    expect(rest1.length).toBeGreaterThan(1);
  });

  it('a later step does not repeat the verses the earlier step used up (exclude)', async () => {
    const h = await made();
    const a = await h.ctl.openStep(B, 'a', 'a');
    const idsA = ids(a);
    await a.finish();
    const run = await h.ctl.openStep(B, 'a', 'b');
    expect(run.skipped).toBe(false);
    expect(ids(run).every((i) => !idsA.includes(i))).toBe(true);
  });

  it('plays every step of the section, the Review last with a sample of up to six questions', async () => {
    const h = await made();
    await playAll(h, 'a', steps().filter((s) => s.stage !== 'check').map((s) => s.key));
    const check = await h.ctl.openStep(B, 'a', 'check');
    const all = ids(check);
    expect(all.length).toBeGreaterThanOrEqual(1); // verses already asked are left out, so a small section may give few
    expect(all.length).toBeLessThanOrEqual(6); // nothing was missed: a sample
    expect(new Set(all).size).toBe(all.length);
    await check.finish();
    expect(h.ctl.progress.sections.has(`${B}/a`)).toBe(true);
  });

  it('a replay asks other made questions (the replay seed) in the harder forms', async () => {
    const h = await made();
    const run = await h.ctl.openStep(B, 'a', 'a');
    const first = ids(run);
    await run.finish();
    const again = await h.ctl.openStep(B, 'a', 'a', { replay: true });
    expect(again.mode).toBe('replay');
    const second = ids(again);
    expect(second.length).toBeGreaterThanOrEqual(4);
    expect(second.join()).not.toBe(first.join());
    // Nothing goes on the carry list or the miss list in a replay.
    expect(again.result().missedIds).toEqual([]);
  });

  it('"I know this part" is offered on closer-look steps only', async () => {
    const h = await made({ wide: true });
    for (const k of ['outline', 'verses', 'check']) await expect(h.ctl.openStep(B, 'a', k, { testOut: true }), k).rejects.toThrow(/Test-out not allowed/);
    const m = (await h.ctl.sectionModel(B, 'a'))!;
    const items = m.stages.flatMap((s) => s.steps);
    expect(items.find((i) => i.key === 'a')!.canTestOut).toBe(true);
    for (const k of ['outline', 'verses']) expect(items.find((i) => i.key === k)!.canTestOut, k).toBe(false);
  });

  it('"I know this part" asks up to eight of the step\'s made questions, typed or no word bank', async () => {
    const h = await made({ wide: true });
    const run = await h.ctl.openStep(B, 'a', 'a', { testOut: true });
    expect(run.counter().total).toBeGreaterThanOrEqual(6);
    expect(run.counter().total).toBeLessThanOrEqual(8);
    const qs: PlayQuestion[] = [];
    for (let q = run.current(); q; q = run.current()) { qs.push(q); run.answer({ firstTry: true }); run.next(); }
    expect(qs.every((q) => !(q.form === 'blanks' && q.help === 'bank'))).toBe(true);
    const out = await run.finish();
    expect(out.passed).toBe(true);
  });

  it('a section review draws a third of the section, harder forms; the three reviews do not repeat each other much', async () => {
    const h = await made();
    await playAll(h);
    h.clock.plusDays(1);
    const sets: string[][] = [];
    for (let n = 1; n <= 3; n++) {
      const r = await h.ctl.openSectionReview(B, 'a');
      expect(r.n).toBe(n);
      expect(r.total).toBeGreaterThanOrEqual(4);
      const got: string[] = [];
      for (let q = r.current(); q; q = r.current()) { got.push(q.id); expect(q.prompt ?? q.kind).toBeTruthy(); r.answer({ firstTry: true }); r.next(); }
      sets.push(got);
      await r.finish();
      h.clock.plusDays(30);
    }
    const [s1, s2, s3] = sets as [string[], string[], string[]];
    const dup = s1.filter((i) => s2.includes(i) || s3.includes(i)).length + s2.filter((i) => s3.includes(i)).length;
    expect(dup).toBeLessThanOrEqual(Math.ceil((s1.length + s2.length + s3.length) / 4));
  });

  it('a badge stage is made over all sections and each question is tagged with its section', async () => {
    const h = await made();
    await playAll(h, 'a');
    await playAll(h, 'b');
    h.clock.plusDays(1);
    for (const s of ['a', 'b']) { const r = await h.ctl.openSectionReview(B, s); await playOut(r); await r.finish(); }
    const run = await h.ctl.openStage(B, 1, 1);
    expect(run.total).toBeGreaterThanOrEqual(8);
    const secs = new Set<string>();
    for (let q = run.current(); q; q = run.current()) {
      secs.add(run.currentSection()!);
      const sec = def().sections.find((s) => s.key === run.currentSection())!;
      expect(rangesContain(sec.ranges, q.verses[0]!.start)).toBe(true);
      run.answer({ firstTry: true });
      run.next();
    }
    expect([...secs].sort()).toEqual(['a', 'b']);
    expect((await run.finish()).passed).toBe(true);
  });

  it('the section model gives made steps a title key and a planned size', async () => {
    const h = await made();
    const m = (await h.ctl.sectionModel(B, 'a'))!;
    const items = m.stages.flatMap((s) => s.steps);
    expect(items.find((i) => i.key === 'outline')).toMatchObject({ titleKey: 'order' });
    expect(items.find((i) => i.key === 'verses')).toMatchObject({ titleKey: 'help' });
    expect(items.find((i) => i.key === 'check')).toMatchObject({ titleKey: 'check' });
    expect(items.find((i) => i.key === 'a')?.titleKey).toBeUndefined();
    expect(items.every((i) => i.questions >= 4)).toBe(true);
  });

  it('title keys follow the stage, the recipe and the list type', () => {
    expect(titleKeyOf({ stage: 'outline' }, 'events')).toEqual({ titleKey: 'order' });
    expect(titleKeyOf({ stage: 'outline' }, 'thoughts')).toEqual({ titleKey: 'orderThoughts' });
    expect(titleKeyOf({ stage: 'understand' }, 'events')).toEqual({ titleKey: 'order' });
    expect(titleKeyOf({ stage: 'understand' }, 'thoughts')).toEqual({ titleKey: 'orderThoughts' });
    expect(titleKeyOf({ stage: 'understand', recipe: 'names' })).toEqual({ titleKey: 'names' });
    expect(titleKeyOf({ stage: 'connect' })).toEqual({ titleKey: 'connect' });
    expect(titleKeyOf({ stage: 'verses' })).toEqual({ titleKey: 'help' });
    expect(titleKeyOf({ stage: 'know' })).toEqual({});
  });
});

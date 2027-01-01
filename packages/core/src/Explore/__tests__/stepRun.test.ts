import { describe, expect, it } from 'vitest';
import { StepNotOpenError, TestOutNotAllowedError } from '../stepRun';
import { harness, playOut, playSection } from './controllerHarness';
import { stepBadge, stepSectionContent } from './helpers';
import type { SectionContent } from '../content';

const B = 'kth.test';

describe('step runs', () => {
  it('plays a step, stores the step, its best score, its run and the work on list; the check finishes the section', async () => {
    const h = await harness();
    const run = await h.ctl.openStep(B, 'a', 'one');
    expect(run.mode).toBe('normal');
    expect(run.counter().total).toBe(10);
    await playOut(run);
    const out = await run.finish();
    expect(out).toMatchObject({ newStep: true, passed: true, score: 100, perfect: true, best: 100, sectionDone: false });
    expect(h.ctl.progress.steps.has(`${B}/a/one`)).toBe(true);
    expect(h.port.rows.has(`best\n${B}/a/one/100`)).toBe(true);
    expect(h.port.rows.has(`runs\n${B}/a/one`)).toBe(true);
    expect(h.port.rows.has(`resume\n${B}/a`)).toBe(false);
    expect(h.ctl.home().lists.workingOn.map((d) => d.key)).toEqual([B]);
  });

  it('the check needs the other steps first, and the last step writes the section row', async () => {
    const h = await harness();
    await expect(h.ctl.openStep(B, 'a', 'check')).rejects.toBeInstanceOf(StepNotOpenError);
    const last = await playSection(h.ctl, B, 'a');
    expect(last.sectionDone).toBe(true);
    expect(h.port.rows.has(`sections\n${B}/a`)).toBe(true);
  });

  it('a wrong first try scores below 100, returns the question, and still finishes at 80%', async () => {
    const h = await harness();
    const run = await h.ctl.openStep(B, 'a', 'one');
    const first = run.current()!.id;
    await playOut(run, { wrong: new Set([first]) });
    const out = await run.finish();
    expect(out.score).toBe(90);
    expect(out.perfect).toBe(false);
    expect(h.port.rows.get(`misses\n${B}/a/${first}`)!.value).toMatchObject({ wrong: 1 });
  });

  it('carries nothing into the next step: a step asks only its own questions, and misses wait for the Review', async () => {
    const h = await harness();
    const fresh = await harness();
    const total = (await fresh.ctl.openStep(B, 'a', 'two')).counter().total;
    const one = await h.ctl.openStep(B, 'a', 'one');
    await playOut(one, { wrong: new Set([one.current()!.id]) });
    await one.finish();
    expect(h.ctl.progress.misses.size).toBe(1);
    const two = await h.ctl.openStep(B, 'a', 'two');
    expect(two.counter().total).toBe(total);
    for (let q = two.current(); q; q = two.current()) {
      expect(two.info()).toEqual({ returning: false });
      two.answer({ firstTry: true }); two.next();
    }
    const out = await two.finish();
    expect(out.asked).toBe(total);
    expect(h.ctl.progress.misses.size).toBe(1); // still unsettled
  });

  it('a miss returns until it is right, however often; the step ends only then, and the miss is stored once', async () => {
    const h = await harness();
    const run = await h.ctl.openStep(B, 'a', 'one');
    const first = run.current()!.id;
    let wrongTimes = 0;
    await playOut(run, { wrongWhen: (id) => id === first && ++wrongTimes <= 4 });
    expect(wrongTimes).toBe(5);
    expect(run.current()).toBeNull();
    const out = await run.finish();
    expect(out.passed).toBe(true);
    expect(out.score).toBe(90);
    expect(h.port.rows.get(`misses\n${B}/a/${first}`)!.value).toMatchObject({ wrong: 1 });
  });

  it('a question answered with the Study sheet open counts as right, comes back once, and is no miss', async () => {
    const h = await harness();
    const run = await h.ctl.openStep(B, 'a', 'one');
    const first = run.current()!.id;
    const total = run.counter().total;
    let seen = 0;
    for (let q = run.current(); q; q = run.current()) {
      if (q.id === first) seen++;
      run.answer({ firstTry: true, ...(q.id === first && seen === 1 ? { studied: true } : {}) });
      run.next();
    }
    expect(seen).toBe(2);
    expect(run.counter().total).toBe(total);
    const out = await run.finish();
    expect(out).toMatchObject({ passed: true, score: 100, perfect: true });
    expect(h.ctl.progress.misses.size).toBe(0);
  });

  it('resume: a fresh controller continues at the same question at several positions, wrong answers included', async () => {
    for (const k of [1, 3, 6, 9, 12]) {
      const h = await harness();
      const a = await h.ctl.openStep(B, 'a', 'two');
      for (let i = 0; i < k && a.current(); i++) { a.answer({ firstTry: i !== 2 }); a.next(); }
      await a.settled();
      const expectId = a.current()?.id;
      const expectCounter = a.counter();
      expect(h.port.rows.has(`resume\n${B}/a/two`)).toBe(true);
      const info = await h.ctl.resumeInfo(B, 'a');
      expect(info).toMatchObject({ step: 'two', verdict: 'resume' });
      const c2 = await h.another();
      const b = await c2.openStep(B, 'a', 'two');
      expect(b.resumed).toBe(true);
      expect(b.current()?.id).toBe(expectId);
      expect(b.counter()).toEqual(expectCounter);
      // And it ends the same way.
      await playOut(b);
      expect((await b.finish()).passed).toBe(true);
      expect(h.port.rows.has(`resume\n${B}/a/two`)).toBe(false);
    }
  });

  it('a changed revision keeps the place while every question of the run can still be asked', async () => {
    const h = await harness();
    const a = await h.ctl.openStep(B, 'a', 'one');
    for (let i = 0; i < 4; i++) { a.answer({ firstTry: true }); a.next(); }
    await a.settled();
    const c2 = await harness({ port: h.port, clock: h.clock, content: (b, s) => ({ ...stepSectionContent(b, s), revision: 2 }) });
    expect(await c2.ctl.resumeInfo(B, 'a')).toMatchObject({ step: 'one' });
    const b = await c2.ctl.openStep(B, 'a', 'one');
    expect(b.resumed).toBe(true);
    expect(b.counter().done).toBe(4);
  });

  it('a changed revision without some of the questions: the place stays, with what can still be asked', async () => {
    const h = await harness();
    const a = await h.ctl.openStep(B, 'a', 'one');
    const asked: string[] = [];
    for (let i = 0; i < 4; i++) { asked.push(a.current()!.id); a.answer({ firstTry: true }); a.next(); }
    const first = asked.find((x) => /^q\d/.test(x))!;
    await a.settled();
    const total = a.counter().total;
    const c2 = await harness({ port: h.port, clock: h.clock, content: (b, s) => { const c = stepSectionContent(b, s); return { ...c, revision: 2, questions: c.questions.filter((q) => q.key !== first) }; } });
    expect(await c2.ctl.resumeInfo(B, 'a')).toMatchObject({ step: 'one', total: total - 1 });
    const b = await c2.ctl.openStep(B, 'a', 'one');
    expect(b.resumed).toBe(true);
    expect(b.counter()).toMatchObject({ done: 3, total: total - 1 });
    await playOut(b);
    expect((await b.finish()).newStep).toBe(true);
  });

  it('a changed revision and a row without its list of questions: a fresh run, nothing half done in the section list', async () => {
    const h = await harness();
    const a = await h.ctl.openStep(B, 'a', 'one');
    for (let i = 0; i < 4; i++) { a.answer({ firstTry: true }); a.next(); }
    await a.settled();
    const k = `resume\n${B}/a/one`;
    const row = h.port.rows.get(k)!;
    const { ids: _ids, ...rest } = row.value as { ids?: string[] };
    void _ids;
    h.port.rows.set(k, { ...row, value: rest } as typeof row);
    const c2 = await harness({ port: h.port, clock: h.clock, content: (b, s) => ({ ...stepSectionContent(b, s), revision: 2 }) });
    expect(await c2.ctl.resumeInfo(B, 'a')).toBeNull();
    const m = await c2.ctl.sectionModel(B, 'a');
    expect(m?.stages.flatMap((s) => s.steps).find((s) => s.key === 'one')?.state).not.toBe('inProgress');
    const b = await c2.ctl.openStep(B, 'a', 'one');
    expect(b.resumed).toBe(false);
    expect(h.port.rows.has(k)).toBe(false);
  });

  it('a stored written question that is gone restarts the step', async () => {
    const h = await harness();
    const a = await h.ctl.openStep(B, 'a', 'one');
    for (let i = 0; i < 4; i++) { a.answer({ firstTry: true }); a.next(); }
    await a.settled();
    const fewer = (b: string, s: string): SectionContent => { const c = stepSectionContent(b, s); return { ...c, questions: c.questions.filter((q) => q.step !== 'one') }; };
    const c2 = await harness({ port: h.port, clock: h.clock, content: fewer });
    expect(await c2.ctl.resumeInfo(B, 'a')).toBeNull();
  });

  it('test-out: 7 of 8 finishes the step, capped at 90; one attempt a day', async () => {
    const h = await harness();
    expect(h.ctl.canTestOut(B, 'a', 'one')).toBe(true);
    expect(h.ctl.canTestOut(B, 'a', 'check')).toBe(false);
    const run = await h.ctl.openStep(B, 'a', 'one', { testOut: true });
    expect(run.counter().total).toBe(8);
    const first = run.current()!.id;
    await playOut(run, { wrong: new Set([first]) });
    const out = await run.finish();
    expect(out).toMatchObject({ mode: 'testout', passed: true, newStep: true });
    expect(h.ctl.progress.steps.get(`${B}/a/one`)!.how).toBe('tested');
    expect(out.best).toBe(87);
    // A perfect test-out is capped at 90.
    const run2 = await h.ctl.openStep(B, 'a', 'two', { testOut: true });
    await playOut(run2);
    const o2 = await run2.finish();
    expect(o2.best).toBe(90);
    expect(h.ctl.progress.best.get(`${B}/a/two`)).toMatchObject({ right: 9, asked: 10 });
    // A full run can still take it to 100.
    const full = await h.ctl.openStep(B, 'a', 'two', { replay: true });
    expect(full.mode).toBe('replay');
    await playOut(full);
    expect((await full.finish()).best).toBe(100);
  });

  it('test-out failed: nothing finished, the misses are stored, no second try today, a normal run follows', async () => {
    const h = await harness();
    const run = await h.ctl.openStep(B, 'a', 'one', { testOut: true });
    const bad = new Set<string>();
    for (let q = run.current(); q; q = run.current()) { if (bad.size < 3) bad.add(q.id); run.answer({ firstTry: !bad.has(q.id) }); run.next(); }
    const out = await run.finish();
    expect(out.passed).toBe(false);
    expect(run.testOutFailed).toBe(true);
    expect(h.ctl.progress.steps.has(`${B}/a/one`)).toBe(false);
    for (const id of bad) expect(h.ctl.progress.misses.has(`${B}/a/${id}`)).toBe(true);
    expect(h.ctl.canTestOut(B, 'a', 'one')).toBe(false);
    await expect(h.ctl.openStep(B, 'a', 'one', { testOut: true })).rejects.toBeInstanceOf(TestOutNotAllowedError);
    const normal = await h.ctl.openStep(B, 'a', 'one');
    expect(normal.mode).toBe('normal');
    h.clock.plusDays(1);
    expect(h.ctl.canTestOut(B, 'a', 'one')).toBe(true);
  });

  it('a replay only raises the best, moves nothing else and puts the badge back on Working on', async () => {
    const h = await harness();
    const run = await h.ctl.openStep(B, 'a', 'one');
    await playOut(run, { wrong: new Set([run.current()!.id]) });
    await run.finish();
    expect(h.ctl.progress.best.get(`${B}/a/one`)).toMatchObject({ right: 9, asked: 10 });
    const rowsBefore = h.port.rows.size;
    await h.ctl.stop(B);
    expect(h.ctl.home().lists.workingOn).toHaveLength(0);
    h.clock.plusMinutes(5);
    // A lower replay: nothing about the step changes.
    const low = await h.ctl.openStep(B, 'a', 'one', { replay: true });
    expect(low.mode).toBe('replay');
    expect(low.info()).toEqual({ returning: false });
    const ids: string[] = [];
    for (let q = low.current(); q; q = low.current()) { ids.push(q.id); low.answer({ firstTry: ids.length > 4 }); low.next(); }
    const lowOut = await low.finish();
    expect(lowOut).toMatchObject({ raised: false, newStep: false, best: 90 });
    expect(h.ctl.progress.best.get(`${B}/a/one`)).toMatchObject({ right: 9, asked: 10 });
    expect(h.ctl.home().lists.workingOn).toHaveLength(1);
    const stepRow = h.port.rows.get(`steps\n${B}/a/one`)!;
    expect(h.port.rows.size).toBeLessThanOrEqual(rowsBefore + 2); // the badges row and the runs row at most
    expect(h.port.rows.get(`steps\n${B}/a/one`)).toEqual(stepRow);
    // No misses from a replay.
    expect([...h.ctl.progress.misses.keys()].some((k) => ids.includes(k.split('/').pop()!) && h.ctl.progress.misses.get(k)!.wrong > 1)).toBe(false);
    // A better replay raises it.
    const best = await h.ctl.openStep(B, 'a', 'one', { replay: true });
    await playOut(best);
    expect(await best.finish()).toMatchObject({ raised: true, best: 100, perfect: true });
  });

  it('replays ask questions not used in the last run first', async () => {
    const def = stepBadge();
    const h = await harness({
      def,
      content: (b, s) => {
        const c = stepSectionContent(b, s);
        // Twelve written questions in step one so a run of 8 leaves some unused.
        const extra = c.questions.filter((q) => q.step === 'one').map((q, i) => ({ ...q, key: `x${i}`, sortOrder: 100 + i }));
        return { ...c, questions: [...c.questions, ...extra.slice(0, 6)] };
      },
    });
    const first = await h.ctl.openStep(B, 'a', 'one');
    const firstIds = new Set<string>();
    for (let q = first.current(); q; q = first.current()) { firstIds.add(q.id); first.answer({ firstTry: true }); first.next(); }
    await first.finish();
    const again = await h.ctl.openStep(B, 'a', 'one', { replay: true });
    const asked: string[] = [];
    for (let q = again.current(); q; q = again.current()) { asked.push(q.id); again.answer({ firstTry: true }); again.next(); }
    const written = asked.filter((id) => !id.includes('.'));
    const fresh = written.filter((id) => id.startsWith('x'));
    expect(fresh.length).toBeGreaterThan(0);
  });

  it('a step with too little text is skipped and does not hold the section back', async () => {
    const def = stepBadge();
    // No written questions for step two, and a text port with no verses for its range.
    const h = await harness({
      def,
      content: (b, s) => { const c = stepSectionContent(b, s); return { ...c, questions: c.questions.filter((q) => q.step !== 'two') }; },
      extra: { text: { async getChapter(_t, book, chapter) { return Array.from({ length: 4 }, (_, i) => ({ id: book * 1_000_000 + chapter * 1000 + i + 1, book, chapter, verse: i + 1, text: `Verse${i + 1} lamp keeper climbed slowly toward bright morning hills` })); } } },
    });
    const m = await h.ctl.sectionModel(B, 'a');
    expect(m!.stages.flatMap((s) => s.steps).find((s) => s.key === 'two')!.state).toBe('skipped');
    const one = await h.ctl.openStep(B, 'a', 'one'); await playOut(one); await one.finish();
    const skipRun = await h.ctl.openStep(B, 'a', 'two');
    expect(skipRun.skipped).toBe(true);
    expect(skipRun.current()).toBeNull();
    await skipRun.finish();
    const check = await h.ctl.openStep(B, 'a', 'check');
    await playOut(check);
    expect((await check.finish()).sectionDone).toBe(true);
  });

  it('the daily limit holds the check of a third section until the next day', async () => {
    const h = await harness();
    await playSection(h.ctl, B, 'a');
    await playSection(h.ctl, B, 'b');
    for (const k of ['one', 'two']) { const r = await h.ctl.openStep(B, 'c', k); await playOut(r); await r.finish(); }
    const m = await h.ctl.sectionModel(B, 'c');
    const check = m!.stages.find((s) => s.stage === 'check')!.steps[0]!;
    expect(check.state).toBe('held');
    expect(check.opens!.atMs).toBeGreaterThan(h.clock.t);
    expect(m!.waiting).toMatchObject({ kind: 'thirdSection' });
    expect(m!.continue).toBeNull();
    await expect(h.ctl.openStep(B, 'c', 'check')).rejects.toMatchObject({ reason: 'held' });
    h.clock.plusDays(1);
    const run = await h.ctl.openStep(B, 'c', 'check');
    await playOut(run);
    expect((await run.finish()).sectionDone).toBe(true);
  });
});

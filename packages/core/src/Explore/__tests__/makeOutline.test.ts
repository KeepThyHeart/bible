/** The outline step and the recipes of the stages: what each asks, and what it leaves to the others. */
import { describe, expect, it } from 'vitest';
import type { ChoicePlay, PlayQuestion, SequencePlay } from '../play';
import { makeForStep } from '../make/recipes';
import type { MakeStep } from '../make/env';
import { outlineQs, partLines, runsOf } from '../make/outline';
import { MAX_STEP_QUESTIONS } from '../steps';
import { harness } from './controllerHarness';
import { B, madeOpts } from './madeHarness';
import { env, id, maker, outlineList, STEPS } from './makeFixture';

const seeds = Array.from({ length: 20 }, (_, i) => i + 1);
const outlineEnv = () => env({ list: outlineList(), items: undefined });
const stepOf = (key: string): MakeStep => ({ ...(STEPS.find((s) => s.key === key)! as MakeStep) });
const orderLines = (q: PlayQuestion) => (q as SequencePlay).items.map((_, i) => i).length;
const idsOf = (qs: PlayQuestion[]) => qs.map((q) => q.id);
const linesOf = (q: PlayQuestion) => q.id.replace(/^order\./, '').split('-');

describe('the outline step', () => {
  it('asks the parts first, then events within the parts, then mixed events last', async () => {
    for (const seed of seeds) {
      const qs = await makeForStep({ ctx: outlineEnv(), step: stepOf('outline'), seed });
      expect(qs.length, `seed ${seed}`).toBeGreaterThanOrEqual(4);
      expect(qs.length).toBeLessThanOrEqual(10);
      const first = qs[0]!;
      expect(first.maker).toBe('order');
      expect(linesOf(first), first.id).toEqual(['g1', 'g2', 'g3', 'g4']);
      const last = qs[qs.length - 1]!;
      expect(last.maker).toBe('order');
      // The last asks events from different parts.
      const parts = new Set(linesOf(last).map((k) => outlineList().items.find((i) => i.key === k)?.group));
      expect(parts.size, last.id).toBeGreaterThan(1);
    }
  });

  it('the runs of events cover every line once, and the part questions come among them', async () => {
    const list = outlineList();
    const runs = runsOf(list.items as never);
    expect(runs.flat().map((l) => l.key)).toEqual(list.items.map((i) => i.key));
    for (const r of runs) { expect(r.length).toBeGreaterThanOrEqual(3); expect(r.length).toBeLessThanOrEqual(6); }
    for (const seed of seeds) {
      const qs = await makeForStep({ ctx: outlineEnv(), step: stepOf('outline'), seed });
      const within = qs.filter((q) => q.maker === 'order').slice(1, -1);
      const covered = within.flatMap(linesOf);
      expect(new Set(covered).size, covered.join()).toBe(covered.length);
      expect(qs.filter((q) => q.maker === 'part').length).toBeLessThanOrEqual(2);
    }
  });

  it('no id twice, and the same seed gives the same questions', async () => {
    for (const seed of seeds) {
      const a = await makeForStep({ ctx: outlineEnv(), step: stepOf('outline'), seed });
      expect(new Set(idsOf(a)).size).toBe(a.length);
      expect(idsOf(await makeForStep({ ctx: outlineEnv(), step: stepOf('outline'), seed }))).toEqual(idsOf(a));
    }
  });

  it('a part question gives no giveaway: the right title shares no telling word with the event unless a wrong one does too', async () => {
    let seen = 0;
    const words = (t: string) => t.toLowerCase().split(/\W+/).filter((w) => w.length > 3 && !['the', 'and', 'with', 'into'].includes(w));
    const e = env({ list: { ...outlineList(), items: outlineList().items.map((i) => ({ ...i, text: i.key === 'e04' ? 'The waters warn Corad' : i.text })) } });
    for (const seed of seeds) {
      const m = await maker({ list: e.list }, { seed });
      m.startStep();
      const q = outlineQs(m, 10).find((x) => x.maker === 'part') as ChoicePlay | undefined;
      if (!q) continue;
      seen++;
      expect(q.choices).toHaveLength(4);
      const event = (q.passage?.[0] as { t?: string } | undefined)?.t ?? '';
      const right = q.choices[q.correct]!;
      const shared = (t: string) => words(t).filter((w) => words(event).includes(w)).length;
      if (shared(right) > 0) expect(q.choices.some((c) => c !== right && shared(c) >= shared(right)), `${event} -> ${right}`).toBe(true);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('a list without parts still asks the order in runs; without a list, the verses in order', async () => {
    const plain = await makeForStep({ ctx: env(), step: stepOf('outline'), seed: 1 });
    expect(plain.length).toBeGreaterThanOrEqual(4);
    expect(plain[0]!.maker).toBe('order');
    expect(plain.every((q) => q.maker === 'order' || q.maker === 'verse_order')).toBe(true);
    const none = await makeForStep({ ctx: env({ list: undefined }), step: stepOf('outline'), seed: 1 });
    expect(none.length).toBeGreaterThanOrEqual(1);
    expect(none.every((q) => q.maker === 'verse_order')).toBe(true);
  });

  it('the parts are read from the list, in order, with the verses of their lines', async () => {
    const m = await maker({ list: outlineList() });
    const parts = partLines(m);
    expect(parts.map((p) => p.key)).toEqual(['g1', 'g2', 'g3', 'g4']);
    expect(parts[1]).toMatchObject({ text: 'The warning', verseStart: id(4), verseEnd: id(6) });
  });

  it('a whole know step starts with the order of the short section, then its closer look', async () => {
    const whole: MakeStep = { ...stepOf('a'), recipe: 'whole', ranges: [{ start: id(1), end: id(12) }] };
    const qs = await makeForStep({ ctx: env(), step: whole, seed: 2 });
    expect(qs[0]!.maker).toBe('order');
    expect(qs.length).toBeLessThanOrEqual(13);
    expect(qs.some((q) => q.maker !== 'order')).toBe(true);
    expect(orderLines(qs[0]!)).toBeGreaterThan(2);
    expect(MAX_STEP_QUESTIONS).toBeGreaterThanOrEqual(qs.length);
  });
});

describe('recipes over a whole section', () => {
  const verseOfQuestion = (q: PlayQuestion) => q.verses[0]!.start;
  const blanksOf = (qs: PlayQuestion[]) => qs.filter((q) => q.form === 'blanks' || q.form === 'slips');

  const wide = (key: string, a: number, z: number): MakeStep => ({ ...stepOf('a'), key, ranges: [{ start: id(a), end: id(z) }] });

  it('key verses are not filled in in a know step when the section has a key verses step', async () => {
    const e = env();
    const key = new Set(e.section.keyVerses.map((r) => r.start));
    for (const seed of seeds) for (const step of [wide('a', 1, 6), wide('b', 7, 12)]) {
      const qs = await makeForStep({ ctx: e, step, seed });
      expect(qs.length).toBeGreaterThanOrEqual(5);
      // Only a step that came up short takes a key verse, and then as its last question.
      const early = qs.length < 6 ? qs : qs.slice(0, -1);
      for (const q of blanksOf(early)) expect(key.has(verseOfQuestion(q)), `${step.key}/${seed} ${q.id}`).toBe(false);
      if (qs.length >= 7) for (const q of blanksOf(qs)) expect(key.has(verseOfQuestion(q)), `${step.key}/${seed} ${q.id}`).toBe(false);
    }
  });

  it('a verse is filled in once over the know steps of a section, before the key verses', async () => {
    const e = env();
    for (const seed of seeds.slice(0, 8)) {
      const taken = new Set<string>(), filled = new Map<number, number>();
      for (const step of [wide('a', 1, 6), wide('b', 7, 12)]) {
        const qs = await makeForStep({ ctx: e, step, seed, exclude: taken });
        for (const q of qs) taken.add(q.id);
        for (const q of qs.filter((x) => x.form === 'blanks')) filled.set(verseOfQuestion(q), (filled.get(verseOfQuestion(q)) ?? 0) + 1);
      }
      expect(filled.size, `seed ${seed}`).toBeGreaterThan(2);
      for (const [v, n] of filled) expect(n, `verse ${v - 1001000}, seed ${seed}`).toBe(1);
    }
  });

  it('the key verses step asks each key verse with first letters, then slips', async () => {
    const e = env();
    const qs = await makeForStep({ ctx: e, step: stepOf('verses'), seed: 3 });
    expect(qs.length).toBeGreaterThanOrEqual(2);
    const key = new Set(e.section.keyVerses.map((r) => r.start));
    for (const q of qs) expect(key.has(verseOfQuestion(q)), q.id).toBe(true);
    expect(qs[0]!.form).toBe('blanks');
  });

  it('a list of six one-verse lines still makes a step that is not left out', async () => {
    const six = outlineList();
    const list = { ...six, items: six.items.filter((_, i) => i % 2 === 0), groups: six.groups };
    for (const seed of seeds) {
      const qs = await makeForStep({ ctx: { ...outlineEnv(), list }, step: stepOf('outline'), seed });
      expect(qs.length, `seed ${seed}`).toBeGreaterThanOrEqual(4);
      expect(new Set(idsOf(qs)).size).toBe(qs.length);
    }
  });

  it('the Review is a short sample of the parts and stays within six', async () => {
    for (const seed of seeds.slice(0, 5)) {
      const qs = await makeForStep({ ctx: outlineEnv(), step: stepOf('check'), seed });
      expect(qs.length).toBeLessThanOrEqual(6);
      expect(qs.length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('over a played section', () => {
  it('no question id comes up twice across its steps before the Review', async () => {
    const h = await harness(madeOpts({ wide: true }));
    const seen = new Map<string, string>();
    for (const k of ['outline', 'a', 'b', 'c', 'verses']) {
      const run = await h.ctl.openStep(B, 'a', k);
      const got: string[] = [];
      for (let q = run.current(); q; q = run.current()) { got.push(q.id); run.answer({ firstTry: true }); run.next(); }
      for (const i of got) { expect(seen.has(i), `${i} in ${k}, first in ${seen.get(i)}`).toBe(false); seen.set(i, k); }
      await run.finish();
    }
    expect(seen.size).toBeGreaterThan(9);
  });

  // verses get a second and third blanks question (tap.1, tap.2, ...) and the section asks a verse more than once.
  it('a verse is the subject of at most one blanks question outside the key verses step, also in small parts', async () => {
    const h = await harness(madeOpts({ wide: true }));
    const counts = new Map<string, number>();
    const keys = new Set([id(1), id(4)]);
    for (const k of ['outline', 'a', 'b', 'c']) {
      const run = await h.ctl.openStep(B, 'a', k);
      for (let q = run.current(); q; q = run.current()) {
        if (q.form === 'blanks' && !keys.has(q.verses[0]!.start)) counts.set(`${q.verses[0]!.start}`, (counts.get(`${q.verses[0]!.start}`) ?? 0) + 1);
        run.answer({ firstTry: true }); run.next();
      }
      await run.finish();
    }
    for (const [v, n] of counts) expect(n, `verse ${v}`).toBe(1);
  });
});

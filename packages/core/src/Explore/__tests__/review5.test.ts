/** Regression tests for review 5 (B1, M1-M7): each fails without its fix. */
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../Exercises/rng';
import type { ExploreTextPort } from '../generators';
import { Lexicon } from '../make/lex';
import { blanksQ, regenerateBlanks, MIN_BLANK_DISTANCE } from '../make/blanks';
import { placeQ } from '../make/choice';
import { madeForStep, rebuildMade } from '../madeRun';
import type { BlanksPlay, PlayQuestion } from '../play';
import { TestOutNotAllowedError } from '../stepRun';
import { ExploreProgressStore } from '../store';
import { harness, playOut } from './controllerHarness';
import { B, madeOpts, steps } from './madeHarness';
import { maker, id, textPort } from './makeFixture';
import { memoryPort } from './helpers';

const rg = (a: number, z: number) => ({ start: id(a), end: id(z) });

/** A text port whose first `n` fetches fail. */
function flakyText(n: number): ExploreTextPort & { failures: number } {
  const inner = textPort();
  const port = { failures: 0, async getChapter(t: string, b: number, c: number) { if (port.failures < n) { port.failures++; throw new Error('offline'); } return inner.getChapter(t, b, c); } };
  return port;
}

describe('B1: a failed text fetch does not skip steps', () => {
  it('surfaces as an error the page can retry, and marks nothing as skipped', async () => {
    const text = flakyText(1);
    const base = madeOpts();
    const h = await harness({ ...base, extra: { ...base.extra, text } });
    await expect(h.ctl.openStep(B, 'a', 'a')).rejects.toThrow();
    expect(h.ctl.skippedKeys(B).size).toBe(0);
    expect(text.failures).toBe(1);
    const run = await h.ctl.openStep(B, 'a', 'a');
    expect(run.skipped).toBe(false);
    expect(h.ctl.skippedKeys(B).size).toBe(0);
  });
});

describe('M1 + M2: the last stage and its award are one write; Try again works', () => {
  async function toLastStage() {
    const h = await harness();
    const { ctl, clock } = h;
    const { playSection } = await import('./controllerHarness');
    await ctl.workOn('kth.test');
    await playSection(ctl, 'kth.test', 'a'); await playSection(ctl, 'kth.test', 'b');
    const day = async (n: number) => { clock.plusDays(n); };
    const reviews = async () => { for (const s of ['a', 'b']) { const r = await ctl.openSectionReview('kth.test', s); await playOut(r); await r.finish(); } };
    const stage = async (n: number) => { const r = await ctl.openStage('kth.test', 1, n); for (let q = r.current(); q; q = r.current()) { r.answer({ firstTry: true }); r.next(); } return r; };
    await day(1); await reviews(); await (await stage(1)).finish();
    await day(2); await reviews(); await (await stage(2)).finish();
    await day(4); await reviews();
    return { h, stage };
  }

  it('a failed save never leaves the stage passed without its award, and the retry saves it', async () => {
    const { h, stage } = await toLastStage();
    const realPut = h.port.put.bind(h.port);
    let armed = true;
    h.port.put = async (rows) => { if (armed && rows.some((r) => r.collection === 'awards')) { armed = false; throw new Error('disk full'); } return realPut(rows); };
    const run = await stage(3);
    await expect(run.finish()).rejects.toThrow('disk full');
    const stageRow = h.port.rows.has('stages\nkth.test/1/3');
    const awardRow = h.port.rows.has('awards\nkth.test/1');
    expect(stageRow && !awardRow).toBe(false);
    const out = await run.finish();
    expect(out.passed).toBe(true);
    expect(out.award).not.toBeNull();
    expect(h.port.rows.has('awards\nkth.test/1')).toBe(true);
  });

  it('a level with every stage passed and no award gets its award on load', async () => {
    const { h, stage } = await toLastStage();
    await (await stage(3)).finish();
    h.port.rows.delete('awards\nkth.test/1');
    expect(h.port.rows.has('stages\nkth.test/1/3')).toBe(true);
    const again = await h.another();
    expect(again.progress.awards.has('kth.test/1')).toBe(true);
    expect(h.port.rows.has('awards\nkth.test/1')).toBe(true);
  });
});

describe('M2: finish() can be repeated after a failed save', () => {
  it('a step run: Try again works and the miss is counted once', async () => {
    const h = await harness();
    const run = await h.ctl.openStep('kth.test', 'a', 'one');
    const first = run.current()!.id;
    await playOut(run, { wrong: new Set([first]) });
    const realRemove = h.port.remove.bind(h.port);
    let armed = true;
    h.port.remove = async (rs) => { if (armed) { armed = false; throw new Error('offline'); } return realRemove(rs); };
    await expect(run.finish()).rejects.toThrow('offline');
    const out = await run.finish();
    expect(out.newStep).toBe(true);
    const miss = h.ctl.progress.misses.get(`kth.test/a/${first}`);
    expect(miss?.wrong).toBe(1);
  });

  it('a section review: Try again works', async () => {
    const h = await harness();
    const { playSection } = await import('./controllerHarness');
    await playSection(h.ctl, 'kth.test', 'a');
    h.clock.plusDays(1);
    const run = await h.ctl.openSectionReview('kth.test', 'a');
    await playOut(run);
    const realPut = h.port.put.bind(h.port);
    let armed = true;
    h.port.put = async (rows) => { if (armed && rows.some((r) => r.collection === 'reviews')) { armed = false; throw new Error('offline'); } return realPut(rows); };
    await expect(run.finish()).rejects.toThrow('offline');
    await expect(run.finish()).resolves.toBeTruthy();
    expect(h.port.rows.has('reviews\nkth.test/a/1')).toBe(true);
  });
});

describe('M3: a blanks question asked again keeps the blanks rules', () => {
  it('never hides the divine name or a small word, keeps the gaps apart, and takes no extra from its own verse', async () => {
    const lx = new Lexicon();
    let n = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const m = await maker({}, { seed });
      const q = blanksQ(m, [rg(11, 12)], 'bank');
      if (!q) continue;
      const own = new Set(q.tokens.map((t) => ('blank' in t ? q.blanks[t.blank]! : t.text)).join('').toLowerCase().split(/[^a-z]+/));
      for (let attempt = 1; attempt <= 6; attempt++) {
        const r = regenerateBlanks(q, attempt, mulberry32(seed * 100 + attempt), lx) as BlanksPlay | null;
        if (!r) continue;
        n++;
        expect(r.id).toBe(q.id);
        for (const w of r.blanks) {
          expect(w, 'divine').not.toMatch(/^(lord|god|jehovah|yahweh)$/i);
          expect(lx.isContent(w), w).toBe(true);
        }
        const pos: number[] = [];
        let k = 0;
        for (const t of r.tokens) { if ('blank' in t) pos.push(k); if (('text' in t ? t.text : '').trim() && /\p{L}/u.test('text' in t ? t.text : 'x')) k += ('text' in t ? t.text : '').split(/\s+/).filter(Boolean).length; else if ('blank' in t) k++; }
        for (let i = 1; i < pos.length; i++) expect(pos[i]! - pos[i - 1]!).toBeGreaterThanOrEqual(1);
        for (const e of (r.bank ?? []).filter((w) => !r.blanks.includes(w))) expect(own.has(e.toLowerCase()), `extra ${e} is from the verse`).toBe(false);
      }
    }
    expect(n).toBeGreaterThan(10);
    expect(MIN_BLANK_DISTANCE).toBe(4);
  });
});

describe('M4: place never asks a verse twice', () => {
  it('in one maker run, a verse is used once', async () => {
    let total = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const m = await maker({}, { seed });
      m.startStep();
      const ids: string[] = [];
      for (let k = 0; k < 4; k++) { const q = placeQ(m, [rg(1, 2)]); if (q) ids.push(q.id); }
      total += ids.length;
      expect(new Set(ids).size, ids.join()).toBe(ids.length);
    }
    expect(total).toBeGreaterThan(10);
  });
});

describe('M5: made ids come back from their id', () => {
  it('every kind of maker id is rebuilt', async () => {
    const h = await harness(madeOpts());
    const b = h.ctl.badge(B)!;
    const asked = new Map<string, string[]>();
    const rebuilt = new Map<string, number>();
    for (const sec of b.def.sections) {
      const content = await h.ctl.sectionContent(B, sec.key);
      for (let seed = 1; seed <= 6; seed++) {
        for (const mode of ['normal', 'replay'] as const) {
          for (const step of sec.steps!) {
            const qs = await madeForStep(h.ctl, b, sec, step, content, { seed, mode, written: 0, room: 14, runs: seed });
            const ids = qs.filter((q) => q.id.includes('.')).map((q) => q.id);
            const back = await rebuildMade(h.ctl, b, sec, content, ids, seed, { harder: mode !== 'normal' });
            const got = new Set(back.map((q: PlayQuestion) => q.id));
            for (const i of ids) {
              const kind = i.split('.')[0]!;
              asked.set(kind, [...(asked.get(kind) ?? []), i]);
              if (got.has(i)) rebuilt.set(kind, (rebuilt.get(kind) ?? 0) + 1);
            }
          }
        }
      }
    }
    const missing = [...asked].map(([k, v]) => `${k} ${rebuilt.get(k) ?? 0}/${v.length}`).filter((s) => { const [a, b2] = s.split(' ')[1]!.split('/'); return a !== b2; });
    expect(missing).toEqual([]);
    for (const k of ['order', 'verse_order', 'first', 'name']) expect(asked.get(k)?.length ?? 0, k).toBeGreaterThan(0);
  });
});

describe('M6: the day\'s test-out is used when the attempt opens', () => {
  it('leaving halfway gives no second attempt, also after a reload', async () => {
    const h = await harness(madeOpts());
    expect(h.ctl.canTestOut(B, 'a', 'a')).toBe(true);
    const run = await h.ctl.openStep(B, 'a', 'a', { testOut: true });
    run.answer({ firstTry: true });
    expect(h.ctl.canTestOut(B, 'a', 'a')).toBe(false);
    await expect(h.ctl.openStep(B, 'a', 'a', { testOut: true })).rejects.toBeInstanceOf(TestOutNotAllowedError);
    const other = await h.another();
    expect(other.canTestOut(B, 'a', 'a')).toBe(false);
  });
});

describe('M7: test rows stay apart from real progress', () => {
  it('writes to their own rows, is ignored when off, and can be deleted with the switch off', async () => {
    const h = await harness(madeOpts());
    const real = await h.ctl.openStep(B, 'a', 'a');
    await playOut(real);
    await real.finish();
    const snap = () => JSON.stringify([...h.port.rows].filter(([k]) => !k.startsWith('test~')).sort());
    const before = snap();
    await h.ctl.enableTesting('open-sesame');
    const t = await h.ctl.openStep(B, 'a', 'b');
    await playOut(t, { wrongWhen: (_i, n) => n === 0 });
    await t.finish();
    const replay = await h.ctl.openStep(B, 'a', 'a', { replay: true });
    await playOut(replay, { wrongWhen: (_i, n) => n < 2 });
    await replay.finish();
    expect(h.ctl.progress.steps.has(`${B}/a/b`)).toBe(true);
    // Real rows are untouched (the progress bar of the badge as well); the test rows sit in test~ collections.
    expect(snap()).toBe(before);
    expect([...h.port.rows.keys()].some((k) => k.startsWith('test~'))).toBe(true);
    await h.ctl.disableTesting();
    expect(h.ctl.progress.steps.has(`${B}/a/b`)).toBe(false);
    expect(h.ctl.progress.steps.has(`${B}/a/a`)).toBe(true);
    expect([...h.ctl.progress.misses.keys()]).toEqual(real.result().missedIds.map((i) => `${B}/a/${i}`));
    const fresh = await h.another();
    expect(fresh.progress.steps.has(`${B}/a/b`)).toBe(false);
    expect(await fresh.hasTestProgress()).toBe(true);
    expect(await fresh.deleteTestProgress()).toBeGreaterThan(0);
    expect(await fresh.hasTestProgress()).toBe(false);
    expect(snap()).toBe(before);
  });

  it('rows flagged by an earlier version in the real collections are ignored while the switch is off', async () => {
    const port = memoryPort();
    await port.put([{ collection: 'steps', key: `${B}/a/a`, value: { at: '2026-03-02T09:00:00Z', version: 1, how: 'played', test: true } }]);
    const store = new ExploreProgressStore(port);
    expect((await store.load()).steps.size).toBe(0);
    store.setTesting(true);
    expect((await store.load()).steps.size).toBe(1);
    expect(steps().length).toBeGreaterThan(0);
  });
});

/** Round 5 in the controller: misses return with the same gaps, stale places restart, removed ids are ignored, the host methods and the verses behind an answer. */
import { describe, expect, it } from 'vitest';
import { isTyped as composerItemTyped } from '../steps/composer';
import { materialize } from '../steps/materialize';
import { mulberry32 } from '../../Exercises/rng';
import type { BlanksPlay, PlayQuestion } from '../play';
import { harness, playOut } from './controllerHarness';
import { B, catalog, content, def, madeOpts, made } from './madeHarness';
import { ENGLISH_PROMPTS, promptsFrom } from '../make';
import { TEXT, UUID, id, textPort } from './makeFixture';

const key = (sec: string, step: string) => `${B}/${sec}/${step}`;

describe('a wrong tap comes back with the same gaps', () => {
  it('a blanks question answered wrongly first returns later in the step with the same tokens, and is a miss', async () => {
    const h = await made();
    const run = await h.ctl.openStep(B, 'a', 'verses');
    const first = new Map<string, string>();
    let target: string | null = null;
    let returned = 0;
    for (let q = run.current(); q; q = run.current()) {
      const tokens = JSON.stringify((q as BlanksPlay).tokens ?? null);
      if (first.has(q.id)) { returned++; expect(tokens, q.id).toBe(first.get(q.id)); }
      else first.set(q.id, tokens);
      const wrong = !target && q.form === 'blanks' && (q as BlanksPlay).help === 'tap';
      if (wrong) target = q.id;
      run.answer({ firstTry: !wrong });
      run.next();
    }
    expect(target).toBeTruthy();
    expect(returned).toBeGreaterThan(0);
    expect(run.result().missedIds).toContain(target);
  });
});

describe('old progress does not break', () => {
  it('a half-done step whose stored made id can no longer be made restarts: fresh run, nothing restored, no stale place', async () => {
    const h = await made();
    const a = await h.ctl.openStep(B, 'a', 'a');
    for (let i = 0; i < 4; i++) { a.answer({ firstTry: true }); a.next(); }
    await a.settled();
    const total = a.counter().total;
    const row = h.ctl.progress.resume.get(key('a', 'a'))!;
    expect(row).toBeTruthy();
    h.ctl.progress.resume.set(key('a', 'a'), { ...row, ids: ['next.1001004', ...(row.ids ?? []).slice(1)], done: [['next.1001004', 1], ...row.done.slice(1)] });
    const model = await h.ctl.sectionModel(B, 'a');
    expect(model!.resume).toBeNull();
    expect(model!.stages.flatMap((s) => s.steps).find((s) => s.key === 'a')!.state).not.toBe('inProgress');
    const b = await h.ctl.openStep(B, 'a', 'a');
    expect(b.resumed).toBe(false);
    expect(b.counter()).toMatchObject({ position: 1, done: 0 });
    expect(b.counter().total).toBeGreaterThanOrEqual(total - 2);
    expect(h.ctl.progress.resume.get(key('a', 'a'))?.ids?.includes('next.1001004') ?? false).toBe(false);
  });

  it('a changed content revision restarts a made step too', async () => {
    const h = await made();
    const a = await h.ctl.openStep(B, 'a', 'a');
    for (let i = 0; i < 3; i++) { a.answer({ firstTry: true }); a.next(); }
    await a.settled();
    const c2 = await harness({ def: def(), port: h.port, clock: h.clock, content: (_x, s) => ({ ...content(s), revision: 2 }), extra: madeOpts().extra });
    expect(await c2.ctl.resumeInfo(B, 'a')).toBeNull();
    const b = await c2.ctl.openStep(B, 'a', 'a');
    expect(b.resumed).toBe(false);
    expect(b.counter().done).toBe(0);
  });

  it('only the Bible version changed: the place stays (made questions are made anew)', async () => {
    const h = await made();
    const a = await h.ctl.openStep(B, 'a', 'a');
    for (let i = 0; i < 3; i++) { a.answer({ firstTry: true }); a.next(); }
    await a.settled();
    const row = h.ctl.progress.resume.get(key('a', 'a'))!;
    h.ctl.progress.resume.set(key('a', 'a'), { ...row, bible: 'OTHER' });
    expect(await h.ctl.resumeInfo(B, 'a')).toMatchObject({ verdict: 'remake-made' });
  });

  it('finished steps and sections stay; misses with ids that cannot be made are ignored by reviews', async () => {
    const h = await made();
    for (const k of ['a', 'b', 'c', 'order', 'closer', 'names', 'verses', 'memory', 'check']) { const r = await h.ctl.openStep(B, 'a', k); await playOut(r); await r.finish(); }
    for (const bad of ['tells.e01', 'next.1001004', 'blanks.1001003.bank', 'name.1001004.corad', 'pieces.1001004', 'odd.sea.1001003']) h.ctl.progress.misses.set(`${B}/a/${bad}`, { at: h.clock.iso(), wrong: 3, right: 0 });
    h.ctl.progress.misses.set(`${B}/a/blanks.${id(3)}.tap.1`, { at: h.clock.iso(), wrong: 2, right: 0 });
    expect(h.ctl.progress.steps.has(`${B}/a/a`)).toBe(true);
    h.clock.plusDays(1);
    const r = await h.ctl.openSectionReview(B, 'a');
    const got: string[] = [];
    for (let q = r.current(); q; q = r.current()) { got.push(q.id); r.answer({ firstTry: true }); r.next(); }
    for (const bad of ['tells.', 'next.', 'pieces.', 'name.', 'odd.', 'blanks.1001003.bank']) expect(got.some((i) => i.startsWith(bad))).toBe(false);
    // The one miss that can be made comes first.
    expect(got[0]).toBe(`blanks.${id(3)}.tap.1`);
    await r.finish();
    expect(h.ctl.progress.steps.has(`${B}/a/a`)).toBe(true);
  });

  it('all missed questions of a section come first in its review, up to 40% of it', async () => {
    const h = await made();
    for (const k of ['a', 'b', 'c', 'order', 'closer', 'names', 'verses', 'memory', 'check']) { const r = await h.ctl.openStep(B, 'a', k); await playOut(r); await r.finish(); }
    const wanted = [1, 2, 3, 4, 5, 6].map((n) => `blanks.${id(n)}.tap.1`);
    for (const m of wanted) h.ctl.progress.misses.set(`${B}/a/${m}`, { at: h.clock.iso(), wrong: 1, right: 0 });
    h.clock.plusDays(1);
    const r = await h.ctl.openSectionReview(B, 'a');
    const got: string[] = [];
    for (let q = r.current(); q; q = r.current()) { got.push(q.id); r.answer({ firstTry: true }); r.next(); }
    const lead = got.filter((i) => wanted.includes(i));
    expect(lead.length).toBeGreaterThan(2);
    expect(lead.length).toBeLessThanOrEqual(Math.ceil(got.length * 0.4));
    expect(got.slice(0, lead.length)).toEqual(lead);
  });
});

describe('host methods and the verses behind an answer', () => {
  it('officialBible: null by default, the open version for its own uuid, the installed module for another', async () => {
    const h = await harness({ ...madeOpts(), extra: { ...madeOpts().extra, installedBible: (u: string) => (u === 'u-off' ? { translation: 'OFF', label: 'Official' } : null) } });
    expect(h.ctl.officialBible('u-none')).toBeNull();
    expect(h.ctl.officialBible('u-off')).toEqual({ translation: 'OFF', label: 'Official' });
    expect(h.ctl.officialBible(UUID)).toMatchObject({ translation: h.ctl.translation() });
    const plain = await made();
    expect(plain.ctl.officialBible('u-off')).toBeNull();
  });

  it('versesOf: up to four verses with text, styled runs and a reference; a failed fetch gives none', async () => {
    let fail = false;
    const port = { async getChapter(...a: Parameters<ReturnType<typeof textPort>['getChapter']>) { if (fail) throw new Error('offline'); return textPort().getChapter(...a); } };
    const h = await harness({ ...madeOpts(), extra: { ...madeOpts().extra, text: port } });
    const run = await h.ctl.openStep(B, 'a', 'a');
    const q = run.current() as PlayQuestion;
    const shown = await h.ctl.versesOf(q);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThanOrEqual(4);
    const v = shown[0]!;
    expect(v.text).toBe(TEXT[v.id % 1000]);
    expect(v.rich?.length).toBeGreaterThan(0);
    expect(v.ref).toMatch(/^.+ 1:\d+, .+$/);
    const long = { ...q, verses: [{ start: id(1), end: id(9) }] } as PlayQuestion;
    expect((await h.ctl.versesOf(long)).map((x) => x.id)).toEqual([id(1)]);
    fail = true;
    const other = await harness({ ...madeOpts(), extra: { ...madeOpts().extra, text: { async getChapter() { throw new Error('offline'); } } }, skipLoad: true });
    expect(await other.ctl.versesOf(q)).toEqual([]);
  });
});

describe('typed or not', () => {
  it('tap and more blanks are not typed; none and verse are', () => {
    const q = (help: string) => ({ form: 'blanks', help }) as unknown as PlayQuestion;
    expect(composerItemTyped(q('tap'))).toBe(false);
    expect(composerItemTyped(q('more'))).toBe(false);
    expect(composerItemTyped(q('none'))).toBe(true);
    expect(composerItemTyped(q('verse'))).toBe(true);
  });
});

describe('written match in the made model', () => {
  const wq = (extra: object = {}) => ({ key: 'm1', step: 'a', kind: 'match', tier: 1, sortOrder: 1, spare: false, data: { verses: [{ start: id(1), end: id(1) }], ...extra }, body: { pairs: [['Arkon', 'built the ark'], ['Belim', 'brought his sons'], ['Corad', 'warned of the flood']] } }) as never;
  it('needs no ask: the prompt id stands in, the rows are shuffled, and explain passes through', () => {
    const q = materialize(wq({ explain: true }), { rng: mulberry32(1) } as never) as never as { form: string; ask: string; prompt?: string; pairs: string[][]; explain?: boolean };
    expect(q.form).toBe('match');
    expect(q.ask).toBe('');
    expect(q.prompt).toBe('match');
    expect(q.explain).toBe(true);
    expect(q.pairs).toHaveLength(3);
    const orders = new Set<string>();
    for (let sd = 1; sd < 12; sd++) orders.add((materialize(wq(), { rng: mulberry32(sd) } as never) as never as { pairs: string[][] }).pairs.map((p) => p[0]).join());
    expect(orders.size).toBeGreaterThan(1);
  });
});

void catalog; void ENGLISH_PROMPTS; void promptsFrom;

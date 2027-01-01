/** A miss is right the first time in the step it was missed in, and settled by a second right on another occasion: the Review, else a section review. */
import { describe, expect, it } from 'vitest';
import { RIGHTS_TO_SETTLE } from '../store';
import { playOut } from './controllerHarness';
import { B, made } from './madeHarness';
import { id } from './makeFixture';

const key = (q: string) => `${B}/a/${q}`;
type H = Awaited<ReturnType<typeof made>>;

async function playKnown(h: H, wrongFirst: (id: string) => boolean = () => false) {
  for (const k of ['outline', 'a', 'b', 'c', 'verses']) { const r = await h.ctl.openStep(B, 'a', k); await playOut(r, { wrongWhen: (i, n) => wrongFirst(i) && n < 2 }); await r.finish(); }
}
const asked = (r: { current(): { id: string } | null; answer(a: { firstTry: boolean }): unknown; next(): unknown }, wrong: ReadonlySet<string> = new Set()): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let q = r.current(); q; q = r.current()) { out.push(q.id); r.answer({ firstTry: wrong.has(q.id) ? seen.has(q.id) : true }); seen.add(q.id); r.next(); }
  return out;
};

describe('settling a miss', () => {
  it('settles at two rights', () => {
    expect(RIGHTS_TO_SETTLE).toBe(2);
  });

  it('in the step it is a miss with its first right; the Review asked right settles it', async () => {
    const h = await made();
    const run = await h.ctl.openStep(B, 'a', 'a');
    const first = run.current()!.id;
    await playOut(run, { wrong: new Set([first]) });
    await run.finish();
    expect(h.ctl.progress.misses.get(key(first))).toMatchObject({ wrong: 1, right: 1 });
    for (const k of ['outline', 'b', 'c', 'verses']) { const r = await h.ctl.openStep(B, 'a', k); await playOut(r); await r.finish(); }
    const check = await h.ctl.openStep(B, 'a', 'check');
    const got = asked(check);
    expect(got[0]).toBe(first);
    await check.finish();
    expect(h.ctl.progress.misses.has(key(first))).toBe(false);
    expect(h.port.rows.has(`misses\n${key(first)}`)).toBe(false);
  });

  it('a miss the Review misses again is a miss again, and a section review settles it', async () => {
    const h = await made();
    const run = await h.ctl.openStep(B, 'a', 'a');
    const first = run.current()!.id;
    await playOut(run, { wrong: new Set([first]) });
    await run.finish();
    for (const k of ['outline', 'b', 'c', 'verses']) { const r = await h.ctl.openStep(B, 'a', k); await playOut(r); await r.finish(); }
    const check = await h.ctl.openStep(B, 'a', 'check');
    asked(check, new Set([first]));
    await check.finish();
    expect(h.ctl.progress.misses.get(key(first))).toMatchObject({ wrong: 2, right: 1 });
    h.clock.plusDays(1);
    const review = await h.ctl.openSectionReview(B, 'a');
    const got = asked(review);
    expect(got[0]).toBe(first);
    await review.finish();
    expect(h.ctl.progress.misses.has(key(first))).toBe(false);
  });

  it('a section review missing it returns it until right and keeps it unsettled', async () => {
    const h = await made();
    const run = await h.ctl.openStep(B, 'a', 'a');
    const first = run.current()!.id;
    await playOut(run, { wrong: new Set([first]) });
    await run.finish();
    for (const k of ['outline', 'b', 'c', 'verses']) { const r = await h.ctl.openStep(B, 'a', k); await playOut(r); await r.finish(); }
    const check = await h.ctl.openStep(B, 'a', 'check');
    asked(check, new Set([first]));
    await check.finish();
    h.clock.plusDays(1);
    const review = await h.ctl.openSectionReview(B, 'a');
    const got = asked(review, new Set([first]));
    expect(got.filter((i) => i === first).length).toBeGreaterThanOrEqual(2);
    await review.finish();
    expect(h.ctl.progress.misses.get(key(first))).toMatchObject({ wrong: 3, right: 1 });
  });
});

describe('the Review (the last step of a section)', () => {
  const wanted = [1, 2, 3, 4, 5, 6].map((n) => `blanks.${id(n)}.tap.1`);

  it('asks every unsettled miss first, then a sample of at most six', async () => {
    const h = await made();
    await playKnown(h);
    for (const m of wanted) h.ctl.progress.misses.set(key(m), { at: h.clock.iso(), wrong: 1, right: 1 });
    const check = await h.ctl.openStep(B, 'a', 'check');
    const got = asked(check);
    const lead = got.filter((i) => wanted.includes(i));
    expect(lead.length).toBeGreaterThanOrEqual(3);
    expect(got.slice(0, lead.length)).toEqual(lead);
    expect(got.length - lead.length).toBeLessThanOrEqual(6);
    expect(new Set(got).size).toBe(got.length);
  });

  it('without misses it is only the sample', async () => {
    const h = await made();
    await playKnown(h);
    const got = asked(await h.ctl.openStep(B, 'a', 'check'));
    expect(got.length).toBeGreaterThanOrEqual(1);
    expect(got.length).toBeLessThanOrEqual(6);
  });
});

describe('reviews later', () => {
  it('a section review is 5 minutes by default and at most 9 questions, with misses first up to 70%', async () => {
    const h = await made();
    await playKnown(h);
    const c = await h.ctl.openStep(B, 'a', 'check'); await playOut(c); await c.finish();
    for (const m of [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `blanks.${id(n)}.tap.1`)) h.ctl.progress.misses.set(key(m), { at: h.clock.iso(), wrong: 1, right: 1 });
    h.clock.plusDays(1);
    const r = await h.ctl.openSectionReview(B, 'a');
    expect(r.minutes).toBe(5);
    expect(r.total).toBeGreaterThanOrEqual(4);
    expect(r.total).toBeLessThanOrEqual(9);
    const got = asked(r);
    const misses = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `blanks.${id(n)}.tap.1`));
    const lead = got.filter((i) => misses.has(i)).length;
    expect(lead).toBeLessThanOrEqual(Math.ceil(r.total * 0.7));
    expect(lead).toBeGreaterThan(0);
  });
});

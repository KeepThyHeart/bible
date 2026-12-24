/** Builder: paragraph splitting and alternating tracks (task 0281, round 3: the guided plan builder). */
import { describe, expect, it } from 'vitest';
import { buildPlanDays } from './builder';
import { booksRange, countVerses, nextVerse, splitVid, vid } from './versification';
import { isSharedParagraphStart } from '../Services/Paragraphs';
import { validateBuilderSpec } from './validate';
import type { BuilderSpec, PlanDay } from './types';

const verses = (days: PlanDay[]) => days.map((d) => d.readings.reduce((n, r) => n + countVerses(r.start, r.end), 0));
const lastVerse = (d: PlanDay) => d.readings[d.readings.length - 1].end;

/** True when a day may end after `v`: the chapter ends there, or a shared paragraph starts right after it. */
function isParagraphOrChapterEnd(v: number): boolean {
  const n = nextVerse(v);
  if (n === null) return true;
  const a = splitVid(v);
  const b = splitVid(n);
  return a.book !== b.book || a.chapter !== b.chapter || isSharedParagraphStart(n);
}

describe('split: paragraph', () => {
  const spec = (days: number, scope = [booksRange(40)]): BuilderSpec => ({ name: 'p', scope, order: 'canonical', pace: { by: 'days', days }, split: 'paragraph' });

  it('ends every day at a paragraph or chapter end and covers every verse once', () => {
    const days = buildPlanDays(spec(90));
    expect(days).toHaveLength(90);
    for (const d of days.slice(0, -1)) expect(isParagraphOrChapterEnd(lastVerse(d))).toBe(true);
    expect(verses(days).reduce((a, b) => a + b, 0)).toBe(countVerses(booksRange(40).start, booksRange(40).end));
  });

  it('cuts inside chapters where whole chapters would be too few (Matthew has 28 chapters, 60 days)', () => {
    const days = buildPlanDays(spec(60));
    expect(days).toHaveLength(60);
    expect(days.some((d) => splitVid(lastVerse(d)).verse !== 1 && !isChapterEnd(lastVerse(d)))).toBe(true);
    for (const d of days.slice(0, -1)) expect(isParagraphOrChapterEnd(lastVerse(d))).toBe(true);
  });

  it('keeps days reasonably even', () => {
    const per = verses(buildPlanDays(spec(60)));
    const avg = per.reduce((a, b) => a + b, 0) / per.length;
    expect(Math.max(...per)).toBeLessThan(avg * 2.2);
  });

  it('falls back to verse cuts when there are fewer paragraphs than days', () => {
    const days = buildPlanDays(spec(20, [{ start: vid(65, 1, 1), end: vid(65, 1, 25) }]));
    expect(days).toHaveLength(20);
  });

  it('is deterministic', () => {
    expect(buildPlanDays(spec(120, [booksRange(1, 5)]))).toEqual(buildPlanDays(spec(120, [booksRange(1, 5)])));
  });

  it('is accepted by the spec validator, like trackMode', () => {
    const s = validateBuilderSpec({ ...spec(10), trackMode: 'alternate' });
    expect(s.split).toBe('paragraph');
    expect(s.trackMode).toBe('alternate');
    expect(() => validateBuilderSpec({ ...spec(10), trackMode: 'sideways' })).toThrow();
  });
});

function isChapterEnd(v: number): boolean {
  const n = nextVerse(v);
  return n === null || splitVid(n).chapter !== splitVid(v).chapter;
}

describe('tracks together, evenDays', () => {
  const spec = (evenDays: boolean): BuilderSpec => ({
    name: 'e', scope: [], order: 'canonical', pace: { by: 'days', days: 365 }, split: 'chapter', evenDays,
    tracks: [{ id: 'ot', name: 'OT', scope: [booksRange(1, 39)] }, { id: 'ps', name: 'Ps', scope: [booksRange(19)] }],
  });

  it('reads a short track one whole chapter on evenly spread days', () => {
    const days = buildPlanDays(spec(true));
    const ps = days.flatMap((d, i) => (d.readings.some((r) => r.track === 'ps') ? [i] : []));
    expect(ps).toHaveLength(150);
    for (const d of days) for (const r of d.readings.filter((x) => x.track === 'ps')) {
      expect(splitVid(r.start).verse).toBe(1);
      expect(isChapterEnd(r.end)).toBe(true);
    }
    const gaps = ps.slice(1).map((d, i) => d - ps[i]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
  });

  it('is off by default: the short track splits its chapters over every day', () => {
    const days = buildPlanDays(spec(false));
    for (const d of days) expect(d.readings.some((r) => r.track === 'ps')).toBe(true);
  });
});

describe('tracks: alternate', () => {
  const tracks = [
    { id: 'ot', name: 'OT', scope: [booksRange(1, 39)] },
    { id: 'nt', name: 'NT', scope: [booksRange(40, 66)] },
  ];
  const base = (pace: BuilderSpec['pace'], trackMode?: BuilderSpec['trackMode']): BuilderSpec => ({
    name: 'b', scope: [], tracks, order: 'canonical', pace, split: 'chapter', ...(trackMode ? { trackMode } : {}),
  });

  it('reads one track a day; a bigger track gets more days, so days are about the same length', () => {
    const days = buildPlanDays(base({ by: 'days', days: 365 }, 'alternate'));
    expect(days).toHaveLength(365);
    for (const d of days) expect(new Set(d.readings.map((r) => r.track)).size).toBe(1);
    const ot = days.filter((d) => d.readings[0].track === 'ot');
    expect(ot.length).toBeGreaterThan(250);
    expect(ot.length).toBeLessThan(290);
    const mean = (ds: PlanDay[]) => verses(ds).reduce((a, b) => a + b, 0) / ds.length;
    const nt = days.filter((d) => d.readings[0].track === 'nt');
    expect(mean(ot) / mean(nt)).toBeGreaterThan(0.85);
    expect(mean(ot) / mean(nt)).toBeLessThan(1.15);
    // Both tracks run from the start to the end of the plan.
    expect(days.slice(0, 5).some((d) => d.readings[0].track === 'nt')).toBe(true);
    expect(days.slice(-5).some((d) => d.readings[0].track === 'nt')).toBe(true);
    expect(lastVerse(ot[ot.length - 1])).toBe(booksRange(39).end);
  });

  it('equal tracks simply take turns', () => {
    const days = buildPlanDays({
      name: 'e', scope: [], order: 'canonical', pace: { by: 'days', days: 6 }, split: 'chapter', trackMode: 'alternate',
      tracks: [{ id: 'a', name: 'a', scope: [booksRange(48)] }, { id: 'b', name: 'b', scope: [booksRange(49)] }],
    });
    expect(days.map((d) => d.readings[0].track)).toEqual(['a', 'b', 'a', 'b', 'a', 'b']);
  });

  it('together (the default) still reads both tracks every day', () => {
    const days = buildPlanDays(base({ by: 'days', days: 365 }));
    for (const d of days) expect(new Set(d.readings.map((r) => r.track))).toEqual(new Set(['ot', 'nt']));
  });

  it('an amount a day adds the tracks up when alternating', () => {
    const days = buildPlanDays(base({ by: 'chaptersPerDay', chapters: 3 }, 'alternate'));
    // 929 OT chapters (310 days) + 260 NT chapters (87 days).
    expect(days).toHaveLength(397);
    const all = days.flatMap((d) => d.readings);
    expect(all.reduce((n, r) => n + countVerses(r.start, r.end), 0)).toBe(countVerses(booksRange(1).start, booksRange(66).end));
  });

  it('gives every stream a day even when fewer days were asked for', () => {
    const days = buildPlanDays({
      name: 'x', scope: [], order: 'canonical', pace: { by: 'days', days: 2 }, split: 'chapter', trackMode: 'alternate',
      tracks: [57, 63, 64].map((b) => ({ id: `b${b}`, name: `${b}`, scope: [booksRange(b)] })),
    });
    expect(days.map((d) => d.readings[0].track)).toEqual(['b57', 'b63', 'b64']);
  });

  it('a very short track gets few days; every day still has a reading', () => {
    const days = buildPlanDays({
      name: 'j', scope: [], order: 'canonical', pace: { by: 'days', days: 60 }, split: 'verse', trackMode: 'alternate',
      tracks: [{ id: 'a', name: 'Jude', scope: [booksRange(65)] }, { id: 'b', name: 'Psalms', scope: [booksRange(19)] }],
    });
    expect(days).toHaveLength(60);
    for (const d of days) expect(d.readings.length).toBeGreaterThan(0);
    expect(days.filter((d) => d.readings[0].track === 'a')).toHaveLength(1);
  });
});

import { ReadingPlans } from '@bible/core/browser';
import {
  DEFAULT_GUIDED_CHOICES, buildGuidedPlan, toggleBook, guidedSpec, severalStreams, streamsOf, togglePick, wholeNumber, booksToScope,
} from './planBuilderModel';
import type { GuidedChoices, PickItem } from './planBuilderModel';

const TODAY = '2026-01-05'; // a Monday
const book = (b: number): PickItem => ({ kind: 'book', book: b });
const group = (key: 'bible' | 'ot' | 'nt' | 'wisdom' | 'psalms' | 'psalmsProverbs'): PickItem => ({ kind: 'group', key });
const choices = (patch: Partial<GuidedChoices>): GuidedChoices => ({ ...DEFAULT_GUIDED_CHOICES, ...patch });

describe('single-book mode (toggleBook)', () => {
  it('starts from the books the groups cover, minus the one turned off, and locks the groups', () => {
    const c = toggleBook(choices({ picks: [group('nt')] }), 45);
    expect(c.manual).toBe(true);
    expect(c.picks).toHaveLength(26);
    expect(c.picks.some((p) => p.kind === 'book' && p.book === 45)).toBe(false);
  });
  it('adds a book at the end and leaves the mode when the last book goes', () => {
    let c = toggleBook(choices({}), 19);
    expect(c).toMatchObject({ manual: true, picks: [book(19)] });
    c = toggleBook(c, 20);
    expect(c.picks).toEqual([book(19), book(20)]);
    c = toggleBook(toggleBook(c, 19), 20);
    expect(c).toMatchObject({ manual: false, picks: [] });
  });
  it('single books split into OT and NT streams, not one stream per book', () => {
    const c = toggleBook(toggleBook(choices({}), 19), 43);
    expect(severalStreams(c.picks, true)?.streams.map((s) => s.books)).toEqual([[19], [43]]);
    expect(severalStreams([book(1), book(2)], true)).toBeNull();
  });
});

describe('togglePick', () => {
  it('adds at the end and removes again, keeping order', () => {
    let picks = togglePick([], book(19));
    picks = togglePick(picks, book(1));
    picks = togglePick(picks, book(40));
    expect(picks).toEqual([book(19), book(1), book(40)]);
    expect(togglePick(picks, book(1))).toEqual([book(19), book(40)]);
  });
});

describe('severalStreams', () => {
  it('is null for one NT-only pick', () => {
    expect(severalStreams([group('nt')])).toBeNull();
  });
  it('splits one whole-Bible pick into OT and NT', () => {
    const s = severalStreams([group('bible')]);
    expect(s?.streams).toHaveLength(2);
    expect(s?.streams[0].books).toHaveLength(39);
    expect(s?.streams[1].books).toHaveLength(27);
  });
  it('makes one stream per pick for two picks', () => {
    expect(severalStreams([book(19), book(43)])?.streams.map((s) => s.books)).toEqual([[19], [43]]);
  });
  it('reads a book only in the smallest pick that holds it (OT + Psalms + NT)', () => {
    const s = severalStreams([group('ot'), book(19), group('nt')]);
    expect(s?.streams.map((x) => x.books.length)).toEqual([38, 1, 27]);
    expect(s?.streams[0].books).not.toContain(19);
  });
  it('drops a pick that has nothing of its own left', () => {
    expect(severalStreams([book(19), group('bible')])?.streams.map((x) => x.books.length)).toEqual([1, 65]);
    expect(severalStreams([group('nt'), group('nt')])).toBeNull();
  });
  it('Psalms and Proverbs is one combined stream beside OT and NT, read nowhere else', () => {
    const s = severalStreams([group('ot'), group('nt'), group('psalmsProverbs')]);
    expect(s?.streams.map((x) => x.books.length)).toEqual([37, 27, 2]);
    expect(s?.streams[2].books).toEqual([19, 20]);
  });
  it('overlapping groups: the smaller one keeps its books', () => {
    expect(severalStreams([group('psalms'), group('psalmsProverbs')])?.streams.map((x) => x.books)).toEqual([[19], [20]]);
    expect(severalStreams([group('wisdom'), group('psalms')])?.streams.map((x) => x.books)).toEqual([[18, 20, 21, 22], [19]]);
  });
  it('is null for nine picks', () => {
    expect(severalStreams(Array.from({ length: 9 }, (_, i) => book(i + 1)))).toBeNull();
  });
});

describe('streamsOf / booksToScope / wholeNumber', () => {
  it('falls back to one stream when several is impossible', () => {
    expect(streamsOf(choices({ picks: [group('nt')], streams: 'several' })).streams).toHaveLength(1);
  });
  it('folds consecutive books into one range', () => {
    expect(booksToScope([1, 2, 3, 5])).toEqual([ReadingPlans.booksRange(1, 3), ReadingPlans.booksRange(5)]);
  });
  it('reads only whole numbers of at least 1', () => {
    expect(wholeNumber(' 12 ')).toBe(12);
    expect(wholeNumber('0')).toBeNull();
    expect(wholeNumber('abc')).toBeNull();
  });
});

describe('guidedSpec problems', () => {
  const problem = (c: GuidedChoices) => {
    const r = guidedSpec(c, TODAY);
    return 'problem' in r ? r.problem : null;
  };
  it('reports each bad choice', () => {
    expect(problem(choices({}))).toBe('nothingPicked');
    expect(problem(choices({ picks: [book(1)], days: '0' }))).toBe('badDays');
    expect(problem(choices({ picks: [book(1)], days: 'abc' }))).toBe('badDays');
    expect(problem(choices({ picks: [book(1)], length: 'endDate', endDate: '2025-12-31' }))).toBe('badDate');
    expect(problem(choices({ picks: [book(1)], length: 'perDay', perDay: 'x' }))).toBe('badPerDay');
  });
});

describe('buildGuidedPlan', () => {
  it('builds 87 days for the New Testament at 3 chapters a day', () => {
    const r = buildGuidedPlan(choices({ picks: [group('nt')], length: 'perDay', perDay: '3' }), TODAY);
    expect(r.ok && r.days.length).toBe(87);
  });

  it('keeps the picked order with as-picked', () => {
    const r = buildGuidedPlan(choices({ picks: [book(19), book(1)], order: 'as-picked', days: '2' }), TODAY);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const first = r.days[0].readings[0].start;
    expect(first).toBe(ReadingPlans.vid(19, 1, 1));
  });

  it('alternates OT and NT days for several + alternate (the bigger OT gets more days)', () => {
    const r = buildGuidedPlan(choices({ picks: [group('ot'), group('nt')], streams: 'several', trackMode: 'alternate', days: '10' }), TODAY);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const isNt = (d: ReadingPlans.PlanDay) => d.readings.every((x) => x.start >= ReadingPlans.vid(40, 1, 1));
    const isOt = (d: ReadingPlans.PlanDay) => d.readings.every((x) => x.end < ReadingPlans.vid(40, 1, 1));
    const kinds = r.days.map((d) => (isOt(d) ? 'ot' : isNt(d) ? 'nt' : 'mixed'));
    expect(kinds.every((k) => k !== 'mixed')).toBe(true);
    expect(kinds.filter((k) => k === 'ot')).toHaveLength(7);
    expect(kinds.filter((k) => k === 'nt')).toHaveLength(3);
  });

  it('gives days without a track property', () => {
    const r = buildGuidedPlan(choices({ picks: [group('ot'), group('nt')], streams: 'several', days: '10' }), TODAY);
    expect(r.ok).toBe(true);
    if (r.ok) r.days.forEach((d) => expect('track' in d).toBe(false));
  });

  it('supports paragraph splits', () => {
    const r = buildGuidedPlan(choices({ picks: [book(43)], split: 'paragraph', days: '60' }), TODAY);
    expect(r.ok && r.days.length).toBe(60);
  });

  it('counts only chosen weekdays towards a finish date', () => {
    const r = buildGuidedPlan(choices({ picks: [book(19)], length: 'endDate', endDate: '2026-01-16', weekdays: [1, 2, 3, 4, 5] }), TODAY);
    expect(r.ok && r.days.length).toBe(10);
    expect(r.ok && r.asked).toBe(10);
  });
});

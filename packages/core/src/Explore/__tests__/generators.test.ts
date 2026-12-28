import { describe, expect, it } from 'vitest';
import { BlanksRun, OddRun, OrderRun } from '../../Quiz/Practice/activities';
import type { PracticeVerse } from '../../Quiz/Practice/types';
import { versesInChapter, vid } from '../../ReadingPlans/versification';
import type { ExploreBadge, ExploreStrings } from '../content';
import { makeExploreBlanks, makeExploreItem, makeExploreOdd, makeExploreOrder, openingWords, playedKind } from '../generators';
import type { ExploreTextPort } from '../generators';
import { bookOf, chapterOf } from '../ranges';
import type { SectionDef } from '../types';
import { badge, seq, section } from './helpers';

const names = (b: number) => (b === 50 ? 'Philippians' : b === 1 ? 'Genesis' : `Book ${b}`);

/** Synthetic text with the KJV verse counts; `lacking` chapters return nothing; `shorten` drops verses. */
function port(o: { lacking?: number[]; drop?: (id: number) => boolean } = {}): ExploreTextPort & { calls: number[] } {
  const calls: number[] = [];
  return {
    calls,
    async getChapter(_t, book, chapter) {
      calls.push(book * 1000 + chapter);
      if (o.lacking?.includes(book * 1000 + chapter)) return [];
      const out: PracticeVerse[] = [];
      for (let v = 1; v <= versesInChapter(book, chapter); v++) {
        const id = vid(book, chapter, v);
        if (o.drop?.(id)) continue;
        out.push({ id, book, chapter, verse: v, text: `In ${book} ${chapter} ${v} the people walked toward mountain${v} and spoke about river${chapter} gently` });
      }
      return out;
    },
  };
}

function exploreBadge(sections: SectionDef[], strings: Partial<ExploreStrings> = {}): ExploreBadge {
  const def = badge({ sections });
  return {
    def, books: [1], sortOrder: 0, artKey: 'x', emblems: [], requires: [], moduleUuid: 'u',
    strings: { badge: {}, groups: {}, sections: {}, points: {}, levels: {}, steps: {}, people: {}, ...strings },
  };
}

// A Genesis-like section with several non-adjacent ranges: 37; 39-40; and 50:15-21.
const joseph = section('joseph', {
  ranges: [{ start: vid(1, 37, 1), end: vid(1, 37, 999) }, { start: vid(1, 39, 1), end: vid(1, 40, 999) }, { start: vid(1, 50, 15), end: vid(1, 50, 21) }],
  keyVerses: [{ start: vid(1, 50, 20), end: vid(1, 50, 20) }],
  points: ['a', 'b', 'c', 'd', 'e', 'f'].map((k, i) => ({ key: k, range: { start: vid(1, 37, 3 + i * 4), end: vid(1, 37, 3 + i * 4) } })),
});
const other = section('flood', { ranges: [{ start: vid(1, 6, 1), end: vid(1, 8, 22) }], sortOrder: 2 });
const other2 = section('babel', { ranges: [{ start: vid(1, 11, 1), end: vid(1, 11, 9) }], sortOrder: 3 });
const b = exploreBadge([joseph, other, other2]);

const ctx = (o: Partial<Parameters<typeof makeExploreOrder>[0]> = {}) => ({
  badge: b, section: joseph, text: port(), translation: 'T', bookName: names, rng: seq(4), ...o,
});

describe('order', () => {
  it('uses 3-4 of the section points, in order, with opening words when there is no label', async () => {
    const r = await makeExploreOrder(ctx());
    expect(r.ok).toBe(true);
    if (!r.ok || r.item.activity !== 'order') throw new Error();
    expect(r.item.cards.length).toBeGreaterThanOrEqual(3);
    expect(r.item.cards.length).toBeLessThanOrEqual(4);
    expect(r.item.cards[0]!.text).toMatch(/^In 1 37 \d+ the people walked/);
    expect(r.item.cards[0]!.text.endsWith('\u2026')).toBe(true);
    const ids = r.item.verseIds;
    expect([...ids].sort((x, y) => x - y)).toEqual(ids); // consecutive run in text order
    const run = new OrderRun(r.item, 'full', seq(1), () => false, () => {});
    expect(run.item.cards.length).toBe(r.item.cards.length);
  });
  it('uses the label when the strings have one, and the whole list when there are 3 or 4 points', async () => {
    const withLabel = exploreBadge([{ ...joseph, points: joseph.points.slice(0, 3) }], { points: { 'joseph/a': { title: 'Dreams' } } });
    const r = await makeExploreOrder(ctx({ badge: withLabel, section: withLabel.def.sections[0]! }));
    if (!r.ok || r.item.activity !== 'order') throw new Error();
    expect(r.item.cards).toHaveLength(3);
    expect(r.item.cards[0]).toMatchObject({ text: 'Dreams', title: 'Dreams' });
    expect(r.item.cards[1]!.title).toBeUndefined();
  });
  it('fails with too-few under three points and with missing-text when the verse text is absent', async () => {
    expect(await makeExploreOrder(ctx({ section: { ...joseph, points: joseph.points.slice(0, 2) } }))).toEqual({ ok: false, reason: 'too-few' });
    expect(await makeExploreOrder(ctx({ text: port({ lacking: [1037] }) }))).toEqual({ ok: false, reason: 'missing-text' });
  });
});

describe('blanks', () => {
  it('blanks a key verse and always gives a word bank holding the answers', async () => {
    const r = await makeExploreBlanks(ctx());
    if (!r.ok || r.item.activity !== 'blanks') throw new Error();
    expect(r.item.verseIds).toEqual([vid(1, 50, 20)]);
    expect(r.item.answers).toHaveLength(2);
    for (const a of r.item.answers) expect(r.item.bank).toContain(a);
    expect(r.item.bank.length).toBeGreaterThan(r.item.answers.length);
    expect(r.item.ref).toBe('Genesis 50:20');
    const it = r.item;
    const run = new BlanksRun(it, () => false, () => {});
    it.answers.forEach((a) => run.use(it.bank.indexOf(a)));
    expect(run.done).toBe(true);
  });
  it('never blanks inside a no_blank range; stays on the key verses even when they were asked before', async () => {
    const noBlank = { ...joseph, noBlank: [{ start: vid(1, 50, 15), end: vid(1, 50, 21) }] };
    for (let seed = 1; seed < 12; seed++) {
      const r = await makeExploreBlanks(ctx({ section: noBlank, rng: seq(seed) }));
      if (!r.ok) throw new Error('not ok');
      expect(bookOf(r.item.verseIds[0]!)).toBe(1);
      expect(chapterOf(r.item.verseIds[0]!) === 50).toBe(false);
    }
    const recent = new Set([`blanks:joseph:${vid(1, 50, 20)}`]);
    const r = await makeExploreBlanks(ctx({ recent }));
    if (!r.ok) throw new Error();
    expect(r.item.verseIds[0]).toBe(vid(1, 50, 20)); // a repeat, not another verse
  });
  it('fetches only the chapters it needs, and reports missing text', async () => {
    const p = port();
    await makeExploreBlanks(ctx({ text: p }));
    expect(p.calls.every((c) => c === 1050)).toBe(true);
    expect(await makeExploreBlanks(ctx({ text: port({ lacking: [1050] }), section: { ...joseph, ranges: [{ start: vid(1, 50, 15), end: vid(1, 50, 21) }] } }))).toEqual({ ok: false, reason: 'missing-text' });
  });
  it('a version with other numbering (verses missing) still works from what exists', async () => {
    const r = await makeExploreBlanks(ctx({ text: port({ drop: (id) => id === vid(1, 50, 20) }) }));
    if (!r.ok) throw new Error('not ok');
    expect(r.item.verseIds[0]).not.toBe(vid(1, 50, 20)); // no usable key verse in this version: another verse of the section
  });
});

describe('odd', () => {
  it('three verses of the section and one from another section, at least 6 verses away', async () => {
    for (let seed = 1; seed < 10; seed++) {
      const r = await makeExploreOdd(ctx({ rng: seq(seed) }));
      if (!r.ok || r.item.activity !== 'odd') throw new Error('not ok');
      expect(r.item.options).toHaveLength(4);
      expect(r.item.options.filter((o) => o.odd)).toHaveLength(1);
      const odd = r.item.options.find((o) => o.odd)!;
      expect(odd.ref).toMatch(/Genesis (6|7|8|11):/);
      expect(r.item.oddPassageRef).toMatch(/Genesis (6|7|8|11)/);
      const run = new OddRun(r.item, () => false, () => {});
      expect(run.choose(r.item.options.indexOf(odd))).toBe(true);
    }
  });
  it('falls back to any other section when none is far enough, and fails with no other section', async () => {
    const near = exploreBadge([
      { ...joseph, ranges: [{ start: vid(1, 37, 1), end: vid(1, 37, 12) }] },
      section('next', { ranges: [{ start: vid(1, 37, 13), end: vid(1, 37, 16) }] }),
    ]);
    const r = await makeExploreOdd(ctx({ badge: near, section: near.def.sections[0]! }));
    expect(r.ok).toBe(true);
    const alone = exploreBadge([joseph]);
    expect(await makeExploreOdd(ctx({ badge: alone }))).toEqual({ ok: false, reason: 'too-few' });
  });
  it('who_said is played as odd; unknown kinds are unsupported', async () => {
    expect(playedKind('who_said')).toBe('odd');
    expect(playedKind('sing')).toBeNull();
    const w = await makeExploreItem(ctx(), { key: 'who', kind: 'who_said' });
    expect(w.ok && w.kind).toBe('odd');
    expect(await makeExploreItem(ctx(), { key: 's', kind: 'sing' })).toEqual({ ok: false, reason: 'unsupported' });
  });
  it('fails clearly when the version lacks the section text', async () => {
    expect(await makeExploreOdd(ctx({ text: port({ lacking: [1037, 1039, 1040, 1050] }) }))).toEqual({ ok: false, reason: 'missing-text' });
  });
});

describe('helpers', () => {
  it('opening words cut long text and keep short text; unspaced scripts cut by characters', () => {
    expect(openingWords('one two three')).toBe('one two three');
    expect(openingWords('a b c d e f g h i j, k')).toBe('a b c d e f g h\u2026');
    expect(openingWords('\u3042'.repeat(40))).toHaveLength(17);
  });
});

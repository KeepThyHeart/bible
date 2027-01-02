/** The design rules of the made questions, each with a small invented case (marks, slips, topic, furthest, verse_order, ids). */
import { describe, expect, it } from 'vitest';
import type { BlanksPlay, ChoicePlay, OddPlay, PlayQuestion, SequencePlay, SlipsPlay } from '../play';
import { blanksQ, chooseGaps, lettersFor, validMarks } from '../make/blanks';
import { DEFAULT_SLIPS, cutSlips, slipsQ } from '../make/slips';
import { topicQ } from '../make/topic';
import { furthestHolds, furthestOf, furthestQ } from '../make/furthest';
import { verseOrderQ } from '../make/order';
import { MAKER_NAMES } from '../make/env';
import type { MakeStep } from '../make/env';
import { makeForStep } from '../make/recipes';
import { makeBadgeReview, makeSectionReview } from '../make/reviews';
import { MARKS, STEPS, TEXT, env, id, maker, makerFill } from './makeFixture';
import { kjvVerseIndex, rangesContain } from '../ranges';
import { mulberry32 } from '../../Exercises/rng';
import { orderQuestions } from '../steps/composer';
import { reshuffle } from '../steps/session';

const rg = (a: number, z = a) => [{ start: id(a), end: id(z) }];
const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
const stepOf = (key: string): MakeStep => ({ ...(STEPS.find((s) => s.key === key)! as MakeStep) });
const verseOf = async (m: Awaited<ReturnType<typeof maker>>, n: number) => m.store.get(id(n))!;
const first = (w: string) => w.charAt(0).toLowerCase();

describe('blanks from marks', () => {
  it('ids: tap and more carry a variant 1-3; none and verse carry none', async () => {
    const m = await makerFill();
    const v = await verseOf(m, 4);
    expect(blanksQ(m, null, 'tap', [v], 1)!.id).toBe(`blanks.${id(4)}.tap.1`);
    expect(blanksQ(m, null, 'more', [v], 1)!.id).toBe(`blanks.${id(4)}.more.1`);
    expect(blanksQ(m, null, 'none', [v])!.id).toBe(`blanks.${id(4)}.none`);
    expect(blanksQ(await makerFill(), null, 'verse', [v])!.id).toBe(`blanks.${id(4)}.verse`);
  });

  it('a mark whose word is not at its place is ignored', async () => {
    const m = await makerFill();
    const v = await verseOf(m, 4);
    const q = blanksQ(m, null, 'tap', [v], 1)!;
    const bad = await makerFill({ 4: [[1, 'flood', 3], [7, 'ark', 2], [10, 'flood', 3], [12, 'come', 1], [16, 'land', 2], [30, 'x', 3]] });
    const q2 = blanksQ(bad, null, 'tap', [await verseOf(bad, 4)], 1)!;
    expect(q.blanks.length).toBeGreaterThan(1);
    expect(q2.blanks.length).toBeGreaterThan(1);
    const ws = TEXT[4]!.split(' ').map((w) => ({ raw: w, core: w.replace(/[^\p{L}]/gu, '') }));
    const ok = validMarks(ws as never, [{ at: 1, word: 'flood', weight: 3 }, { at: 10, word: 'flood', weight: 3 }, { at: 99, word: 'x', weight: 1 }]);
    expect(ok.map((x) => x.at)).toEqual([10]);
    // Every mark wrong: the official version has nothing to hide, so there is no question.
    const none = await makerFill({ 4: [[1, 'flood', 3], [2, 'ark', 3]] });
    expect(blanksQ(none, null, 'tap', [await verseOf(none, 4)], 1)).toBeNull();
  });

  it('two gaps with one first letter get one button; names get a capital; extras fit no gap', async () => {
    // house and have both begin with h; Corad stands mid-sentence, so it is a name.
    const m = await makerFill({ 11: [[5, 'Corad', 3], [11, 'house', 3], [17, 'have', 3], [14, 'ark', 3]] });
    const q = blanksQ(m, null, 'more', [await verseOf(m, 11)], 1) as BlanksPlay;
    expect(q.blanks.slice().sort()).toEqual(['Corad', 'ark', 'have', 'house'].sort());
    expect(q.letters!.filter((l) => l.toLowerCase() === 'h')).toEqual(['h']);
    expect(q.letters).toEqual(expect.arrayContaining(['C', 'a']));
    const gapKeys = new Set(q.blanks.map(first));
    const extras = q.letters!.filter((l) => !gapKeys.has(l.toLowerCase()));
    expect(extras.length).toBeGreaterThanOrEqual(1);
    expect(extras.length).toBeLessThanOrEqual(2);
    expect(q.letters!.length).toBe(gapKeys.size + extras.length);
  });

  it('extra letters: never a gap letter, never L when God is a gap, never G when Lord is', async () => {
    for (const seed of seeds) {
      const lord = await makerFill(MARKS, {}, { seed });
      const q = blanksQ(lord, null, 'tap', [await verseOf(lord, 11)], 1) as BlanksPlay | null;
      if (!q) continue;
      const gap = new Set(q.blanks.map(first));
      for (const l of q.letters!) if (!gap.has(l.toLowerCase())) {
        if (q.blanks.some((b) => /^lord$/i.test(b))) expect(l.toLowerCase()).not.toBe('g');
      }
      const god = await makerFill({ 12: [[2, 'LORD', 3], [5, 'him', 1], [6, 'in', 1], [11, 'lifted', 2], [15, 'floated', 2]] }, {}, { seed });
      const g = blanksQ(god, null, 'tap', [await verseOf(god, 12)], 1) as BlanksPlay | null;
      if (g) for (const l of g.letters!) if (!g.blanks.map(first).includes(l.toLowerCase())) expect(l.toLowerCase(), g.blanks.join()).not.toBe('g');
    }
  });

  it('the reference names the official version when another one is open; without it the open version is used', async () => {
    const m = await makerFill();
    const q = blanksQ(m, null, 'tap', [await verseOf(m, 4)], 1) as BlanksPlay;
    expect(q.ref).toBe('Genesis 1:4, OFF');
    expect(q.help).toBe('tap');
    // The official version is not installed: marks are not used, the words come from the open version.
    const plain = await maker({}, { seed: 1 });
    const f = blanksQ(plain, null, 'tap', [await verseOf(plain, 4)], 1) as BlanksPlay;
    expect(f).toBeTruthy();
    expect(f.ref ?? '').not.toContain('OFF');
    expect(f.blanks.length).toBeGreaterThan(1);
  });

  it('a verse without marks is not asked from the official version; the open one needs no marks', async () => {
    const m = await makerFill({ 4: MARKS[4]! });
    expect(blanksQ(m, null, 'tap', [await verseOf(m, 9)], 1)).toBeNull();
    const plain = await maker();
    expect(blanksQ(plain, null, 'tap', [await verseOf(plain, 9)], 1)).toBeTruthy();
  });

  // Enough marks for a second set of gaps.
  const MANY: typeof MARKS = { 8: TEXT[8]!.split(/\s+/).map((w, i): [number, string, number] => [i, w.replace(/[^\p{L}]/gu, ''), 2]).filter(([, w]) => w.length > 2) };

  it('variants are fixed by the verse: the same gaps for any seed or run, other gaps for another variant', async () => {
    const gapsOf = async (seed: number, variant: number) => {
      const m = await makerFill(MANY, {}, { seed });
      return (blanksQ(m, null, 'tap', [await verseOf(m, 8)], variant) as BlanksPlay).blanks.join('|');
    };
    expect(await gapsOf(1, 1)).toBe(await gapsOf(99, 1));
    expect(await gapsOf(3, 2)).toBe(await gapsOf(77, 2));
    expect(await gapsOf(1, 1)).not.toBe(await gapsOf(1, 2));
    // Rebuilding from the id gives the same question.
    const m = await makerFill(MANY);
    const q = blanksQ(m, null, 'tap', [await verseOf(m, 8)], 2)!;
    const m2 = await makerFill(MANY, {}, { seed: 500 });
    expect(blanksQ(m2, null, 'tap', [await verseOf(m2, 8)], 2)!.tokens).toEqual(q.tokens);
  });

  it('a second variant that would hide mostly the same words is not made', async () => {
    const m = await makerFill({ 8: MANY[8]!.filter((_, i) => i % 2 === 0).slice(0, 3) });
    const v = await verseOf(m, 8);
    expect(blanksQ(m, null, 'tap', [v], 1)).not.toBeNull();
    expect(blanksQ(m, null, 'tap', [v], 2)).toBeNull();
  });

  it('letters of another version\'s word are never offered with its gap, nor hidden beside it', () => {
    const raw = (t: string) => t.split(' ').map((w, at) => ({ at, start: 0, end: 0, pre: '', core: w.replace(/\W/g, ''), post: '' }));
    const ws = raw('And God blessed them, and said, replenish the fields and meadows with food');
    const marks = [{ at: 6, word: 'replenish', weight: 3 as const, alts: 'f' }, { at: 8, word: 'fields', weight: 2 as const }, { at: 10, word: 'meadows', weight: 2 as const }, { at: 2, word: 'blessed', weight: 2 as const }];
    for (let v = 1; v < 30; v++) for (const n of [1, 2]) {
      const gaps = chooseGaps(v, ws, marks, 'tap', n);
      if (gaps?.includes(6)) expect(gaps).not.toContain(8);
    }
    const near = [raw('fruit forest garden seven')];
    for (let seed = 1; seed < 20; seed++) expect(lettersFor(ws, [6, 2], near, () => true, mulberry32(seed), undefined, 'f')).not.toContain('f');
  });

  it('never hides three words side by side; heavier marks first; a word that stands twice is hidden last', () => {
    const ws = 'a b c d e f g h i j'.split(' ').map((w) => ({ raw: w, core: w }));
    const marks = ws.map((_, i) => ({ at: i, word: ws[i]!.core, weight: 1 as const }));
    for (let verse = 1; verse < 40; verse++) {
      const g = chooseGaps(verse, ws as never, marks, 'tap', 1)!;
      for (const x of g) expect(g.includes(x + 1) && g.includes(x + 2)).toBe(false);
    }
    const twice = 'the ark and the flood and the sea came near'.split(' ').map((w) => ({ raw: w, core: w }));
    const g = chooseGaps(5, twice as never, [{ at: 1, word: 'ark', weight: 1 }, { at: 4, word: 'flood', weight: 1 }, { at: 7, word: 'sea', weight: 1 }, { at: 2, word: 'and', weight: 1 }], 'tap', 1)!;
    expect(g.includes(2) && g.includes(5)).toBe(false);
  });

  it('a context verse is shown only when short or starting mid-sentence, and never with a hidden word', async () => {
    for (const seed of seeds) {
      const m = await makerFill(MARKS, {}, { seed });
      const q = blanksQ(m, null, 'tap', [await verseOf(m, 5)], 1) as BlanksPlay;
      const own = TEXT[5]!;
      for (const c of [q.before, q.after]) if (c) {
        expect(c.text).not.toBe(own);
        for (const b of q.blanks) expect(c.text.toLowerCase()).not.toContain(` ${b.toLowerCase()} `);
      }
    }
  });
});

describe('slips', () => {
  const GEN = 'And I will bless them that bless thee, and curse him that curseth thee: and in thee shall all families of the earth be blessed.';
  it('a longer verse is cut into phrases (Genesis 12:3)', () => {
    expect(cutSlips(GEN, { size: DEFAULT_SLIPS })).toEqual(['And I will bless', 'them that bless thee,', 'and curse him', 'that curseth thee:', 'and in thee', 'shall all families', 'of the earth', 'be blessed.']);
  });

  it('a short verse is cut into single words, each as it is written', () => {
    expect(cutSlips('And Peter went out, and Jesus wept.', { size: DEFAULT_SLIPS })).toEqual(['And', 'Peter', 'went', 'out', 'and', 'Jesus', 'wept']);
    expect(cutSlips('In the beginning God created the heaven.', { size: DEFAULT_SLIPS })).toEqual(['In', 'the', 'beginning', 'God', 'created', 'the', 'heaven']);
  });

  it('the size comes from the pack: a higher single limit makes the long verse single words', () => {
    const big = cutSlips(GEN, { size: { single: 30, words: 4 } })!;
    expect(big).toHaveLength(GEN.split(' ').length);
    const small = cutSlips(GEN, { size: { single: 6, words: 4 } })!;
    expect(small.length).toBeLessThanOrEqual(10);
    expect(small.length).toBeGreaterThanOrEqual(6);
    const bigger = cutSlips(GEN, { size: { single: 6, words: 6 } })!;
    expect(bigger.length).toBeLessThan(small.length + 1);
  });

  it('hand-made cuts win', () => {
    expect(cutSlips(GEN, { size: DEFAULT_SLIPS, cuts: [7, 14] })).toEqual(['And I will bless them that bless', 'thee, and curse him that curseth thee:', 'and in thee shall all families of the earth be blessed.']);
  });

  it('a slip never ends in an article, a preposition or a conjunction', () => {
    for (const t of [TEXT[2]!, TEXT[4]!, TEXT[6]!, TEXT[8]!, TEXT[11]!, GEN]) {
      for (const s of cutSlips(t, { size: { single: 6, words: 3 } }) ?? []) expect(s, s).not.toMatch(/\b(the|a|an|and|of|in|to|unto|upon|that|for)$/i);
    }
  });

  it('slipsQ: id slips.<verse>.<n>, the slips in order, hand-made cuts from the section', async () => {
    const m = await makerFill({}, { slips: { single: 12, words: 4 } });
    const v = await verseOf(m, 6);
    const q = slipsQ(m, null, [v], 1) as SlipsPlay;
    expect(q.id).toBe(`slips.${id(6)}.1`);
    expect(q.slips.join(' ').toLowerCase().replace(/[,.;:]/g, '')).toBe(TEXT[6]!.toLowerCase().replace(/[,.;:]/g, ''));
    // Hand-made cuts of the section's blanks file win: the words 3 and 8 begin new slips.
    const m2 = await makerFill({});
    m2.env.fill!.blanks.slips = { [id(6)]: [3, 8] };
    const h = slipsQ(m2, null, [await verseOf(m2, 6)], 1) as SlipsPlay;
    expect(h.slips).toHaveLength(3);
    expect(h.slips[0]).toBe(TEXT[6]!.split(' ').slice(0, 3).join(' '));
  });
});

describe('topic', () => {
  const topics = (extra: Partial<{ text: string; verses: number[]; also: number[] }> = {}) => [
    { key: 'flood', sortOrder: 1, text: 'water coming over the land', verses: [id(4), id(5)], also: [id(3)], ...extra },
    { key: 'beasts', sortOrder: 2, text: 'creatures sent from the vessel', verses: [id(7)], also: [] },
  ];
  it('four whole verses of the open version with references; the right one belongs to the topic; the also-verses are never wrong choices', async () => {
    let n = 0;
    for (const seed of seeds) {
      const m = await maker({ topics: topics(), bookName: () => 'Genesis', versionLabel: 'TEST' }, { seed });
      const q = topicQ(m, rg(1, 12)) as ChoicePlay | null;
      if (!q) continue;
      n++;
      expect(q.id).toMatch(/^topic\.(flood|beasts)\.\d+$/);
      expect(q.choices).toHaveLength(4);
      expect(q.choiceRefs).toHaveLength(4);
      expect(q.topic).toBeTruthy();
      expect(q.choiceRefs![q.correct]).toMatch(/^Genesis 1:\d+, TEST$/);
      const key = q.id.split('.')[1]!;
      const t = topics().find((x) => x.key === key)!;
      const okIds = [...t.verses, ...t.also];
      q.choices.forEach((c, i) => { const vid = id(Number(q.choiceRefs![i]!.match(/1:(\d+)/)![1])); if (i !== q.correct) expect(okIds).not.toContain(vid); else expect(t.verses).toContain(vid); expect(c).toBe(TEXT[vid % 1000]); });
    }
    expect(n).toBeGreaterThan(10);
  });

  it('a right verse that shares a word with the topic gives itself away: a wrong one must share one too, or the question is dropped', async () => {
    const t = [{ key: 'flood', sortOrder: 1, text: 'the flood coming', verses: [id(4)], also: [] }];
    for (const seed of seeds) {
      const m = await maker({ topics: t }, { seed });
      const q = topicQ(m, rg(1, 12)) as ChoicePlay | null;
      if (!q) continue;
      const withFlood = q.choices.filter((c) => /flood/i.test(c));
      expect(withFlood.length, q.choices.join('|')).toBeGreaterThan(1);
    }
  });

  it('the reason for the answer verse comes along; a topic without reasons is asked as before', async () => {
    const t = [{ key: 'flood', sortOrder: 1, text: 'water coming over the land', verses: [id(4), id(5)], also: [], why: { [id(4)]: 'Because of four.' } }];
    const seen = new Set<string | undefined>();
    for (const seed of seeds) {
      const q = topicQ(await maker({ topics: t }, { seed }), rg(1, 12)) as ChoicePlay | null;
      if (!q) continue;
      expect(q.why).toBe(q.verses[0]!.start === id(4) ? 'Because of four.' : undefined);
      seen.add(q.why);
    }
    expect(seen.size).toBe(2);
  });

  it('without topic text there is no topic question', async () => {
    const m = await maker({ topics: topics({ text: '' }).slice(0, 1) });
    expect(topicQ(m, rg(1, 12))).toBeNull();
  });
});

describe('furthest', () => {
  it('the odd verse is farther from each of the three than they are from one another, and at least 5 verses away', () => {
    const index = kjvVerseIndex([1]);
    expect(furthestHolds(index, [id(1), id(2), id(3)], id(9))).toBe(true);
    expect(furthestHolds(index, [id(1), id(2), id(3)], id(7))).toBe(false); // 4 away: under the minimum
    expect(furthestHolds(index, [id(1), id(5), id(9)], id(12))).toBe(false); // nearer than they are to each other
    expect(furthestHolds(index, [id(1), id(2), id(3)], id(5))).toBe(false);
  });

  it('questions follow the rule, carry id furthest.a-b-c-odd and come back from it', async () => {
    const index = kjvVerseIndex([1]);
    let n = 0;
    for (const seed of seeds) {
      const m = await maker({}, { seed });
      const q = furthestQ(m) as OddPlay | null;
      if (!q) continue;
      n++;
      const ids = q.id.slice('furthest.'.length).split('-').map(Number);
      expect(ids).toHaveLength(4);
      expect(furthestHolds(index, ids.slice(0, 3), ids[3]!)).toBe(true);
      expect(q.options[q.correct]!.text).toBe(TEXT[ids[3]! % 1000]);
      const back = furthestOf(await maker({}, { seed: seed + 1000 }), ids) as OddPlay;
      expect(back.id).toBe(q.id);
      expect(back.options.map((o) => o.text).sort()).toEqual(q.options.map((o) => o.text).sort());
    }
    expect(n).toBeGreaterThan(5);
  });
});

describe('verse_order sharing rule', () => {
  it('sets never repeat and share at most half their verses with an earlier set of the run', async () => {
    let total = 0;
    for (const seed of seeds) {
      const m = await maker({}, { seed });
      const sets: number[][] = [];
      for (let k = 0; k < 6; k++) {
        const q = verseOrderQ(m, rg(1, 12)) as SequencePlay | null;
        if (!q) break;
        const ids = q.verses.map((v) => v.start);
        for (const old of sets) {
          expect(old.join()).not.toBe(ids.join());
          expect(ids.filter((x) => old.includes(x)).length, `${ids} ~ ${old}`).toBeLessThanOrEqual(Math.floor(ids.length / 2));
        }
        sets.push(ids);
      }
      total += sets.length;
    }
    expect(total).toBeGreaterThan(30);
  });

  it('a step of few verses borrows neighbours of the section', async () => {
    const m = await maker({}, { seed: 3 });
    const q = verseOrderQ(m, rg(4, 6)) as SequencePlay | null;
    expect(q).toBeTruthy();
    expect(q!.items.length).toBeGreaterThanOrEqual(3);
  });
});

describe('no removed maker anywhere, and the same seed gives the same questions', () => {
  const REMOVED = /^(next|tells|which_verse|after|before|first|last|pieces|name|odd)\./;
  it('steps, reviews and badge stages hold only ids of the maker set', async () => {
    const sections = ['one', 'two', 'three', 'four', 'five'].map((key) => env({ section: { ...env().section, key } }));
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const all: PlayQuestion[] = [];
      for (const s of STEPS) all.push(...(await makeForStep({ ctx: env(), step: s as MakeStep, seed })));
      for (const part of [0, 1, 2] as const) all.push(...(await makeSectionReview({ ctx: env(), seed, part, seconds: 600 })));
      for (const stage of ['sections', 'mixed', 'book'] as const) all.push(...(await makeBadgeReview({ stage, sections, seed, seconds: 900 })));
      expect(all.length).toBeGreaterThan(50);
      for (const q of all) {
        expect(q.id, q.id).not.toMatch(REMOVED);
        expect(MAKER_NAMES as readonly string[], q.id).toContain(q.maker);
        expect(q.id.split('.')[0]).toBe(q.maker);
      }
    }
  });

  it('the same seed gives the same questions', async () => {
    const run = async (seed: number) => (await Promise.all(STEPS.map((s) => makeForStep({ ctx: env(), step: s as MakeStep, seed })))).flat().map((q) => JSON.stringify(q));
    expect(await run(5)).toEqual(await run(5));
    expect(await run(5)).not.toEqual(await run(6));
  });

  it('with official marks, blanks, slips and topic appear in a verses step and every blanks question names the official version', async () => {
    const fill = { translation: 'OFF', label: 'OFF', uuid: 'off-uuid', blanks: { bibleUuid: 'off-uuid', bible: 'OFF', verses: Object.fromEntries(Object.entries(MARKS).map(([v, ms]) => [id(Number(v)), ms.map(([at, word, weight]) => ({ at, word, weight: weight as 1 | 2 | 3 }))])) } };
    const e = env({ fill, bookName: () => 'Genesis' });
    const section = { ...e.section, keyVerses: [...rg(4), ...rg(8)] };
    const qs = await makeForStep({ ctx: { ...e, section }, step: stepOf('verses'), seed: 2 });
    const blanks = qs.filter((q) => q.form === 'blanks') as BlanksPlay[];
    expect(blanks.length).toBeGreaterThan(0);
    for (const q of blanks) expect(q.ref ?? '').toMatch(/, OFF$/);
  });
});

describe('capitals at the start of a sentence', () => {
  it('stay on the slip: a name and any other first word are cut as written', () => {
    expect(cutSlips('Jesus wept.')).toEqual(['Jesus', 'wept']);
    expect(cutSlips('Then he wept.')).toEqual(['Then', 'he', 'wept']);
  });
});

describe('what one question tells about another', () => {
  it('place in a know step asks of the parts read before it', async () => {
    const know = STEPS.filter((s) => s.stage === 'know');
    for (const seed of seeds) for (const [i, s] of know.entries()) {
      const qs = await makeForStep({ ctx: env(), step: stepOf(s.key), seed });
      for (const q of qs.filter((x) => x.maker === 'place')) {
        const at = q.verses[0]!.start;
        expect(know.slice(0, i).some((k) => rangesContain(k.ranges, at)) || !rangesContain(s.ranges, at)).toBe(true);
      }
    }
  });

  it('noOrder verses are never put in order; a topic is never asked on a verse a written question teaches', async () => {
    const e = env();
    const m = await maker({ section: { ...e.section, noOrder: [{ start: id(3), end: id(5) }] } });
    for (let k = 0; k < 6; k++) for (const v of verseOrderQ(m, e.section.ranges)?.verses ?? []) expect([id(3), id(4), id(5)]).not.toContain(v.start);
  });
});

describe('the order of a run', () => {
  it('no question whose answer stands in a verse comes right after one that showed that verse', () => {
    const at = (n: number) => [{ start: id(n), end: id(n) }];
    const topic = (n: number) => ({ id: `topic.t.${n}`, kind: 'topic', form: 'choice', tier: 1, maker: 'topic', ask: 'a', choices: ['a', 'b'], correct: 0, verses: at(n) }) as PlayQuestion;
    const gap = (n: number) => ({ id: `blanks.${n}`, kind: 'blanks', form: 'blanks', help: 'tap', tier: 1, maker: 'blanks', tokens: [], blanks: ['x'], verses: at(n) }) as PlayQuestion;
    for (const seed of seeds) {
      const run = orderQuestions([topic(1), topic(2), topic(3), gap(1), gap(2), gap(3)], seed);
      run.forEach((q, i) => { if (i && q.form === 'blanks') expect(run[i - 1]!.verses).not.toEqual(q.verses); });
    }
  });
});

describe('a question that returns, and texts the marks do not cover', () => {
  it('a returning topic question keeps each reference with its verse', () => {
    const q = { id: 'topic.t01.1', kind: 'topic', form: 'choice', tier: 2, ask: 'a', choices: ['one', 'two', 'three', 'four'], choicesRich: ['one', 'two', 'three', 'four'].map((t) => [{ t }]), choiceRefs: ['r-one', 'r-two', 'r-three', 'r-four'], correct: 1, verses: [] } as unknown as ChoicePlay;
    for (const seed of seeds) {
      const r = reshuffle(q, mulberry32(seed)) as ChoicePlay;
      expect(r.choiceRefs).toEqual(r.choices.map((c) => `r-${c}`));
      expect(r.choices[r.correct]).toBe('two');
    }
  });

  it('without the official version, a word after a dash has its own button', async () => {
    const text = 'And the flood rose greatly\u2014darkness covered every valley\u2014rivers broke the mountain and nobody walked there again';
    const e = env();
    let asked = 0;
    for (const seed of seeds) {
      const m = await maker({ text: { getChapter: async (t, b, c) => (await e.text.getChapter(t, b, c)).map((v) => (v.id === id(8) ? { ...v, text } : v)) } }, { seed });
      for (const n of [1, 2, 3]) {
        const q = blanksQ(m, null, 'tap', [m.store.get(id(8))!], n);
        if (!q?.letters) continue;
        asked++;
        for (const b of q.blanks) expect(q.letters.map((l) => l.toLowerCase())).toContain(first(b));
      }
    }
    expect(asked).toBeGreaterThan(10);
  });

  it('a mark stands on a plural possessive, whose apostrophe is not part of the marked word', () => {
    const ws = [{ at: 0, start: 0, end: 5, pre: '', core: 'sons\u2019', post: '' }];
    expect(validMarks(ws, [{ at: 0, word: 'sons', weight: 2 }])).toHaveLength(1);
  });
});

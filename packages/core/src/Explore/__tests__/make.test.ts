import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../Exercises/rng';
import type { ExploreBadge, ExploreQuote } from '../content';
import type { ExploreTextPort } from '../generators';
import { makeMany, makeQuestion, regenerateBlanks } from '../make';
import type { MakeContext } from '../make';
import type { BlanksPlay, ChoicePlay, OddPlay, SequencePlay } from '../play';
import type { StepDef } from '../types';
import { stepBadge } from './helpers';

const rg = (a: number, z: number) => ({ start: a, end: z });
const V1 = ['amber', 'harbor', 'lantern', 'meadow', 'orchard', 'pillar', 'quarry', 'ribbon', 'saddle', 'thicket', 'valley', 'willow', 'anvil', 'beacon', 'cistern', 'dwelling', 'embers', 'fountain', 'granary', 'hollow'];
const V2 = ['cedar', 'brook', 'timber', 'furrow', 'sparrow', 'stable', 'garment', 'candle', 'basket', 'summit', 'journey', 'shelter', 'rafter', 'kettle', 'fleece', 'doorway', 'cloak', 'barley', 'courtyard', 'ladder'];

/** An invented version: every verse has nine distinct words, so no two verses repeat each other. */
function port(vocab: string[], o: { missing?: (book: number, chapter: number) => boolean; text?: (id: number) => string | undefined } = {}): ExploreTextPort {
  return {
    async getChapter(_t, book, chapter) {
      if (o.missing?.(book, chapter)) return [];
      return Array.from({ length: 12 }, (_, i) => {
        const id = book * 1_000_000 + chapter * 1000 + i + 1;
        const r = mulberry32(id * 31 + vocab.length);
        const words = Array.from({ length: 9 }, () => vocab[Math.floor(r() * vocab.length)]!);
        words[0] = `${words[0]!.charAt(0).toUpperCase()}${words[0]!.slice(1)}`;
        words[3] = `${words[3]},`;
        return { id, book, chapter, verse: i + 1, text: o.text?.(id) ?? `${words.join(' ')}.` };
      });
    },
  };
}

const knowSteps = (n = 3, per = 4): StepDef[] => [
  ...Array.from({ length: n }, (_, i) => ({ key: `k${i + 1}`, stage: 'know' as const, sortOrder: i + 1, ranges: [rg(1001001 + i * per, 1001000 + (i + 1) * per)], fill: [] })),
  { key: 'u', stage: 'understand', sortOrder: 90, ranges: [rg(1001001, 1001000 + n * per)], fill: [] },
];

const QUOTES: ExploreQuote[] = [
  { key: 'q.whole', section: 'a', verseId: 1001003, speaker: 'god', texts: {}, whole: true },
  { key: 'q.text', section: 'a', verseId: 1001005, speaker: 'eve', texts: { 'uuid-a': 'It is a spoken line of some length' } },
  { key: 'q.third', section: 'a', verseId: 1001007, speaker: 'cain', texts: { 'uuid-b': 'Another spoken line here' } },
];
const PEOPLE = { god: 'God', eve: 'Eve', cain: 'Cain' };

function exploreBadge(def = stepBadge()): ExploreBadge {
  return { def, books: [1], sortOrder: 0, artKey: '', emblems: [], requires: [], moduleUuid: 'm', strings: { badge: {}, groups: {}, sections: {}, points: {}, levels: {}, steps: {}, people: {} } };
}

function ctxOf(text: ExploreTextPort, o: Partial<MakeContext> & { steps?: StepDef[]; seed?: number } = {}): MakeContext {
  const { steps: _s, seed: _d, section: _c, ...rest } = o;
  void _s; void _d; void _c;
  const def = stepBadge();
  const steps = o.steps ?? knowSteps();
  const section = { ...def.sections[0]!, steps, keyVerses: [rg(1001002, 1001002)], ...(o.section ?? {}) };
  def.sections = [section, ...def.sections.slice(1).map((s, i) => ({ ...s, ranges: [rg(1002001, 1002012)], sortOrder: i + 2 }))];
  return {
    badge: exploreBadge(def), section, step: steps[steps.length - 1]!, text, translation: 'T', bookName: (b) => `Book${b}`,
    rng: mulberry32(o.seed ?? 7), bibleUuid: 'uuid-a', people: PEOPLE, quotes: QUOTES, stepTitles: { k1: 'Part one', k2: 'Part two', k3: 'Part three', k4: 'Part four', k5: 'Part five', k6: 'Part six', k7: 'Part seven', k8: 'Part eight' },
    sectionTitles: { a: 'Section A', b: 'Section B', c: 'Section C' }, used: new Set(), ...rest,
  };
}

const textOf = (q: BlanksPlay) => q.tokens.map((t) => ('blank' in t ? q.blanks[t.blank] : t.text)).join('');
const wordsIn = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Longest run of blanks, ignoring whitespace tokens between them. */
function longestRun(q: BlanksPlay): number {
  let best = 0;
  let run = 0;
  for (const t of q.tokens) {
    if ('blank' in t) { run++; best = Math.max(best, run); } else if (t.text.trim() !== '' && /[\p{L}\p{N}]/u.test(t.text)) run = 0;
  }
  return best;
}

describe.each([['version one', V1], ['version two', V2]])('made questions in %s', (_n, vocab) => {
  it('blanks with a bank', async () => {
    const ctx = ctxOf(port(vocab));
    const q = (await makeQuestion(ctx, { kind: 'blanks', help: 'bank' })) as BlanksPlay;
    expect(q.form).toBe('blanks');
    expect(q.blanks.length).toBeGreaterThanOrEqual(3);
    expect(q.blanks.length).toBeLessThanOrEqual(5);
    expect(q.bank).toHaveLength(q.blanks.length + 2);
    for (const w of q.blanks) expect(q.bank).toContain(w);
    expect(q.id).toMatch(/^blanks\.1001\d{3}$/);
    expect(q.tier).toBe(1);
    expect(q.verses).toEqual([rg(Number(q.id.split('.')[1]), Number(q.id.split('.')[1]))]);
    expect(longestRun(q)).toBeLessThanOrEqual(2);
    expect(wordsIn(textOf(q))).toBeGreaterThanOrEqual(6);
  });

  it('letters and none are typed and harder', async () => {
    const letters = (await makeQuestion(ctxOf(port(vocab)), { kind: 'blanks', help: 'letters' })) as BlanksPlay;
    const none = (await makeQuestion(ctxOf(port(vocab)), { kind: 'blanks', help: 'none' })) as BlanksPlay;
    expect(letters.help).toBe('letters');
    expect(letters.bank).toBeUndefined();
    expect(letters.tier).toBe(2);
    expect(none.tier).toBe(3);
    expect(longestRun(letters)).toBeLessThanOrEqual(2);
  });

  it('never hides three words in a row, over many verses and seeds', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const ctx = ctxOf(port(vocab), { seed });
      const q = (await makeQuestion(ctx, { kind: 'blanks', help: 'none' })) as BlanksPlay;
      expect(longestRun(q)).toBeLessThanOrEqual(2);
    }
  });

  it('verse help hides every word of a short verse', async () => {
    const ctx = ctxOf(port(vocab));
    const q = (await makeQuestion(ctx, { kind: 'blanks', help: 'verse' })) as BlanksPlay;
    expect(q.help).toBe('verse');
    expect(q.blanks.length).toBeLessThanOrEqual(25);
    expect(q.blanks.length).toBe(9);
    expect(q.tokens.filter((t) => 'text' in t && /[\p{L}]/u.test(t.text))).toHaveLength(0);
  });

  it('place gives four titles, the right one first-class', async () => {
    const ctx = ctxOf(port(vocab));
    const q = (await makeQuestion(ctx, { kind: 'place' })) as ChoicePlay;
    expect(q.kind).toBe('place');
    expect(q.choices).toHaveLength(3); // three know steps: three titles
    const id = q.show![0]!.id;
    const stepAt = Math.floor((id - 1001001) / 4);
    expect(q.choices[q.correct]).toBe(['Part one', 'Part two', 'Part three'][stepAt]);
    expect(q.id).toBe(`place.${id}`);
  });

  it('who_said uses names and the version text', async () => {
    const ctx = ctxOf(port(vocab));
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const q = (await makeQuestion(ctx, { kind: 'who_said' })) as ChoicePlay | null;
      if (!q) break;
      seen.add(q.id);
      expect(['God', 'Eve', 'Cain']).toContain(q.choices[q.correct]);
      expect(new Set(q.choices).size).toBe(q.choices.length);
    }
    expect([...seen].sort()).toEqual(['who_said.q.text', 'who_said.q.whole']); // q.third has no text for uuid-a
  });

  it('verse_order has consecutive verse openings', async () => {
    const ctx = ctxOf(port(vocab));
    const q = (await makeQuestion(ctx, { kind: 'verse_order' })) as SequencePlay;
    expect(q.form).toBe('sequence');
    expect(q.items.length).toBeGreaterThanOrEqual(4);
    expect(q.items.length).toBeLessThanOrEqual(5);
    const first = Number(q.id.split('.')[1]);
    const chapter = await port(vocab).getChapter('T', 1, 1);
    q.items.forEach((it, i) => expect(chapter[first - 1001001 + i]!.text.startsWith(it.replace('\u2026', '').trim().slice(0, 12))).toBe(true));
    expect(q.verses).toEqual([rg(first, first + q.items.length - 1)]);
  });

  it('odd: one per section, four options, the odd one marked', async () => {
    const ctx = ctxOf(port(vocab));
    const q = (await makeQuestion(ctx, { kind: 'odd' })) as OddPlay;
    expect(q.form).toBe('odd');
    expect(q.options).toHaveLength(4);
    expect(q.correct).toBeGreaterThanOrEqual(0);
    expect(await makeQuestion(ctx, { kind: 'odd' })).toBeNull();
    expect(q.verses).toHaveLength(4);
  });
});

describe('blanks rules', () => {
  it('honors noBlank', async () => {
    const ctx = ctxOf(port(V1), { section: { noBlank: [rg(1001001, 1001006), rg(1001008, 1001012)] } as never, step: knowSteps()[3]! });
    const q = (await makeQuestion(ctx, { kind: 'blanks', help: 'bank' })) as BlanksPlay;
    expect(q.id).toBe('blanks.1001007');
    expect(await makeQuestion(ctx, { kind: 'blanks', help: 'bank' })).toBeNull();
  });

  it('never repeats a verse at one help level, but may at another', async () => {
    const ctx = ctxOf(port(V1));
    const ids: string[] = [];
    for (;;) {
      const q = await makeQuestion(ctx, { kind: 'blanks', help: 'bank' });
      if (!q) break;
      ids.push(q.id);
    }
    expect(ids).toHaveLength(12);
    expect(new Set(ids).size).toBe(12);
    const other = await makeQuestion(ctx, { kind: 'blanks', help: 'letters' });
    expect(other?.id).toMatch(/^blanks\.1001\d{3}\.letters$/); // plain id taken: help appended
    const ids2 = new Set<string>();
    for (;;) {
      const q = await makeQuestion(ctx, { kind: 'blanks', help: 'letters' });
      if (!q) break;
      ids2.add(q.id);
    }
    expect(ids2.size).toBe(11);
  });

  it('ids are stable for the same verse across runs and seeds', async () => {
    const a = (await makeQuestion(ctxOf(port(V1), { seed: 1, step: { ...knowSteps()[3]!, ranges: [rg(1001005, 1001005)] } }), { kind: 'blanks' }))!;
    const b = (await makeQuestion(ctxOf(port(V2), { seed: 99, step: { ...knowSteps()[3]!, ranges: [rg(1001005, 1001005)] } }), { kind: 'blanks' }))!;
    expect(a.id).toBe('blanks.1001005');
    expect(b.id).toBe('blanks.1001005');
  });

  it('skips verses of fewer than six words and verse help skips long verses', async () => {
    const short = port(V1, { text: (id) => (id % 1000 === 2 ? 'Too short here' : undefined) });
    const ctx = ctxOf(short, { step: { ...knowSteps()[3]!, ranges: [rg(1001002, 1001002)] } });
    expect(await makeQuestion(ctx, { kind: 'blanks' })).toBeNull();
    const long = port(V1, { text: (id) => (id % 1000 === 3 ? Array.from({ length: 30 }, (_, i) => `word${'abcdefghij'[i % 10]}${i}`).join(' ') : undefined) });
    const c2 = ctxOf(long, { step: { ...knowSteps()[3]!, ranges: [rg(1001003, 1001003)] } });
    expect(await makeQuestion(c2, { kind: 'blanks', help: 'verse' })).toBeNull();
    expect(await makeQuestion(c2, { kind: 'blanks', help: 'bank' })).not.toBeNull();
  });

  it('a verse the version lacks gives null', async () => {
    const ctx = ctxOf(port(V1, { missing: () => true }));
    for (const kind of ['blanks', 'place', 'verse_order', 'odd'] as const) expect(await makeQuestion(ctx, { kind })).toBeNull();
    expect((await makeQuestion(ctx, { kind: 'who_said' }))?.id).toBe('who_said.q.text'); // the whole-verse quote needs the verse; the text quote does not
  });

  it('key verses come from `from: key`', async () => {
    const ctx = ctxOf(port(V1));
    const q = await makeQuestion(ctx, { kind: 'blanks', from: 'key' });
    expect(q?.id).toBe('blanks.1001002');
    expect(await makeQuestion(ctx, { kind: 'blanks', from: 'key' })).toBeNull();
  });
});

describe('regenerateBlanks', () => {
  it('keeps the verse and hides other words', async () => {
    const ctx = ctxOf(port(V1));
    const q = (await makeQuestion(ctx, { kind: 'blanks', help: 'bank' })) as BlanksPlay;
    const r = regenerateBlanks(q, 1, mulberry32(3))!;
    expect(textOf(r)).toBe(textOf(q));
    expect(r.id).toBe(q.id);
    expect(r.blanks.length).toBeGreaterThanOrEqual(3);
    expect(r.blanks.filter((w) => q.blanks.includes(w))).toHaveLength(0);
    expect(r.bank).toHaveLength(r.blanks.length + 2);
    expect(longestRun(r)).toBeLessThanOrEqual(2);
  });
  it('verse help has nothing to change', async () => {
    const q = (await makeQuestion(ctxOf(port(V1)), { kind: 'blanks', help: 'verse' })) as BlanksPlay;
    expect(regenerateBlanks(q, 1, mulberry32(1))).toBeNull();
  });
});

describe('place rules', () => {
  it('six choices in the harder form', async () => {
    const steps = knowSteps(8, 1);
    const ctx = ctxOf(port(V1), { steps, step: steps[8]! });
    const q = (await makeQuestion(ctx, { kind: 'place' }, { harder: true })) as ChoicePlay;
    expect(q.choices).toHaveLength(6);
    expect(q.harder).toBe(true);
    const q4 = (await makeQuestion(ctx, { kind: 'place' })) as ChoicePlay;
    expect(q4.choices).toHaveLength(4);
  });

  it('never asks a verse that lies in two parts', async () => {
    const steps = knowSteps();
    steps[0] = { ...steps[0]!, ranges: [rg(1001001, 1001005)] }; // verse 5 also in k2
    const ctx = ctxOf(port(V1), { steps, step: steps[3]! });
    const ids = new Set<number>();
    for (;;) {
      const q = (await makeQuestion(ctx, { kind: 'place' })) as ChoicePlay | null;
      if (!q) break;
      ids.add(q.show![0]!.id);
    }
    expect(ids.has(1001005)).toBe(false);
    expect(ids.size).toBe(11);
  });

  it('leaves out a verse that nearly repeats a verse of another part', async () => {
    const same = 'the quiet shepherd walked beside the still water every single morning';
    const text = port(V1, { text: (id) => (id % 1000 === 2 || id % 1000 === 6 ? same : undefined) });
    const ctx = ctxOf(text, { step: knowSteps()[3]! });
    const ids = new Set<number>();
    for (;;) {
      const q = (await makeQuestion(ctx, { kind: 'place' })) as ChoicePlay | null;
      if (!q) break;
      ids.add(q.show![0]!.id);
    }
    expect(ids.has(1001002)).toBe(false);
    expect(ids.has(1001006)).toBe(false);
    expect(ids.size).toBe(10);
  });

  it('caps a long verse at 40 words', async () => {
    const long = port(V1, { text: (id) => Array.from({ length: 60 }, (_, i) => `w${i}x${id}`).join(' ') });
    const q = (await makeQuestion(ctxOf(long), { kind: 'place' })) as ChoicePlay;
    expect(q.show![0]!.text.endsWith('\u2026')).toBe(true);
    expect(wordsIn(q.show![0]!.text)).toBe(40);
  });

  it('can choose among sections', async () => {
    const steps = [{ key: 'chk', stage: 'check' as const, sortOrder: 1, ranges: [rg(1001001, 1001003), rg(1002001, 1002003)], fill: [] }];
    const ctx = ctxOf(port(V1), { steps, step: steps[0]! });
    const q = (await makeQuestion(ctx, { kind: 'place' }, { choicesFrom: 'sections' })) as ChoicePlay;
    const id = q.show![0]!.id;
    expect(q.choices[q.correct]).toBe(id < 1002000 ? 'Section A' : 'Section B');
    expect(q.ask).toMatch(/section/);
  });

  it('needs at least three titles', async () => {
    const ctx = ctxOf(port(V1), { stepTitles: { k1: 'One', k2: 'Two' } });
    expect(await makeQuestion(ctx, { kind: 'place' })).toBeNull();
  });
});

describe('who_said rules', () => {
  it('skips a speaker without a name and needs two speakers', async () => {
    const ctx = ctxOf(port(V1), { people: { god: 'God' } });
    expect(await makeQuestion(ctx, { kind: 'who_said' })).toBeNull();
    const ctx2 = ctxOf(port(V1), { people: { god: 'God', eve: 'Eve' } });
    const q = (await makeQuestion(ctx2, { kind: 'who_said' })) as ChoicePlay;
    expect(q.choices.sort()).toEqual(['Eve', 'God']);
  });

  it('whole-verse quotes use the version text; others need the uuid', async () => {
    const ctx = ctxOf(port(V1), { bibleUuid: 'uuid-zzz' });
    const q = (await makeQuestion(ctx, { kind: 'who_said' })) as ChoicePlay;
    expect(q.id).toBe('who_said.q.whole');
        expect(await makeQuestion(ctx, { kind: 'who_said' })).toBeNull();
  });

  it('section speakers come first; the harder form offers more speakers of the badge', async () => {
    const extra: ExploreQuote[] = ['s1', 's2', 's3', 's4', 's5'].map((s, i) => ({ key: `b.${s}`, section: 'b', verseId: 1002001 + i, speaker: s, texts: { 'uuid-a': `Words of ${s} here` } }));
    const people = { ...PEOPLE, s1: 'Ann', s2: 'Bob', s3: 'Cy', s4: 'Di', s5: 'Ed' };
    const ctx = ctxOf(port(V1), { badgeQuotes: extra, people });
    const q = (await makeQuestion(ctx, { kind: 'who_said' })) as ChoicePlay;
    expect(['who_said.q.whole', 'who_said.q.text']).toContain(q.id);
    expect(q.choices).toHaveLength(4);
    const h = (await makeQuestion(ctx, { kind: 'who_said' }, { harder: true })) as ChoicePlay;
    expect(h.choices).toHaveLength(6);
  });
});

describe('makeMany and determinism', () => {
  it('respects count, help and from: key', async () => {
    const ctx = ctxOf(port(V1));
    const qs = await makeMany(ctx, [{ kind: 'blanks', count: 3, help: 'bank' }, { kind: 'blanks', count: 2, help: 'letters' }, { kind: 'blanks', count: 5, from: 'key', help: 'none' }, { kind: 'review', count: 4 }]);
    expect(qs.map((q) => (q as BlanksPlay).help)).toEqual(['bank', 'bank', 'bank', 'letters', 'letters', 'none']);
    expect(qs).toHaveLength(6); // from: key has one verse: one question
    expect(new Set(qs.map((q) => q.id)).size).toBe(6);
  });

  it('gives the same questions for the same seed', async () => {
    const run = async (seed: number) => makeMany(ctxOf(port(V1), { seed }), [{ kind: 'blanks', count: 3, help: 'bank' }, { kind: 'place', count: 2 }, { kind: 'verse_order', count: 1 }, { kind: 'who_said', count: 1 }, { kind: 'odd', count: 1 }]);
    expect(await run(5)).toEqual(await run(5));
    expect(await run(5)).not.toEqual(await run(6));
  });
});

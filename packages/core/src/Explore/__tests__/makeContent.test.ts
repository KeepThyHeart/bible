import { describe, expect, it } from 'vitest';
import type { ChoicePlay, PlayQuestion, SequencePlay } from '../play';
import { order, orderOf, verseLines } from '../make/list';
import { number } from '../make/gap';
import { placeQ, whoSaidQ } from '../make/choice';
import { blanksQ } from '../make/blanks';
import { verseOrderQ } from '../make/order';
import { hash3, numbersIn } from '../make/lex';
import { promptsFrom, ENGLISH_PROMPTS } from '../make/prompts';
import { makeForStep } from '../make/recipes';
import { makeBadgeReview, makeSectionReview, replaySeed } from '../make/reviews';
import { richOf, plain, spansFromHtml } from '../make/rich';
import type { MakeStep } from '../make/env';
import { ENTRIES, ITEMS, STEPS, TEXT, UUID, env, id, list, maker, textPort } from './makeFixture';

const rg = (a: number, z = a) => [{ start: id(a), end: id(z) }];
const seeds = Array.from({ length: 24 }, (_, i) => i + 1);
const choices = (q: PlayQuestion) => (q as ChoicePlay).choices;
const right = (q: PlayQuestion) => choices(q)[(q as ChoicePlay).correct]!;
const wrongs = (q: PlayQuestion) => choices(q).filter((_, i) => i !== (q as ChoicePlay).correct);
const passageText = (q: PlayQuestion) => (q as ChoicePlay).passage?.map((r) => r.t).join('') ?? '';
const stepOf = (key: string): MakeStep => ({ ...(STEPS.find((s) => s.key === key)! as MakeStep) });

/** Asks the same maker over many seeds and returns the questions made. */
async function ask<T>(f: (m: Awaited<ReturnType<typeof maker>>) => T | null, o: Parameters<typeof maker>[0] = {}, mo: Parameters<typeof maker>[1] = {}): Promise<T[]> {
  const out: T[] = [];
  for (const seed of seeds) { const q = f(await maker(o, { ...mo, seed })); if (q) out.push(q); }
  return out;
}

describe('guards of the gap makers (name, number)', () => {
  it('numbers: always digits, wrong ones near and never in the verse', async () => {
    const qs = await ask((m) => number(m, rg(8)));
    expect(qs.length).toBeGreaterThan(5);
    for (const q of qs) {
      expect(right(q)).toBe('150');
      expect(passageText(q)).toContain('were _____ days');
      for (const w of wrongs(q)) expect(w).toMatch(/^\d+$/);
      expect(new Set(choices(q)).size).toBe(4);
    }
    const ord = await ask((m) => number(m, rg(6)));
    expect(ord.length).toBeGreaterThan(3);
    for (const q of ord) { expect(['7th', '27th']).toContain(right(q)); for (const w of wrongs(q)) expect(w).toMatch(/^\d+(st|nd|rd|th)$/); }
  });

  it('numbers: typed form accepts digits and the words of the verse', async () => {
    const q = (await ask((m) => number(m, rg(8)), {}, { harder: true }))[0] as ChoicePlay;
    expect(q.mode).toBe('typed');
    expect(q.typed).toEqual(expect.arrayContaining(['150', 'an hundred and fifty']));
  });

});

describe('numbers are read from the text', () => {
  const read = (t: string) => numbersIn(t).map((n) => `${n.value}${n.ordinal ? 'o' : ''}`);
  it('reads "an hundred and fifty", "seven and twentieth", "threescore and ten", "two and two", "150"', () => {
    expect(read('were an hundred and fifty days')).toEqual(['150']);
    expect(read('on the seven and twentieth day')).toEqual(['27o']);
    expect(read('the days are threescore and ten')).toEqual(['70']);
    expect(read('two and two, male and female')).toEqual(['2', '2']);
    expect(read('there were 150 of them')).toEqual(['150']);
    expect(read('forty days and forty nights')).toEqual(['40', '40']);
    expect(read('in the seventh month')).toEqual(['7o']);
    expect(read('the 17th day')).toEqual(['17o']);
  });
});

describe('guards of the text makers', () => {
  it('place: never shows a noPlace verse; blanks still may', async () => {
    const base = env();
    const section = { ...base.section, noPlace: rg(1, 6) };
    const placed = await ask((m) => placeQ(m, rg(1, 12)), { section });
    expect(placed.length).toBeGreaterThan(0);
    for (const q of placed) expect(q.verses.every((v) => v.start > id(6))).toBe(true);
    const blanked = await ask((m) => blanksQ(m, rg(1, 12), 'bank'), { section });
    expect(blanked.some((q) => q.verses.some((v) => v.start <= id(6)))).toBe(true);
  });

  it('place: needs four know steps, 4 titles, 6 when harder; a title sharing two words with the verse leaves it out', async () => {
    const qs = await ask((m) => placeQ(m, rg(1, 12)));
    expect(qs.length).toBeGreaterThan(10);
    for (const q of qs) expect(choices(q)).toHaveLength(4);
    const many = STEPS.filter((s) => s.stage === 'know');
    expect(many).toHaveLength(4);
    // Six titles in the harder form: seven know steps over the fixture's verses.
    const ranges = [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 7], [8, 12]];
    const steps = ranges.map(([a, z], i) => ({ key: `k${i}`, stage: 'know' as const, sortOrder: i, ranges: rg(a!, z!), fill: [] }));
    const titles = Object.fromEntries(steps.map((s, i) => [s.key, ['Alpha site', 'Beta site', 'Gamma site', 'Delta site', 'Epsilon site', 'Zeta site', 'Eta site'][i]!]));
    const base = env();
    const six = await ask((m) => placeQ(m, rg(1, 12)), { section: { ...base.section, steps }, stepTitles: titles }, { harder: true });
    expect(six.length).toBeGreaterThan(5);
    for (const q of six) { expect(choices(q)).toHaveLength(6); expect(q.harder).toBe(true); }
    // "The ark rests upon the mountain" shares ark + mountain with verse 6.
    const overlap = await ask((m) => placeQ(m, rg(6)), { stepTitles: { a: 'The ark is built', b: 'The warning', c: 'The ark rests upon the mountain', d: 'The end' } });
    expect(overlap).toEqual([]);
    expect((await ask((m) => placeQ(m, rg(6)), { stepTitles: { a: 'The first part', b: 'The second part', c: 'The third part', d: 'The last part' } })).length).toBeGreaterThan(0);
  });

  it('who_said: the words do not name the speaker; another name for the same person is never a wrong choice', async () => {
    const qs = await ask((m) => whoSaidQ(m, rg(1, 12)));
    expect(qs.length).toBeGreaterThan(5);
    for (const q of qs) {
      expect(right(q)).toBe('Corad');
      // One person, one name at this point: Arkon or Dorik, not both.
      expect(wrongs(q).filter((w) => w === 'Dorik' || w === 'Arkon').length).toBeLessThanOrEqual(1);
      expect(wrongs(q)).not.toContain('Corad');
      expect(passageText(q)).toMatch(/^\u201cMake ready the ark/);
    }
    // A quote that names its speaker is skipped.
    const named = await ask((m) => whoSaidQ(m, rg(1, 12)), { quotes: [{ key: 's1', section: 'one', verseId: id(5), speaker: 'corad', texts: { [UUID]: 'Corad, make ready the ark' } }] });
    expect(named).toEqual([]);
  });

  it('blanks: the verse help hides every word and only in verses of 25 words or fewer', async () => {
    const qs = await ask((m) => blanksQ(m, rg(1, 12), 'verse'));
    expect(qs.length).toBeGreaterThan(5);
    for (const q of qs) expect(q.blanks.length).toBe(TEXT[Number(q.id.split('.')[1]) - id(0)]!.split(' ').length);
  });

  it('blanks: words joined by a dash or a closing quote are cut apart', async () => {
    const text = 'And there was evening, and there was morning\u2014the first day, said the elder, \u201cWhat of the garden?\u2019 and the shepherd answered.';
    const qs = await ask((m) => blanksQ(m, rg(1), 'bank'), { text: textPort({ [id(1)]: { text } }) });
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) for (const w of [...q.blanks, ...(q.bank ?? [])]) expect(w).toMatch(/^[\p{L}\p{N}']+$/u);
  });

  it('verse_order: openings of 4 verses, 5 cards when harder', async () => {
    const qs = await ask((m) => verseOrderQ(m, rg(1, 12)));
    for (const q of qs) expect(q.items).toHaveLength(4);
    const hard = await ask((m) => verseOrderQ(m, rg(1, 12)), {}, { harder: true });
    expect(hard.length).toBeGreaterThan(5);
    for (const q of hard) { expect(q.items).toHaveLength(5); expect(q.id).toMatch(/^verse_order\.(\d+-){4}\d+$/); }
  });

  it('verse_order: cards show the whole verse; only a verse over 40 words also gets a short form', async () => {
    const qs = await ask((m) => verseOrderQ(m, rg(1, 12)));
    expect(qs.length).toBeGreaterThan(5);
    for (const q of qs) {
      // Whole (the divine name is drawn as "Lord" in small capitals, so compare without case).
      q.verses.forEach((v, i) => expect(q.items[i]!.toLowerCase()).toBe(TEXT[v.start % 1000]!.toLowerCase()));
      expect(q.items.some((t) => t.endsWith('\u2026'))).toBe(false);
      expect(q.itemsShort).toBeUndefined();
      expect(q.itemsRich!.map(plain)).toEqual(q.items);
    }
    const long = 'And it came to pass ' + Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ') + ' and the ark went on.';
    const withLong = await ask((m) => verseOrderQ(m, rg(1, 12)), { text: textPort({ [id(6)]: { text: long } }) });
    const hit = withLong.filter((q) => q.verses.some((v) => v.start === id(6)));
    expect(hit.length).toBeGreaterThan(0);
    for (const q of hit) {
      const at = q.verses.findIndex((v) => v.start === id(6));
      expect(q.items[at]).toBe(long);
      const short = plain(q.itemsShort![at]!);
      expect(short.endsWith('\u2026')).toBe(true);
      expect(short.split(' ').length).toBeLessThanOrEqual(27);
      q.itemsShort!.forEach((x, i) => { if (i !== at) expect(x).toBeNull(); });
    }
  });

});

describe('list makers', () => {
  const overlapping: typeof ITEMS = ITEMS.map((x) => (x[0] === 'e05' ? ['e05', x[1], 5, 6] : x) as (typeof ITEMS)[number]);
  const byText = new Map(overlapping.map((x) => [x[1], x]));
  const apartFrom = (a: (typeof ITEMS)[number], b: (typeof ITEMS)[number]) => a[3] < b[2] || b[3] < a[2];

  it('never compares lines that share verses', async () => {
    const run = async (f: (m: Awaited<ReturnType<typeof maker>>) => PlayQuestion | null) => ask(f, { items: overlapping });
    for (const q of await run((m) => order(m, rg(1, 12)))) {
      const lines = q.id.replace('order.', '').split('-').map((k) => overlapping.find((x) => x[0] === k)!);
      lines.forEach((l, i) => { if (i) expect(apartFrom(lines[i - 1]!, l)).toBe(true); });
    }
  });

  it('order: 3-4 lines in list order, 5 cards when harder', async () => {
    for (const q of await ask((m) => order(m, rg(1, 12)))) expect([3, 4]).toContain(q.items.length);
    const hard = await ask((m) => order(m, rg(1, 12)), {}, { harder: true });
    for (const q of hard) { expect(q.items).toHaveLength(5); expect(q.id).toMatch(/^order\.(e\d\d-){4}e\d\d$/); expect(q.harder).toBe(true); }
  });

  it('order: the cards are the verses when every line stands for one verse, the written lines as soon as one covers several', async () => {
    const m = await maker(), pick = (...keys: string[]) => keys.map((k) => m.list.find((e) => e.key === k)!);
    const one = m.list.filter((e) => e.verseStart === e.verseEnd).map((e) => e.key);
    const q = orderOf(m, pick(...one.slice(0, 3)))!;
    expect(q).toMatchObject({ maker: 'order', kind: 'verse_order', prompt: 'verse_order', id: `order.${one.slice(0, 3).join('-')}` });
    expect(q.items).toEqual(q.verses.map((v) => TEXT[v.start - id(0)]));
    const wide = await maker({ list: list(ITEMS.map((x) => (x[0] === one[2] ? [x[0], x[1], x[2], x[3] + 1] : x) as (typeof ITEMS)[number])) });
    const lines = one.slice(0, 3).map((k) => wide.list.find((e) => e.key === k)!);
    expect(orderOf(wide, lines)).toMatchObject({ kind: 'sequence', prompt: 'order.events', items: lines.map((e) => e.text) });
  });

  it('order: a verse kept out of ordering is no card, and too few verses give the written lines', async () => {
    const all = (await maker()).list.filter((e) => e.verseStart === e.verseEnd);
    const m = await maker({ section: { ...env().section, noOrder: [{ start: all[0]!.verseStart, end: all[0]!.verseStart }] } });
    const lines = all.slice(0, 5).map((e) => m.list.find((x) => x.key === e.key)!);
    expect(verseLines(m, lines)?.map((e) => e.key) ?? []).not.toContain(all[0]!.key);
    expect(verseLines(m, lines.slice(0, 3))).toBeNull();
    expect(orderOf(m, lines.slice(0, 3))!.items).toEqual(lines.slice(0, 3).map((e) => e.text));
  });

  it('verses put in order from the list are not asked again as "Put these verses in order", nor after a resume', async () => {
    for (const seed of seeds) {
      const m = await maker({}, { seed });
      const q = order(m, rg(1, 12));
      if (q?.kind !== 'verse_order') continue;
      const again = await maker({}, { seed, exclude: [q.id] });
      for (const x of [m, again]) {
        const v = verseOrderQ(x, rg(1, 12));
        if (v) expect(v.verses.filter((r) => q.verses.some((y) => y.start === r.start)).length * 2).toBeLessThanOrEqual(Math.min(v.verses.length, q.verses.length));
      }
    }
  });

  it('thoughts use the thoughts prompts; lines the language lacks make no list questions', async () => {
    // Lines of several verses are shown in the written words.
    const q = order(await maker({ list: list(ITEMS.slice(0, 5).map((x, i) => [x[0], x[1], 2 * i + 1, 2 * i + 2] as (typeof ITEMS)[number]), 'thoughts') }), rg(1, 12));
    expect(q!.prompt).toBe('order.thoughts');
    expect(q!.ask).toBe(ENGLISH_PROMPTS['order.thoughts']);
    const untranslated = { type: 'events' as const, items: list().items.map((x, i) => ({ ...x, text: i === 2 ? undefined : x.text })) };
    expect(order(await maker({ list: untranslated }), rg(1, 12))).toBeNull();
  });
});

describe('questions carry a prompt id and the ask from the lookup', () => {
  it('no ask in the output is built in: a lookup that lacks the prompt makes nothing', async () => {
    expect(await makeForStep({ ctx: env({ prompts: () => undefined }), step: stepOf('a'), seed: 1 })).toEqual([]);
    const loud = promptsFrom(Object.fromEntries(Object.keys(ENGLISH_PROMPTS).map((k) => [k, `T:${k}`])));
    const qs = await makeForStep({ ctx: env({ prompts: loud }), step: stepOf('a'), seed: 1 });
    expect(qs.length).toBeGreaterThan(3);
    for (const q of qs) { expect(q.prompt).toBeTruthy(); if (q.form === 'choice' || q.form === 'sequence') expect(q.ask).toBe(`T:${q.prompt}`); }
  });
});

describe('divine name in rich text', () => {
  it('KJV: the span makes a divine_name run, never a plain "Lord"', async () => {
    const spans = [{ type: 'divine_name', start: 2, end: 2 }];
    const verse = { id: id(11), text: TEXT[11]!, spans };
    const runs = richOf(verse);
    expect(plain(runs)).toBe(TEXT[11]);
    expect(runs.find((r) => r.s === 'divine_name')?.t).toBe('Lord');
    expect(runs.filter((r) => !r.s).map((r) => r.t).join('')).not.toMatch(/Lord/);
  });

  it('BSB: LORD in capitals with no span is marked too', () => {
    const runs = richOf({ id: id(12), text: TEXT[12]! });
    expect(plain(runs).toLowerCase()).toBe(TEXT[12]!.toLowerCase());
    expect(runs.find((r) => r.s === 'divine_name')?.t).toBe('Lord');
  });

  it('words of Christ and supplied words keep their style; spans from the Bible pane html map to word indices', () => {
    const spans = spansFromHtml('<span class="christ-words">Take <span class="supplied">ye</span> heed</span>, and <span class="divine-name">Lord</span>, now.');
    expect(spans).toEqual(expect.arrayContaining([{ type: 'words_of_christ', start: 0, end: 2 }, { type: 'supplied', start: 1, end: 1 }, { type: 'divine_name', start: 4, end: 4 }]));
  });

  it('blank tokens carry the style of the words around the gap', async () => {
    const port = textPort({ [id(11)]: { spans: [{ type: 'divine_name', start: 2, end: 2 }] } });
    const qs = await ask((m) => blanksQ(m, rg(11), 'bank'), { text: port });
    const q = qs[0]!;
    expect(q.tokens.some((t) => 'style' in t && t.style === 'divine_name' && t.text === 'Lord')).toBe(true);
  });
});

describe('a step', () => {
  it('the same seed makes the same questions; another seed others', async () => {
    const a = await makeForStep({ ctx: env(), step: stepOf('a'), seed: 5 });
    const b = await makeForStep({ ctx: env(), step: stepOf('a'), seed: 5 });
    const c = await makeForStep({ ctx: env(), step: stepOf('a'), seed: 6 });
    expect(a).toEqual(b);
    expect(a.map((q) => q.id)).not.toEqual(c.map((q) => q.id));
  });

  it('ids are maker + verse + entry, line or help', async () => {
    const all: PlayQuestion[] = [];
    for (const s of STEPS) all.push(...(await makeForStep({ ctx: env(), step: s as MakeStep, seed: 2 })));
    for (const q of all) {
      expect(q.id).toMatch(/^(number\.\d+\.n-\d+(th)?|order\.(e\d+-)*e\d+|blanks\.\d+\.(tap|more)\.[123]|blanks\.\d+\.(none|verse)|slips\.\d+\.[12]|topic\.[\w-]+\.\d+|furthest\.(\d+-){3}\d+|place\.\d+|who_said\.s\d+|verse_order\.(\d+-)*\d+)$/);
    }
    expect(new Set(all.map((q) => q.maker)).size).toBeGreaterThan(3);
  });

  it('fills a small know step up to 7 questions (written ones count first)', async () => {
    const qs = await makeForStep({ ctx: env(), step: stepOf('b'), seed: 1, written: 2 });
    expect(qs.length + 2).toBeGreaterThanOrEqual(6);
    expect(qs.length + 2).toBeLessThanOrEqual(7);
    expect(await makeForStep({ ctx: env(), step: stepOf('b'), seed: 1, count: 3 })).toHaveLength(3);
    expect((await makeForStep({ ctx: env(), step: stepOf('b'), seed: 1, kinds: ['blanks'] })).every((q) => q.maker === 'blanks')).toBe(true);
  });

  it('questions of earlier steps carry over through exclude: nothing repeats', async () => {
    const one = await makeForStep({ ctx: env(), step: stepOf('a'), seed: 1 });
    const two = await makeForStep({ ctx: env(), step: stepOf('a'), seed: 1, exclude: one.map((q) => q.id) });
    expect(two.map((q) => q.id).filter((i) => one.some((q) => q.id === i))).toEqual([]);
  });

  it('the same answer at most 3 times in a section (under 25 verses), once in a step', async () => {
    const exclude: string[] = [];
    const answers = new Map<string, number>();
    for (const s of STEPS) {
      const qs = await makeForStep({ ctx: env(), step: s as MakeStep, seed: 4, exclude });
      const inStep = new Set<string>();
      for (const q of qs) {
        exclude.push(q.id);
        if (q.maker !== 'name') continue;
        const key = q.id.split('.')[2]!;
        expect(inStep.has(key)).toBe(false);
        inStep.add(key);
        answers.set(key, (answers.get(key) ?? 0) + 1);
      }
    }
    for (const n of answers.values()) expect(n).toBeLessThanOrEqual(3);
  });

  it('a version without forms makes no number or who_said gaps and still fills its steps', async () => {
    const bare = ENTRIES.map((e) => ({ ...e, forms: e.forms[UUID] ? { 'other-bible': e.forms[UUID] } : {} }));
    const ctx = env({ entries: bare as never, formsFallback: false });
    for (const s of ['a', 'b', 'c', 'd', 'outline', 'check']) {
      const qs = await makeForStep({ ctx, step: stepOf(s), seed: 3 });
      expect(qs.length, s).toBeGreaterThanOrEqual(4);
    }
  });

  it('a section with no list text makes no list questions; with no catalog no name or number questions', async () => {
    const noList = await makeForStep({ ctx: env({ list: undefined }), step: stepOf('c'), seed: 1 });
    expect(noList.length).toBeGreaterThan(4);
    expect(noList.every((q) => !['order'].includes(q.maker!))).toBe(true);
    const noCatalog = await makeForStep({ ctx: env({ catalog: undefined }), step: stepOf('c'), seed: 1 });
    expect(noCatalog.every((q) => !['number', 'who_said'].includes(q.maker!))).toBe(true);
  });

  it('verses steps use the key verses: first letters, then slips; the older memory recipe (more, slips, none)', async () => {
    const help = await makeForStep({ ctx: env(), step: stepOf('verses'), seed: 1 });
    expect(help.length).toBeGreaterThan(2);
    expect(help[0]!.maker).toBe('blanks');
    const memory = await makeForStep({ ctx: env(), step: { ...stepOf('verses'), recipe: 'memory' }, seed: 1 });
    const helps = memory.filter((q) => q.form === 'blanks').map((q) => (q as { help: string }).help);
    expect(helps).toEqual(expect.arrayContaining(['more']));
    expect(helps.indexOf('more')).toBeLessThan(helps.indexOf('none') === -1 ? 99 : helps.indexOf('none'));
  });

  it('harder questions ask five cards and typed numbers', async () => {
    const hard = [...(await makeForStep({ ctx: env(), step: stepOf('a'), seed: 1, harder: true })), ...(await makeForStep({ ctx: env(), step: { ...stepOf('a'), stage: 'understand', recipe: 'order', ranges: [] }, seed: 1, harder: true }))];
    expect(hard.length).toBeGreaterThan(8);
    expect(hard.some((q) => q.maker === 'order' && (q as SequencePlay).items.length === 5)).toBe(true);
    for (const q of hard) {
      if (q.maker === 'number') expect((q as ChoicePlay).mode).toBe('typed');
      if (q.maker === 'order') expect((q as SequencePlay).items.length).toBeGreaterThanOrEqual(3);
      if (q.form === 'choice' || q.form === 'blanks') expect(q.harder).toBe(true);
    }
  });
});

describe('reviews and replays', () => {
  it('a section review splits verses, lines and entries in three by a hash of their id: no repeats between the three', async () => {
    const seen: string[][] = [[], [], []];
    for (const part of [0, 1, 2] as const) {
      const qs = await makeSectionReview({ ctx: env(), seed: 7, part, seconds: 600 });
      expect(qs.length, `part ${part}`).toBeGreaterThan(4);
      for (const q of qs) {
        const [m, a, b] = q.id.split('.');
        if (['blanks', 'slips', 'number', 'place'].includes(m!)) expect(hash3(a!), q.id).toBe(part);
        void b;
        if (m === 'order') for (const k of a!.split('-')) expect(hash3(k), q.id).toBe(part);
        if (m !== 'furthest') seen[part]!.push(q.id);
      }
    }
    expect(seen[0]!.filter((i) => seen[1]!.includes(i) || seen[2]!.includes(i))).toEqual([]);
    expect(seen[1]!.filter((i) => seen[2]!.includes(i))).toEqual([]);
  });

  it('a section review is harder: blanks with the more help or none', async () => {
    const qs = await makeSectionReview({ ctx: env(), seed: 7, part: 0, seconds: 600 });
    for (const q of qs) { expect(q.harder).toBe(true); if (q.form === 'blanks') expect(['more', 'none']).toContain(q.help); }
  });

  it('a replay is a new seed and asks other things', async () => {
    expect(replaySeed(9, 1)).not.toBe(replaySeed(9, 2));
    const a = await makeForStep({ ctx: env(), step: stepOf('a'), seed: replaySeed(9, 1) });
    const b = await makeForStep({ ctx: env(), step: stepOf('a'), seed: replaySeed(9, 2) });
    expect(a.map((q) => q.id)).not.toEqual(b.map((q) => q.id));
  });

  it('badge reviews: sections (tap), mixed (more), book (more or none, lines of different sections)', async () => {
    // Five sections of the badge, each with its own two lines, so lines of different sections do not share verses.
    const sections = ['one', 'two', 'three', 'four', 'five'].map((key, k) => env({ section: { ...env().section, key }, items: ITEMS.slice(k * 2, k * 2 + 2) }));
    const s = await makeBadgeReview({ stage: 'sections', sections, seed: 1, seconds: 900 });
    expect(s.some((q) => q.form === 'blanks' && q.help === 'tap')).toBe(true);
    const mixed = await makeBadgeReview({ stage: 'mixed', sections, seed: 1, seconds: 900 });
    expect(mixed.filter((q) => q.form === 'blanks').every((q) => q.form === 'blanks' && q.help === 'more')).toBe(true);
    expect(new Set(mixed.map((q) => q.maker)).size).toBeGreaterThan(3);
    const book = await makeBadgeReview({ stage: 'book', sections, seed: 1, seconds: 900 });
    expect(book.filter((q) => q.form === 'blanks').every((q) => ['more', 'none'].includes(q.help))).toBe(true);
    for (const q of book.filter((x) => x.maker === 'number')) expect((q as ChoicePlay).mode).toBe('typed');
    const lines = book.filter((q) => q.id.startsWith('order.'));
    expect(lines.length).toBeGreaterThan(0);
    for (const q of lines.filter((x) => x.id.startsWith('order.'))) {
      const keys = q.id.slice(6).split('-');
      expect(new Set(keys.map((k) => k.split(':')[0])).size).toBe(keys.length); // never two lines of one section
    }
  });
});

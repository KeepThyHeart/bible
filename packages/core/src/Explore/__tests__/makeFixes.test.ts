/** Round-3 fixes of the made questions (task 0288): each case is a small invented text that failed before the fix. */
import { describe, expect, it } from 'vitest';
import type { ChoicePlay, PlayQuestion } from '../play';
import type { CatalogEntry, ExploreQuote } from '../content';
import { ENGLISH_PROMPTS } from '../make/prompts';
import { name } from '../make/gap';
import { followsDirectly, leadKey, next, openingOpt } from '../make/next';
import { freeOrder, pieces } from '../make/pieces';
import { placeQ, whoSaidQ } from '../make/choice';
import { blanksQ, related } from '../make/blanks';
import { focusAt, tells } from '../make/list';
import { plain, richOf, VerseStore } from '../make/rich';
import { hasGluedWords, vocabulary } from '../make/glue';
import { ENTRIES, ITEMS, UUID, env, id, maker, textPort } from './makeFixture';
import { Maker } from '../make/maker';
import { oddQ } from '../make/order';

const rg = (a: number, z = a) => [{ start: id(a), end: id(z) }];
const seeds = Array.from({ length: 24 }, (_, i) => i + 1);
const choices = (q: PlayQuestion) => (q as ChoicePlay).choices;
const right = (q: PlayQuestion) => choices(q)[(q as ChoicePlay).correct]!;
const wrongs = (q: PlayQuestion) => choices(q).filter((_, i) => i !== (q as ChoicePlay).correct);
async function ask<T>(f: (m: Maker) => T | null, o: Parameters<typeof maker>[0] = {}, mo: Parameters<typeof maker>[1] = {}): Promise<T[]> {
  const out: T[] = [];
  for (const seed of seeds) { const q = f(await maker(o, { ...mo, seed })); if (q) out.push(q); }
  return out;
}
const only = (n: number, text: string, spans?: Array<{ type: string; start: number; end: number }>) => ({ [id(n)]: { text, ...(spans ? { spans } : {}) } });

describe('next: only the real next verse', () => {
  it('followsDirectly: v+1, or verse 1 after the last verse of a chapter', () => {
    expect(followsDirectly(1001030, 1001031)).toBe(true);
    expect(followsDirectly(1001031, 1002001)).toBe(true);
    expect(followsDirectly(1012009, 1015001)).toBe(false);
    expect(followsDirectly(1001030, 1002001)).toBe(false);
  });

  it('no question where the passage skips verses before the next chapter', async () => {
    const verse = (c: number, n: number) => ({ id: 1000000 + c * 1000 + n, book: 1, chapter: c, verse: n, text: `${['Verse', 'Gifts', 'Stones', 'Winter', 'Copper', 'Lanterns', 'Harvest'][(c * 3 + n) % 7]} ${c} ${n} ${['tells how shepherds crossed the quiet hills', 'speaks of copper lanterns burning above sleeping towns', 'recounts a winter caravan carrying amber toward distant harbors', 'describes bakers kneading barley before sunrise', 'names seven weavers mending crimson banners', 'records farmers counting olives beside granite walls'][(c + n) % 6]}` });
    const text = { async getChapter(_t: string, _b: number, c: number) { return c === 1 ? [29, 30, 31].map((n) => verse(1, n)) : c === 2 ? [1, 2, 3, 4, 5, 6].map((n) => verse(2, n)) : []; } };
    const skip = [{ start: 1001029, end: 1001030 }, { start: 1002001, end: 1002006 }];
    const build = async (ranges: typeof skip, seed: number) => { const e = { ...env({ text }), section: { ...env().section, ranges } }; const s = new VerseStore(text, 'TEST'); await s.ensure(ranges); return new Maker(e, s, { seed }); };
    for (const seed of seeds) { const q = next(await build(skip, seed), skip); if (q) expect(q.id).not.toBe('next.1001030'); }
    const whole = [{ start: 1001029, end: 1001031 }, { start: 1002001, end: 1002006 }];
    const qs: PlayQuestion[] = [];
    for (const seed of seeds) { const q = next(await build(whole, seed), whole); if (q) qs.push(q); }
    expect(qs.some((q) => q.id === 'next.1001031' && right(q).includes(' 2 1 '))).toBe(true);
  });
});

describe('next: openings', () => {
  it('leadKey skips And/But/Then/So/For and keeps three words', () => {
    expect(leadKey('And a time to weep, and a time')).toBe(leadKey('But a time to laugh and more'));
    expect(leadKey('For the Lord said')).not.toBe(leadKey('For the king said'));
  });
  it('an opening goes past a speaker tag', async () => {
    const m = await maker({ text: textPort(only(1, 'And he said unto them, Go ye into all the world and preach the gospel to every creature.')) });
    expect(openingOpt(m, m.byId.get(id(1))!).text).toMatch(/Go ye/);
  });
  it('never offers the verse before the shown one while others exist', async () => {
    const qs = await ask((m) => next(m, rg(3)));
    expect(qs.length).toBeGreaterThan(5);
    for (const q of qs) for (const w of wrongs(q)) expect(w).not.toMatch(/^Then Belim/);
  });
  it('drops a wrong opening that repeats the shown verse start', async () => {
    const t = { ...only(3, 'A time to weep and mourn for the days that were lost in the long night.'), ...only(8, 'A time to laugh and dance for the days that are given in the bright morning.'), ...only(9, 'A time to plant and sow the fields beside the old river bank today.') };
    for (const q of await ask((m) => next(m, rg(3)), { text: textPort(t) })) for (const w of wrongs(q)) expect(w).not.toMatch(/^A time to/);
  });
});

describe('blanks', () => {
  const answers = async (text: string, o: Parameters<typeof maker>[0] = {}) => {
    const out: string[][] = [];
    for (const q of await ask((m) => blanksQ(m, rg(1), 'bank'), { text: textPort(only(1, text)), ...o })) out.push(q.blanks);
    return out;
  };
  it('never gaps a divine name or a word beside it', async () => {
    const t = 'Thus saith the Lord God of hosts to the Lord of Israel, the LORD hath spoken against the fortress.';
    const spans = [{ type: 'divine_name', start: 3, end: 3 }, { type: 'divine_name', start: 8, end: 8 }];
    const qs = await ask((m) => blanksQ(m, rg(1), 'bank'), { text: textPort(only(1, t, spans)) });
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) for (const b of q.blanks) expect(b).not.toMatch(/^(Lord|LORD|God)$/);
  });
  it('never gaps a word whose form stands elsewhere in the verse', async () => {
    const qs = await answers('The ark was big and the ark was good and the ark held every beast of the field and the seed.');
    expect(qs.length).toBeGreaterThan(0);
    for (const b of qs.flat()) expect(b).not.toBe('ark');
  });
  it('one gap per refrain: "a time to ..." makes no question with two gaps', async () => {
    expect(await answers('A time to weep and a time to laugh, a time to mourn and a time to dance.')).toEqual([]);
  });
  it('related words: stems and synonym groups', () => {
    expect(related('vanity', 'vanities')).toBe(true);
    expect(related('descendants', 'offspring')).toBe(true);
    expect(related('poor', 'needy')).toBe(true);
    expect(related('tree', 'river')).toBe(false);
  });
  it('a synonym of an answer is never a bank extra', async () => {
    const t = { ...only(1, 'The descendants of the shepherd walked beyond the quiet valley to the harbor town.'), ...only(2, 'His offspring and the offspring of his house gathered stones.') };
    for (const q of await ask((m) => blanksQ(m, rg(1), 'bank'), { text: textPort(t) })) {
      if (q.blanks.includes('descendants')) expect(q.bank).not.toContain('offspring');
    }
  });
  it('gap words carry no quote mark', async () => {
    const qs = await ask((m) => blanksQ(m, rg(1), 'bank'), { text: textPort(only(1, 'He said, \u2018my flesh\u2019 and the shepherd answered quietly beside the harbor wall tonight.')) });
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) for (const w of [...q.blanks, ...(q.bank ?? [])]) expect(w).toMatch(/^[\p{L}\p{N}]+$/u);
  });
  it('a capital that begins a sentence is never a gap', async () => {
    const qs = await ask((m) => blanksQ(m, rg(9), 'bank'));
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) expect(q.blanks).not.toContain('Elan');
  });
  it('a verse with words run together at a supplied span is skipped', async () => {
    const spans = [{ type: 'supplied', start: 0, end: 0 }];
    const text = 'Agoodname is better than precious oil, and the day of death than the day of birth.';
    const m = await maker({ text: textPort(only(1, text, spans)) });
    expect(m.glued.has(id(1))).toBe(true);
    expect(m.pickable(id(1))).toBe(false);
    expect(await ask((x) => blanksQ(x, rg(1), 'bank'), { text: textPort(only(1, text, spans)) })).toEqual([]);
    const known = vocabulary([]);
    expect(hasGluedWords({ id: 1, text: 'For he is ishe that toucheth', spans: [{ type: 'supplied', start: 3, end: 3 }] }, known)).toBe(true);
    expect(hasGluedWords({ id: 1, text: 'For he is that toucheth', spans: [{ type: 'supplied', start: 2, end: 2 }] }, known)).toBe(false);
  });
});

describe('pieces', () => {
  it('free order and orphan quotes are rejected', () => {
    expect(freeOrder(['He ate', 'a time to weep', 'a time to laugh', 'and left'])).toBe(true);
    expect(freeOrder(['Abel kept sheep', 'Cain tilled soil', 'Abel gave milk', 'Cain gave grain'])).toBe(true);
    expect(freeOrder(['He said \u201cCome', 'and see', 'the place where he lay'])).toBe(true);
    expect(freeOrder(['In the beginning', 'God made the heaven', 'and the earth'])).toBe(false);
  });
  it('a verse of refrain pieces gives no question', async () => {
    const t = only(4, 'In the morning, a time to weep, a time to laugh, then evening came softly.');
    expect(await ask((m) => pieces(m, rg(4)), { text: textPort(t) })).toEqual([]);
  });
});

describe('place', () => {
  it('a title that alone shares a word with the verse leaves the verse out', async () => {
    const titles = { a: 'The first lights', b: 'The warning', c: 'The ark rests', d: 'The end' };
    expect(await ask((m) => placeQ(m, rg(6, 7)), { stepTitles: titles })).toEqual([]);
    expect((await ask((m) => placeQ(m, rg(6, 7)))).length).toBeGreaterThan(0);
  });
});

describe('who_said', () => {
  it('the book author is never offered for the LORD\u2019s own words', async () => {
    const entries: CatalogEntry[] = [...ENTRIES, { key: 'test', type: 'person', group: 'men', forms: { [UUID]: ['Tester'] }, verses: [id(3)], name: 'Tester' }];
    const quotes: ExploreQuote[] = [{ key: 's1', section: 'one', verseId: id(5), speaker: 'god', texts: { [UUID]: 'Make ready the ark, for the flood shall come upon all the land' } }];
    const qs = await ask((m) => whoSaidQ(m, rg(1, 12)), { entries, quotes });
    expect(qs.length).toBeGreaterThan(5);
    for (const q of qs) expect(wrongs(q)).not.toContain('Tester');
  });
});

describe('name', () => {
  it('every choice is capitalized when the gap begins a sentence', async () => {
    const qs = await ask((m) => name(m, rg(3), ['thing']), { text: textPort(only(3, 'Rain shall fall upon the earth for forty days and forty nights without ceasing.')) });
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) for (const c of choices(q)) expect(c).toMatch(/^\p{Lu}/u);
  });
  it('a rival that holds the answer is dropped', async () => {
    const mk = (key: string, form: string, v: number[]): CatalogEntry => ({ key, type: 'thing', group: 'fruits', forms: { [UUID]: [form] }, verses: v.map(id) });
    const entries = [...ENTRIES, mk('fruit', 'fruit', [1]), mk('summerfruit', 'summer fruit', []), mk('vine', 'vine', []), mk('fig', 'fig', []), mk('olive', 'olive', []), mk('grape', 'grape', [])];
    const qs = (await ask((m) => name(m, rg(1), ['thing']), { entries, text: textPort(only(1, 'The farmers gathered the fruit from the hill before the first frost came upon the valley.')) })).filter((q) => right(q) === 'fruit');
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) expect(wrongs(q)).not.toContain('summer fruit');
  });
});

describe('tells, rich and prompts', () => {
  it('the excerpt is centered on the words the line is about', async () => {
    const filler = Array.from({ length: 70 }, (_, i) => `word${i}`).join(' ');
    const text = `${filler} until the covering was removed from the ark at last.`;
    const items: typeof ITEMS = [['e01', 'The covering is removed', 1, 1], ...ITEMS.slice(1)];
    const qs = (await ask((m) => tells(m, rg(1, 12)), { items, text: textPort(only(1, text)) })).filter((q) => q.id === 'tells.e01');
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) expect((q as ChoicePlay).passage!.map((r) => r.t).join('')).toContain('covering');
    const m = await maker({ text: textPort(only(1, text)), items });
    expect(focusAt(m, text, 'The covering is removed')).toBe(text.indexOf('covering'));
  });
  it('the divine name run holds no punctuation', () => {
    const runs = richOf({ id: 1, text: 'And the Lord; said that LORD, hear', spans: [{ type: 'divine_name', start: 2, end: 2 }] });
    expect(plain(runs)).toBe('And the Lord; said that Lord, hear');
    for (const r of runs.filter((x) => x.s === 'divine_name')) expect(r.t).toMatch(/^[A-Za-z]+$/);
  });
  it('first/last prompts do not claim the passage first or last line', () => {
    expect(ENGLISH_PROMPTS['first.thoughts']).toBe('Which of these comes first?');
    expect(ENGLISH_PROMPTS['last.thoughts']).toBe('Which of these comes last?');
  });
});

describe('who_said: kin and capitals', () => {
  const quotes: ExploreQuote[] = [{ key: 's1', section: 'one', verseId: id(5), speaker: 'corad', texts: {}, whole: true }];
  const mod = (key: string, extra: Partial<CatalogEntry>) => ENTRIES.map((x) => (x.key === key ? { ...x, ...extra } : x));
  it('never offers kin of the right speaker, in either direction', async () => {
    for (const entries of [mod('corad', { kin: ['belim'] }), mod('belim', { kin: ['corad'] })]) {
      const qs = await ask((m) => whoSaidQ(m, rg(1, 12)), { entries, quotes });
      expect(qs.length).toBeGreaterThan(5);
      for (const q of qs) expect(wrongs(q)).not.toContain('Belim');
    }
  });
  it('never offers a name the right speaker also bears (same, either direction)', async () => {
    const entries = mod('dorik', { same: 'corad' });
    const qs = await ask((m) => whoSaidQ(m, rg(1, 12)), { entries, quotes: [{ ...quotes[0]!, speaker: 'dorik' }] });
    expect(qs.length).toBeGreaterThan(5);
    for (const q of qs) expect(wrongs(q)).not.toContain('Corad');
    const back = await ask((m) => whoSaidQ(m, rg(1, 12)), { entries: mod('belim', { same: 'arkon' }), quotes: [{ ...quotes[0]!, speaker: 'arkon' }] });
    for (const q of back) expect(wrongs(q)).not.toContain('Belim');
  });
  it('every choice starts with a capital', async () => {
    const entries = mod('belim', { name: 'the woman', forms: { [UUID]: ['woman'] } });
    const qs = await ask((m) => whoSaidQ(m, rg(1, 12)), { entries, quotes });
    expect(qs.some((q) => choices(q).includes('The woman'))).toBe(true);
    for (const q of qs) for (const c of choices(q)) expect(c).toMatch(/^\p{Lu}/u);
  });
});

describe('odd: far from the section, no shared theme', () => {
  const far = (chapter: number, text: (v: number) => string) => ({
    async getChapter(t: string, b: number, c: number) {
      if (c === chapter) return [1, 2, 3].map((v) => ({ id: 1000000 + c * 1000 + v, book: 1, chapter: c, verse: v, text: text(v) }));
      return textPort().getChapter(t, b, c);
    },
  });
  const run = async (chapter: number, text: (v: number) => string, seed: number) => {
    const e = env();
    const section = { ...e.section, ranges: rg(1, 12) };
    const badge = { def: { sections: [section, { key: 'far', required: false, sortOrder: 2, ranges: [{ start: 1000000 + chapter * 1000 + 1, end: 1000000 + chapter * 1000 + 3 }] }] } } as never;
    const port = far(chapter, text);
    const store = new VerseStore(port, 'TEST');
    await store.ensure([...rg(1, 12), { start: 1000000 + chapter * 1000 + 1, end: 1000000 + chapter * 1000 + 3 }]);
    return oddQ(new Maker({ ...e, section, badge, text: port }, store, { seed }), rg(1, 12));
  };
  const herd = (v: number) => `Far away the herdsmen of the hills gathered stones for a wall number ${v} beside the valley road`;
  it('a verse of the neighbouring chapter is not the odd one', async () => {
    for (const seed of seeds) expect(await run(2, herd, seed)).toBeNull();
    expect(await run(5, herd, 3)).not.toBeNull();
  });
  it('a verse sharing a content word with the three is not the odd one', async () => {
    const ark = (v: number) => `Far away the herdsmen of the hills carried an ark of stones beside the valley road number ${v}`;
    for (const seed of seeds) expect(await run(5, ark, seed)).toBeNull();
  });
});

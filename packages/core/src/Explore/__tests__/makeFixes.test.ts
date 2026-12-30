/** Round-3 fixes of the made questions (task 0288): each case is a small invented text that failed before the fix. */
import { describe, expect, it } from 'vitest';
import type { ChoicePlay, PlayQuestion } from '../play';
import type { CatalogEntry, ExploreQuote } from '../content';
import { placeQ, whoSaidQ } from '../make/choice';
import { blanksQ, related } from '../make/blanks';
import { hasGluedWords, vocabulary } from '../make/glue';
import { ENTRIES, UUID, id, maker, textPort } from './makeFixture';
import { Maker } from '../make/maker';

const rg = (a: number, z = a) => [{ start: id(a), end: id(z) }];
const seeds = Array.from({ length: 24 }, (_, i) => i + 1);
const choices = (q: PlayQuestion) => (q as ChoicePlay).choices;
const wrongs = (q: PlayQuestion) => choices(q).filter((_, i) => i !== (q as ChoicePlay).correct);
async function ask<T>(f: (m: Maker) => T | null, o: Parameters<typeof maker>[0] = {}, mo: Parameters<typeof maker>[1] = {}): Promise<T[]> {
  const out: T[] = [];
  for (const seed of seeds) { const q = f(await maker(o, { ...mo, seed })); if (q) out.push(q); }
  return out;
}
const only = (n: number, text: string, spans?: Array<{ type: string; start: number; end: number }>) => ({ [id(n)]: { text, ...(spans ? { spans } : {}) } });

describe('blanks', () => {
  const answers = async (text: string, o: Parameters<typeof maker>[0] = {}) => {
    const out: string[][] = [];
    for (const q of await ask((m) => blanksQ(m, rg(1), 'tap'), { text: textPort(only(1, text)), ...o })) out.push(q.blanks);
    return out;
  };
  it('never gaps a divine name or a word beside it', async () => {
    const t = 'Thus saith the Lord God of hosts to the Lord of Israel, the LORD hath spoken against the fortress.';
    const spans = [{ type: 'divine_name', start: 3, end: 3 }, { type: 'divine_name', start: 8, end: 8 }];
    const qs = await ask((m) => blanksQ(m, rg(1), 'tap'), { text: textPort(only(1, t, spans)) });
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
  it('gap words carry no quote mark', async () => {
    const qs = await ask((m) => blanksQ(m, rg(1), 'tap'), { text: textPort(only(1, 'He said, \u2018my flesh\u2019 and the shepherd answered quietly beside the harbor wall tonight.')) });
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) for (const w of [...q.blanks, ...(q.bank ?? [])]) expect(w).toMatch(/^[\p{L}\p{N}]+$/u);
  });
  it('a capital that begins a sentence is never a gap', async () => {
    const qs = await ask((m) => blanksQ(m, rg(9), 'tap'));
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) expect(q.blanks).not.toContain('Elan');
  });
  it('a verse with words run together at a supplied span is skipped', async () => {
    const spans = [{ type: 'supplied', start: 0, end: 0 }];
    const text = 'Agoodname is better than precious oil, and the day of death than the day of birth.';
    const m = await maker({ text: textPort(only(1, text, spans)) });
    expect(m.glued.has(id(1))).toBe(true);
    expect(m.pickable(id(1))).toBe(false);
    expect(await ask((x) => blanksQ(x, rg(1), 'tap'), { text: textPort(only(1, text, spans)) })).toEqual([]);
    const known = vocabulary([]);
    expect(hasGluedWords({ id: 1, text: 'For he is ishe that toucheth', spans: [{ type: 'supplied', start: 3, end: 3 }] }, known)).toBe(true);
    expect(hasGluedWords({ id: 1, text: 'For he is that toucheth', spans: [{ type: 'supplied', start: 2, end: 2 }] }, known)).toBe(false);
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

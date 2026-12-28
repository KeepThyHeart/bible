/** Round-4 maker fixes (task 0288): glued words, blanks pairs, bank extras, place giveaways. Small invented texts. */
import { describe, expect, it } from 'vitest';
import type { ExploreTextPort } from '../generators';
import type { ChoicePlay } from '../play';
import { blanksQ, overlaps, related } from '../make/blanks';
import { placeQ } from '../make/choice';
import { Maker } from '../make/maker';
import { pieces } from '../make/pieces';
import { VerseStore } from '../make/rich';
import { env, id, maker, textPort } from './makeFixture';

const rg = (a: number, z = a) => [{ start: id(a), end: id(z) }];
const seeds = Array.from({ length: 24 }, (_, i) => i + 1);
async function ask<T>(f: (m: Maker) => T | null, o: Parameters<typeof maker>[0] = {}): Promise<T[]> {
  const out: T[] = [];
  for (const seed of seeds) { const q = f(await maker(o, { seed })); if (q) out.push(q); }
  return out;
}
const only = (n: number, text: string, spans?: Array<{ type: string; start: number; end: number }>) => ({ [id(n)]: { text, ...(spans ? { spans } : {}) } });
/** A chapter of just these verses (numbers from 1). */
const port = (...texts: string[]): ExploreTextPort => ({
  async getChapter(_t, book, chapter) {
    return book === 1 && chapter === 1 ? texts.map((text, i) => ({ id: id(i + 1), book, chapter, verse: i + 1, text })) : [];
  },
});

describe('M1 glued words', () => {
  const glued = 'Shall one lanternkeeper walk beside the quiet harbor wall tonight, said the weary shepherd.';
  const spans = [{ type: 'supplied', start: 2, end: 2 }];

  it('the vocabulary is the whole store, not the section: parts that stand in another section count', async () => {
    const e = env({ text: textPort(only(1, glued, spans)) });
    const store = new VerseStore(e.text, e.translation);
    await store.ensure(e.section.ranges);
    expect(new Maker(e, store, { seed: 1 }).glued.has(id(1))).toBe(false);
    store.add([{ id: 2001001, text: 'The lantern was lit and the keeper slept beside it.' }]);
    expect(new Maker(e, store, { seed: 1 }).glued.has(id(1))).toBe(true);
  });

  it('blanks and pieces skip a glued verse even when it is handed over directly (key verses)', async () => {
    const e = env({ text: textPort(only(1, glued, spans)) });
    const store = new VerseStore(e.text, e.translation);
    await store.ensure(e.section.ranges);
    store.add([{ id: 2001001, text: 'The lantern was lit and the keeper slept beside it.' }]);
    const m = new Maker(e, store, { seed: 1 });
    const v = store.get(id(1))!;
    expect(blanksQ(m, null, 'letters', [v])).toBeNull();
    expect(pieces(m, null, [v])).toBeNull();
  });
});

describe('M2 blanks pairs', () => {
  it('synonym groups: earth/ground, commandments/statutes, peoples/nations, blessed/sanctified, created/made, judgment/righteousness', () => {
    for (const [a, b] of [['earth', 'ground'], ['commandments', 'statutes'], ['peoples', 'nations'], ['blessed', 'sanctified'], ['created', 'made'], ['judgment', 'righteousness'], ['east', 'south'], ['anger', 'wrath']]) expect(related(a!, b!)).toBe(true);
    expect(related('tree', 'river')).toBe(false);
  });

  it('at most one gap among words joined by and within about six words', async () => {
    const text = 'The weaver gathered copper from the hills and mended lanterns beneath the crooked bridge.';
    const qs = await ask((m) => blanksQ(m, rg(1), 'bank'), { text: textPort(only(1, text)) });
    expect(qs.length).toBeGreaterThan(0);
    const ws = text.replace(/[.,]/g, '').split(' ');
    const at = (w: string) => ws.indexOf(w);
    const and = at('and');
    for (const q of qs) {
      const left = q.blanks.map(at).filter((i) => i < and), rightSide = q.blanks.map(at).filter((i) => i > and);
      for (const a of left) for (const b of rightSide) expect(b - a).toBeGreaterThan(7);
    }
  });

  it('a verse with no way to gap fairly gives no question (another verse is taken)', async () => {
    const qs = await ask((m) => blanksQ(m, rg(1), 'bank'), { text: textPort(only(1, 'God blessed the seventh day, and sanctified it.')) });
    for (const q of qs) expect(q.blanks.includes('blessed') && q.blanks.includes('sanctified')).toBe(false);
  });
});

describe('M3 bank extras', () => {
  it('overlaps: a word that holds the answer or is held by it', () => {
    expect(overlaps('water', 'floodwaters')).toBe(true);
    expect(overlaps('homeland', 'land')).toBe(true);
    expect(overlaps('Gentiles', 'nations')).toBe(true);
    expect(overlaps('tree', 'river')).toBe(false);
  });

  it('never offers floodwaters beside the answer water', async () => {
    const t = port('The water jar stood beside the quiet harbor wall tonight.', 'Then the floodwaters and then the floodwaters.');
    let withWater = 0, withFlood = 0;
    for (const seed of seeds) {
      const q = blanksQ(await maker({ text: t }, { seed }), rg(1), 'bank');
      if (!q) continue;
      if (q.blanks.includes('water')) { withWater++; expect(q.bank).not.toContain('floodwaters'); } else if (q.bank?.includes('floodwaters')) withFlood++;
    }
    expect(withWater).toBeGreaterThan(0);
    expect(withFlood).toBeGreaterThan(0);
  });

  it('never offers a word the passage uses in the same place ("O Lord Jehovah, cease, I beseech thee")', async () => {
    const t = port('O Lord Jehovah, forgive, I beseech thee: how shall Jacob stand? for he is small.', 'O Lord Jehovah, cease, I beseech thee: this shall not be.');
    let forgive = 0, cease = 0;
    for (const seed of seeds) {
      const q = blanksQ(await maker({ text: t }, { seed }), rg(1), 'bank');
      if (!q) continue;
      if (q.blanks.includes('forgive')) { forgive++; expect(q.bank).not.toContain('cease'); } else if (q.bank?.includes('cease')) cease++;
    }
    expect(forgive).toBeGreaterThan(0);
    expect(cease).toBeGreaterThan(0);
  });
});

describe('M4 place', () => {
  it('a right title that shares a word stem with the verse alone leaves the verse out', async () => {
    const text = { ...only(6, 'And the vessel rested upon the high mountain in the seventh month of the long year.'), ...only(7, 'Then Dorik opened a window above the vessel and sent forth a raven and a dove from it.') };
    const titles = { a: 'The ark is built', b: 'The warning', c: 'Resting on the mountains', d: 'The end' };
    const one = async (t: Record<string, string>) => (await ask((m) => placeQ(m, rg(6)), { text: textPort(text), stepTitles: t })).length;
    expect(await one(titles)).toBe(0);
    expect(await one({ ...titles, c: 'Quiet shelter' })).toBeGreaterThan(0);
  });
});

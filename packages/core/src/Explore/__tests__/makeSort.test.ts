/** Sorting questions: cards under the parts of the outline, verses under their parts, and classifications written by hand. */
import { describe, expect, it } from 'vitest';
import { sortsOf } from '../content';
import type { SectionSort, WrittenQuestion } from '../content';
import { madeIdOk } from '../madeRun';
import { sortByHand, sortLines, sortOf, sortQ, sortVerses } from '../make/sort';
import { maker as fixtureMaker, outlineList } from './makeFixture';

const WORDS = ['anchor', 'basket', 'candle', 'dagger', 'engine', 'feather', 'garden', 'helmet', 'island', 'jacket', 'kettle', 'ladder'];
const HAND: SectionSort = {
  key: 'c01', step: 'outline', ask: 'On which day?', bins: [{ key: 'b1', title: 'Day 1' }, { key: 'b2', title: 'Day 2' }, { key: 'b3', title: 'Day 3' }],
  items: Array.from({ length: 12 }, (_, i) => ({ key: String(i + 1), in: `b${(i % 3) + 1}`, text: `The ${WORDS[i]}`, verses: [{ start: 1001001 + i, end: 1001001 + i }] })),
};
const maker = (seed = 1, exclude: string[] = []) => fixtureMaker({ list: outlineList(), sorts: [HAND] }, { seed, exclude });
const sound = (q: ReturnType<typeof sortLines>) => {
  expect(q).not.toBeNull();
  expect(q!.items.length).toBeGreaterThanOrEqual(4);
  expect(q!.of).toHaveLength(q!.items.length);
  expect(new Set(q!.of).size, 'every part shown has a card').toBe(q!.bins.length);
};

describe('sort', () => {
  it('puts every line under its own part, in parts of the outline', async () => {
    for (let seed = 1; seed < 30; seed++) {
      const m = (await maker(seed)), q = sortLines(m);
      sound(q);
      q!.items.forEach((t, i) => {
        const line = m.list.find((e) => e.text === t)!;
        expect(m.env.list!.groups!.find((g) => g.key === line.group)!.title).toBe(q!.bins[q!.of[i]!]);
        expect(line.unordered).toBe(false);
      });
    }
  });

  it('sorts verses without one between two parts or kept out of places; the reference is there for the answer', async () => {
    for (let seed = 1; seed < 30; seed++) {
      const m = (await maker(seed)), q = sortVerses(m);
      sound(q);
      const ids = q!.id.split('.')[2]!.split('-').map(Number);
      for (const id of ids) {
        const part = m.env.list!.groups!.filter((g) => { const own = m.list.filter((e) => e.group === g.key); return id >= own[0]!.verseStart && id <= own[own.length - 1]!.verseEnd; });
        expect(part).toHaveLength(1);
      }
      expect(q!.itemRefs).toHaveLength(ids.length);
    }
  });

  it('one classification gives several questions, each with mostly other cards, then no more', async () => {
    const m = (await maker(3)), sets: string[][] = [];
    for (let k = 0; k < 8; k++) {
      const q = sortByHand(m, 'c01');
      if (!q) break;
      sound(q);
      const set = q.id.split('.')[2]!.split('-');
      for (const s of sets) expect(set.filter((x) => s.includes(x)).length * 2).toBeLessThanOrEqual(set.length);
      sets.push(set);
    }
    expect(sets.length).toBeGreaterThanOrEqual(2);
  });

  it('remembers what earlier steps asked, and its id alone gives the same question back', async () => {
    const a = sortByHand(await maker(5), 'c01')!;
    const again = sortByHand((await maker(6, [a.id])), 'c01')!;
    const cards = (id: string) => id.split('.')[2]!.split('-');
    expect(cards(again.id).filter((x) => cards(a.id).includes(x)).length * 2).toBeLessThanOrEqual(cards(again.id).length);
    const back = sortOf((await maker(99)), 'c01', cards(a.id))!;
    expect(back.id).toBe(a.id);
    expect([...back.items].sort()).toEqual([...a.items].sort());
    expect(sortOf((await maker(99)), 'c01', ['1', '77'])).toBeNull();
  });

  it('a review gets a question from one of the sources', async () => { expect(sortQ((await maker(8)), [])).toMatchObject({ maker: 'sort' }); });
});

describe('a classification in the module', () => {
  const row: WrittenQuestion = {
    key: 'c01', step: 'outline', kind: 'sort', tier: 1, sortOrder: 1, spare: false,
    data: { verses: [], sort: { bins: ['b1', 'b2'], items: [{ key: '1', in: 'b1', verses: [{ start: 1001001, end: 1001001 }] }, { key: '2', in: 'b2', verses: [{ start: 1001002, end: 1001002 }] }] } },
    body: { ask: 'Who?', bins: { b1: 'One', b2: 'Two' }, cards: { 1: 'first card' }, why: '' },
  };
  it('is read with its words; a card without words is its verse; without the words of a part it is left out', () => {
    expect(sortsOf({ questions: [row] })[0]!.items).toEqual([{ key: '1', in: 'b1', text: 'first card', verses: [{ start: 1001001, end: 1001001 }] }, { key: '2', in: 'b2', verses: [{ start: 1001002, end: 1001002 }] }]);
    expect(sortsOf({ questions: [{ ...row, body: { ...row.body!, bins: { b1: 'One' } } }] })).toEqual([]);
  });
  it('stored ids are kept while their cards exist', () => {
    const ok = madeIdOk({ badge: 'b', section: 's', revision: 1, steps: [], questions: [row], quotes: [] });
    expect(ok('sort.c01.1-2')).toBe(true);
    expect(ok('sort.c01.1-9')).toBe(false);
    expect(ok('sort.c02.1-2')).toBe(false);
  });
});

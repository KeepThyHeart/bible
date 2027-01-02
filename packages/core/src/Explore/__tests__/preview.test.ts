/** The content tools' adapter: a raw section file with marks and an official version, made into reference-shaped questions. */
import { describe, expect, it } from 'vitest';
import { makeSection } from '../make/preview';
import { ENTRIES, ITEMS, MARKS, TEXT, id } from './makeFixture';

const bible = (abbr: string) => ({ abbr, range: (a: number, z: number) => Object.entries(TEXT).map(([n, text]) => ({ id: id(Number(n)), text })).filter((v) => v.id >= a && v.id <= z) });
const r = (a: number, z: number) => [id(a), id(z)];
const section = {
  format: 'explore-section/5', badge: 'kth.test', section: 'one', lang: 'en', revision: 1, passages: [r(1, 12)], keyVerses: [r(1, 1), r(7, 7)], noBlank: [],
  people: { god: 'God' }, quotes: [],
  steps: [
    { key: 'order', stage: 'outline' }, { key: 'a', stage: 'know', range: [r(1, 3)] }, { key: 'b', stage: 'know', range: [r(4, 5)] }, { key: 'c', stage: 'know', range: [r(6, 7)] },
    { key: 'verses', stage: 'verses' }, { key: 'check', stage: 'check' },
  ],
  list: { type: 'events', items: ITEMS.map(([key, text, a, z]) => ({ key, text, verses: r(a, z) })) },
  topics: [{ key: 'flood', text: 'water over the land', verses: [id(4), id(5)], also: [] }],
  questions: [{ id: 'q001', step: 'a', kind: 'match', tier: 1, verses: [r(1, 1)], pairs: [['Arkon', 'built'], ['Belim', 'brought'], ['Corad', 'warned']], explain: true }],
};
const catalog = { entries: ENTRIES.filter((e) => e.type !== 'number').map((e) => ({ ...e })), numbers: [], quotes: [] };

describe('preview adapter', () => {
  it('makes a section from marks and an official version: reference fields and written match', () => {
    const blanks = { bible: 'OFF', verses: Object.fromEntries(Object.entries(MARKS).map(([v, ms]) => [String(id(Number(v))), ms])), slips: {} };
    const out = makeSection({ section, badge: { key: 'kth.test', sections: [{ key: 'one', required: true }] }, catalog, bible: bible('TEST'), fillBible: bible('OFF'), blanks, seed: 3 });
    const all = out.steps.flatMap((s) => s.questions);
    const blank = all.filter((q) => q.form === 'blanks');
    expect(blank.length).toBeGreaterThan(0);
    for (const q of blank) { expect(q.ref).toMatch(/, OFF$/); expect(q.play.form).toBe('blanks'); }
    const match = all.find((q) => q.maker === 'written' && q.form === 'match');
    expect(match!.ask).toBe('Match the following.');
    expect(match!.pairs).toHaveLength(3);
    for (const q of all) expect(String(q.id ?? q.maker)).not.toMatch(/^(next|tells|pieces|name|odd)\./);
    expect(all.some((q) => q.maker === 'topic' && q.choiceRefs?.length === 4 && q.topic)).toBe(true);
    // The Review comes last: a short sample.
    expect(out.steps.at(-1)!.questions.length).toBeGreaterThanOrEqual(1);
    expect(out.steps.at(-1)!.questions.length).toBeLessThanOrEqual(6);
    expect(out.steps[0]!.questions[0]!.maker).toBe('order');
  });

  it('a topic that names its wrong choices is asked with those only, and with its reason', () => {
    const wrong = [id(2), id(3), id(7)];
    const named = { ...section, topics: [{ key: 'flood', text: 'somebody gives a warning', verses: [id(4)], why: { [id(4)]: 'The reason.' }, also: [], wrong }] };
    const asked = [1, 2, 3, 4, 5, 6].flatMap((seed) => makeSection({ section: named, badge: { key: 'kth.test', sections: [{ key: 'one', required: true }] }, catalog, bible: bible('TEST'), seed }).steps.flatMap((s) => s.questions)).filter((q) => q.maker === 'topic');
    expect(asked.length).toBeGreaterThan(0);
    for (const q of asked) {
      expect(q.play.why).toBe('The reason.');
      expect(q.choiceRefs!.map((x: string) => id(Number(/1:(\d+)/.exec(x)![1]))).sort()).toEqual([id(2), id(3), id(4), id(7)]);
    }
  });

  it('without marks the words come from the open version', () => {
    const out = makeSection({ section, badge: { key: 'kth.test', sections: [{ key: 'one', required: true }] }, catalog, bible: bible('TEST'), seed: 3 });
    const blank = out.steps.flatMap((s) => s.questions).filter((q) => q.form === 'blanks');
    expect(blank.length).toBeGreaterThan(0);
    for (const q of blank) expect(q.ref ?? '').not.toContain('OFF');
  });
});

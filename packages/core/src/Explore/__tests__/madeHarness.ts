/** A made-model section for the controller and page tests: two sections over invented text, list, catalog, quotes and recipes. */
import type { BadgeCatalog, SectionContent } from '../content';
import { ENGLISH_PROMPTS, promptsFrom } from '../make';
import type { BadgeDef, SectionDef, StepDef } from '../types';
import { harness } from './controllerHarness';
import { stepQuestions } from './helpers';
import { ENTRIES, ITEMS, QUOTES, STEPS, UUID, list, textPort } from './makeFixture';

export const B = 'kth.test';
export const rg = (a: number, z: number) => ({ start: 1001000 + a, end: 1001000 + z });
const RECIPES: Record<string, StepDef['recipe']> = { closer: 'closer', names: 'names', verses: 'help', memory: 'memory' };
/** Section `a` covers verses 1-6 and `b` 7-12; each has three know steps over two verses each, then the understand, verses and check steps. */
export const steps = (base = 0): StepDef[] => STEPS.filter((s) => !['c', 'd'].includes(s.key) || s.key === 'c').map((s, i) => {
  const know = s.stage === 'know' ? { ranges: [rg(base + 1 + 2 * Math.min(i, 2), base + 2 + 2 * Math.min(i, 2))] } : { ranges: [] };
  return { ...s, ...know, sortOrder: i + 1, ...(RECIPES[s.key] ? { recipe: RECIPES[s.key] } : {}) };
});
export const base = (key: string) => (key === 'a' ? 0 : 6);

function section(key: string, sortOrder: number, required: boolean): SectionDef {
  return {
    key, required, group: 'g1', sortOrder, ranges: [rg(base(key) + 1, base(key) + 6)], keyVerses: [rg(base(key) + 1, base(key) + 1), rg(base(key) + 4, base(key) + 4)], points: [], activities: [{ key: 'steps', kind: 'steps' }], after: [],
    steps: steps(base(key)), minutes: 40, reviewMinutes: 5, revision: 1, connected: [],
  };
}
export const def = (): BadgeDef => ({
  key: B, version: 2,
  levels: [
    { level: 1, electives: 1, stages: [
      { stage: 1, minutes: 12, mix: 'sections', help: 'bank', needsReviews: 1, gapDays: 0 },
      { stage: 2, minutes: 12, mix: 'mixed', help: 'letters', needsReviews: 1, gapDays: 0 },
      { stage: 3, minutes: 12, mix: 'book', help: 'none', needsReviews: 1, gapDays: 0 },
    ] },
  ],
  groups: [{ key: 'g1', sortOrder: 1, minimum: {} }],
  sections: [section('a', 1, true), section('b', 2, false)],
});
export const catalog: BadgeCatalog = { badge: B, entries: ENTRIES, quotes: QUOTES };

/** Content of section `s`: the list, the quotes, recipes on the steps and a few written questions on the first step. */
export function content(s: string, o: { written?: boolean } = {}): SectionContent {
  const st = steps(base(s));
  const questions = o.written ? stepQuestions(s, st.filter((x) => x.ranges.length)).filter((q) => q.step === 'a').slice(0, 3) : [];
  return { badge: B, section: s, revision: 1, steps: st.map((x) => ({ key: x.key, stage: x.stage, ...(x.recipe ? { recipe: x.recipe } : {}) })), list: list(ITEMS.filter(([, , a]) => a > base(s) && a <= base(s) + 6)), questions, quotes: QUOTES.filter((q) => q.verseId > 1001000 + base(s) && q.verseId <= 1001006 + base(s)).map((q) => ({ ...q, section: s })) };
}

export const madeOpts = (o: { written?: boolean } = {}): NonNullable<Parameters<typeof harness>[0]> => ({
  def: def(),
  content: (_b, s) => content(s, o),
  extra: { text: textPort(), loadCatalog: async () => catalog, prompts: promptsFrom(ENGLISH_PROMPTS), bibleUuid: () => UUID },
});

export const made = (o: { written?: boolean } = {}) => harness(madeOpts(o));

/**
 * A small invented section for the app-made content model's tests: twelve verses in a made-up story (not real content),
 * a list, a catalog, and the makers' environment. Verse ids use Genesis 1 only because ids must exist in the versification.
 */
import type { BadgeCatalog, CatalogEntry, ExploreBadge, ExploreQuote, ListItem } from '../content';
import type { ExploreTextPort } from '../generators';
import { promptsFrom, ENGLISH_PROMPTS } from '../make/prompts';
import type { MakeEnv } from '../make/env';
import { Maker } from '../make/maker';
import type { MakerOptions } from '../make/maker';
import { VerseStore } from '../make/rich';
import type { Verse } from '../make/rich';
import type { SectionDef, StepDef } from '../types';

export const UUID = 'test-bible';
export const id = (n: number): number => 1001000 + n;

export const TEXT: Record<number, string> = {
  1: 'In the days of old Arkon built an ark beside the river and none came near it.',
  2: 'Then Belim brought his sons and his wife unto the ark, and they came in two by two.',
  3: 'And the rain fell upon the earth for forty days and forty nights without ceasing.',
  4: 'Corad said unto them, Make ready the ark, for the flood shall come upon all the land.',
  5: 'Make ready the ark, for the flood shall come upon all the land and the sea.',
  6: 'And the ark rested upon the mountain in the seventh month, on the seven and twentieth day of the month.',
  7: 'Then Dorik opened a window of the ark, and sent forth a raven and a dove from it.',
  8: 'And the waters were an hundred and fifty days upon the earth, until the ark rested at last.',
  9: 'Elan lifted up an axe, and cut down a tree to make an oven for the whole company.',
  10: 'Call no man your Father upon the earth, for one is your Father, which is in heaven above.',
  11: 'And the Lord said unto Corad, Come thou and all thy house into the ark, for I have seen thee.',
  12: 'And the LORD shut him in, and the ark was lifted up above the earth and floated away.',
};

const e = (key: string, type: CatalogEntry['type'], group: string, forms: string[], verses: number[], extra: Partial<CatalogEntry> = {}): CatalogEntry =>
  ({ key, type, group, forms: { [UUID]: forms }, verses: verses.map(id), ...extra });

export const ENTRIES: CatalogEntry[] = [
  e('god', 'person', 'God', ['God', 'Lord', 'LORD'], [11, 12], { quiet: true, name: 'God' }),
  e('arkon', 'person', 'men', ['Arkon'], [1], { name: 'Arkon' }),
  e('dorik', 'person', 'men', ['Dorik'], [7], { same: 'arkon', name: 'Dorik' }),
  e('belim', 'person', 'men', ['Belim'], [2], { name: 'Belim' }),
  e('corad', 'person', 'men', ['Corad'], [4, 11], { name: 'Corad' }),
  e('elan', 'person', 'men', ['Elan'], [9], { name: 'Elan' }),
  e('fenn', 'person', 'men', ['Fenn'], [], { name: 'Fenn' }),
  e('gorl', 'person', 'men', ['Gorl'], [], { name: 'Gorl' }),
  // things
  e('rain', 'thing', 'water', ['rain'], [3], { kin: ['flood'] }),
  e('flood', 'thing', 'water', ['flood'], [4, 5], { kin: ['rain'] }),
  e('sea', 'thing', 'water', ['sea'], [5]),
  e('river', 'thing', 'water', ['river'], [1]),
  e('dew', 'thing', 'water', ['dew'], []),
  e('hail', 'thing', 'water', ['hail'], []),
  e('snow', 'thing', 'water', ['snow'], []),
  e('sons', 'thing', 'kin', ['sons'], [2]),
  e('daughters', 'thing', 'kin', ['daughters'], []),
  e('brethren', 'thing', 'kin', ['brethren'], []),
  e('servants', 'thing', 'kin', ['servants'], []),
  e('son', 'thing', 'kin', ['son'], []),
  e('brother', 'thing', 'kin', ['brother'], []),
  e('axe', 'thing', 'tools', ['axe'], [9]),
  e('oven', 'thing', 'tools', ['oven'], [9]),
  e('anvil', 'thing', 'tools', ['anvil'], []),
  e('awl', 'thing', 'tools', ['awl'], []),
  e('auger', 'thing', 'tools', ['auger'], []),
  e('arrow', 'thing', 'tools', ['arrow'], []),
  e('hammer', 'thing', 'tools', ['hammer'], []),
  e('nail', 'thing', 'tools', ['nail'], []),
  e('window', 'thing', 'house', ['window'], [7]),
  e('door', 'thing', 'house', ['door'], []),
  e('wall', 'thing', 'house', ['wall'], []),
  e('roof', 'thing', 'house', ['roof'], []),
  e('attic', 'thing', 'house', ['attic'], []),
  e('father', 'thing', 'titles', ['Father', 'father'], [10]),
  e('mother', 'thing', 'titles', ['mother'], []),
  e('master', 'thing', 'titles', ['master'], []),
  e('teacher', 'thing', 'titles', ['teacher'], []),
  e('raven', 'thing', 'birds', ['raven'], [7]),
  e('dove', 'thing', 'birds', ['dove'], [7]),
  e('eagle', 'thing', 'birds', ['eagle'], []),
  e('sparrow', 'thing', 'birds', ['sparrow'], []),
  e('owl', 'thing', 'birds', ['owl'], []),
  // numbers
  ...[[40, 'count', [3]], [150, 'count', [8]], [30, 'count', []], [50, 'count', []], [100, 'count', []], [120, 'count', []], [300, 'count', []]].map(([v, g, vs]) =>
    ({ key: `n-${v}`, type: 'number' as const, group: g as string, value: v as number, verses: (vs as number[]).map(id), forms: {} })),
  ...[[7, [6]], [27, [6]], [17, []], [10, []], [12, []], [2, []]].map(([v, vs]) =>
    ({ key: `n-${v}th`, type: 'number' as const, group: 'date', value: v as number, verses: (vs as number[]).map(id), forms: {} })),
];

export const QUOTES: ExploreQuote[] = [{ key: 's1001005', section: 'one', verseId: id(5), speaker: 'corad', texts: {}, whole: true }];

export const ITEMS: Array<[string, string, number, number]> = [
  ['e01', 'Arkon builds an ark', 1, 1],
  ['e02', 'Belim brings his family into the ark', 2, 2],
  ['e03', 'The rain falls for forty days', 3, 3],
  ['e04', 'Corad warns of the flood', 4, 5],
  ['e05', 'The ark rests on the mountain', 6, 6],
  ['e06', 'Dorik sends out a raven and a dove', 7, 7],
  ['e07', 'The waters last for many days', 8, 8],
  ['e08', 'Elan makes an oven', 9, 9],
  ['e09', 'A saying about a father', 10, 10],
];
export const list = (items = ITEMS, type: 'events' | 'thoughts' = 'events'): { type: 'events' | 'thoughts'; items: ListItem[] } =>
  ({ type, items: items.map(([key, text, a, z], i) => ({ key, sortOrder: i, verseStart: id(a), verseEnd: id(z), unordered: false, text })) });

/**
 * A longer outline of twelve lines over twelve verses in four parts, for the outline step. Verses 1-12 hold one line each, the
 * line's words are those of the event in the verse.
 */
export const OUTLINE_ITEMS: Array<[string, string, number, number]> = [
  ['e01', 'Arkon builds an ark', 1, 1], ['e02', 'Belim brings his sons', 2, 2], ['e03', 'The rain falls', 3, 3],
  ['e04', 'Corad warns of the flood', 4, 4], ['e05', 'The land is covered', 5, 5], ['e06', 'The ark rests', 6, 6],
  ['e07', 'Dorik opens a window', 7, 7], ['e08', 'The waters last', 8, 8], ['e09', 'Elan makes an oven', 9, 9],
  ['e10', 'A saying about a father', 10, 10], ['e11', 'Corad comes into the house', 11, 11], ['e12', 'The door is shut', 12, 12],
];
export const OUTLINE_GROUPS: Array<[string, string, string[]]> = [
  ['g1', 'The building', ['e01', 'e02', 'e03']], ['g2', 'The warning', ['e04', 'e05', 'e06']],
  ['g3', 'The waters', ['e07', 'e08', 'e09']], ['g4', 'The shelter', ['e10', 'e11', 'e12']],
];
/** The grouped outline as a section list: lines carry their part, the list holds the parts. */
export function outlineList(): ReturnType<typeof list> & { groups: Array<{ key: string; title: string }> } {
  const base = list(OUTLINE_ITEMS);
  const items = base.items.map((i) => ({ ...i, group: OUTLINE_GROUPS.find((g) => g[2].includes(i.key))![0] }));
  return { ...base, items, groups: OUTLINE_GROUPS.map(([key, title]) => ({ key, title })) };
}

const rng = (a: number, z: number) => ({ start: id(a), end: id(z) });
const step = (key: string, stage: StepDef['stage'], a?: number, z?: number): StepDef => ({ key, stage, sortOrder: 0, ranges: a ? [rng(a, z!)] : [], fill: [] });
export const STEPS: StepDef[] = [
  step('outline', 'outline'), step('a', 'know', 1, 3), step('b', 'know', 4, 5), step('c', 'know', 6, 7), step('d', 'know', 8, 10),
  step('verses', 'verses'), step('check', 'check'),
].map((s, i) => ({ ...s, sortOrder: i + 1 }));

export function textPort(overrides: Record<number, { text?: string; spans?: Verse['spans'] }> = {}): ExploreTextPort {
  return {
    async getChapter(_t, book, chapter) {
      if (book !== 1 || chapter !== 1) return [];
      return Object.entries(TEXT).map(([n, text]) => ({ id: id(Number(n)), book, chapter, verse: Number(n), text: overrides[id(Number(n))]?.text ?? text, ...(overrides[id(Number(n))]?.spans ? { spans: overrides[id(Number(n))]!.spans } : {}) }));
    },
  };
}

export function env(o: Partial<MakeEnv> & { entries?: CatalogEntry[]; items?: typeof ITEMS; quotes?: ExploreQuote[] } = {}): MakeEnv {
  const section = {
    key: 'one', required: false, sortOrder: 1, ranges: [rng(1, 12)], keyVerses: [rng(1, 1), rng(7, 7)], noBlank: [], points: [], activities: [], after: [], steps: STEPS,
    connected: [], reviewMinutes: 5,
  } as SectionDef;
  const badge = { def: { sections: [{ ...section }, { key: 'two', required: false, sortOrder: 2, ranges: [rng(1, 12)] }] } } as unknown as ExploreBadge;
  const catalog: BadgeCatalog = { badge: 'kth.test', entries: o.entries ?? ENTRIES, quotes: [] };
  return {
    badge, section, text: textPort(), translation: 'TEST', bibleUuid: UUID, list: list(o.items ?? ITEMS), catalog, quotes: o.quotes ?? QUOTES, people: { god: 'God' },
    stepTitles: { a: 'The ark is built', b: 'The warning', c: 'The ark rests', d: 'The end' }, prompts: promptsFrom(ENGLISH_PROMPTS),
    ...o,
  };
}

/** A maker over the fixture's verses, ready to ask. */
export async function maker(o: Partial<MakeEnv> & { entries?: CatalogEntry[]; items?: typeof ITEMS } = {}, mo: Partial<MakerOptions> = {}): Promise<Maker> {
  const environment = env(o);
  const store = new VerseStore(environment.text, environment.translation);
  await store.ensure(environment.section.ranges);
  return new Maker(environment, store, { seed: 1, ...mo });
}

/** Marked words by verse (the first stand of the word in the verse, or `[word, weight, nth]`), the way a blanks file marks them. */
const MARK_WORDS: Record<number, Array<[string, number, number?]>> = {
  4: [['Corad', 2], ['ark', 2], ['flood', 3], ['come', 1], ['land', 2], ['ready', 1]],
  5: [['ready', 1], ['ark', 1], ['flood', 3], ['land', 2], ['sea', 2]],
  8: [['waters', 2], ['hundred', 2], ['fifty', 2], ['earth', 1], ['rested', 3], ['ark', 1], ['days', 1]],
  11: [['Lord', 3], ['Corad', 2], ['house', 2], ['ark', 2], ['have', 1], ['seen', 1]],
  6: [['ark', 2], ['mountain', 3], ['seventh', 2], ['twentieth', 2], ['month', 1]],
};
const bare = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
export const MARKS: Record<number, Array<[number, string, number]>> = Object.fromEntries(Object.entries(MARK_WORDS).map(([v, ws]) => {
  const words = TEXT[Number(v)]!.split(/\s+/);
  return [v, ws.map(([w, weight, nth = 1]) => {
    let seen = 0;
    const at = words.findIndex((x) => bare(x) === bare(w) && ++seen === nth);
    if (at < 0) throw new Error(`fixture mark ${w} not in verse ${v}`);
    return [at, w, weight] as [number, string, number];
  })];
}));

/** A maker whose blanks come from an official version ("OFF") with marks, while the open version is "TEST". */
export async function makerFill(marks: typeof MARKS = MARKS, o: Partial<MakeEnv> = {}, mo: Partial<MakerOptions> = {}): Promise<Maker> {
  const verses: Record<number, Array<{ at: number; word: string; weight: 1 | 2 | 3 }>> = {};
  for (const [v, ms] of Object.entries(marks)) verses[id(Number(v))] = ms.map(([at, word, weight]) => ({ at, word, weight: weight as 1 | 2 | 3 }));
  const environment = env({ fill: { translation: 'OFF', label: 'OFF', uuid: 'off-uuid', blanks: { bibleUuid: 'off-uuid', bible: 'OFF', verses } }, bookName: (b) => (b === 1 ? 'Genesis' : String(b)), ...o });
  const store = new VerseStore(environment.text, environment.translation);
  const fillStore = new VerseStore(environment.text, 'OFF');
  await store.ensure(environment.section.ranges);
  await fillStore.ensure(environment.section.ranges);
  return new Maker(environment, store, { seed: 1, fillStore, ...mo });
}

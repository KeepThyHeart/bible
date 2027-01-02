/**
 * Adapter for the content folder's own shapes (`sections/*.json`, `catalogs/*.json`, `badges.json`: explore-section/4,
 * explore-catalog/1), so the builder's checks and `scripts/explore/check-all-sections.mjs` can make a whole section:
 * `makeSection(ctx)` with `ctx = { section, badge, catalog, bible, seed, blanks?, fillBible? }`, where `bible` is
 * `{ abbr, range(a, z) -> [{ id, text, spans? }] }` (the version the reader has open), `blanks` is
 * `{ bible: 'KJV', verses: { [id]: [[at, word, weight], ...] }, slips: { [id]: [word index, ...] } }` (the section's blanks file)
 * and `fillBible` the official version it is in, shaped like `bible`. Without `blanks` or `fillBible` the words are picked from
 * the open version. The section's `topics` and written `match` questions are read from the section itself. Not used by the app.
 * It reads the English prompts.
 *
 * The result is `{ steps: [{ step, questions, seconds }] }`; a question is `{ maker, source, verses (ids), tier, ask,
 * choices?, correct?, items?, answers?, play }` where `play` is the real `PlayQuestion`, and the reference fields hold what
 * a player sees (`choiceRefs`, `topic`, `letters`, `ref`, `slips`, `pairs`, `before`, `after`). A step's written questions
 * come first (`maker: 'written'`, with their own shuffled `play`),. The
 * Review's missed questions depend on the player and are not here.
 */
import { mulberry32, seedFrom } from '../../Exercises/rng';
import { getUsfmBookByNumber } from '../../Export/UsfmBookCodes';
import type { BadgeCatalog, BlankMark, CatalogEntry, ExploreBadge, ExploreQuote, SectionBlanks, SectionList, SectionSort, SectionTopic, WrittenQuestion } from '../content';
import type { PlayQuestion } from '../play';
import { materialize } from '../steps/materialize';
import { arrangeStep } from '../madeRun';
import type { SectionDef, StepDef, VerseRange } from '../types';
import type { MakeEnv, MakeStep, MakerName } from './env';
import { SOURCE } from './env';
import { ENGLISH_PROMPTS, promptsFrom } from './prompts';
import type { Prompts } from './prompts';
import { SECONDS, makeStepFrom, secondsOf } from './recipes';
import { VerseStore } from './rich';

interface Raw { [k: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any

type Bible = { abbr: string; range(a: number, z: number): Array<{ id: number; text: string; spans?: ReadonlyArray<{ type: string; start: number; end: number }> }> };

export interface PreviewCtx {
  section: Raw;
  badge: Raw;
  catalog: Raw;
  /** The version the reader has open. */
  bible: Bible;
  seed?: number;
  /** Titles of the badge's sections by section key (for `place` in badge reviews). */
  sectionTitles?: Record<string, string>;
  prompts?: Prompts;
  /** The section's blanks file: marks by verse and hand-made slips (word indexes). */
  blanks?: { bible?: string; verses?: Record<string, ReadonlyArray<readonly [number, string, number, string?]>>; slips?: Record<string, readonly number[]> };
  /** The official version the blanks file is in (the same shape as `bible`). */
  fillBible?: Bible;
  /** Book names for references; English when absent. */
  bookName?: (book: number) => string;
}

const rng = (r: ReadonlyArray<readonly [number, number]> | undefined): VerseRange[] => (r ?? []).map(([a, z]) => ({ start: a, end: z }));

export function entriesFrom(catalog: Raw): CatalogEntry[] {
  const entries: CatalogEntry[] = (catalog.entries ?? []).map((e: Raw) => ({ ...e }));
  for (const n of catalog.numbers ?? []) entries.push({ key: n.key, type: 'number', group: n.group, value: n.value, verses: n.verses, forms: {} });
  return entries;
}

/** Hand-made slips of the section file ("a b | c d") as the word indexes that begin a new slip. */
function handSlips(section: Raw): Record<number, number[]> {
  const out: Record<number, number[]> = {};
  for (const [id, text] of Object.entries((section.slips ?? {}) as Record<string, string>)) {
    let at = 0;
    const cuts: number[] = [];
    String(text).split('|').forEach((piece, i) => { if (i > 0) cuts.push(at); at += piece.trim().split(/\s+/).filter(Boolean).length; });
    out[Number(id)] = cuts;
  }
  return out;
}

/** A classification of the section file: its cards stand under their parts. */
export const sortFromRaw = (c: Raw): SectionSort => ({
  key: c.key, step: c.step, ask: c.ask, bins: c.bins.map((b: Raw) => ({ key: b.key, title: b.title })),
  items: c.bins.flatMap((b: Raw) => b.items.map((x: Raw) => ({ key: x.key, in: b.key, verses: rng(x.verses), ...(x.text ? { text: x.text } : {}) }))),
});

/** The environment the makers read, from raw content. */
export function envFromRaw(ctx: PreviewCtx, store: VerseStore): MakeEnv {
  const s = ctx.section;
  const bs = (ctx.badge.sections ?? []) as Raw[];
  const steps: StepDef[] = (s.steps ?? []).map((x: Raw, i: number) => ({ key: x.key, stage: x.stage, sortOrder: i, ranges: rng(x.range), fill: [], ...(x.recipe ? { recipe: x.recipe } : {}) }));
  const own = bs.find((x) => x.key === s.section);
  const section: SectionDef = {
    key: s.section, required: !!own?.required, sortOrder: 0, ranges: rng(s.passages), keyVerses: rng(s.keyVerses), noBlank: rng(s.noBlank), noPlace: rng(s.noPlace), noOrder: rng(s.noOrder),
    connected: (s.connected ?? []).map((c: Raw) => ({ start: c.range[0], end: c.range[1] })), points: [], activities: [], after: [], steps,
    reviewMinutes: own?.reviewMinutes,
  };
  const badge = { def: { sections: bs.map((x, i) => ({ key: x.key, required: !!x.required, sortOrder: i, ranges: rng(x.passages) })) } } as unknown as ExploreBadge;
  const groupOf = new Map<string, string>((s.list?.groups ?? []).flatMap((g: Raw) => (g.items ?? []).map((k: string) => [k, g.key] as [string, string])));
  const list: SectionList | undefined = s.list
    ? { type: s.list.type, items: s.list.items.map((e: Raw, i: number) => ({ key: e.key, sortOrder: i, verseStart: e.verses[0], verseEnd: e.verses[1], unordered: !!e.unordered, text: e.text, ...(groupOf.has(e.key) ? { group: groupOf.get(e.key)! } : {}) })), ...(s.list.groups?.length ? { groups: s.list.groups.map((g: Raw) => ({ key: g.key, title: g.title })) } : {}) }
    : undefined;
  const quotes: ExploreQuote[] = (ctx.catalog.quotes ?? []).map((q: Raw) => ({ key: q.key, section: '', verseId: q.verse, speaker: q.speaker, texts: q.text ?? {} }));
  const catalog: BadgeCatalog = { badge: ctx.badge.key, entries: entriesFrom(ctx.catalog), quotes };
  const own_: ExploreQuote[] = (s.quotes ?? []).map((q: Raw) => ({ key: q.key, section: s.section, verseId: q.verse, speaker: q.speaker, texts: q.text ?? {}, ...(q.whole ? { whole: true } : {}) }));
  // As the module builder writes it: a topic that names its wrong choices keeps every other verse of the passage out.
  const notOffered = (t: Raw): number[] => {
    if (!t.wrong) return t.also ?? [];
    const named = new Set<number>([...t.verses, ...t.wrong]);
    return (s.passages as Array<[number, number]>).flatMap(([a, z]) => ctx.bible.range(a, z).map((v: { id: number }) => v.id)).filter((id) => !named.has(id));
  };
  const topics: SectionTopic[] | undefined = s.topics
    ? (s.topics as Raw[]).map((t, i) => ({ key: t.key, sortOrder: i, ...(t.text ? { text: t.text } : {}), verses: t.verses ?? [], also: notOffered(t), ...(t.why ? { why: t.why } : {}) }))
    : undefined;
  let blanks: SectionBlanks | undefined;
  if (ctx.blanks && ctx.fillBible) {
    const verses: Record<number, BlankMark[]> = {};
    for (const [id, marks] of Object.entries(ctx.blanks.verses ?? {})) verses[Number(id)] = marks.map(([at, word, weight, alts]) => ({ at, word, weight: weight as 1 | 2 | 3, ...(alts ? { alts } : {}) }));
    const hand = handSlips(s);
    const slips: Record<number, number[]> = { ...hand };
    for (const [id, cuts] of Object.entries(ctx.blanks.slips ?? {})) slips[Number(id)] = [...cuts];
    blanks = { bibleUuid: ctx.fillBible.abbr, bible: ctx.blanks.bible ?? ctx.fillBible.abbr, verses, slips };
  }
  const size = ctx.badge.slips as { single?: number; words?: number } | undefined;
  return {
    badge, section, text: { async getChapter() { return []; } }, translation: ctx.bible.abbr, bibleUuid: ctx.bible.abbr, formsFallback: true,
    ...(list ? { list } : {}), catalog, quotes: own_, people: s.people ?? {},
    stepTitles: Object.fromEntries((s.steps ?? []).filter((x: Raw) => x.title).map((x: Raw) => [x.key, x.title])),
    sectionTitles: ctx.sectionTitles, prompts: ctx.prompts ?? promptsFrom(ENGLISH_PROMPTS), lang: s.lang ?? 'en',
    bookName: ctx.bookName ?? ((n) => getUsfmBookByNumber(n)?.name ?? String(n)), versionLabel: ctx.bible.abbr,
    ...(topics ? { topics } : {}), sorts: (s.sorts ?? []).map(sortFromRaw),
    ...(blanks && ctx.fillBible ? { fill: { translation: ctx.fillBible.abbr, label: blanks.bible, uuid: blanks.bibleUuid, blanks } } : {}),
    ...(size && size.single && size.words ? { slips: { single: size.single, words: size.words } } : {}),
    ...(store ? {} : {}),
  };
}

/** Put every verse the makers may read into the stores: the section, its connected passages, the other sections. */
export function fillVerses(ctx: PreviewCtx, store: VerseStore, env: MakeEnv, fillStore: VerseStore = store): void {
  const add = (to: VerseStore, bible: Bible, rs: readonly VerseRange[]) => { for (const r of rs) to.add(bible.range(r.start, r.end)); };
  const connected = (env.section.connected ?? []).map((r) => ({ start: r.start, end: Math.min(r.end, r.start + 5) }));
  add(store, ctx.bible, env.section.ranges);
  add(store, ctx.bible, connected);
  for (const x of env.badge.def.sections) if (x.key !== env.section.key) add(store, ctx.bible, x.ranges);
  if (fillStore !== store && ctx.fillBible) { add(fillStore, ctx.fillBible, env.section.ranges); add(fillStore, ctx.fillBible, connected); }
}

const idsOf = (q: PlayQuestion): number[] => q.verses.map((r) => r.start);
const SOURCE_OF = (maker: string): string => SOURCE[maker as MakerName] ?? 'text';
const hash = (s: string): number => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

/** A made question in the reference shape, with the real question attached as `play`. */
export function toReference(q: PlayQuestion): Raw {
  const base: Raw = { maker: q.maker ?? q.kind, source: SOURCE_OF(q.maker ?? q.kind), verses: idsOf(q), tier: q.tier, id: q.id, play: q };
  if (q.form === 'choice') {
    return {
      ...base, form: 'choice', ask: q.ask, choices: q.choices, correct: q.correct, show: q.passage?.map((r) => r.t).join('') ?? q.show?.map((v) => v.text).join(' '),
      ...(q.choiceRefs ? { choiceRefs: q.choiceRefs } : {}), ...(q.topic ? { topic: q.topic } : {}),
    };
  }
  if (q.form === 'sequence') return { ...base, form: 'sequence', ask: q.ask, items: q.items };
  if (q.form === 'blanks') {
    return {
      ...base, form: 'blanks', ask: q.ask, help: q.help, answers: q.blanks, bank: q.bank, show: q.tokens.map((t) => ('blank' in t ? '_____' : t.text)).join(''),
      ...(q.letters ? { letters: q.letters } : {}), ...(q.ref ? { ref: q.ref } : {}), ...(q.before ? { before: q.before.text } : {}), ...(q.after ? { after: q.after.text } : {}),
    };
  }
  if (q.form === 'odd') return { ...base, form: 'odd', ask: q.ask, choices: q.options.map((o) => o.text), correct: q.correct, refs: q.options.map((o) => o.ref) };
  if (q.form === 'slips') return { ...base, form: 'slips', ask: q.ask, slips: q.slips, ref: q.ref, text: q.text.map((r) => r.t).join('') };
  if (q.form === 'sort') return { ...base, form: 'sort', ask: q.ask, bins: q.bins, items: q.items, of: q.of };
  if (q.form === 'match') return { ...base, form: 'match', ask: q.ask, pairs: q.pairs };
  return base;
}

/** A written question of the section file as the player gets it: shuffled by the seed, like `playWritten`. */
function writtenReference(q: Raw, seed: number, prompts: Prompts): Raw {
  const wq: WrittenQuestion = {
    key: q.id, step: q.step, kind: q.kind, tier: q.tier, sortOrder: 0, spare: !!q.spare,
    data: { verses: rng(q.verses), ...(q.explain ? { explain: true } : {}) },
    body: { ...(q.ask ? { ask: q.ask } : {}), ...(q.right ? { right: q.right } : {}), ...(q.wrong ? { wrong: q.wrong } : {}), ...(q.pairs ? { pairs: q.pairs } : {}), ...(q.why ? { why: q.why } : {}), ...(q.typed ? { typed: q.typed } : {}) },
  } as WrittenQuestion;
  const play = materialize(wq, { rng: mulberry32(seedFrom(seed, hash(q.id))) });
  const base: Raw = { maker: 'written', source: 'written', verses: [q.verses[0][0]], tier: q.tier, id: q.id, ...(play ? { play } : {}) };
  if (play?.form === 'choice') return { ...base, form: 'choice', ask: play.ask, choices: play.choices, correct: play.correct };
  if (play?.form === 'match') return { ...base, form: 'match', ask: play.ask || prompts(play.prompt ?? 'match') || '', pairs: play.pairs };
  return { ...base, ask: q.ask, form: q.kind };
}

/** All questions of a section as a first run asks them: step by step, each step knowing what the earlier ones made. */
export function makeSection(ctx: PreviewCtx): { steps: Array<{ step: Raw; questions: Raw[]; seconds: number }>; env: MakeEnv } {
  const empty = { async getChapter() { return []; } };
  const store = new VerseStore(empty, ctx.bible.abbr);
  const fillStore = ctx.fillBible && ctx.blanks && ctx.fillBible.abbr !== ctx.bible.abbr ? new VerseStore(empty, ctx.fillBible.abbr) : store;
  const env = envFromRaw(ctx, store);
  fillVerses(ctx, store, env, fillStore);
  const seed = ctx.seed ?? 1;
  const prompts = ctx.prompts ?? promptsFrom(ENGLISH_PROMPTS);
  const exclude: string[] = [];
  const steps: Array<{ step: Raw; questions: Raw[]; seconds: number }> = [];
  for (const raw of ctx.section.steps as Raw[]) {
    const step: MakeStep = { key: raw.key, stage: raw.stage, ranges: rng(raw.range), ...(raw.recipe ? { recipe: raw.recipe } : {}) };
    const written = (ctx.section.questions ?? []).filter((q: Raw) => q.step === raw.key && !q.spare);
    const made = makeStepFrom(store, { ctx: env, step, seed: seedFrom(seed), exclude, written: written.length, fillStore, told: written.filter((q: Raw) => q.kind !== 'match').flatMap((q: Raw) => [...rng(q.verses), ...(q.show && raw.stage === 'connect' ? rng([q.show]) : [])]) });
    for (const q of made) exclude.push(q.id);
    const refs = [...written.map((q: Raw) => writtenReference(q, seed, prompts)), ...made.map(toReference)];
    const playOf = (r: Raw) => r.play as PlayQuestion;
    const order = arrangeStep(step, { written: refs.filter((r) => r.source === 'written' && r.play).map(playOf), made, missed: [] }, seed).map((q) => q.id);
    const at = (r: Raw) => { const i = order.indexOf(r.id); return i < 0 ? order.length : i; };
    const questions: Raw[] = refs.sort((x, y) => at(x) - at(y));
    const seconds = written.length * SECONDS.written! + made.reduce((a, q) => a + secondsOf(q), 0);
    steps.push({ step: raw, questions, seconds });
  }
  return { steps, env };
}

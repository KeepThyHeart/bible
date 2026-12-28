/**
 * Adapter for the content folder's own shapes (`sections/*.json`, `catalogs/*.json`, `badges.json`: explore-section/3,
 * explore-catalog/1), so the builder's checks and `scripts/explore/check-all-sections.mjs` can make a whole section
 * like `round2/lib/makers.mjs` does: `makeSection(ctx)` with `ctx = { section, badge, catalog, bible, seed }`, where
 * `bible` is `{ abbr, range(a, z) -> [{ id, text, spans? }] }`. Not used by the app. It reads the English prompts.
 *
 * The result is `{ steps: [{ step, questions, seconds }] }`; a question is `{ maker, source, verses (ids), tier, ask,
 * choices?, correct?, items?, answers?, play }` where `play` is the real `PlayQuestion`. A step's written questions
 * come first (`maker: 'written'`), and the check step ends with a `{ maker: 'review', count }` entry that stands for
 * the questions the app draws from earlier steps.
 */
import { seedFrom } from '../../Exercises/rng';
import type { BadgeCatalog, CatalogEntry, ExploreBadge, ExploreQuote, SectionList } from '../content';
import type { PlayQuestion } from '../play';
import type { SectionDef, StepDef, VerseRange } from '../types';
import type { MakeEnv, MakeStep, MakerName } from './env';
import { SOURCE } from './env';
import { ENGLISH_PROMPTS, promptsFrom } from './prompts';
import type { Prompts } from './prompts';
import { CHECK_REVIEW, SECONDS, makeStepFrom, secondsOf } from './recipes';
import { VerseStore } from './rich';

interface Raw { [k: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any

export interface PreviewCtx {
  section: Raw;
  badge: Raw;
  catalog: Raw;
  bible: { abbr: string; range(a: number, z: number): Array<{ id: number; text: string; spans?: ReadonlyArray<{ type: string; start: number; end: number }> }> };
  seed?: number;
  /** Titles of the badge's sections by section key (for `place` in badge reviews). */
  sectionTitles?: Record<string, string>;
  prompts?: Prompts;
}

const rng = (r: ReadonlyArray<readonly [number, number]> | undefined): VerseRange[] => (r ?? []).map(([a, z]) => ({ start: a, end: z }));

export function entriesFrom(catalog: Raw): CatalogEntry[] {
  const entries: CatalogEntry[] = (catalog.entries ?? []).map((e: Raw) => ({ ...e }));
  for (const n of catalog.numbers ?? []) entries.push({ key: n.key, type: 'number', group: n.group, value: n.value, verses: n.verses, forms: {} });
  return entries;
}

/** The environment the makers read, from raw content. */
export function envFromRaw(ctx: PreviewCtx, store: VerseStore): MakeEnv {
  const s = ctx.section;
  const bs = (ctx.badge.sections ?? []) as Raw[];
  const steps: StepDef[] = (s.steps ?? []).map((x: Raw, i: number) => ({ key: x.key, stage: x.stage, sortOrder: i, ranges: rng(x.range), fill: [] }));
  const own = bs.find((x) => x.key === s.section);
  const section: SectionDef = {
    key: s.section, required: !!own?.required, sortOrder: 0, ranges: rng(s.passages), keyVerses: rng(s.keyVerses), noBlank: rng(s.noBlank), noPlace: rng(s.noPlace),
    connected: (s.connected ?? []).map((c: Raw) => ({ start: c.range[0], end: c.range[1] })), points: [], activities: [], after: [], steps,
    reviewMinutes: own?.reviewMinutes,
  };
  const badge = { def: { sections: bs.map((x, i) => ({ key: x.key, required: !!x.required, sortOrder: i, ranges: rng(x.passages) })) } } as unknown as ExploreBadge;
  const list: SectionList | undefined = s.list
    ? { type: s.list.type, items: s.list.items.map((e: Raw, i: number) => ({ key: e.key, sortOrder: i, verseStart: e.verses[0], verseEnd: e.verses[1], unordered: !!e.unordered, text: e.text })) }
    : undefined;
  const quotes: ExploreQuote[] = (ctx.catalog.quotes ?? []).map((q: Raw) => ({ key: q.key, section: '', verseId: q.verse, speaker: q.speaker, texts: q.text ?? {} }));
  const catalog: BadgeCatalog = { badge: ctx.badge.key, entries: entriesFrom(ctx.catalog), quotes };
  const own_: ExploreQuote[] = (s.quotes ?? []).map((q: Raw) => ({ key: q.key, section: s.section, verseId: q.verse, speaker: q.speaker, texts: q.text ?? {}, ...(q.whole ? { whole: true } : {}) }));
  return {
    badge, section, text: { async getChapter() { return []; } }, translation: ctx.bible.abbr, bibleUuid: ctx.bible.abbr, formsFallback: true,
    ...(list ? { list } : {}), catalog, quotes: own_, people: s.people ?? {},
    stepTitles: Object.fromEntries((s.steps ?? []).filter((x: Raw) => x.title).map((x: Raw) => [x.key, x.title])),
    sectionTitles: ctx.sectionTitles, prompts: ctx.prompts ?? promptsFrom(ENGLISH_PROMPTS), lang: s.lang ?? 'en',
    ...(store ? {} : {}),
  };
}

/** Put every verse the makers may read into the store: the section, its connected passages, the other sections. */
export function fillStore(ctx: PreviewCtx, store: VerseStore, env: MakeEnv): void {
  const add = (rs: readonly VerseRange[]) => { for (const r of rs) store.add(ctx.bible.range(r.start, r.end)); };
  add(env.section.ranges);
  add((env.section.connected ?? []).map((r) => ({ start: r.start, end: Math.min(r.end, r.start + 5) })));
  for (const x of env.badge.def.sections) if (!x.required && x.key !== env.section.key) add(x.ranges);
}

const idsOf = (q: PlayQuestion): number[] => q.verses.map((r) => r.start);
const SOURCE_OF = (maker: string): string => SOURCE[maker as MakerName] ?? 'text';

/** A made question in the reference shape, with the real question attached as `play`. */
export function toReference(q: PlayQuestion): Raw {
  const base: Raw = { maker: q.maker ?? q.kind, source: SOURCE_OF(q.maker ?? q.kind), verses: idsOf(q), tier: q.tier, id: q.id, play: q };
  if (q.form === 'choice') return { ...base, form: 'choice', ask: q.ask, choices: q.choices, correct: q.correct, show: q.passage?.map((r) => r.t).join('') ?? q.show?.map((v) => v.text).join(' ') };
  if (q.form === 'sequence') return { ...base, form: 'sequence', ask: q.ask, items: q.items };
  if (q.form === 'blanks') return { ...base, form: 'blanks', ask: q.ask, help: q.help, answers: q.blanks, bank: q.bank, show: q.tokens.map((t) => ('blank' in t ? '_____' : t.text)).join('') };
  if (q.form === 'odd') return { ...base, form: 'odd', ask: q.ask, choices: q.options.map((o) => o.text), correct: q.correct };
  return base;
}

/** All questions of a section as a first run asks them: step by step, each step knowing what the earlier ones made. */
export function makeSection(ctx: PreviewCtx): { steps: Array<{ step: Raw; questions: Raw[]; seconds: number }>; env: MakeEnv } {
  const store = new VerseStore({ async getChapter() { return []; } }, ctx.bible.abbr);
  const env = envFromRaw(ctx, store);
  fillStore(ctx, store, env);
  const seed = ctx.seed ?? 1;
  const exclude: string[] = [];
  const steps: Array<{ step: Raw; questions: Raw[]; seconds: number }> = [];
  for (const raw of ctx.section.steps as Raw[]) {
    const step: MakeStep = { key: raw.key, stage: raw.stage, ranges: rng(raw.range), ...(raw.recipe ? { recipe: raw.recipe } : {}) };
    const written = (ctx.section.questions ?? []).filter((q: Raw) => q.step === raw.key && !q.spare);
    const made = makeStepFrom(store, { ctx: env, step, seed: seedFrom(seed), exclude, written: written.length });
    for (const q of made) exclude.push(q.id);
    const questions: Raw[] = [
      ...written.map((q: Raw) => ({ maker: 'written', source: 'written', verses: [q.verses[0][0]], tier: q.tier, id: q.id, ask: q.ask, choices: [q.right, ...q.wrong], correct: 0, form: 'choice' })),
      ...made.map(toReference),
      ...(raw.stage === 'check' ? [{ maker: 'review', source: 'review', count: CHECK_REVIEW, verses: [] }] : []),
    ];
    const seconds = written.length * SECONDS.written! + made.reduce((a, q) => a + secondsOf(q), 0) + (raw.stage === 'check' ? CHECK_REVIEW * SECONDS.review! : 0);
    steps.push({ step: raw, questions, seconds });
  }
  return { steps, env };
}

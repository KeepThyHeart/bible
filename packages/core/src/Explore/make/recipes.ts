/**
 * Which makers a step uses, in which turn and how often at most (design-content.md section 3), and the one entry the
 * step engine calls: `makeForStep`.
 *
 * A step no longer lists fills. Its stage and recipe name a fixed turn of makers; each gets its turn until 14
 * questions or about 290 seconds, with a cap per maker. The turn starts at a different maker in each step. The step's
 * written questions are counted first (`written`). Question sources stay behind this one function:
 * `makeForStep({ ctx, step, seed, exclude, count, kinds })`.
 */
import { seedFrom, shuffled } from '../../Exercises/rng';
import type { BlanksPlay, PlayQuestion } from '../play';
import type { BlankHelp, VerseRange } from '../types';
import { blanksQ } from './blanks';
import { furthestQ } from './furthest';
import { number as numberQ } from './gap';
import { placeQ, whoSaidQ } from './choice';
import type { MakeEnv, MakeStep, MakerName } from './env';
import { order } from './list';
import { Maker } from './maker';
import type { MakerOptions } from './maker';
import { verseOrderQ } from './order';
import { VerseStore } from './rich';
import type { Verse } from './rich';
import { numbersIn } from './lex';
import { slipsQ } from './slips';
import { topicQ } from './topic';

/** Seconds a question takes, by maker; `blanks_<help>` by help. */
export const SECONDS: Readonly<Record<string, number>> = {
  blanks: 30, blanks_bank: 32, blanks_tap: 30, blanks_more: 40, blanks_none: 45, blanks_verse: 70, slips: 35, topic: 35, furthest: 40, verse_order: 40,
  order: 38, place: 22, number: 20, who_said: 22, written: 24, review: 25,
};
export const STEP = { seconds: 290, most: 14, least: 8 } as const;

export interface Recipe { turn: MakerName[]; max: Partial<Record<MakerName, number>>; help?: BlankHelp; review?: number; /** `blanks` takes verses with weight-3 names first. */ namesFirst?: boolean }

export const RECIPES: Readonly<Record<'know' | 'order' | 'names' | 'closer' | 'check', Recipe>> = {
  know: {
    turn: ['blanks', 'topic', 'blanks', 'verse_order', 'who_said', 'blanks', 'order', 'slips', 'blanks', 'furthest', 'verse_order', 'blanks', 'place', 'topic', 'number', 'who_said'],
    max: { blanks: 5, topic: 2, verse_order: 2, order: 1, slips: 1, furthest: 1, who_said: 2, place: 1, number: 1 }, help: 'tap',
  },
  order: {
    turn: ['order', 'verse_order', 'topic', 'order', 'verse_order', 'furthest', 'place', 'order', 'verse_order', 'blanks', 'topic', 'order', 'furthest', 'place', 'blanks', 'verse_order'],
    max: { order: 4, verse_order: 4, furthest: 2, topic: 2, place: 2, blanks: 2 }, help: 'more',
  },
  names: {
    turn: ['blanks', 'who_said', 'blanks', 'number', 'topic', 'blanks', 'who_said', 'place', 'blanks', 'number', 'furthest', 'who_said', 'topic', 'verse_order', 'place'],
    max: { blanks: 4, who_said: 3, number: 2, topic: 2, place: 2, furthest: 1, verse_order: 1 }, help: 'more', namesFirst: true,
  },
  closer: {
    turn: ['topic', 'blanks', 'topic', 'furthest', 'blanks', 'topic', 'place', 'blanks', 'verse_order', 'topic', 'blanks', 'furthest', 'place', 'slips', 'verse_order', 'order'],
    max: { topic: 4, blanks: 4, furthest: 2, place: 2, verse_order: 2, slips: 1, order: 1 }, help: 'more',
  },
  check: {
    turn: ['blanks', 'topic', 'place', 'order', 'who_said', 'blanks', 'verse_order', 'furthest', 'number', 'topic', 'blanks'],
    max: { blanks: 3, topic: 2, order: 1, verse_order: 1, furthest: 1, place: 1, who_said: 1, number: 1 }, help: 'more', review: 6,
  },
};

/** Made questions that a `check` step adds from the section's earlier questions (the controller draws them, missed ones first). */
export const CHECK_REVIEW = 6;

/** The recipe a step follows, or null for stages with their own rule (`verses`, `connect`). */
export function recipeOf(step: Pick<MakeStep, 'stage' | 'recipe'>): Recipe | null {
  if (step.stage === 'know' || step.stage === 'check') return RECIPES[step.stage];
  if (step.stage === 'understand') return RECIPES[step.recipe === 'closer' || step.recipe === 'names' ? step.recipe : 'order'];
  return null;
}

type Fn = (m: Maker, range: readonly VerseRange[], help: BlankHelp) => PlayQuestion | null;
export const MAKERS: Readonly<Record<MakerName, Fn>> = {
  blanks: (m, r, help) => blanksQ(m, r, help),
  slips: (m, r) => slipsQ(m, r),
  topic: (m, r) => topicQ(m, r),
  order: (m, r) => order(m, r),
  verse_order: (m, r) => verseOrderQ(m, r),
  furthest: (m) => furthestQ(m),
  who_said: (m, r) => whoSaidQ(m, r),
  place: (m, r) => placeQ(m, r),
  number: (m, r) => numberQ(m, r),
};

export const secondsOf = (q: PlayQuestion): number => {
  const k = q.maker ?? (q.form === 'blanks' ? 'blanks' : 'written');
  if (k === 'blanks' && q.form === 'blanks') return SECONDS[`blanks_${q.help}`] ?? SECONDS.blanks!;
  return SECONDS[k] ?? SECONDS.written!;
};

export interface ForStepInput {
  ctx: MakeEnv;
  step: MakeStep;
  seed: number;
  /** Ids of questions already made in this section; their counts carry over (caps per verse, answer, line). */
  exclude?: Iterable<string>;
  /** At most this many made questions. */
  count?: number;
  /** Only these makers (the turn skips the rest). */
  kinds?: readonly MakerName[];
  /** Written questions the step already has: they take room and time before made ones. */
  written?: number;
  /** What the step's written questions teach: no topic is asked on these verses. */
  told?: readonly VerseRange[];
  /** The harder forms. */
  harder?: boolean;
  /** Section review: only the third of the verses, lines and entries that hash to this. */
  part?: 0 | 1 | 2;
  /** Overrides the recipe's help for `blanks`. */
  help?: BlankHelp;
  /** The official version's verses (`ctx.fill`); omitted when the open version's store holds them. */
  fillStore?: VerseStore;
}

const strHash = (s: string): number => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

/** The store of the open version, and that of the official one (the same store when they are one version). */
export function storesFor(env: MakeEnv): { store: VerseStore; fillStore: VerseStore } {
  const store = new VerseStore(env.text, env.translation);
  const fillStore = env.fill && env.fill.translation !== env.translation ? new VerseStore(env.text, env.fill.translation) : store;
  return { store, fillStore };
}

/** Loads what the makers read synchronously: the section's chapters (both versions), connected passages, and the badge's other sections. */
export async function prepare(env: MakeEnv, store: VerseStore, need: { connected?: boolean } = {}, fillStore: VerseStore = store): Promise<void> {
  await store.ensure(env.section.ranges);
  // The whole badge's text: the makers' glue check reads its words (a glued word's parts may stand in another section).
  for (const s of env.badge.def.sections) await store.ensure(s.ranges);
  const connected = (env.section.connected ?? []).map((r) => ({ start: r.start, end: Math.min(r.end, r.start + 5) }));
  if (need.connected) await store.ensure(connected);
  if (fillStore !== store && env.fill) {
    try {
      await fillStore.ensure(env.section.ranges);
      if (need.connected) await fillStore.ensure(connected);
    } catch {
      // The official version cannot be read now (offline): this run is made from the open one.
      delete env.fill;
    }
  }
}

/** Questions made for one step: its turn of makers until the time or the count is used up. */
export async function makeForStep(i: ForStepInput): Promise<PlayQuestion[]> {
  const { ctx: env, step } = i;
  const { store, fillStore } = storesFor(env);
  await prepare(env, store, { connected: step.stage === 'connect' }, fillStore);
  return makeStepFrom(store, { ...i, fillStore });
}

/** The same over verses already in `store` (nothing is fetched): what the preview and the checks use. */
export function makeStepFrom(store: VerseStore, i: ForStepInput): PlayQuestion[] {
  const { ctx: env, step } = i;
  const recipe = recipeOf(step);
  const idx = Math.max(0, (env.section.steps ?? []).findIndex((s) => s.key === step.key));
  const m = new Maker(env, store, { seed: seedFrom(i.seed, strHash(step.key)), exclude: i.exclude, harder: i.harder, part: i.part, fillStore: i.fillStore, namesFirst: recipe?.namesFirst } satisfies MakerOptions);
  m.startStep();
  m.told = (i.told ?? []).filter((r) => r.end - r.start < 3);
  m.titleNumbers = new Set(numbersIn(env.stepTitles[step.key] ?? '').map((x) => x.value));
  const out: PlayQuestion[] = [];
  const written = i.written ?? 0;
  const limit = i.count ?? Infinity;
  const allowed = (n: MakerName) => !i.kinds || i.kinds.length === 0 || i.kinds.includes(n);
  const add = (q: PlayQuestion | null): boolean => { if (q && out.length < limit) { out.push(q); return true; } return false; };
  const time = () => written * SECONDS.written! + out.reduce((a, q) => a + secondsOf(q), 0);
  const size = () => written + out.length;
  const range = step.ranges.length ? step.ranges : env.section.ranges;
  const full = () => out.length >= limit;
  const keyHelp = (h?: BlankHelp): BlankHelp => i.help ?? h ?? 'tap';

  if (step.stage === 'verses') {
    const key = store.list(env.section.keyVerses);
    const memory = step.recipe === 'memory';
    const room = () => !full() && time() < (memory ? 380 : 320) && size() < STEP.most;
    const each = (vs: Verse[], f: (v: Verse) => PlayQuestion | null) => { for (const v of vs) if (room()) add(f(v)); };
    const blanks = (help: BlankHelp) => (v: Verse) => blanksQ(m, null, i.help ?? help, [v]);
    // The second variant when it is free, else the first free one.
    const slip = (variant: number) => (v: Verse) => slipsQ(m, null, [v], variant) ?? slipsQ(m, null, [v]);
    if (memory) {
      each(key, blanks('more')); each(key, slip(2));
      each(key.filter((v) => (m.source(v.id) ? m.countWords(m.source(v.id)!.verse.text) : 99) <= 25).slice(0, 2), (v) => blanksQ(m, null, 'none', [v]));
    } else {
      each(key, blanks('tap')); each(key, slip(1)); each(key, blanks('tap'));
    }
    const others = shuffled(m.verses.filter((v) => !key.includes(v) && m.pickable(v.id)), m.rng);
    for (const v of others) { if (size() >= STEP.least + 1 || full()) break; if (room()) add(blanks(memory ? 'more' : 'tap')(v)); }
  } else if (step.stage === 'connect') {
    const vs = shuffled(store.list((env.section.connected ?? []).map((r) => ({ start: r.start, end: Math.min(r.end, r.start + 5) }))), m.rng);
    const enough = () => time() >= STEP.seconds || size() >= 12 || full();
    for (const f of [(v: Verse) => blanksQ(m, null, keyHelp('tap'), [v]), (v: Verse) => slipsQ(m, null, [v])]) for (const v of vs) if (!enough() && (m.stepShown.get(v.id) ?? 0) < 2) add(f(v));
    for (const n of ['topic', 'furthest', 'verse_order'] as const) if (size() < 10 && !enough() && allowed(n)) add(MAKERS[n](m, range, 'more'));
  } else if (recipe) {
    const count: Partial<Record<MakerName, number>> = {};
    const help = i.help ?? recipe.help ?? 'tap';
    const review = step.stage === 'check' ? (recipe.review ?? 0) : 0;
    const before = (env.section.steps ?? []).slice(0, idx).filter((s) => s.stage === 'know').flatMap((s) => s.ranges);
    let dry = 0;
    for (let k = 0; dry < recipe.turn.length && k < 200 && time() + review * SECONDS.review! < STEP.seconds + (review ? 60 : 0) && size() + review < STEP.most + (review ? 1 : 0) && !full(); k++) {
      const n = recipe.turn[(k + idx * 3) % recipe.turn.length]!;
      if (!allowed(n) || (count[n] ?? 0) >= (recipe.max[n] ?? 0)) { dry++; continue; }
      // While the passage is still being read: where a verse stands is asked of the parts read before this one, and the three
      // verses that stand together come from what has been read.
      let q: PlayQuestion | null;
      if (step.stage === 'know' && n === 'place') q = before.length ? placeQ(m, before) : null;
      else if (step.stage === 'know' && n === 'furthest') q = furthestQ(m, range, [...before, ...range]);
      else q = MAKERS[n](m, range, help);
      if (q && add(q)) { count[n] = (count[n] ?? 0) + 1; dry = 0; } else dry++;
    }
  }
  // A step that came out thin (few verses, or verses not to be asked) is filled from the whole passage.
  const review = step.stage === 'check' ? (RECIPES.check.review ?? 0) : 0;
  if (!full() && size() + review < STEP.least + 1) {
    const count: Partial<Record<MakerName, number>> = {};
    for (const n of [...RECIPES.order.turn, ...RECIPES.closer.turn]) {
      if (size() + review >= STEP.least + 1 || time() > 400 || full()) break;
      if ((count[n] ?? 0) >= 2 || !allowed(n) || (n === 'furthest' && out.filter((q) => q.maker === n).length >= 2)) continue;
      if (add(MAKERS[n](m, env.section.ranges, keyHelp()))) count[n] = (count[n] ?? 0) + 1;
    }
  }
  return out;
}

export const isBlanks = (q: PlayQuestion): q is BlanksPlay => q.form === 'blanks';

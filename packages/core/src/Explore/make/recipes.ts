/**
 * Which makers a step uses, in which turn and how often at most, and the one entry the step engine calls: `makeForStep`.
 *
 * A step lists no questions of its own besides the written ones. Its stage names a fixed turn of makers; each gets its turn until
 * the stage's count is reached. The written questions are counted first (`written`). Every stage asks in its own way: the
 * order of events (`outline`), a closer look at one part (`know`), what stands where and elsewhere (`connect`), key verses by heart
 * (`verses`), and a light sample of all of it (`check`, the Review). Question sources stay behind this one function.
 */
import { seedFrom, shuffled } from '../../Exercises/rng';
import type { BlanksPlay, PlayQuestion } from '../play';
import { rangesContain } from '../ranges';
import type { BlankHelp, StepStage, VerseRange } from '../types';
import { blanksQ } from './blanks';
import { furthestQ } from './furthest';
import { number as numberQ } from './gap';
import { placeQ, whoSaidQ } from './choice';
import type { MakeEnv, MakeStep, MakerName } from './env';
import { order } from './list';
import { Maker } from './maker';
import type { MakerOptions } from './maker';
import { verseOrderQ } from './order';
import { orderAll, orderMixed, outlineQs, partQ } from './outline';
import { VerseStore } from './rich';
import type { Verse } from './rich';
import { numbersIn } from './lex';
import { slipsQ } from './slips';
import { sortByHand, sortLines, sortQ, sortVersesQ } from './sort';
import { topicQ } from './topic';

/** Seconds a question takes, by maker; `blanks_<help>` by help. */
export const SECONDS: Readonly<Record<string, number>> = {
  blanks: 30, blanks_bank: 32, blanks_tap: 30, blanks_more: 40, blanks_none: 45, blanks_verse: 70, slips: 35, topic: 35, furthest: 40, verse_order: 40,
  order: 38, place: 22, part: 15, number: 20, who_said: 22, sort: 50, written: 24, review: 25,
};
export const STEP = { seconds: 290, least: 4 } as const;
/** Most questions of a step, written ones included, by stage (the Review's misses come on top). */
export const STEP_MOST: Readonly<Record<StepStage, number>> = { outline: 9, know: 9, understand: 10, connect: 9, verses: 12, check: 6 };
/** A part of a few verses only, and a short section whose one part starts with the order. */
const KNOW_SMALL = 7, WHOLE_MOST = 13;

export interface Recipe { turn: MakerName[]; max: Partial<Record<MakerName, number>>; help?: BlankHelp; /** `blanks` takes verses with weight-3 names first. */ namesFirst?: boolean }

export const RECIPES: Readonly<Record<'know' | 'order' | 'names' | 'closer' | 'check', Recipe>> = {
  know: {
    turn: ['blanks', 'topic', 'who_said', 'blanks', 'verse_order', 'blanks', 'topic', 'number', 'blanks', 'who_said'],
    max: { blanks: 4, topic: 2, verse_order: 1, who_said: 2, number: 1 }, help: 'tap',
  },
  // The three `understand` recipes of older modules.
  order: { turn: ['order', 'verse_order', 'topic', 'furthest', 'place'], max: { order: 3, verse_order: 3, topic: 1, furthest: 2, place: 2 }, help: 'more' },
  names: { turn: ['blanks', 'who_said', 'number', 'topic', 'place'], max: { blanks: 4, who_said: 3, number: 2, topic: 1, place: 1 }, help: 'more', namesFirst: true },
  closer: { turn: ['topic', 'blanks', 'furthest', 'place', 'verse_order'], max: { topic: 3, blanks: 3, furthest: 1, place: 1, verse_order: 1 }, help: 'more' },
  check: {
    turn: ['order', 'blanks', 'sort', 'topic', 'blanks', 'who_said', 'number', 'verse_order'],
    max: { order: 1, blanks: 2, topic: 1, sort: 1, who_said: 1, number: 1, verse_order: 1 }, help: 'more',
  },
};

/** In place of the topics and verses to order that a step does not have. */
const IN_PLACE: Recipe = { turn: ['blanks', 'who_said', 'verse_order', 'number'], max: { blanks: 2, who_said: 1, verse_order: 1, number: 1 } };

/** The recipe a step follows, or null for stages with their own rule (`outline`, `verses`, `connect`). */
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
  part: (m) => partQ(m),
  sort: (m, r) => sortQ(m, r),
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
  const m = new Maker(env, store, { seed: seedFrom(i.seed, strHash(step.key)), exclude: i.exclude, harder: i.harder, part: i.part, fillStore: i.fillStore, namesFirst: recipe?.namesFirst } satisfies MakerOptions);
  m.startStep();
  m.told = (i.told ?? []).filter((r) => r.end - r.start < 3);
  m.titleNumbers = new Set(numbersIn(env.stepTitles[step.key] ?? '').map((x) => x.value));
  const out: PlayQuestion[] = [];
  const written = i.written ?? 0;
  const limit = i.count ?? Infinity;
  const allowed = (n: MakerName) => !i.kinds || i.kinds.length === 0 || i.kinds.includes(n);
  const range = step.ranges.length ? step.ranges : env.section.ranges;
  const verses = store.list(range).length;
  const whole = step.stage === 'know' && step.recipe === 'whole';
  const most = whole ? WHOLE_MOST : step.stage === 'know' && verses < 6 ? KNOW_SMALL : STEP_MOST[step.stage];
  const size = () => written + out.length;
  const full = () => out.length >= limit || size() >= most;
  const add = (q: PlayQuestion | null): boolean => { if (q && !full()) { out.push(q); return true; } return false; };
  const keyHelp = (h?: BlankHelp): BlankHelp => i.help ?? h ?? 'tap';
  /** Runs the turn until the count is reached or nothing more comes. */
  const turn = (r: Recipe, rs: readonly VerseRange[], help: BlankHelp, upTo = Infinity) => {
    const count: Partial<Record<MakerName, number>> = {};
    for (let k = 0, dry = 0; dry < r.turn.length && !full() && size() < upTo; k++) {
      const n = r.turn[k % r.turn.length]!;
      const q = allowed(n) && (count[n] ?? 0) < (r.max[n] ?? 0) ? (n === 'order' ? (m.ordered().length > 7 ? orderMixed(m) : orderAll(m)) : MAKERS[n](m, rs, help)) : null;
      if (add(q)) { count[n] = (count[n] ?? 0) + 1; dry = 0; } else dry++;
    }
  };

  // The classifications written for this step; for the order step one of them replaces sorting the outline's lines.
  const byHand = allowed('sort') ? (env.sorts ?? []).filter((s) => s.step === step.key).map((s) => s.key) : [];
  const hand = () => { for (const k of byHand) add(sortByHand(m, k)); };

  if (step.stage === 'outline') {
    out.push(...outlineQs(m, Math.min(limit, most - written), false, () => { const q = byHand.map((k) => sortByHand(m, k)).filter((x) => !!x); return q.length ? q : [sortLines(m)]; }));
    // No list in this language: the verses themselves.
    while (out.length < STEP.least && !full() && add(verseOrderQ(m, range)));
    // A list of few lines: once more in another choice, for a step of fewer questions is left out.
    while (out.length < STEP.least && !full() && add(orderMixed(m, 4, true)));
  } else if (step.stage === 'verses') {
    const key = store.list(env.section.keyVerses);
    const memory = step.recipe === 'memory';
    // Shown beside another key verse is no reason to leave one out here.
    const blanks = (help: BlankHelp) => (v: Verse) => { m.stepContext.clear(); return blanksQ(m, null, i.help ?? help, [v]); };
    // The second variant when it is free, else the first free one.
    const slip = (variant: number) => (v: Verse) => { m.stepContext.clear(); return slipsQ(m, null, [v], variant) ?? slipsQ(m, null, [v]); };
    for (const f of memory ? [blanks('more'), slip(2)] : [blanks('tap'), slip(1)]) for (const v of key) add(f(v));
    // A key verse that cannot be cut into slips is asked with more words hidden.
    for (const v of key) if (size() < STEP.least) add(blanks('more')(v));
  } else if (step.stage === 'connect') {
    const vs = shuffled(store.list((env.section.connected ?? []).map((r) => ({ start: r.start, end: Math.min(r.end, r.start + 5) }))), m.rng);
    const some = (f: (v: Verse) => PlayQuestion | null, n: number) => { let got = 0; for (const v of vs) if (got < n && (m.stepShown.get(v.id) ?? 0) === 0 && add(f(v))) got++; };
    // What a written question of the step shows is not asked again as a gap.
    const toldHere = (v: Verse) => (i.told ?? []).some((r) => v.id >= r.start && v.id <= r.end);
    vs.splice(0, vs.length, ...vs.filter((v) => !toldHere(v)));
    some((v) => blanksQ(m, null, keyHelp('tap'), [v]), 2);
    // The verses cut by hand first: those are the ones worth knowing.
    vs.sort((a, b) => Number(!env.fill?.blanks.slips?.[a.id]?.length) - Number(!env.fill?.blanks.slips?.[b.id]?.length));
    some((v) => slipsQ(m, null, [v]), 1);
    hand();
    if (allowed('sort') && !out.some((q) => q.maker === 'sort')) add(sortVersesQ(m, env.section.ranges));
    turn({ turn: ['furthest', 'verse_order', 'furthest'], max: { furthest: 2, verse_order: 1 } }, env.section.ranges, keyHelp('more'));
    // Little to connect: another look at the passage itself.
    if (size() < STEP.least) turn(RECIPES.closer, env.section.ranges, keyHelp('more'), STEP.least);
  } else if (recipe) {
    const help = i.help ?? recipe.help ?? 'tap';
    if (whole) out.push(...outlineQs(m, Math.min(limit, 4), true));
    hand();
    if (step.stage === 'know') {
      // Each verse is filled in once on the way, and the key verses have a step of their own.
      for (const v of env.section.steps?.some((s) => s.stage === 'verses') ? store.list(env.section.keyVerses) : []) m.noAsk.add(v.id);
      for (const v of m.verses) if ([1, 2, 3].some((n) => m.used.has(`blanks-tap:${v.id}:${n}`)) || rangesContain(m.told, v.id)) m.noAsk.add(v.id);
    }
    m.once = step.stage === 'know' || step.stage === 'check';
    m.noRepeat = true;
    turn(recipe, range, help);
    // Topics are few, and verses already put in order are not asked so again: what the step lacks of both comes from the kinds
    // every passage has, on other verses.
    const made = (k: MakerName) => out.filter((q) => q.maker === k).length;
    const lacking = (recipe.max.topic ?? 0) - made('topic') + (made('verse_order') ? 0 : 1);
    if (!whole && (step.stage === 'know' || step.stage === 'check') && allowed('topic') && lacking > 0) turn(IN_PLACE, range, help, size() + lacking);
    m.noRepeat = false;
    // A part of few verses: the key verses after all, then the verses around it.
    if (step.stage === 'know' && size() < STEP.least + 2) { m.noAsk.clear(); turn(recipe, range, help, STEP.least + 2); }
    // One look at the order is enough for a Review.
    const rest = step.stage === 'check' && made('order') ? { ...recipe, turn: recipe.turn.filter((n) => n !== 'order') } : recipe;
    if (size() < STEP.least) turn(rest, range, help, STEP.least);
    // A passage of a few verses: a Review of one question is none.
    if (step.stage === 'check' && size() < 3) turn({ ...recipe, turn: ['blanks', 'topic', 'who_said'] }, range, help, 3);
    if (step.stage === 'check' && size() === 0 && allowed('order')) add(orderMixed(m, 5, true));
    if (size() < STEP.least && step.stage !== 'check') turn(RECIPES.order, env.section.ranges, help, STEP.least + 1);
  }
  return out;
}

export const isBlanks = (q: PlayQuestion): q is BlanksPlay => q.form === 'blanks';

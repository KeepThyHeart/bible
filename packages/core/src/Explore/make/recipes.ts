/**
 * Which makers a step uses, in which turn and how often at most (design-content.md section 3), and the one entry the
 * step engine calls: `makeForStep`. Ported from `RECIPES` and `makeSection` in `round2/lib/makers.mjs`.
 *
 * A step no longer lists fills. Its stage and recipe name a fixed turn of makers; each gets its turn until 14
 * questions or about 290 seconds, with a cap per maker. The turn starts at a different maker in each step. The step's
 * written questions are counted first (`written`). Question sources stay behind this one function:
 * `makeForStep({ ctx, step, seed, exclude, count, kinds })`.
 */
import { seedFrom, shuffled } from '../../Exercises/rng';
import type { BlanksPlay, PlayQuestion } from '../play';
import type { BlankHelp, VerseRange } from '../types';
import { name as nameQ, number as numberQ } from './gap';
import { blanksQ } from './blanks';
import { placeQ, whoSaidQ } from './choice';
import type { MakeEnv, MakeStep, MakerName } from './env';
import { after, before, first, last, order, tells, which_verse } from './list';
import { Maker } from './maker';
import type { MakerOptions } from './maker';
import { next } from './next';
import { oddQ, verseOrderQ } from './order';
import { pieces } from './pieces';
import { VerseStore } from './rich';
import type { Verse } from './rich';

/** Seconds a question takes, by maker; `blanks_<help>` by help. */
export const SECONDS: Readonly<Record<string, number>> = {
  blanks: 30, blanks_letters: 40, blanks_none: 45, blanks_verse: 70, next: 25, verse_order: 40, pieces: 32, place: 22, odd: 40, name: 22,
  number: 20, who_said: 22, tells: 24, which_verse: 35, after: 18, before: 18, first: 20, last: 20, order: 38, written: 24, review: 25,
};
export const STEP = { seconds: 290, most: 14, least: 8 } as const;

export interface Recipe { turn: MakerName[]; max: Partial<Record<MakerName, number>>; help?: BlankHelp; review?: number }

export const RECIPES: Readonly<Record<'know' | 'order' | 'names' | 'closer' | 'check', Recipe>> = {
  know: { turn: ['name', 'tells', 'blanks', 'number', 'after', 'name', 'next', 'who_said', 'blanks', 'order', 'name', 'which_verse', 'tells', 'before', 'verse_order', 'pieces', 'next', 'blanks', 'first'], max: { pieces: 1, name: 4, number: 2, tells: 2, blanks: 3, next: 2, who_said: 1, after: 1, before: 1, order: 1, which_verse: 1, verse_order: 1, first: 1 } },
  order: { turn: ['order', 'pieces', 'place', 'after', 'first', 'before', 'which_verse', 'last', 'order', 'place', 'verse_order', 'after', 'before', 'tells', 'first', 'last', 'next'], max: { order: 3, pieces: 2, place: 3, after: 3, before: 3, first: 2, last: 2, which_verse: 1, verse_order: 2, tells: 1, next: 1 } },
  names: { turn: ['name', 'number', 'who_said', 'place', 'name', 'blanks', 'number', 'name', 'odd', 'who_said', 'name', 'place', 'tells', 'next'], max: { name: 5, number: 3, who_said: 2, place: 2, blanks: 2, odd: 1, tells: 2, next: 2 }, help: 'letters' },
  closer: { turn: ['which_verse', 'blanks', 'place', 'next', 'before', 'name', 'which_verse', 'blanks', 'last', 'place', 'next', 'order', 'pieces', 'tells', 'after'], max: { pieces: 1, which_verse: 2, blanks: 3, place: 2, next: 3, before: 2, after: 2, name: 2, last: 1, order: 1, tells: 2 }, help: 'letters' },
  check: { turn: ['place', 'order', 'name', 'after', 'blanks', 'tells', 'number', 'last', 'next', 'before', 'name', 'which_verse', 'first'], max: { place: 2, order: 1, name: 2, after: 1, before: 1, blanks: 1, tells: 1, number: 1, last: 1, first: 1, next: 1, which_verse: 1 }, help: 'none', review: 6 },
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
  next: (m, r) => next(m, r),
  verse_order: (m, r) => verseOrderQ(m, r),
  pieces: (m, r) => pieces(m, r),
  place: (m, r) => placeQ(m, r),
  odd: (m, r) => oddQ(m, r),
  name: (m, r) => nameQ(m, r),
  number: (m, r) => numberQ(m, r),
  who_said: (m, r) => whoSaidQ(m, r),
  tells: (m, r) => tells(m, r),
  which_verse: (m, r) => which_verse(m, r),
  after: (m, r) => after(m, r),
  before: (m, r) => before(m, r),
  first: (m, r) => first(m, r),
  last: (m, r) => last(m, r),
  order: (m, r) => order(m, r),
};

export const secondsOf = (q: PlayQuestion): number => {
  const k = q.maker ?? (q.form === 'blanks' ? 'blanks' : 'written');
  if (k === 'blanks' && q.form === 'blanks' && q.help !== 'bank') return SECONDS[`blanks_${q.help}`]!;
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
  /** The harder forms. */
  harder?: boolean;
  /** Section review: only the third of the verses, lines and entries that hash to this. */
  part?: 0 | 1 | 2;
  /** Overrides the recipe's help for `blanks`. */
  help?: BlankHelp;
}

const strHash = (s: string): number => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

/** Loads what the makers read synchronously: the section's chapters, connected passages, and other sections for `odd`. */
export async function prepare(env: MakeEnv, store: VerseStore, need: { odd?: boolean; connected?: boolean } = {}): Promise<void> {
  await store.ensure(env.section.ranges);
  // The whole badge's text: the makers' glue check reads its words (a glued word's parts may stand in another section).
  for (const s of env.badge.def.sections) await store.ensure(s.ranges);
  if (need.connected) await store.ensure((env.section.connected ?? []).map((r) => ({ start: r.start, end: Math.min(r.end, r.start + 5) })));
  if (need.odd) {
    // A few other sections of the badge, chosen by the section key so the run is the same every time.
    const others = env.badge.def.sections.filter((s) => !s.required && s.key !== env.section.key);
    const pick = shuffled(others, ((seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; })(strHash(env.section.key) >>> 0)).slice(0, 3);
    for (const s of pick) await store.ensure(s.ranges);
  }
}

/** Questions made for one step: its turn of makers until the time or the count is used up. */
export async function makeForStep(i: ForStepInput): Promise<PlayQuestion[]> {
  const { ctx: env, step } = i;
  const store = new VerseStore(env.text, env.translation);
  const names: MakerName[] = recipeOf(step)?.turn ?? [];
  await prepare(env, store, { odd: names.includes('odd') || step.stage === 'connect' || step.stage === 'check', connected: step.stage === 'connect' });
  return makeStepFrom(store, i);
}

/** The same over verses already in `store` (nothing is fetched): what the preview and the checks use. */
export function makeStepFrom(store: VerseStore, i: ForStepInput): PlayQuestion[] {
  const { ctx: env, step } = i;
  const recipe = recipeOf(step);
  const idx = Math.max(0, (env.section.steps ?? []).findIndex((s) => s.key === step.key));
  const m = new Maker(env, store, { seed: seedFrom(i.seed, strHash(step.key)), exclude: i.exclude, harder: i.harder, part: i.part } satisfies MakerOptions);
  m.startStep();
  const out: PlayQuestion[] = [];
  const written = i.written ?? 0;
  const limit = i.count ?? Infinity;
  const allowed = (n: MakerName) => !i.kinds || i.kinds.length === 0 || i.kinds.includes(n);
  const add = (q: PlayQuestion | null): boolean => { if (q && out.length < limit) { out.push(q); return true; } return false; };
  const time = () => written * SECONDS.written! + out.reduce((a, q) => a + secondsOf(q), 0);
  const size = () => written + out.length;
  const range = step.ranges.length ? step.ranges : env.section.ranges;
  const full = () => out.length >= limit;
  const keyHelp = (h?: BlankHelp): BlankHelp => i.help ?? h ?? 'letters';

  if (step.stage === 'verses') {
    const key = store.list(env.section.keyVerses);
    const memory = step.recipe === 'memory';
    const room = () => !full() && time() < (memory ? 380 : 320) && size() < STEP.most;
    const each = (vs: Verse[], f: (v: Verse) => PlayQuestion | null) => { for (const v of vs) if (room()) add(f(v)); };
    const once = (help: BlankHelp) => (v: Verse) => (m.used.has(`blanks-${help}:${v.id}`) ? null : blanksQ(m, null, help, [v]));
    const piece = (v: Verse) => pieces(m, null, [v]);
    if (memory) {
      each(key, once('letters')); each(key, once('none'));
      each(key.filter((v) => m.countWords(v.text) <= 25).slice(0, 2), once('verse'));
      each(key, piece);
    } else {
      each(key, once('bank')); each(key, piece); each(key.slice(0, 4), once('letters'));
    }
    const others = shuffled(m.verses.filter((v) => !key.includes(v) && m.pickable(v.id)), m.rng);
    const help = memory ? 'none' : 'letters';
    for (const v of others) { if (size() >= STEP.least + 1 || full()) break; if (room()) add(once(help)(v) ?? piece(v)); }
  } else if (step.stage === 'connect') {
    const vs = shuffled(store.list((env.section.connected ?? []).map((r) => ({ start: r.start, end: Math.min(r.end, r.start + 5) }))), m.rng);
    const enough = () => time() >= STEP.seconds || size() >= 12 || full();
    for (const f of [(v: Verse) => blanksQ(m, null, 'bank', [v]), (v: Verse) => pieces(m, null, [v]), (v: Verse) => blanksQ(m, null, 'letters', [v])]) for (const v of vs) if (!enough() && (m.stepShown.get(v.id) ?? 0) < 2) add(f(v));
    for (const n of [...RECIPES.closer.turn, ...RECIPES.order.turn]) if (size() < 10 && !enough() && allowed(n)) add(MAKERS[n](m, range, 'letters'));
  } else if (recipe) {
    const count: Partial<Record<MakerName, number>> = {};
    const help = i.help ?? recipe.help ?? (idx >= (env.section.steps ?? []).filter((x) => x.stage === 'know').length * 0.6 ? 'letters' : 'bank');
    const review = step.stage === 'check' ? (recipe.review ?? 0) : 0;
    let dry = 0;
    for (let k = 0; dry < recipe.turn.length && k < 200 && time() + review * SECONDS.review! < STEP.seconds + (review ? 60 : 0) && size() + review < STEP.most + (review ? 1 : 0) && !full(); k++) {
      const n = recipe.turn[(k + idx * 3) % recipe.turn.length]!;
      if (!allowed(n) || (count[n] ?? 0) >= (recipe.max[n] ?? 0)) { dry++; continue; }
      const q = MAKERS[n](m, range, help);
      if (q && add(q)) { count[n] = (count[n] ?? 0) + 1; dry = 0; } else dry++;
    }
  }
  // A step that came out thin (few verses, or verses not to be asked) is filled from the whole passage.
  const review = step.stage === 'check' ? (RECIPES.check.review ?? 0) : 0;
  if (!full() && size() + review < STEP.least + 1) {
    const count: Partial<Record<MakerName, number>> = {};
    for (const n of [...RECIPES.order.turn, ...RECIPES.closer.turn]) {
      if (size() + review >= STEP.least + 1 || time() > 400 || full()) break;
      if ((count[n] ?? 0) >= 2 || !allowed(n)) continue;
      if (add(MAKERS[n](m, env.section.ranges, keyHelp()))) count[n] = (count[n] ?? 0) + 1;
    }
  }
  return out;
}

export const isBlanks = (q: PlayQuestion): q is BlanksPlay => q.form === 'blanks';

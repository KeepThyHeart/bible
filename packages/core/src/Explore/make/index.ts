/**
 * Made questions (design section 2): blanks, place, who_said, verse_order and (older modules) odd, made from the open
 * Bible version. Entry points: `makeQuestion` (one), `makeMany` (a step's fill), `regenerateBlanks` (the step
 * engine's return after a miss). A text port that throws (network) makes these reject; a verse the version lacks
 * gives null.
 *
 * Ids (the keys of stored `misses` rows, so stable for the same verse or quote): `blanks.<verseId>` (with
 * `.<help>` appended only when `blanks.<verseId>` is already taken in the run's `used` set), `place.<verseId>`,
 * `who_said.<quoteKey>`, `verse_order.<firstVerseId>`, `odd.<sectionKey>.<oddVerseId>`.
 */
import type { PlayQuestion } from '../play';
import type { FillSpec } from '../types';
import { makeBlanks } from './blanks';
import { makePlace, makeWhoSaid } from './choice';
import { makeOdd, makeVerseOrder } from './order';
import type { MakeContext, MakeOptions, MakeSpec } from './types';

export type { MakeContext, MakeOptions, MakeSpec } from './types';
export { regenerateBlanks, blanksId, blanksIdOf, pickHidden, blankCount, normHelp, BLANK_MIN_WORDS, VERSE_HELP_MAX_WORDS, MAX_BLANK_RUN } from './blanks';
export { DEFAULT_SLIPS, SLIPS_MAX_WORDS, cutSlips } from './slips';
export type { CutOptions } from './slips';
export { PLACE_MAX_WORDS, similarity } from './choice';
export { Lexicon } from './lex';

/** Make one question of `spec.kind`, or null when nothing fits (no unused verse, text missing, too few titles or speakers). */
export function makeQuestion(ctx: MakeContext, spec: MakeSpec, opts: MakeOptions = {}): Promise<PlayQuestion | null> {
  switch (spec.kind) {
    case 'blanks': return makeBlanks(ctx, spec);
    case 'place': return makePlace(ctx, spec, opts);
    case 'who_said': return makeWhoSaid(ctx, spec, opts);
    case 'verse_order': return makeVerseOrder(ctx, spec);
    case 'odd': return makeOdd(ctx, spec, opts);
    default: return Promise.resolve(null);
  }
}

/** A step's fill: each spec `count` times, in order. `review` specs are skipped (the controller fills those). Stops a spec early when nothing more fits. */
export async function makeMany(ctx: MakeContext, fill: readonly FillSpec[], opts: MakeOptions = {}): Promise<PlayQuestion[]> {
  const out: PlayQuestion[] = [];
  for (const f of fill) {
    if (f.kind === 'review') continue;
    const spec: MakeSpec = { kind: f.kind, ...(f.help ? { help: f.help } : {}), ...(f.from ? { from: f.from } : {}) };
    for (let i = 0; i < f.count; i++) {
      const q = await makeQuestion(ctx, spec, opts);
      if (!q) break;
      out.push(q);
    }
  }
  return out;
}

// ---- the app-made content model (design-content.md): one source of questions behind one function ----
export { makeForStep, makeStepFrom, prepare, storesFor, recipeOf, RECIPES, STEP, STEP_MOST, SECONDS, MAKERS, secondsOf } from './recipes';
export type { ForStepInput, Recipe } from './recipes';
export { partLines, partRanges, orderMixed } from './outline';
export { sortQ, sortLines, sortVerses, sortByHand, sortOf } from './sort';
export { makeSectionReview, makeBadgeReview, replaySeed } from './reviews';
export type { ReviewInput, BadgeReviewInput } from './reviews';
export { ENGLISH_PROMPTS, promptsFrom } from './prompts';
export type { Prompts } from './prompts';
export { MAKER_NAMES, SOURCE } from './env';
export type { MakeEnv, MakeStep, MakerName } from './env';
export { Maker } from './maker';
export { VerseStore, richOf, spansFromHtml, excerpt, plain } from './rich';
export type { Verse } from './rich';
export { numbersIn, showNumber, ENGLISH_SMALL_WORDS, GAP } from './lex';

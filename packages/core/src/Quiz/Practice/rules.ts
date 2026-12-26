/** Tunable constants of Quiz Practice (round 3). Defaults; tuned by play. */
import type { DetailLevel } from './types';

/** Lists longer than this get the easier "fill a gap" step until they are learned. */
export const GAP_ABOVE = 4;
/**
 * Whether orderings may use "Order from the start" (pick which card comes next). Off: every ordering is arranged
 * with the arrows. When on, it is the default for short and learned lists, and a button switches to it on long ones.
 */
export const ORDER_FROM_START_ENABLED: boolean = false;
/** "Order from the start" offers the right next item plus up to this many later ones. */
export const NEXT_CHOICES = 4;
/** An ordering needs at least this many items. */
export const MIN_ORDER_ITEMS = 3;
/** Phrases of a verse are merged down to at most this many. */
export const MAX_PHRASES = 8;

/** "Different passage": the odd verse is at least this many verses from the three, by detail level. */
export const ODD_FLOOR: Readonly<Record<DetailLevel, number>> = { 0: 40, 1: 15, 2: 6 };
/** ...and is drawn from the nearest this many qualifying verses (deeper levels: closer, so harder). */
export const ODD_NEAREST: Readonly<Record<DetailLevel, number>> = { 0: Number.POSITIVE_INFINITY, 1: 30, 2: 8 };

/** Blanks per verse by detail level. */
export const BLANKS: Readonly<Record<DetailLevel, number>> = { 0: 2, 1: 2, 2: 3 };
/** Fill in the blanks: pick weight of a verse by fame (1-5); an unrated verse weighs 1, an unrated key verse CURATED_WEIGHT. */
export const FAME_WEIGHT: Readonly<Record<number, number>> = { 1: 1.5, 2: 2, 3: 3, 4: 4, 5: 6 };
export const CURATED_WEIGHT = 3;
/** Easy blanks verses of at least this fame; Medium of at least MEDIUM_FAME (plus the curated verses). */
export const EASY_FAME = 4;
export const MEDIUM_FAME = 2;
/** Fill in the blanks: passages with verses at exactly the chosen difficulty are this much likelier to be picked. */
export const DIFFICULTY_FIT_BOOST = 8;
/** Extra words in the word bank. */
export const DISTRACTORS = 2;

/** Pass rows are written every N passes (and at session end, and when the page hides). */
export const WRITE_EVERY = 5;
/** Item keys remembered to avoid repeats. */
export const RECENT_KEYS = 30;

/** A book without a pack and with a single chapter is cut into passages of about this many verses. */
export const SINGLE_CHAPTER_PASSAGE = 6;

/** Verse filter thresholds. */
export const MIN_WORDS = 6;
export const MIN_GRAPHEMES_UNSPACED = 12;
export const NEAR_DUPLICATE_JACCARD = 0.6;

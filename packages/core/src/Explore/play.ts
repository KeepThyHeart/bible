/**
 * Playable questions (design section 2): what the step engine and the question components work with.
 * Written questions are turned into these by `steps/materialize.ts` (the seed shuffles choices and
 * items); made ones come from `make/*`. Words are already in the language and Bible version in use.
 * Nothing here asks for a chapter and verse; `verses` is shown as a reference after the answer.
 */
import type { BlankHelp, VerseRange } from './types';

/** The eight kinds (design section 2). `verse_order` plays as a `sequence`. */
export const QUESTION_KINDS = ['choice', 'truefalse', 'sequence', 'match', 'blanks', 'place', 'who_said', 'odd', 'verse_order', 'topic', 'slips', 'sort'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** How a question is shown. Several kinds share a form (`choice`, `place`, `who_said` are all `choice`). */
export type PlayForm = 'choice' | 'statement' | 'sequence' | 'match' | 'blanks' | 'odd' | 'slips' | 'sort';

/** Bible text as the Bible pane draws it: runs of words, some in a style. */
export type RichRun = { t: string; s?: 'divine_name' | 'supplied' | 'words_of_christ' };
export type RichText = RichRun[];

export interface ShownVerse {
  id: number;
  text: string;
  rich?: RichText;
  /** "Genesis 1:1, KJV": set by `versesOf` (the verses shown after a wrong answer). */
  ref?: string;
}

interface PlayBase {
  /** Stable within a step run. Written: 'q058'. Made: 'blanks.1008011', 'place.1008011'. */
  id: string;
  kind: QuestionKind;
  /** 1 easy to 3 hard. */
  tier: number;
  /** Verses that prove the answer, for the reference shown after the answer. */
  verses: VerseRange[];
  /** One sentence shown after the answer. Made questions have none. */
  why?: string;
  /** The pack marks this answer as worth explaining: the page stops for `why` after a right answer too. */
  explain?: boolean;
  /** Verses printed above the question (written questions with `show`). */
  show?: ShownVerse[];
  /** A harder form than the first (typed instead of chosen, fewer words given, ...). */
  harder?: boolean;
  /** Made questions: the maker that produced it ('name', 'tells', 'after', ...). The composer spreads by this. */
  maker?: string;
  /** Made questions: id of the prompt in the app's string catalogs ('name.person', 'tells.events'); `ask` is its text. */
  prompt?: string;
}

export interface ChoicePlay extends PlayBase {
  form: 'choice';
  ask: string;
  /** Shuffled. */
  choices: string[];
  /** Index into `choices`. */
  correct: number;
  /** Bible text shown above the choices (a verse with `_____` for the gap, or spoken words). */
  passage?: RichText;
  /** `choices[i]` as rich text, when it is Bible text (whole verses in `topic`). */
  choicesRich?: RichText[];
  /** `topic`: the reference printed before each choice, with its version ("Genesis 1:2, KJV"). */
  choiceRefs?: string[];
  /** `topic`: the topic, shown on its own line under the question. */
  topic?: string;
  /** The question is asked without choices: type one of `typed`. Set only when the question has typed answers. */
  mode?: 'typed';
  typed?: string[];
}

export interface StatementPlay extends PlayBase {
  form: 'statement';
  say: string;
  answer: boolean;
}

export interface SequencePlay extends PlayBase {
  form: 'sequence';
  ask: string;
  /** In the right order; the component shows them shuffled. */
  items: string[];
  /** `items[i]` as rich text, when it is Bible text. */
  itemsRich?: RichText[];
  /** `verse_order`: a short form of a long item (null for the others), shown until the person opens the whole item. */
  itemsShort?: Array<RichText | null>;
  /** `pieces`: the verse the pieces come from (shown after the answer). */
}

export interface MatchPlay extends PlayBase {
  form: 'match';
  ask: string;
  /** In the right pairing. */
  pairs: Array<[string, string]>;
  /** Extra right-hand chips that match nothing (last badge stage only). */
  spareRight?: string[];
}

/** A verse with words hidden. `blanks[i]` is the word that fills `{ blank: i }`. */
export type BlankToken = { text: string; style?: RichRun['s'] } | { blank: number };

export interface BlanksPlay extends PlayBase {
  form: 'blanks';
  /** Made questions: the prompt in the language asked ("Fill in the missing words."); the component may use its own. */
  ask?: string;
  tokens: BlankToken[];
  blanks: string[];
  /**
   * `tap` and `more`: buttons with first letters fill the gaps in order, nothing is typed (`more` hides more words).
   * The others are the older forms: a bank of whole words, or typing.
   */
  help: BlankHelp;
  /** `tap`, `more`: the first letters on the buttons, one button per letter (a letter may fill several gaps), shuffled. */
  letters?: string[];
  /** Reference and version of the verse, printed with it ("Genesis 1:1, KJV"). */
  ref?: string;
  /** Neighboring verses shown for context, unasked. */
  before?: ShownVerse;
  after?: ShownVerse;
  /** `bank` only: the hidden words plus extra ones, shuffled. */
  bank?: string[];
}

export interface OddPlay extends PlayBase {
  form: 'odd';
  ask: string;
  /** Four verses (cut at 25 words), one of them from elsewhere. */
  options: Array<{ text: string; ref: string; rich?: RichText }>;
  correct: number;
}

/** One verse cut into slips of paper, to be put back together. */
export interface SlipsPlay extends PlayBase {
  form: 'slips';
  ask: string;
  /** In the right order. Slips with the same text are interchangeable. */
  slips: string[];
  /** "Genesis 1:1, KJV": shown with the question. */
  ref: string;
  /** The whole verse, shown after the answer. */
  text: RichText;
}

/** Cards to put under the part each belongs to. */
export interface SortPlay extends PlayBase {
  form: 'sort';
  ask: string;
  /** Titles of the parts, in their own order (the order of the passage, the days of a week). Each holds at least one card. */
  bins: string[];
  /** The cards in the order they are dealt. */
  items: string[];
  /** `items[i]` as rich text, when they are verses. */
  itemsRich?: RichText[];
  /** Reference of `items[i]` ("Genesis 1:1, KJV"; '' for a card that is no verse): shown after the answer only, for it tells the place. */
  itemRefs?: string[];
  /** Index into `bins` of each card. */
  of: number[];
}

export type PlayQuestion = SortPlay | SlipsPlay | ChoicePlay | StatementPlay | SequencePlay | MatchPlay | BlanksPlay | OddPlay;

/** What a question component reports when it is finished. */
export interface PlayAnswer {
  /** Right with no wrong pick, wrong word or wrong place on the way. */
  firstTry: boolean;
  /** The Study sheet was opened while the question was open: it counts as answered, and comes back once. */
  studied?: boolean;
}

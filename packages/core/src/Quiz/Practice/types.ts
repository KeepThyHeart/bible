/**
 * Quiz Practice (task 0284, round 3): mindless self-quizzing over a book in its own units (passages, their parts,
 * verses). Data types shared by the engine, the progress store and the UI. Pure data: no DOM, no database.
 */

/** The three activities. Persisted in progress rows: never rename. */
export type ActivityId = 'order' | 'odd' | 'blanks';
export const ACTIVITY_IDS: readonly ActivityId[] = ['order', 'odd', 'blanks'];

/** Detail level: 0 = whole book, 1 = inside a passage, 2 = inside a verse. */
export type DetailLevel = 0 | 1 | 2;
export const DETAIL_LEVELS: readonly DetailLevel[] = [0, 1, 2];

/** Fill in the blanks difficulty (round 4). Persisted in settings: never rename. */
export type Difficulty = 'easy' | 'medium' | 'hard';
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard'];
export const DEFAULT_DIFFICULTY: Difficulty = 'medium';

/** A well-known verse: fame 1 (slightly) to 5 (very well known). */
export interface WellKnownVerse {
  /** KJV-numbered verse id. */
  verse: number;
  fame: number;
}

/** One verse of a translation, in that translation's own numbering. */
export interface PracticeVerse {
  /** `book * 1_000_000 + chapter * 1_000 + verse`. */
  id: number;
  book: number;
  chapter: number;
  verse: number;
  /** Plain text (no markup). */
  text: string;
  paragraphStart?: boolean;
  heading?: string;
  /**
   * Styles of the text (Explore only): word ranges over the whitespace split of `text`, 0-based and inclusive, as in
   * `bible_verse.formatting`. Optional; a port that has none leaves it out and the text shows unstyled.
   */
  spans?: ReadonlyArray<{ type: 'divine_name' | 'supplied' | 'words_of_christ' | string; start: number; end: number }>;
}

/** A verse range, inclusive; verse 999 means "to the end of the chapter". */
export interface VerseRange {
  start: number;
  end: number;
}

/** A part of a passage (a pack's sub-passage, or a paragraph of the translation). */
export interface PracticePart extends VerseRange {
  key: string;
  /** Translated title, when the pack has one in the UI language. */
  title?: string;
  /** Stand-in verse for the part when there is no title (the "more detailed" summary level). */
  summary?: VerseRange;
}

/** A passage: the unit of progress. A pack's section, or a chapter of a book without a pack. */
export interface PracticePassage extends VerseRange {
  /** Stable key, persisted in progress rows: never rename. */
  key: string;
  /** Translated title, when the pack has one in the UI language. */
  title?: string;
  /** Stand-in verse for the passage when there is no title (the "simpler" summary level). */
  summary?: VerseRange;
  /** Key verses (fill in the blanks at the broader levels). */
  keyVerses: VerseRange[];
  parts: PracticePart[];
}

export type ReviewStatus = 'unreviewed' | 'approved';

/** A practice pack as installed (quiz module `practice_*` tables). Verse ids are KJV-numbered. */
export interface PackDef {
  id: string;
  /** Title in the UI language, when the pack has one ("Romans", "1-2 Kings"). */
  title?: string;
  books: number[];
  reviewStatus: ReviewStatus;
  /** In book order, not overlapping. */
  passages: PracticePassage[];
  /** Verses to favour as prompts. */
  prefer?: number[];
  /** Verses never shown. */
  exclude?: number[];
  /** Well-known verses (round 4). Stand alone: a pack may carry only these and `noBlanks`, without passages. */
  wellKnown?: WellKnownVerse[];
  /** Ranges never blanked unless a verse is rated in `wellKnown` (genealogies, lists). */
  noBlanks?: VerseRange[];
}

/** A pack, or a book without one, ready to play. */
export interface PracticeBook {
  /** `kth.romans`, or `book:<n>` for a book without a pack. Persisted: never rename. */
  id: string;
  kind: 'pack' | 'generic';
  title: string;
  books: number[];
  reviewStatus: ReviewStatus;
  passages: PracticePassage[];
  prefer: ReadonlySet<number>;
  exclude: ReadonlySet<number>;
  /** Fame (1-5) by KJV verse id, from any installed pack covering these books. */
  fame: ReadonlyMap<number, number>;
  /** Ranges never blanked unless rated. */
  noBlanks: readonly VerseRange[];
}

/** Practice settings (synced LWW; losing a write only changes what the next question is about). */
export interface PracticeSettings {
  /** The book last chosen in the location pop-up (any book of a pack works). */
  book?: number;
  auto: boolean;
  /** Manual mode's choices (kept while Auto is on). Never empty. */
  activities: ActivityId[];
  levels: DetailLevel[];
  /** Selected passage keys by practice-book id; missing or empty = the whole book. */
  selection: Record<string, string[]>;
  /** Fill in the blanks difficulty by practice-book id; missing = {@link DEFAULT_DIFFICULTY}. */
  difficulty: Record<string, Difficulty>;
}

export const DEFAULT_SETTINGS: PracticeSettings = {
  auto: true,
  activities: [...ACTIVITY_IDS],
  levels: [...DETAIL_LEVELS],
  selection: {},
  difficulty: {},
};

/** One row of the Study pop-up: a chapter/verse reference and the text. */
export interface StudyRow {
  label: string;
  text: string;
}

/** A prompt is a template key plus arguments: the UI owns the wording (i18n). */
export interface Prompt {
  key: string;
  args: Record<string, string>;
}

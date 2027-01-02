/**
 * What a reader gets from an Explore module (spec section 4): the rules' own {@link BadgeDef} plus
 * display data and the tour strings already resolved for one language. Mapped from the
 * `explore_*` tables by `ExploreRepository`; merged over modules by `ExploreContentService`.
 *
 * Strings: the UI language, then its base language, then none. Another language is never
 * substituted, so every field may be missing and the app falls back to references (spec section 9).
 */
import type { BadgeDef, LevelNo, StepStage, VerseRange } from './types';

export interface TitleSummary { title?: string; summary?: string }

export interface ExploreStrings {
  badge: TitleSummary;
  /** By group key. */
  groups: Record<string, TitleSummary>;
  /** By section key. */
  sections: Record<string, TitleSummary>;
  /** By `section_key/point_key`. */
  points: Record<string, TitleSummary>;
  /** By level number. */
  levels: Record<string, TitleSummary>;
  /** By `section_key/step_key` (title only). */
  steps: Record<string, TitleSummary>;
  /** Speaker names by speaker key (scope `person`). */
  people: Record<string, string>;
}

export interface ExploreEmblem {
  level: LevelNo;
  artKey: string;
  /** Center, percent of the patch's width and height. */
  x: number;
  y: number;
}

export interface ExploreBadge {
  def: BadgeDef;
  /** Book numbers in order. */
  books: number[];
  difficulty?: string;
  sortOrder: number;
  /** The patch picture (`explore_art.art_key`); may be missing from the module. */
  artKey: string;
  emblems: ExploreEmblem[];
  /** Badge keys this one requires (capstone). */
  requires: string[];
  /** Section keys and their `reading` ranges, when different from the passages. */
  strings: ExploreStrings;
  /** Module the badge came from (`module_info.module_uuid`). */
  moduleUuid: string;
}

export interface ExploreArt {
  mime: string;
  data: Uint8Array;
}

export interface ExploreQuote {
  key: string;
  section: string;
  verseId: number;
  speaker: string;
  /** Spoken words per Bible module uuid. */
  texts: Record<string, string>;
  /** The whole verse is spoken words alone: it works in every version without a text row. */
  whole?: boolean;
}

// ---------- written questions (design sections 2 and 8) ----------

/** Kinds written by hand. Made kinds come from the open Bible version: see `play.ts`. */
export const WRITTEN_KINDS = ['choice', 'truefalse', 'sequence', 'match'] as const;
export type WrittenKind = (typeof WRITTEN_KINDS)[number];

/** `explore_question.data`: what needs no words. */
export interface WrittenData {
  /** What proves the answer. */
  verses: VerseRange[];
  /** Up to three verses printed above the question, in the open version. */
  show?: VerseRange;
  /** `truefalse`: the right answer. */
  answer?: boolean;
  /** `sequence`: verse range of each item, in the right order. */
  itemVerses?: VerseRange[];
  /** Stop for the explanation after a right answer too. */
  explain?: boolean;
  /** `sequence`: the text tells the events out of order. */
  time?: boolean;
  /** `sort`: the keys of its parts in order, and each card with the part it belongs to. */
  sort?: { bins: string[]; items: Array<{ key: string; in: string; verses: VerseRange[] }> };
}

/** `explore_question_text.body`: words only, for one language. */
export interface WrittenBody {
  /** `choice`, `sequence`, `match`. */
  ask?: string;
  /** `truefalse`. */
  say?: string;
  right?: string;
  /** Exactly three. */
  wrong?: string[];
  /** Accepted typed answers; present when the question has a harder typed form. */
  typed?: string[];
  /** `sequence`: items in the right order. */
  items?: string[];
  /** `match`: [left, right] pairs in the right pairing. */
  pairs?: Array<[string, string]>;
  /** `sort`: titles of its parts and texts of its cards, by key. A card without text is the verse itself, in the open version. */
  bins?: Record<string, string>;
  cards?: Record<string, string>;
  why: string;
}

export interface WrittenQuestion {
  /** 'q001'. Stored in progress. */
  key: string;
  step: string;
  /** Open set: a reader skips kinds it does not know. */
  kind: string;
  tier: number;
  sortOrder: number;
  /** Asked in replays only. */
  spare: boolean;
  data: WrittenData;
  /** Words for the language asked, its base language, or none (then the question is left out). */
  body?: WrittenBody;
}

/** Kind of the rows that hold a classification. Not a question by itself: the app draws questions from it (`make/sort.ts`). */
export const SORT_KIND = 'sort';

/** A classification written by hand: cards, and the part each belongs to. */
export interface SectionSort {
  /** 'c01'. Stored in progress. */
  key: string;
  /** The step that asks it first. */
  step: string;
  ask: string;
  bins: Array<{ key: string; title: string }>;
  /** `text` absent: the card is the verse itself. */
  items: Array<{ key: string; in: string; text?: string; verses: VerseRange[] }>;
}

/** The classifications among a section's rows, in the language asked; one with a part that has no words is left out. */
export function sortsOf(content: Pick<SectionContent, 'questions'> | null | undefined): SectionSort[] {
  return (content?.questions ?? []).flatMap((q): SectionSort[] => {
    const d = q.data.sort, b = q.body;
    if (q.kind !== SORT_KIND || !d || !b?.ask || !b.bins || !d.bins.every((k) => b.bins![k])) return [];
    return [{
      key: q.key, step: q.step, ask: b.ask, bins: d.bins.map((k) => ({ key: k, title: b.bins![k]! })),
      items: d.items.filter((x) => b.cards?.[x.key] || x.verses.length === 1).map((x) => ({ key: x.key, in: x.in, verses: x.verses, ...(b.cards?.[x.key] ? { text: b.cards[x.key]! } : {}) })),
    }];
  });
}

// ---------- list and catalog (design-content.md) ----------

export const STEP_RECIPES = ['whole', 'order', 'closer', 'names', 'help', 'memory'] as const;
export type StepRecipe = (typeof STEP_RECIPES)[number];

/** One line of a section's ordered list. */
export interface ListItem {
  /** 'e13'. Stored in progress. */
  key: string;
  sortOrder: number;
  verseStart: number;
  verseEnd: number;
  /** Never compared in order questions. */
  unordered: boolean;
  /** Words for the language asked; absent when the line is not translated (then the list is not used). */
  text?: string;
  /** Key of the part of the outline it belongs to. */
  group?: string;
}

/** A part of the outline: a run of neighboring lines under one title. */
export interface ListGroup { key: string; title: string }

export interface SectionList {
  type: 'events' | 'thoughts';
  items: ListItem[];
  /** In order; absent for a short list, or when a title is not translated. */
  groups?: ListGroup[];
}

export const ENTRY_TYPES = ['person', 'place', 'people', 'thing', 'number'] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

/** One entry of a badge's catalog (`explore_entry`). */
export interface CatalogEntry {
  key: string;
  type: EntryType;
  group: string;
  /** A second group whose members may also serve as wrong choices. */
  also?: string;
  /** Key of the same person or place under another name (Abram/Abraham). */
  same?: string;
  /** Keys of entries that could also be true in the same gap (rain/flood). */
  kin?: string[];
  /** In the catalog, never a gap or a choice. */
  quiet?: boolean;
  /** `number`: the value. */
  value?: number;
  /** Every verse of the badge where it appears. */
  verses: number[];
  /** Name for people in `who_said` and for choices, in the language asked. */
  name?: string;
  /** Words it has in each Bible module (uuid), most common first. */
  forms: Record<string, string[]>;
}

/** What `GET /api/explore/badges/:key/catalog?v=` gives. */
export interface BadgeCatalog {
  badge: string;
  entries: CatalogEntry[];
  /** Spoken words of the whole badge, with the speaker's entry key. */
  quotes: ExploreQuote[];
}

// ---------- blankable words and topics (round 5) ----------

/** A word of a verse that may be hidden: its place among the words of the verse (split at spaces) and the word itself, as a check. */
export interface BlankMark {
  at: number;
  word: string;
  /** 3 = first choice, 2 = good, 1 = only when much is hidden. */
  weight: 1 | 2 | 3;
  /**
   * First letters of the words other versions have in its place ("mf" for "replenish": multiply, fill). None of them is offered
   * while this word is the gap, for a person who knows the other version would tap it.
   */
  alts?: string;
}

/** The blankable words of a section in the official Bible version of a language. Blanks are asked from that version. */
export interface SectionBlanks {
  /** `module_info.module_uuid` of the Bible. */
  bibleUuid: string;
  /** Its abbreviation ("KJV"): the label when the module list has none. */
  bible: string;
  /** By verse id. A verse without marks is never asked as a blank. */
  verses: Record<number, BlankMark[]>;
  /**
   * Hand-made slips of long key verses: the places of the words that begin a new slip (the first word left out).
   * Empty: the verse is never cut (its parts could change places).
   */
  slips?: Record<number, number[]>;
}

/** A topic and the verses that may be the answer to "Which verse has to do most closely with the following topic?" */
export interface SectionTopic {
  /** 't01'. Stored in progress. */
  key: string;
  sortOrder: number;
  /** Words for the language asked; absent when not translated (the topic is not used). */
  text?: string;
  /** Verses that may be the right answer. */
  verses: number[];
  /** Verses that are not offered: they fit too, state the topic outright, or were not read against it. Never the answer and never a wrong choice. */
  also: number[];
  /** By answer verse: how it bears on the topic, shown after answering. Absent in older modules and where not translated. */
  why?: Record<number, string>;
}

/** What `GET .../sections/:section` gives and `IExploreRepository.getSection` reads. */
export interface SectionContent {
  badge: string;
  section: string;
  revision: number;
  steps: Array<{ key: string; stage: StepStage; recipe?: StepRecipe }>;
  /** Absent when the section has no list in the language asked. */
  list?: SectionList;
  questions: WrittenQuestion[];
  quotes: ExploreQuote[];
  /** Absent when the language has no official version: words are then picked from the open version. */
  blanks?: SectionBlanks;
  topics?: SectionTopic[];
}

export type { VerseRange };

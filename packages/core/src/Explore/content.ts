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
  /** `sequence`: the text tells the events out of order. */
  time?: boolean;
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

/** What `GET .../sections/:section` gives and `IExploreRepository.getSection` reads. */
export interface SectionContent {
  badge: string;
  section: string;
  revision: number;
  steps: Array<{ key: string; stage: StepStage }>;
  questions: WrittenQuestion[];
  quotes: ExploreQuote[];
}

export type { VerseRange };

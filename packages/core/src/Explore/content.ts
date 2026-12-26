/**
 * What a reader gets from an Explore module (spec section 4): the rules' own {@link BadgeDef} plus
 * display data and the tour strings already resolved for one language. Mapped from the
 * `explore_*` tables by `ExploreRepository`; merged over modules by `ExploreContentService`.
 *
 * Strings: the UI language, then its base language, then none. Another language is never
 * substituted, so every field may be missing and the app falls back to references (spec section 9).
 */
import type { BadgeDef, LevelNo, VerseRange } from './types';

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
}

export type { VerseRange };

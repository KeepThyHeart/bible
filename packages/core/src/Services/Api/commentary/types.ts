import type { CommentaryEntryData } from '../../../Providers/dto';

/** Compact chapter-overview wire form: `[moduleIdx, startVerse, endVerse, levelCode, wordCount]` rows. */
export interface ChapterOverviewWire {
  book: number;
  chapter: number;
  modules: [string, string][];
  entries: [number, number, number, string, number][];
}

export interface CommentaryChapterVerses {
  verses: number[];
}

/** Desktop `commentary:search` row. */
export interface CommentarySearchHit {
  entryId: number | undefined;
  verseIdStart: number | undefined;
  verseIdEnd: number | undefined;
  module: string;
  moduleName: string;
  reference: string;
  text: string;
  snippet: string;
  entryLevel: string | undefined;
  type: 'commentary';
  /** Tag-stripped text the snippet was cut from (used for match offsets). */
  plainText: string;
}

export type { CommentaryEntryData };

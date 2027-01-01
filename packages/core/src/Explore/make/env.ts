/** What the question makers of the app-made content model read (design-content.md). */
import type { BadgeCatalog, ExploreBadge, ExploreQuote, SectionBlanks, SectionList, SectionSort, SectionTopic } from '../content';
import type { ExploreTextPort } from '../generators';
import type { SectionDef, SlipSize, StepDef, VerseRange } from '../types';
import type { Prompts } from './prompts';

/** The step a question set is made for. `ranges` empty = the whole passage. */
export type MakeStep = Pick<StepDef, 'key' | 'stage' | 'ranges'> & { recipe?: 'whole' | 'order' | 'closer' | 'names' | 'help' | 'memory' };

export const MAKER_NAMES = ['blanks', 'slips', 'topic', 'order', 'verse_order', 'furthest', 'who_said', 'place', 'number', 'part', 'sort'] as const;
export type MakerName = (typeof MAKER_NAMES)[number];

/** Where a maker draws from. */
export const SOURCE: Record<MakerName, 'text' | 'catalog' | 'list'> = {
  blanks: 'text', slips: 'text', topic: 'text', order: 'list', verse_order: 'text', furthest: 'text', who_said: 'catalog', place: 'text', number: 'catalog', part: 'list', sort: 'list',
};

/** One section, for one run: everything the makers read. */
export interface MakeEnv {
  badge: ExploreBadge;
  section: SectionDef;
  text: ExploreTextPort;
  /** The Bible version asked for. */
  translation: string;
  /** `module_info.module_uuid` of that version: the key of catalog forms and quote texts. */
  bibleUuid: string;
  /**
   * The version has the catalog's language, so an entry without rows for it may try all known forms (a gap is made
   * only when a form stands in the verse). False or absent: such entries are skipped, never guessed.
   */
  formsFallback?: boolean;
  /** The section's list in the language asked; absent when it is not translated (the list makers are skipped). */
  list?: SectionList;
  /** The badge's catalog; absent: no `name`, `number` or `who_said`. */
  catalog?: BadgeCatalog;
  /** Quotes of this section. */
  quotes?: ExploreQuote[];
  /** Speaker names by speaker key, in the UI language. */
  people?: Record<string, string>;
  /** Titles of the section's steps by step key (`place` choices come from the `know` steps). */
  stepTitles: Record<string, string>;
  /** Section titles by section key (badge reviews' `place`). */
  sectionTitles?: Record<string, string>;
  prompts: Prompts;
  /** Topics of the section in the language asked (those without words are not used). */
  topics?: SectionTopic[];
  /** Classifications written by hand, in the language asked. */
  sorts?: SectionSort[];
  /**
   * The official Bible version of the language, when it is installed: blanks, slips and numbers are asked from its text.
   * Absent: they are made from the open version.
   */
  fill?: { translation: string; label: string; uuid: string; blanks: SectionBlanks };
  /** Label of the open version ("KJV"): printed with its verses. Defaults to `translation`. */
  versionLabel?: string;
  /** Slip size of the badge; the app's default when absent. */
  slips?: SlipSize;
  /** Book names in the UI language (references). */
  bookName?: (book: number) => string;
  /** Small words of the language (not hidden as blanks, not counted for "alike"). English when absent. */
  smallWords?: ReadonlySet<string>;
  /** Language of the list text: ordinals ("7th") are read from English text only. */
  lang?: string;
}

export type { VerseRange };

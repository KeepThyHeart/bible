/** What the question makers of the app-made content model read (design-content.md). */
import type { BadgeCatalog, ExploreBadge, ExploreQuote, SectionList } from '../content';
import type { ExploreTextPort } from '../generators';
import type { SectionDef, StepDef, VerseRange } from '../types';
import type { Prompts } from './prompts';

/** The step a question set is made for. `ranges` empty = the whole passage. */
export type MakeStep = Pick<StepDef, 'key' | 'stage' | 'ranges'> & { recipe?: 'order' | 'closer' | 'names' | 'help' | 'memory' };

export const MAKER_NAMES = [
  'blanks', 'next', 'verse_order', 'pieces', 'place', 'odd', 'name', 'number', 'who_said',
  'tells', 'which_verse', 'after', 'before', 'first', 'last', 'order',
] as const;
export type MakerName = (typeof MAKER_NAMES)[number];

/** Where a maker draws from. */
export const SOURCE: Record<MakerName, 'text' | 'catalog' | 'list'> = {
  blanks: 'text', next: 'text', verse_order: 'text', pieces: 'text', place: 'text', odd: 'text',
  name: 'catalog', number: 'catalog', who_said: 'catalog',
  tells: 'list', which_verse: 'list', after: 'list', before: 'list', first: 'list', last: 'list', order: 'list',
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
  /** Book names in the UI language (references of `odd`). */
  bookName?: (book: number) => string;
  /** Small words of the language (not hidden as blanks, not counted for "alike"). English when absent. */
  smallWords?: ReadonlySet<string>;
  /** Language of the list text: ordinals ("7th") are read from English text only. */
  lang?: string;
}

export type { VerseRange };

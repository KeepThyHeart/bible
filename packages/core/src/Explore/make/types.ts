/** What the made-question generators need (design section 2). Built by the controller for one step run. */
import type { Rng } from '../../Exercises/rng';
import type { ExploreBadge, ExploreQuote } from '../content';
import type { ExploreTextPort } from '../generators';
import type { BlankHelp, FillKind, SectionDef, StepDef } from '../types';

export interface MakeContext {
  badge: ExploreBadge;
  section: SectionDef;
  /** The step being run: its `ranges` are where verses come from. */
  step: StepDef;
  text: ExploreTextPort;
  translation: string;
  bookName(book: number): string;
  rng: Rng;
  /** The Bible module uuid in use: picks the spoken words of a quote. */
  bibleUuid: string;
  /** Speaker names by speaker key, in the UI language. A speaker without a name is never used. */
  people: Record<string, string>;
  /** Quotes of this section. */
  quotes: ExploreQuote[];
  /** Quotes of the rest of the badge (speakers are tried after the section's own). */
  badgeQuotes?: ExploreQuote[];
  /** Titles of the section's steps by step key (`place` choices come from the `know` steps). */
  stepTitles: Record<string, string>;
  /** Section titles by section key (`place` with `choicesFrom: 'sections'`). */
  sectionTitles?: Record<string, string>;
  /**
   * Ids already used in this run. Holds `<kind>:<verseId or quoteKey>[:<help>]` keys (one verse per help level)
   * and the question ids handed out. `makeQuestion` adds to it when it makes a question.
   */
  used: Set<string>;
}

export interface MakeSpec {
  kind: Exclude<FillKind, 'review'>;
  help?: BlankHelp;
  /** `key`: verses from the section's key verses instead of the step's ranges. */
  from?: 'key';
}

export interface MakeOptions {
  /** The harder form: more choices, a neighbouring section's verse in `odd`, ... */
  harder?: boolean;
  /** `place` only: choose among the section titles (badge reviews) instead of the know-step titles. */
  choicesFrom?: 'steps' | 'sections';
}

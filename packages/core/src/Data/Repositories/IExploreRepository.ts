import type { BadgeCatalog, ExploreArt, ExploreBadge, ExploreQuote, SectionContent } from '../../Explore/content';

export interface ExploreModuleInfo {
  uuid: string;
  name: string;
  abbreviation?: string;
  version?: string;
}

/** Read access to one explore module (`explore_*.db`). */
export interface IExploreRepository {
  getInfo(): ExploreModuleInfo;
  /** Every badge of the module with tour strings in `lang` (then its base language, then none), by `sort_order`. */
  getBadges(lang: string): ExploreBadge[];
  getBadge(badgeKey: string, lang: string): ExploreBadge | null;
  /** A picture by key and size, or null. */
  getArt(artKey: string, size: number): ExploreArt | null;
  /** Sizes stored for a picture. */
  getArtSizes(artKey: string): number[];
  /** Quotations of a badge (for `who_said`, phase 4). */
  getQuotes(badgeKey: string): ExploreQuote[];
  /**
   * One section's steps (with recipes), ordered list (in `lang` or its base language; absent when not all of it is
   * translated), written questions (words in `lang`, then its base language, then none) and quotes; null when unknown.
   */
  getSection(badgeKey: string, sectionKey: string, lang: string): SectionContent | null;
  /**
   * A badge's catalog: entries with their forms in the Bible module `bibleUuid` (in every module when omitted), names in
   * `lang` (then its base language), and the catalog quotes. Null when the module has no such badge.
   */
  getCatalog(badgeKey: string, lang: string, bibleUuid?: string): BadgeCatalog | null;
  /** False for a module built before steps existed (no `explore_step` table or no rows). */
  hasSteps(): boolean;
}

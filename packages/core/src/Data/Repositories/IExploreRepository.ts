import type { ExploreArt, ExploreBadge, ExploreQuote } from '../../Explore/content';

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
}

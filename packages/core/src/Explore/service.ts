/**
 * Explore content over every installed module (spec section 4). Merges badges by `badge_key`:
 * the first module wins and a duplicate is logged. Pure over {@link IExploreRepository}.
 */
import type { IExploreRepository } from '../Data/Repositories/IExploreRepository';
import type { BadgeCatalog, ExploreArt, ExploreBadge, SectionContent } from './content';

export class ExploreContentService {
  constructor(
    private readonly repos: () => IExploreRepository[],
    private readonly warn: (message: string) => void = (m) => console.warn(m),
  ) {}

  /** Every badge, strings in `lang`, ordered by `sortOrder` then key. */
  getBadges(lang: string): ExploreBadge[] {
    const seen = new Map<string, string>();
    const out: ExploreBadge[] = [];
    for (const repo of this.repos()) {
      const info = repo.getInfo();
      for (const b of repo.getBadges(lang)) {
        const first = seen.get(b.def.key);
        if (first !== undefined) {
          this.warn(`Explore: badge ${b.def.key} in module ${info.abbreviation ?? info.uuid} ignored; module ${first} came first`);
          continue;
        }
        seen.set(b.def.key, info.abbreviation ?? info.uuid);
        out.push(b);
      }
    }
    return out.sort((a, b) => a.sortOrder - b.sortOrder || a.def.key.localeCompare(b.def.key));
  }

  getBadge(key: string, lang: string): ExploreBadge | null {
    for (const repo of this.repos()) {
      const b = repo.getBadge(key, lang);
      if (b) return b;
    }
    return null;
  }

  /** One section's written questions and quotes from the first module that has the section, or null. */
  getSection(badgeKey: string, sectionKey: string, lang: string): SectionContent | null {
    for (const repo of this.repos()) {
      const s = repo.getSection(badgeKey, sectionKey, lang);
      if (s) return s;
    }
    return null;
  }

  /** A badge's catalog (names in `lang`, forms of `bibleUuid` or of every Bible) from the first module that has the badge, or null. */
  getCatalog(badgeKey: string, lang: string, bibleUuid?: string): BadgeCatalog | null {
    for (const repo of this.repos()) {
      const c = repo.getCatalog(badgeKey, lang, bibleUuid);
      if (c) return c;
    }
    return null;
  }

  /** A picture by key and size from the first module that has it. */
  getArt(artKey: string, size: number): ExploreArt | null {
    for (const repo of this.repos()) {
      const a = repo.getArt(artKey, size);
      if (a) return a;
    }
    return null;
  }
}

/**
 * Builds the `ServiceContext` core services run on, from the web host's
 * `DatabaseManager` and site settings. Routes get the result through `deps`.
 *
 * Types only come from `@bible/core`; the one runtime value (VerseOfTheDayService)
 * comes through the `core.js` CJS bridge like everywhere else in the server.
 * `WEB_LIMITS` is mirrored here for the same reason (the core barrel line for it
 * is pending); keep in step with `Services/Api/ServiceContext.ts`.
 */
import * as path from 'path';
import { existsSync, readFileSync } from 'fs';
import { VerseOfTheDayService, EnrichmentRepository } from './core.js';
import type { DatabaseManager } from './DatabaseManager.js';
import { getSettingsKey, getModuleEntry, isModuleActive, type SiteSettings } from './siteSettings.js';
import type {
  ServiceContext,
  ServiceLimits,
  ModuleSource,
  ModuleVisibility,
} from '@bible/core';

export const WEB_SERVICE_LIMITS: Readonly<ServiceLimits> = Object.freeze({
  maxCommentaryModules: 10,
  maxTopicalModules: 5,
  maxPage: 200,
  maxVerseBatch: 500,
});

/** Same VOTD source the bible routes use: a user-data override first, else the bundled default. */
export function loadWebVotd(): InstanceType<typeof VerseOfTheDayService> {
  const dataDir = process.env.BIBLE_DATA_DIR;
  if (dataDir) {
    const userPath = path.join(dataDir, 'verse-of-the-day.json');
    if (existsSync(userPath)) return VerseOfTheDayService.fromJson(readFileSync(userPath, "utf8"));
  }
  return VerseOfTheDayService.fromDefault();
}

export interface WebServiceOptions {
  /** Override the VOTD service (tests). */
  votd?: InstanceType<typeof VerseOfTheDayService>;
}

function webModules(db: DatabaseManager): ModuleSource {
  return {
    list: (type) => db.getModuleMetadataRepo().getByType(type),
    repo: (type, abbr) => {
      switch (type) {
        case 'bible': return db.getBibleRepo(abbr) as never;
        case 'commentary': return db.getCommentaryRepo(abbr) as never;
        case 'dictionary': return db.getDictionaryRepo(abbr) as never;
        case 'topicalIndex': return db.getTopicalIndexRepo(abbr) as never;
        case 'crossRef': return db.getCrossRefRepo(abbr) as never;
        default: return null; // book/quiz/tagGraph/timeline: not abbreviation-addressed on web
      }
    },
    single: (type) => (type === 'tagGraph' ? db.getTagGraphRepo() : db.getTimelineRepo()) as never,
    dictionary: (name) => db.getDictionaryRepo(name),
    books: () => db.getBookRepo(),
  };
}

/** Site-settings visibility; absent settings (or an unmanaged kind) mean everything is visible. */
function webVisibility(siteSettings: SiteSettings | null | undefined): ModuleVisibility | undefined {
  if (!siteSettings) return undefined;
  return {
    isVisible(type, abbr) {
      const key = getSettingsKey(type);
      if (!key) return true;
      return !siteSettings[key] || isModuleActive(siteSettings[key], abbr);
    },
    display(type, abbr) {
      const key = getSettingsKey(type);
      const entry = key ? getModuleEntry(siteSettings[key], abbr) : undefined;
      if (!entry) return undefined;
      return { abbreviation: entry.shortName, name: entry.title };
    },
  };
}

export function webServiceContext(
  db: DatabaseManager,
  siteSettings?: SiteSettings | null,
  options: WebServiceOptions = {},
): ServiceContext {
  let enrichment: InstanceType<typeof EnrichmentRepository> | null = null;
  return {
    modules: webModules(db),
    visibility: webVisibility(siteSettings),
    limits: WEB_SERVICE_LIMITS,
    votd: options.votd ?? loadWebVotd(),
    enrichment: () => {
      if (enrichment) return enrichment;
      const enrichDb = db.getEnrichmentsDb();
      if (enrichDb) enrichment = new EnrichmentRepository(enrichDb);
      return enrichment;
    },
  };
}

/**
 * Builds the `ServiceContext` core services run on, from the web host's
 * `DatabaseManager` and site settings. Routes get the result through `deps`.
 *
 * Runtime values (VerseOfTheDayService, WEB_LIMITS, createServices) come through the
 * `core.js` CJS bridge like everywhere else in the server.
 */
import * as path from 'path';
import { existsSync, readFileSync } from 'fs';
import { VerseOfTheDayService, EnrichmentRepository, WEB_LIMITS, createServices, type Services } from './core.js';
import type { DatabaseManager } from './DatabaseManager.js';
import { getSettingsKey, getModuleEntry, isModuleActive, type SiteSettings } from './siteSettings.js';
import type {
  ServiceContext,
  ModuleSource,
  ModuleVisibility,
} from '@bible/core';

/** Kept for existing importers; the caps live in core (`WEB_LIMITS`). */
export const WEB_SERVICE_LIMITS = WEB_LIMITS;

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
    listAll: () => db.getModuleMetadataRepo().getAll(),
    repo: (type, abbr) => {
      switch (type) {
        case 'bible': return db.getBibleRepo(abbr) as never;
        case 'commentary': return db.getCommentaryRepo(abbr) as never;
        case 'dictionary': return db.getDictionaryRepo(abbr) as never;
        case 'topicalIndex': return db.getTopicalIndexRepo(abbr) as never;
        case 'crossRef': return db.getCrossRefRepo(abbr) as never;
        case 'quiz': return db.getQuizRepo(abbr) as never;
        case 'explore': return db.getExploreRepo(abbr) as never;
        default: return null; // book/tagGraph/timeline: not abbreviation-addressed on web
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
    // undefined (not null) when there are no settings here: callers pass `null` for a missing settings.json.
    site: siteSettings,
    limits: WEB_LIMITS,
    votd: options.votd ?? loadWebVotd(),
    enrichment: () => {
      if (enrichment) return enrichment;
      const enrichDb = db.getEnrichmentsDb();
      if (enrichDb) enrichment = new EnrichmentRepository(enrichDb);
      return enrichment;
    },
  };
}

/** Every core service group over the web context (routes may build their own context or use this). */
export function webServices(
  db: DatabaseManager,
  siteSettings?: SiteSettings | null,
  options: WebServiceOptions = {},
): Services {
  return createServices(webServiceContext(db, siteSettings, options));
}

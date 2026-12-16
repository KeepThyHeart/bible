import log from 'electron-log';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';
import {
  SqliteModuleRepositoryFactory,
  nodeCodecRegistry,
  wrapSqlConnection,
} from '@bible/core';
// TODO(coordinator): import from '@bible/core' once the Services/Api barrel line for timeline lands.
import { TimelineService } from '@bible/core/Services/Api/timeline/TimelineService';
import { desktopServiceContext, registerDesktopSingle } from '../../services/coreServices';
import type {
  ICodecRegistry,
  IModuleRepositoryFactory,
  ITimelineRepository,
} from '@bible/core';
import type { TimelineDataset } from '@bible/core/browser';
import { getDataPath, getUserModulesPath, resolveModulePath } from '../../utils/appPaths';
import { getModuleDatabaseRegistry } from '../../services/ModuleDatabaseRegistry';
import { listInstalledModules } from '../../services/installedModules';

/**
 * Timeline module (module_type 'timeline'): one read-only file holding items,
 * dates per chronology, lanes and passage links. The whole module is served to
 * the renderer as a single `TimelineDataset` (a few thousand rows at most), so
 * there is one channel and the dataset is cached after the first read.
 */

const repositoryFactory: IModuleRepositoryFactory = new SqliteModuleRepositoryFactory();
const codecs: ICodecRegistry = nodeCodecRegistry();

/** Cached dataset. `null` is deliberately not cached: a module installed later is picked up. */
let cachedDataset: TimelineDataset | null = null;
let openedPath: string | null = null;
let openedRepo: ITimelineRepository | null = null;
const unreadable = new Set<string>();

const TIMELINE_FILE = /^timeline.*\.db$/i;

function timelineFilesIn(dir: string): string[] {
  try {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => TIMELINE_FILE.test(name))
      .sort()
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

/**
 * Candidate database paths, best first: modules registered in `main.db` with
 * type 'timeline', then any `timeline*.db` file in the user modules and bundled
 * data directories (a fresh dev checkout has the file but no registry row).
 */
export function findTimelineModulePaths(): string[] {
  const paths: string[] = [];
  try {
    for (const module of listInstalledModules('timeline')) {
      paths.push(resolveModulePath(module.databasePath));
    }
  } catch (error) {
    log.debug('[timeline] module registry lookup failed, probing files:', error);
  }
  paths.push(...timelineFilesIn(getUserModulesPath()), ...timelineFilesIn(getDataPath()));
  return [...new Set(paths)];
}

/** Finds, opens and returns the timeline repository (or null). Probing and path logic stay here. */
function findTimelineRepo(): ITimelineRepository | null {
  if (openedRepo) return openedRepo;
  for (const dbPath of findTimelineModulePaths()) {
    if (unreadable.has(dbPath)) continue;
    const db = getModuleDatabaseRegistry().openByPath(dbPath, { readonly: true });
    if (!db) continue;
    const repo = repositoryFactory.create(wrapSqlConnection(db), 'timeline', codecs) as ITimelineRepository | null;
    if (!repo) continue;
    openedRepo = repo;
    openedPath = dbPath;
    return repo;
  }
  return null;
}

// The core service memoises the dataset; the repository comes from the probing above.
registerDesktopSingle('timeline', findTimelineRepo);
let service: TimelineService | null = null;
const timeline = (): TimelineService => (service ??= new TimelineService(desktopServiceContext()));

export function loadDataset(): TimelineDataset | null {
  if (cachedDataset) return cachedDataset;
  for (;;) {
    try {
      cachedDataset = timeline().getDataset();
      if (cachedDataset) log.info('Timeline module loaded:', openedPath);
      return cachedDataset;
    } catch (error) {
      // Not a readable timeline module: skip it and try the next candidate, as before.
      log.warn(`[timeline] ${openedPath} is not a readable timeline module:`, error);
      if (!openedPath) return null;
      unreadable.add(openedPath);
      openedRepo = null;
      openedPath = null;
    }
  }
}

export function closeTimelineDb(): void {
  // The handle is owned by ModuleDatabaseRegistry (closed on `will-quit`);
  // drop only our cached copy.
  if (openedPath) getModuleDatabaseRegistry().close(openedPath);
  openedPath = null;
  openedRepo = null;
  unreadable.clear();
  cachedDataset = null;
  service?.reset();
}

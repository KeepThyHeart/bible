import { IpcMain } from 'electron';
import { missingModuleError } from './moduleErrors';
import { TopicalIndexRepository } from '@bible/core';
// TODO(coordinator): import from '@bible/core' once the Services/Api barrel line for topical lands.
import { TopicalService } from '@bible/core/Services/Api/topical/TopicalService';
import { getSharedModuleMetadataRepo } from '../services/sharedMainDb';
import { ModuleLoader } from '../services/ModuleLoader';
import { ipcHandler } from './handler-helper';
import { validateAbbreviation, validateVerseId, validatePositiveInt, validateString } from '../utils/validation';
import { desktopServiceContext, registerDesktopLoader } from '../services/coreServices';

const loader = new ModuleLoader('topical_index', 'topicalIndex');
registerDesktopLoader('topicalIndex', loader);

let service: TopicalService | null = null;
const topical = (): TopicalService => (service ??= new TopicalService(desktopServiceContext()));

/** A service reply, or the classified "module missing" error desktop has always thrown. */
function found<T>(value: T | null, abbreviation: string): T {
  if (value === null) throw missingModuleError(loader, abbreviation, `Topical index not found: ${abbreviation}`);
  return value;
}

/**
 * Load all topical index modules and return them as an array
 */
export function getAllTopicalRepos(): Array<{ abbreviation: string; repo: TopicalIndexRepository }> {
  const result: Array<{ abbreviation: string; repo: TopicalIndexRepository }> = [];
  for (const mod of getSharedModuleMetadataRepo().getByType('topical_index')) {
    const abbr = mod.abbreviation || mod.getAbbreviation();
    const repo = loader.get(abbr);
    if (repo) result.push({ abbreviation: abbr, repo });
  }
  return result;
}

export function registerTopicalIndexHandlers(_ipcMain: IpcMain): void {

  // Get available topical index modules
  ipcHandler('topical:getAvailable', () =>
    getSharedModuleMetadataRepo().getByType('topical_index').map(mod => ({
      module_id: mod.moduleId,
      abbreviation: mod.abbreviation || mod.getAbbreviation(),
      name: mod.moduleName,
      language_code: mod.languageCode,
      version: mod.version,
      database_path: mod.databasePath
    })));

  // Topics for a verse from ALL loaded modules (merged)
  ipcHandler('topical:getTopicsForVerse', (verseId: number) => {
    validateVerseId(verseId);
    return topical().desktopTopicsForVerse(verseId);
  });

  // A single topic with children, parent chain, and verse count. A missing topic is `null`.
  ipcHandler('topical:getTopic', async (abbreviation: string, topicId: number) => {
    validateAbbreviation(abbreviation);
    validatePositiveInt(topicId, 'topicId');
    // One `ensure()` per handler (task 0034, 0029 design doc §04 S3b); the rest use the sync `.get()`.
    await loader.ensure(abbreviation);
    if (!topical().hasModule(abbreviation)) found(null, abbreviation);
    return topical().desktopTopic(abbreviation, topicId);
  });

  ipcHandler('topical:getChildren', (abbreviation: string, parentTopicId: number) => {
    validateAbbreviation(abbreviation);
    validatePositiveInt(parentTopicId, 'parentTopicId');
    return found(topical().desktopChildren(abbreviation, parentTopicId), abbreviation);
  });

  // Parent chain (breadcrumb)
  ipcHandler('topical:getParentChain', (abbreviation: string, topicId: number) => {
    validateAbbreviation(abbreviation);
    validatePositiveInt(topicId, 'topicId');
    return found(topical().parentChain(abbreviation, topicId), abbreviation);
  });

  // Verses for a topic (with pagination)
  ipcHandler('topical:getVersesForTopic', (abbreviation: string, topicId: number, limit?: number, offset?: number) => {
    validateAbbreviation(abbreviation);
    validatePositiveInt(topicId, 'topicId');
    return found(topical().versesForTopic(abbreviation, topicId, limit, offset), abbreviation);
  });

  // Search topics across selected modules. Paginated: the Topics pane's browse view renders these
  // inline as its main list, so a fixed cap would silently truncate the only list on screen.
  ipcHandler('topical:searchTopics', (query: string, sources?: string[], limit?: number, offset?: number) => {
    validateString(query, 'search query', 500);
    for (const s of sources ?? []) validateAbbreviation(s);
    return topical().desktopSearch(query, sources, limit, offset);
  });

  // Browse topics (paginated, optionally filtered, optionally roots-only)
  ipcHandler('topical:browseTopics', (sources?: string[], limit?: number, offset?: number, filter?: string, rootsOnly?: boolean) =>
    topical().desktopBrowse(sources, limit, offset, filter, rootsOnly));

  // "Also in" cross-links: find the same topic name in other modules
  ipcHandler('topical:getAlsoIn', (topicName: string, excludeAbbreviation: string) => {
    validateString(topicName, 'topicName', 500);
    validateAbbreviation(excludeAbbreviation);
    return topical().alsoIn(topicName, excludeAbbreviation);
  });
}

/**
 * Clean up topical index database connections
 */
export function closeTopicalDbs(): void {
  loader.closeAll();
}

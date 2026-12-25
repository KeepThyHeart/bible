import { IpcMain } from 'electron';
import { missingModuleError } from './moduleErrors';
import { DictionaryRepository, readNewlineHandling, searchDictionariesForWord, type LookUpGroup, type NewlineHandling } from '@bible/core';
import { listInstalledModules } from '../services/installedModules';
import { ModuleLoader } from '../services/ModuleLoader';
import { ipcHandler, IpcKnownError } from './handler-helper';
import { toEntryDto, toSummaryDto, toOccurrenceDto } from './dto/dictionary';
import { registerDesktopLoader } from '../services/coreServices';
import { validateAbbreviation, validatePositiveInt, validateString, validateVerseId } from '../utils/validation';

const loader = new ModuleLoader('dictionary', 'dictionary');
registerDesktopLoader('dictionary', loader);

export function getDictionaryRepository(abbreviation: string): DictionaryRepository | null {
  return loader.get(abbreviation);
}

/** Open (if needed) and return a dictionary repo; null when it cannot be opened. */
export function ensureDictionaryRepository(abbreviation: string): Promise<DictionaryRepository | null> {
  return loader.ensure(abbreviation);
}

/**
 * Resolve a dictionary repo by abbreviation or raise a classified
 * `not_found` error so the renderer can branch cleanly.
 */
function requireDictionaryRepository(abbreviation: string): DictionaryRepository {
  const repo = getDictionaryRepository(abbreviation);
  if (!repo) {
    // Phrased for the pane, which shows this string verbatim in its error
    // state. The available-dictionaries list is filtered to what is on disk,
    // so reaching this means a restored session tab or a module removed while
    // the app was running - both recoverable by reinstalling.
    throw missingModuleError(
      loader,
      abbreviation,
      `The dictionary “${abbreviation}” is not installed. You can reinstall it from the Module Manager.`
    );
  }
  return repo;
}

/**
 * How this module wants its definitions' newlines treated, per its
 * `module_info.metadata.newline_handling` declaration - `undefined` when it
 * does not declare one, which leaves the decision to the renderer's per-entry
 * fallback (`resolveNewlineHandling`).
 *
 * Sent with the entry rather than left to a separate `getDictionaryInfo` call
 * so the definition and the rule for rendering it always travel together.
 * Cached per abbreviation: it is one row from an already-open connection, but
 * it never changes for the life of the process and every entry lookup needs it.
 */
const newlineHandlingCache = new Map<string, NewlineHandling | undefined>();

function moduleNewlineHandling(abbreviation: string, repo: DictionaryRepository):
  NewlineHandling | undefined {
  if (newlineHandlingCache.has(abbreviation)) return newlineHandlingCache.get(abbreviation);
  const handling = readNewlineHandling(repo.getModuleInfo()?.metadata);
  newlineHandlingCache.set(abbreviation, handling);
  return handling;
}

interface AvailableDictionary {
  module_id: number | undefined;
  abbreviation: string;
  name: string;
  language_code: string | undefined;
  version: string | undefined;
  database_path: string;
}

interface DictionaryInfoDto {
  abbreviation: string | undefined;
  full_name: string | undefined;
  dictionary_type: string | undefined;
  language_from: string | undefined;
  language_to: string | undefined;
  author: string | undefined;
  year_published: number | undefined;
  copyright: string | undefined;
  description: string | undefined;
  version: string | undefined;
}

export function registerDictionaryHandlers(_ipcMain: IpcMain): void {

  // Handler: Get list of available dictionary modules
  ipcHandler<[], AvailableDictionary[]>(
    'dictionary:getAvailableDictionaries',
    () => {
      // Registered *and* present on disk. A `module_metadata` row outlives its
      // file, and a dictionary offered here but missing underneath fails at
      // the first lookup rather than at the point of choosing it.
      const dictionaries = listInstalledModules('dictionary');

      return dictionaries.map(module => ({
        module_id: module.moduleId,
        abbreviation: module.abbreviation || module.getAbbreviation(),
        name: module.moduleName,
        language_code: module.languageCode,
        version: module.version,
        database_path: module.databasePath
      }));
    }
  );

  // Handler: Get dictionary module info
  ipcHandler<[string], DictionaryInfoDto>(
    'dictionary:getDictionaryInfo',
    async (abbreviation) => {
      validateAbbreviation(abbreviation);
      // One `ensure()` per handler (task 0034, 0029 design doc §04 S3b) -
      // every other `requireDictionaryRepository`/`getDictionaryRepository`
      // call in this file stays the plain synchronous `.get()` it always was.
      await loader.ensure(abbreviation);
      const repo = requireDictionaryRepository(abbreviation);

      const info = repo.getModuleInfo();
      if (!info) {
        throw new IpcKnownError('not_found', `No module info found for: ${abbreviation}`);
      }

      return {
        abbreviation: info.abbreviation,
        full_name: info.fullName,
        dictionary_type: info.dictionaryType,
        language_from: info.languageFrom,
        language_to: info.languageTo,
        author: info.author,
        year_published: info.yearPublished,
        copyright: info.copyright,
        description: info.description,
        version: info.version
      };
    }
  );

  // Handler: Get dictionary entry by ID
  ipcHandler<[string, number], ReturnType<typeof toEntryDto> | null>(
    'dictionary:getEntry',
    (abbreviation, entryId) => {
      validateAbbreviation(abbreviation);
      validatePositiveInt(entryId, 'entryId');
      const repo = requireDictionaryRepository(abbreviation);

      const entry = repo.getEntry(entryId);
      if (!entry) {
        return null;
      }

      return toEntryDto(entry, moduleNewlineHandling(abbreviation, repo));
    }
  );

  // Handler: Get dictionary entry by key
  ipcHandler<[string, string], ReturnType<typeof toEntryDto> | null>(
    'dictionary:getEntryByKey',
    (abbreviation, entryKey) => {
      validateAbbreviation(abbreviation);
      validateString(entryKey, 'entryKey', 200);
      const repo = requireDictionaryRepository(abbreviation);

      const entry = repo.getEntryByKey(entryKey);
      if (!entry) {
        return null;
      }

      return toEntryDto(entry, moduleNewlineHandling(abbreviation, repo));
    }
  );

  // Handler: Search dictionary entries
  ipcHandler<[string, string, number | undefined], ReturnType<typeof toSummaryDto>[]>(
    'dictionary:searchEntries',
    (abbreviation, query, limit) => {
      validateAbbreviation(abbreviation);
      validateString(query, 'search query', 500);
      const repo = requireDictionaryRepository(abbreviation);

      const entries = repo.searchEntries(query, { limit });

      return entries.map(toSummaryDto);
    }
  );

  // Handler: look a word up in every installed dictionary (the "Look up" action). Mirrors the web app's
  // /api/dictionary/search, but groups by dictionary and shares its matching (stemmed title tier, then full
  // text) and ordering (the Strong's entry first for a tagged word) with the other clients through core.
  ipcHandler<[string, string | undefined, number | undefined], LookUpGroup[]>(
    'dictionary:lookUp',
    (text, strongs, limit) => {
      validateString(text, 'look-up text', 200);
      if (strongs !== undefined) validateString(strongs, 'strongs', 20);
      const perDictionary = Math.min(Math.max(limit ?? 8, 1), 25);
      const dictionaries = listInstalledModules('dictionary').flatMap(module => {
        const abbreviation = module.abbreviation || module.getAbbreviation();
        const repo = getDictionaryRepository(abbreviation);
        return repo
          ? [{ abbreviation, name: module.moduleName, strongs: /^strongs/i.test(abbreviation), repo }]
          : [];
      });
      return searchDictionariesForWord(dictionaries, { text, strongs }, perDictionary);
    }
  );

  // Handler: Get all dictionary entries (paginated)
  ipcHandler<[string, number | undefined, number | undefined], ReturnType<typeof toSummaryDto>[]>(
    'dictionary:getAllEntries',
    (abbreviation, limit, offset) => {
      validateAbbreviation(abbreviation);
      const repo = requireDictionaryRepository(abbreviation);

      const entries = repo.getAllEntries({ limit, offset });

      return entries.map(toSummaryDto);
    }
  );

  // Handler: Get word occurrences for a Strong's number
  ipcHandler<[string, string], ReturnType<typeof toOccurrenceDto>[]>(
    'dictionary:getOccurrences',
    (abbreviation, entryKey) => {
      validateAbbreviation(abbreviation);
      validateString(entryKey, 'entryKey', 200);
      const repo = requireDictionaryRepository(abbreviation);

      const occurrences = repo.getOccurrences(entryKey);

      return occurrences.map(toOccurrenceDto);
    }
  );

  // Handler: Get occurrences for a specific verse
  ipcHandler<[string, number], ReturnType<typeof toOccurrenceDto>[]>(
    'dictionary:getOccurrencesForVerse',
    (abbreviation, verseId) => {
      validateAbbreviation(abbreviation);
      validateVerseId(verseId);
      const repo = requireDictionaryRepository(abbreviation);

      const occurrences = repo.getOccurrencesForVerse(verseId);

      return occurrences.map(toOccurrenceDto);
    }
  );
}

/**
 * Clean up dictionary database connections
 */
export function closeDictionaryDbs(): void {
  loader.closeAll();
}

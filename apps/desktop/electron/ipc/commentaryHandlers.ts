import { IpcMain } from 'electron';
import { missingModuleError } from './moduleErrors';
import log from 'electron-log/main';
import { CommentaryRepository } from '@bible/core';
import { CommentaryService } from '@bible/core/Services/Api/commentary/CommentaryService';
import { ModuleLoader } from '../services/ModuleLoader';
import { desktopServiceContext, registerDesktopLoader } from '../services/coreServices';
import { ipcHandler } from './handler-helper';
import { validateAbbreviation, validateVerseId, validateString } from '../utils/validation';
import {
  toEntryDto, toSummaryDto, toAvailableDto, toInfoDto, toSearchResultDto, toCombinedSearchRow,
  type AvailableCommentaryDto, type CommentaryInfoDto, type CommentaryEntryDto,
  type CommentaryEntrySummaryDto, type CommentarySearchResultDto,
} from './dto/commentary';

const commentaryLoader = new ModuleLoader('commentary', 'commentary');
registerDesktopLoader('commentary', commentaryLoader);

let service: CommentaryService | null = null;
const commentary = (): CommentaryService => (service ??= new CommentaryService(desktopServiceContext()));

export function getCommentaryRepository(abbreviation: string): CommentaryRepository | null {
  return commentaryLoader.get(abbreviation);
}

/** Fail with a classified `not_found` / `module_missing` error unless the module is loaded (desktop wording). */
function requireLoaded(abbreviation: string): void {
  if (!getCommentaryRepository(abbreviation)) {
    throw missingModuleError(commentaryLoader, abbreviation, `Commentary not found: ${abbreviation}`);
  }
}

interface BatchRestoreSessionRequest {
  abbreviations: string[];
  verseId: number;
  browseModeByTab?: Record<string, boolean>;
}

interface BatchRestoreSessionResultDto {
  availableCommentaries: AvailableCommentaryDto[];
  entriesByTab: Record<string, CommentaryEntryDto[]>;
  summariesByTab: Record<string, CommentaryEntrySummaryDto[]>;
}

function listAvailableCommentaries(): AvailableCommentaryDto[] {
  return commentary().availableModules().map(m =>
    toAvailableDto(m, commentaryLoader.diagnose(m.abbreviation || m.getAbbreviation()).status === 'file_missing'));
}

function restoreSession(request: BatchRestoreSessionRequest): BatchRestoreSessionResultDto {
  validateVerseId(request.verseId);
  request.abbreviations.forEach(a => validateAbbreviation(a));
  const startTime = Date.now();
  const availableCommentaries = listAvailableCommentaries();
  const entriesByTab: Record<string, CommentaryEntryDto[]> = {};
  for (const abbreviation of request.abbreviations) {
    if (!getCommentaryRepository(abbreviation) || request.browseModeByTab?.[abbreviation]) continue;
    entriesByTab[abbreviation] = commentary().entriesForVerse(abbreviation, request.verseId).map(toEntryDto);
  }
  // Summaries are deliberately not loaded here: CommentaryPane lazy-loads them (a full GROUP BY over
  // commentary_entry) only when the empty-verse fallback grid is about to render.
  log.info(`[commentary:batchRestoreSession] Loaded ${request.abbreviations.length} modules in ${Date.now() - startTime}ms`);
  return { availableCommentaries, entriesByTab, summariesByTab: {} };
}

/** Next/previous verse with content; unknown module or any error falls back to null. */
function adjacent(abbreviation: string, verseId: number, dir: 1 | -1): number | null {
  validateAbbreviation(abbreviation);
  validateVerseId(verseId);
  try {
    return getCommentaryRepository(abbreviation) ? commentary().adjacentVerseWithContent(abbreviation, verseId, dir) : null;
  } catch (error) {
    log.error(`Error getting ${dir === 1 ? 'next' : 'previous'} verse for ${abbreviation}, current verse ${verseId}:`, error);
    return null;
  }
}

export function registerCommentaryHandlers(_ipcMain: IpcMain): void {
  ipcHandler<[BatchRestoreSessionRequest], BatchRestoreSessionResultDto>('commentary:batchRestoreSession', restoreSession);

  ipcHandler<[], AvailableCommentaryDto[]>('commentary:getAvailableCommentaries', () => listAvailableCommentaries());

  ipcHandler<[string], CommentaryInfoDto>('commentary:getCommentaryInfo', async (abbreviation) => {
    validateAbbreviation(abbreviation);
    await commentaryLoader.ensure(abbreviation); // one ensure() per handler; the rest stay synchronous
    requireLoaded(abbreviation);
    return toInfoDto(commentary().rawModuleInfo(abbreviation));
  });

  ipcHandler<[string, number], CommentaryEntryDto[]>('commentary:getEntriesForVerse', (abbreviation, verseId) => {
    validateAbbreviation(abbreviation);
    validateVerseId(verseId);
    requireLoaded(abbreviation);
    return commentary().entriesForVerse(abbreviation, verseId).map(toEntryDto);
  });

  ipcHandler<[string, number], boolean>('commentary:hasContentForVerse', (abbreviation, verseId) => {
    validateAbbreviation(abbreviation);
    validateVerseId(verseId);
    try {
      return getCommentaryRepository(abbreviation) ? commentary().entriesForVerse(abbreviation, verseId).length > 0 : false;
    } catch (error) {
      log.error(`Error checking content availability for ${abbreviation}, verse ${verseId}:`, error);
      return false;
    }
  });

  ipcHandler<[string, number], number | null>('commentary:getNextVerseWithContent', (a, v) => adjacent(a, v, 1));
  ipcHandler<[string, number], number | null>('commentary:getPreviousVerseWithContent', (a, v) => adjacent(a, v, -1));

  ipcHandler<[string], CommentaryEntrySummaryDto[]>('commentary:getAllEntrySummaries', (abbreviation) => {
    validateAbbreviation(abbreviation);
    requireLoaded(abbreviation);
    return commentary().entrySummaries(abbreviation).map(toSummaryDto);
  });

  ipcHandler<[string, string, { limit?: number } | undefined], CommentarySearchResultDto[]>(
    'commentary:search',
    (abbreviation, query, options) => {
      validateAbbreviation(abbreviation);
      validateString(query, 'search query', 1000);
      requireLoaded(abbreviation);
      return commentary().search(abbreviation, query, options?.limit).map(toSearchResultDto);
    }
  );
}

/** Search across several commentary modules (used by searchHandlers for combined search). */
export async function searchCommentaryModules(query: string, modules: string[]): Promise<any[]> {
  const allResults: any[] = [];
  for (const abbreviation of modules) {
    try {
      if (!getCommentaryRepository(abbreviation)) {
        log.warn(`Commentary module not found: ${abbreviation}`);
        continue;
      }
      for (const hit of commentary().search(abbreviation, query, 50)) allResults.push(toCombinedSearchRow(hit, query));
    } catch (error) {
      log.error(`Error searching commentary ${abbreviation}:`, error);
    }
  }
  return allResults;
}

/** Clean up commentary database connections */
export function closeCommentaryDbs(): void {
  commentaryLoader.closeAll();
}

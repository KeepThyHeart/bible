import { IpcMain } from 'electron';
import { missingModuleError } from './moduleErrors';
import { CrossReferenceRepository } from '@bible/core';
// TODO(coordinator): import from '@bible/core' once the Services/Api barrel line for xref lands.
import { CrossRefService } from '@bible/core/Services/Api/xref/CrossRefService';
import type { XrefGroupWithEntries } from '@bible/core/Services/Api/xref/types';
import { desktopServiceContext, registerDesktopLoader } from '../services/coreServices';
import { getSharedModuleMetadataRepo } from '../services/sharedMainDb';
import { ModuleLoader } from '../services/ModuleLoader';
import { ipcHandler } from './handler-helper';
import { validateAbbreviation, validateVerseId } from '../utils/validation';
import type { ExtensionHost } from '../extensions/ExtensionHost';

const loader = new ModuleLoader('cross_reference', 'crossRef');
registerDesktopLoader('crossRef', loader);

let service: CrossRefService | null = null;
const xref = (): CrossRefService => (service ??= new CrossRefService(desktopServiceContext()));

/** A reply from the service, or the classified "module missing" error desktop has always thrown. */
function found<T>(value: T | null, abbreviation: string): T {
  if (value === null) throw missingModuleError(loader, abbreviation, `Cross-reference module not found: ${abbreviation}`);
  return value;
}

/**
 * Options for `registerCrossReferenceHandlers`. `getExtensionHost` is a
 * *lazy* accessor - see `NotesHandlersOptions`'s doc comment in
 * `notesHandlers.ts` for why a plain `extensionHost` parameter would not
 * work here (`main.ts` registers IPC handlers before constructing
 * `ExtensionHost`).
 */
export interface CrossReferenceHandlersOptions {
  getExtensionHost?: () => ExtensionHost | null | undefined;
}

/** Opens (once) and returns a cross-reference module's repository; shared with the graph handlers (task 0068). */
export async function ensureXrefRepository(abbreviation: string): Promise<CrossReferenceRepository | null> {
  await loader.ensure(abbreviation);
  return loader.get(abbreviation);
}

interface XrefModuleSummary {
  module_id: number | undefined;
  abbreviation: string;
  name: string;
  language_code: string | undefined;
  version: string | undefined;
  database_path: string;
}

/**
 * An extension-contributed `CrossReferenceDto` as its own single-entry group (the flat DTO has no
 * group/phrase concept of its own).
 */
function extensionGroup(dto: {
  fromVerseId: number; toVerseId: number; toEndVerseId?: number; note?: string; source?: string; metadata?: Record<string, unknown>;
}): XrefGroupWithEntries {
  return {
    group: {
      group_id: undefined, verse_id: dto.fromVerseId, verse_id_end: dto.fromVerseId,
      phrase: undefined, sort_order: undefined, metadata: dto.metadata,
    },
    entries: [{
      entry_id: undefined, group_id: undefined, target_verse_id: dto.toVerseId, target_verse_end_id: dto.toEndVerseId,
      note: dto.note, sort_order: undefined, metadata: { source: dto.source, ...dto.metadata },
    }],
  };
}

export function registerCrossReferenceHandlers(
  _ipcMain: IpcMain,
  opts: CrossReferenceHandlersOptions = {},
): void {

  // Get available cross-reference modules
  ipcHandler<[], XrefModuleSummary[]>('xref:getAvailable', async () => {
    const moduleMetadataRepo = getSharedModuleMetadataRepo();
    const modules = moduleMetadataRepo.getByType('cross_reference');
    return modules.map(mod => ({
      module_id: mod.moduleId,
      abbreviation: mod.abbreviation || mod.getAbbreviation(),
      name: mod.moduleName,
      language_code: mod.languageCode,
      version: mod.version,
      database_path: mod.databasePath
    }));
  });

  // Phrase-grouped cross-references for a verse (with entries), plus extension contributions.
  ipcHandler<[string, number], XrefGroupWithEntries[]>('xref:getGroupsForVerse', async (abbreviation, verseId) => {
    validateAbbreviation(abbreviation);
    validateVerseId(verseId);
    // One `ensure()` per handler (task 0034): every other call in this file is the plain synchronous `.get()`.
    await loader.ensure(abbreviation);
    const builtIn = found(xref().groupsFull(abbreviation, verseId), abbreviation);

    // `crossReferences.requested` (task 0024 round 3, P0.3): an extension can contribute its own
    // cross references, merged in *after* the built-ins.
    const host = opts.getExtensionHost?.();
    if (!host) return builtIn;
    const contributed = await host.dispatchExtensionPoint('crossReferences.requested', { verseId });
    return contributed.length === 0 ? builtIn : [...builtIn, ...contributed.map(extensionGroup)];
  });

  // Phrase-grouped cross-references for a whole verse RANGE (one chapter) in one call, so study
  // mode does not make ~31 round trips and reflow as each reply lands.
  ipcHandler<[string, number, number], XrefGroupWithEntries[]>('xref:getGroupsForRange', (abbreviation, startVerseId, endVerseId) => {
    validateAbbreviation(abbreviation);
    validateVerseId(startVerseId);
    validateVerseId(endVerseId);
    return found(xref().groupsForRange(abbreviation, startVerseId, endVerseId), abbreviation);
  });

  // Reverse lookup for a whole verse RANGE: the "Cited in" row's data for one chapter in one call.
  ipcHandler('xref:getReverseReferencesForRange', (abbreviation: string, startVerseId: number, endVerseId: number) => {
    validateAbbreviation(abbreviation);
    validateVerseId(startVerseId);
    validateVerseId(endVerseId);
    return found(xref().reverseReferencesForRange(abbreviation, startVerseId, endVerseId), abbreviation);
  });

  // Reverse lookup: where is this verse referenced?
  ipcHandler('xref:getReverseReferences', (abbreviation: string, verseId: number) => {
    validateAbbreviation(abbreviation);
    validateVerseId(verseId);
    return found(xref().reverseReferences(abbreviation, verseId), abbreviation);
  });

  // Entry count for a verse (for badge display)
  ipcHandler<[string, number], number>('xref:getEntryCount', (abbreviation, verseId) => {
    validateAbbreviation(abbreviation);
    validateVerseId(verseId);
    return found(xref().entryCountOrNull(abbreviation, verseId), abbreviation);
  });
}

/**
 * Clean up cross-reference database connections
 */
export function closeXrefDbs(): void {
  loader.closeAll();
}

/** Desktop wire shapes for the `commentary:*` channels, mapped from the core service's raw results. */
import { getProvenanceAttribution } from '@bible/core';
import type { CommentaryEntry, CommentaryModuleInfo, ModuleMetadata, CommentaryEntrySummary } from '@bible/core';
import { extractSearchMatches } from '@bible/core/Services/Api/commentary/text';
import type { CommentarySearchHit } from '@bible/core/Services/Api/commentary/types';

export interface AvailableCommentaryDto {
  module_id: number | undefined;
  abbreviation: string;
  name: string;
  language_code: string | undefined;
  version: string | undefined;
  database_path: string;
  /** True when the module_metadata row exists but its file is gone (shown as a "missing" tab). */
  fileMissing?: boolean;
}

export interface CommentaryInfoDto {
  abbreviation: string | undefined;
  full_name: string | undefined;
  author: string | undefined;
  year_published: number | undefined;
  copyright: string | undefined;
  description: string | undefined;
  language_code: string | undefined;
  version: string | undefined;
  publisher: string | undefined;
  license_spdx: string | undefined;
  license_url: string | undefined;
  source_url: string | undefined;
  attribution: string | null;
}

export interface CommentaryEntryDto {
  entry_id: number | undefined;
  verse_id_start: number | undefined;
  verse_id_end: number | undefined;
  entry_level: string | undefined;
  content: string | undefined;
  word_count: number | undefined;
}

export interface CommentaryEntrySummaryDto {
  verse_id_start: number | undefined;
  verse_id_end: number | undefined;
  entry_level: string | undefined;
  word_count: number | undefined;
}

export type CommentarySearchResultDto = Omit<CommentarySearchHit, 'plainText'>;

export const toEntryDto = (e: CommentaryEntry): CommentaryEntryDto => ({
  entry_id: e.entryId,
  verse_id_start: e.verseIdStart,
  verse_id_end: e.verseIdEnd,
  entry_level: e.entryLevel,
  content: e.content,
  word_count: e.wordCount,
});

export const toSummaryDto = (s: CommentaryEntrySummary): CommentaryEntrySummaryDto => ({
  verse_id_start: s.verseIdStart,
  verse_id_end: s.verseIdEnd,
  entry_level: s.entryLevel,
  word_count: s.wordCount,
});

export const toAvailableDto = (m: ModuleMetadata, fileMissing: boolean): AvailableCommentaryDto => ({
  module_id: m.moduleId,
  abbreviation: m.abbreviation || m.getAbbreviation(),
  name: m.moduleName,
  language_code: m.languageCode,
  version: m.version,
  database_path: m.databasePath,
  ...(fileMissing ? { fileMissing: true } : {}),
});

export const toInfoDto = (info: CommentaryModuleInfo): CommentaryInfoDto => ({
  abbreviation: info.abbreviation,
  full_name: info.fullName,
  author: info.author,
  year_published: info.yearPublished,
  copyright: info.copyright,
  description: info.description,
  language_code: info.languageCode,
  version: info.version,
  publisher: info.publisher,
  license_spdx: info.licenseSpdx,
  license_url: info.licenseUrl,
  source_url: info.sourceUrl,
  attribution: getProvenanceAttribution(info.metadata),
});

export const toSearchResultDto = ({ plainText: _plain, ...hit }: CommentarySearchHit): CommentarySearchResultDto => hit;

/** Row for the combined search (`searchCommentaryModules`): adds `verseId`, a module-prefixed reference and match offsets. */
export const toCombinedSearchRow = (hit: CommentarySearchHit, query: string) => ({
  entryId: hit.entryId,
  verseId: hit.verseIdStart || 0,
  verseIdStart: hit.verseIdStart,
  verseIdEnd: hit.verseIdEnd,
  module: hit.module,
  moduleName: hit.moduleName,
  reference: `${hit.moduleName} - ${hit.reference}`,
  text: hit.text,
  snippet: hit.snippet,
  entryLevel: hit.entryLevel,
  type: 'commentary',
  matches: extractSearchMatches(hit.plainText, query),
});

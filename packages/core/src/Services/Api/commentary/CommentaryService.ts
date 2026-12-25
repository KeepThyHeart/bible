/**
 * Commentary reads shared by the web routes, the desktop IPC handlers and the phone worker.
 *
 * The mirror methods (`getCommentary`, `getAllCommentary`, ...) return the web wire shape, which is also what
 * `ICommentaryDataProvider` promises. The "desktop primitives" at the bottom return raw entries with no cleaning
 * and no module cap, so the desktop's own wire shape stays byte-identical (mapped in `ipc/dto/commentary.ts`).
 */
import type { ServiceContext } from '../ServiceContext';
import { fail } from '../ServiceError';
import type { SyncOf } from '../types';
import type { ICommentaryDataProvider, CommentaryAvailability } from '../../../Providers/interfaces';
import type {
  CommentaryData,
  CommentaryEntryData,
  CommentaryAllModulesData,
  CommentaryHomeData,
  CommentaryModuleInfoData,
  ChapterOverviewData,
} from '../../../Providers/dto';
import type { ModuleMetadata } from '../../../Data/Models/Main/ModuleMetadata';
import type { CommentaryEntry } from '../../../Data/Models/Commentary/CommentaryEntry';
import type { CommentaryModuleInfo } from '../../../Data/Models/Commentary/CommentaryModuleInfo';
import type { CommentaryRepository } from '../../../Data/Repositories/CommentaryRepository';
import type { CommentaryEntrySummary } from '../../../Data/Repositories/ICommentaryRepository';
import { VerseIdHelper } from '../../../Data/Core/Types';
import { getProvenanceAttribution } from '../../../Data/Core/ModuleProvenance';
import type { ChapterOverviewWire, CommentarySearchHit } from './types';
import {
  cleanContent,
  levelCode,
  expandChapterOverview,
  stripTags,
  formatVerseReference,
  createSnippet,
  highlightSearchTerms,
} from './text';

const abbrOf = (m: ModuleMetadata): string => m.abbreviation || m.getAbbreviation();

type HomeModule = { moduleAbbr: string; moduleName: string; wordCount: number };

export class CommentaryService implements SyncOf<ICommentaryDataProvider> {
  constructor(private readonly ctx: ServiceContext) {}

  // ---- helpers ----------------------------------------------------------------------------------------------

  /** Registry rows the site shows (visibility applies on web only), host order. */
  private active(): ModuleMetadata[] {
    const vis = this.ctx.visibility;
    return this.ctx.modules.list('commentary').filter((m) => vis?.isVisible('commentary', abbrOf(m)) ?? true);
  }

  private capped<T>(list: T[]): T[] {
    const max = this.ctx.limits.maxCommentaryModules;
    return max ? list.slice(0, max) : list;
  }

  private repo(abbr: string): CommentaryRepository | null {
    return this.ctx.modules.repo('commentary', abbr) as CommentaryRepository | null;
  }

  private require(abbr: string): CommentaryRepository {
    return this.repo(abbr) ?? fail('module_not_found', `Commentary not found: ${abbr}`);
  }

  private withFormat(repo: CommentaryRepository, entries: CommentaryEntry[]): CommentaryData {
    const format = repo.getModuleInfo()?.metadata?.content_format as CommentaryData['content_format'] | undefined;
    return { entries: entries.map(toEntryData), ...(format ? { content_format: format } : {}) };
  }

  // ---- web shape (mirrors ICommentaryDataProvider) ----------------------------------------------------------

  getCommentary(module: string, book: number, chapter: number): CommentaryData {
    const repo = this.require(module);
    // A range query catches entries with non-standard verse ids (Calvin, Luther).
    const raw = repo.getEntriesForRange(VerseIdHelper.calculate(book, chapter, 0), VerseIdHelper.calculate(book, chapter, 999));
    return this.withFormat(repo, raw);
  }

  getVerseEntries(module: string, verseId: number): CommentaryData {
    const repo = this.require(module);
    return this.withFormat(repo, repo.getEntriesForVerse(verseId));
  }

  /** `modules` narrows the fetch; unknown or hidden names are dropped. An empty list returns nothing. */
  getAllCommentary(book: number, chapter: number, modules?: string[]): CommentaryAllModulesData {
    let list = this.active();
    if (modules !== undefined) {
      const wanted = new Set(modules);
      list = list.filter((m) => wanted.has(abbrOf(m)));
    }
    const start = VerseIdHelper.calculate(book, chapter, 0);
    const end = VerseIdHelper.calculate(book, chapter, 999);
    const result: CommentaryAllModulesData['modules'] = {};
    for (const mod of this.capped(list)) {
      const abbr = abbrOf(mod);
      const repo = this.repo(abbr);
      if (repo) result[abbr] = this.withFormat(repo, repo.getEntriesForRange(start, end));
    }
    return { modules: result };
  }

  getAvailability(book: number, chapter: number, verse?: number): CommentaryAvailability {
    const verseId = verse ? VerseIdHelper.calculate(book, chapter, verse) : null;
    const start = VerseIdHelper.calculate(book, chapter, 1);
    const end = VerseIdHelper.calculate(book, chapter, 200);
    const result: CommentaryAvailability = {};
    for (const mod of this.capped(this.active())) {
      const abbr = abbrOf(mod);
      const repo = this.repo(abbr);
      if (!repo) {
        result[abbr] = { hasVerse: false, hasChapter: false };
        continue;
      }
      result[abbr] = {
        hasVerse: verseId ? repo.getEntriesForVerse(verseId).length > 0 : false,
        hasChapter: repo.getEntriesForRange(start, end).length > 0,
      };
    }
    return result;
  }

  getHomeData(book: number, chapter: number, verse?: number): CommentaryHomeData {
    const verseId = verse ? VerseIdHelper.calculate(book, chapter, verse) : null;
    const start = VerseIdHelper.calculate(book, chapter, 1);
    const end = VerseIdHelper.calculate(book, chapter, 200);
    const verseModules: HomeModule[] = [];
    const passageModules: HomeModule[] = [];
    const chapterModules: HomeModule[] = [];
    const words = (es: CommentaryEntry[]) => es.reduce((sum, e) => sum + (e.wordCount ?? 0), 0);
    const isPassage = (e: CommentaryEntry) =>
      e.entryLevel === 'passage' || e.entryLevel === 'chapter' || (e.verseIdEnd && e.verseIdEnd !== e.verseIdStart);

    for (const mod of this.active()) {
      const abbr = abbrOf(mod);
      const repo = this.repo(abbr);
      if (!repo) continue;
      const row = (wordCount: number): HomeModule => ({ moduleAbbr: abbr, moduleName: mod.moduleName || abbr, wordCount });
      const entries = verseId ? repo.getEntriesForVerse(verseId) : [];
      if (entries.length > 0) {
        if (entries.some((e) => !isPassage(e))) verseModules.push(row(words(entries)));
        else passageModules.push(row(words(entries.filter(isPassage))));
        continue;
      }
      const chapterEntries = repo.getEntriesForRange(start, end);
      if (chapterEntries.length > 0) chapterModules.push(row(words(chapterEntries)));
    }
    const byAbbr = (a: HomeModule, b: HomeModule) => a.moduleAbbr.localeCompare(b.moduleAbbr);
    return {
      verseModules: verseModules.sort(byAbbr),
      passageModules: passageModules.sort(byAbbr),
      chapterModules: chapterModules.sort(byAbbr),
    };
  }

  /** Web `GET /info/:module`: throws `module_not_found` for an unknown module or one without info. */
  requireModuleInfo(module: string): CommentaryModuleInfoData {
    const info = this.require(module).getModuleInfo();
    if (!info) fail('module_not_found', `Module info not found: ${module}`);
    return {
      abbreviation: info.abbreviation as string,
      fullName: info.fullName as string,
      author: info.author ?? null,
      yearPublished: info.yearPublished ?? null,
      version: info.version ?? null,
      languageCode: info.languageCode as string,
      copyright: info.copyright ?? null,
      description: info.description ?? null,
      publisher: info.publisher ?? null,
      createdDate: info.createdDate ?? null,
      licenseSpdx: info.licenseSpdx ?? null,
      licenseUrl: info.licenseUrl ?? null,
      sourceUrl: info.sourceUrl ?? null,
      attribution: getProvenanceAttribution(info.metadata),
    };
  }

  getModuleInfo(module: string): CommentaryModuleInfoData | null {
    const repo = this.repo(module);
    return repo?.getModuleInfo() ? this.requireModuleInfo(module) : null;
  }

  getChapterOverview(book: number, chapter: number): ChapterOverviewData {
    return expandChapterOverview(this.chapterOverviewCompact(book, chapter));
  }

  /** What `GET /chapter-overview` sends: metadata only (summaries, no content). */
  chapterOverviewCompact(book: number, chapter: number): ChapterOverviewWire {
    const start = VerseIdHelper.calculate(book, chapter, 0);
    const end = VerseIdHelper.calculate(book, chapter, 999);
    const modules: [string, string][] = [];
    const entries: ChapterOverviewWire['entries'] = [];
    for (const mod of this.active()) {
      const abbr = abbrOf(mod);
      const repo = this.repo(abbr);
      if (!repo) continue;
      const rows = repo.getEntrySummariesForRange(start, end);
      if (rows.length === 0) continue;
      const idx = modules.length;
      modules.push([abbr, mod.moduleName || abbr]);
      for (const e of rows) {
        entries.push([
          idx,
          (e.verseIdStart ?? 0) % 1000,
          (e.verseIdEnd ?? e.verseIdStart ?? 0) % 1000,
          levelCode(e.entryLevel),
          e.wordCount ?? 0,
        ]);
      }
    }
    return { book, chapter, modules, entries };
  }

  /** Verse numbers of a chapter that have content in one module (ranges are expanded). */
  chapterVerses(module: string, book: number, chapter: number): number[] {
    const repo = this.require(module);
    const raw = repo.getEntriesForRange(VerseIdHelper.calculate(book, chapter, 1), VerseIdHelper.calculate(book, chapter, 200));
    const set = new Set<number>();
    for (const e of raw) {
      const startVerse = (e.verseIdStart ?? 0) % 1000;
      if (startVerse > 0) set.add(startVerse);
      if (e.verseIdEnd) {
        for (let v = startVerse; v <= e.verseIdEnd % 1000; v++) set.add(v);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }

  // ---- desktop primitives: raw entries, no cleaning, no cap -------------------------------------------------

  /** Registry rows for the commentary tabs. */
  availableModules(): ModuleMetadata[] {
    return this.active();
  }

  /** Raw module info (desktop maps it to its own shape). */
  rawModuleInfo(module: string): CommentaryModuleInfo {
    return this.require(module).getModuleInfo() ?? fail('not_found', `No module info found for: ${module}`);
  }

  entriesForVerse(module: string, verseId: number): CommentaryEntry[] {
    return this.require(module).getEntriesForVerse(verseId);
  }

  adjacentVerseWithContent(module: string, verseId: number, dir: 1 | -1): number | null {
    const repo = this.require(module);
    return (dir === 1 ? repo.getNextVerseWithContent(verseId) : repo.getPreviousVerseWithContent(verseId)) ?? null;
  }

  entrySummaries(module: string): CommentaryEntrySummary[] {
    return this.require(module).getAllEntrySummaries();
  }

  search(module: string, query: string, limit?: number): CommentarySearchHit[] {
    const repo = this.require(module);
    const entries = repo.searchEntries(query, limit === undefined ? undefined : { limit });
    const moduleName = repo.getModuleInfo()?.fullName || module;
    return entries.map((e) => {
      const text = e.content || '';
      const plainText = stripTags(text);
      return {
        entryId: e.entryId,
        verseIdStart: e.verseIdStart,
        verseIdEnd: e.verseIdEnd,
        module,
        moduleName,
        reference: e.verseIdStart ? formatVerseReference(e.verseIdStart, e.verseIdEnd) : 'Unknown',
        text,
        snippet: highlightSearchTerms(createSnippet(plainText, query, 200), query),
        entryLevel: e.entryLevel,
        type: 'commentary' as const,
        plainText,
      };
    });
  }
}

function toEntryData(e: CommentaryEntry): CommentaryEntryData {
  return {
    entry_id: e.entryId ?? 0,
    verse_id_start: e.verseIdStart ?? 0,
    verse_id_end: e.verseIdEnd ?? 0,
    entry_level: e.entryLevel,
    content: cleanContent(e.content),
    word_count: e.wordCount ?? 0,
  };
}

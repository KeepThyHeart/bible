import type { ParsedQuery, SearchResult } from '../../../types/search';
import type { SearchResultData, SearchResultSet, StrongsSearchResult } from '../../../Providers/dto';
import { VerseIdHelper, type VerseId } from '../../../Data/Core/Types';
import { StrongsNumberHelper } from '../../../Data/Core/StrongsNumberHelper';
import { ServiceError } from '../ServiceError';

/**
 * What the search API needs from its host. The web server backs it with its DatabaseManager; the phone
 * worker backs it with its module pool. Repos are fetched fresh per call so a pool may evict between calls.
 */
/*
 * Structural slices of BibleSearchService, WordFamilyService and IBibleRepository. They are declared
 * here instead of imported so that the browser barrel's import graph (which follows type imports
 * too, see browserBarrel.test.ts) does not reach the Node-only index file system behind the search engine.
 */
export interface SearchFamilyMember {
  strongsNumber: string;
  word?: string;
  transliteration?: string;
  gloss: string;
  relationship?: string;
}
export interface SearchWordFamilySource {
  getWordFamily(strongsNumber: string): { primary: SearchFamilyMember; members: SearchFamilyMember[] } | null;
  getRelatedNumbers(strongsNumber: string): string[];
}
export interface SearchEngine {
  parseQuery(query: string, options?: { symbolOperators?: boolean; allowRegex?: boolean }): ParsedQuery;
  search(query: string, options: Record<string, unknown>): Promise<SearchResult[]>;
  setWordFamilyService(service: never): void;
}
export interface StrongsVerseSource {
  searchByStrongsNumber(strongsVariants: string[]): readonly VerseId[];
}

export interface SearchHost {
  /** The search service with every named Bible module loaded into it; null when search is unavailable. */
  searchService(modules: string[] | undefined): SearchEngine | null;
  wordFamily(): SearchWordFamilySource | null;
  /** Strong's-tagged Bible used for occurrence counts: KJV when installed, else any tagged Bible. */
  countingBible(): string | null;
  bibleRepo(abbr: string): StrongsVerseSource | null;
}

export interface SearchApiLimits {
  maxKeyword: number;
  maxStrongs: number;
}

/** A keyword result row as sent on the wire. */
export type KeywordRow = SearchResultData;

export const DEFAULT_KEYWORD_PAGE_SIZE = 50;
export const DEFAULT_STRONGS_PAGE_SIZE = 100;
/** Verse-proximity (`a b ~Nv`) limits (W-003): each term is a separate lookup, and the window grows with distance. */
export const MAX_VERSE_PROXIMITY_TERMS = 6;
export const MAX_VERSE_PROXIMITY_DISTANCE = 100;
export const PATTERN_SEARCH_UNAVAILABLE = 'Pattern (regular expression) search is not available here';

export interface KeywordApiSearchOptions {
  pageSize?: number;
  /** Web hook point: may drop or reorder rows. Applied before the per-book counts are taken. */
  filter?: (rows: KeywordRow[]) => Promise<KeywordRow[]> | KeywordRow[];
}

export interface StrongsSearchOptions {
  includeRelated?: boolean;
  modules?: string[];
  /** A book number, 1..66. */
  scope?: number;
  maxResults?: number;
}

/** Positive finite number -> floored and capped; anything else -> the default. */
function clampPage(value: number | undefined, ceiling: number, fallback: number): number {
  const n = Number(value ?? fallback);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), ceiling) : fallback;
}

function toRow(r: { verseId: number; reference: string; text: string; snippet?: string; score?: number; module: string; type: SearchResultData['type'] }): KeywordRow {
  // `type` is the core MatchType ('exact', 'stem', 'fuzzy'); clients badge approximate spellings by it.
  return {
    verseId: r.verseId,
    reference: r.reference,
    text: r.text,
    snippet: r.snippet ?? '',
    score: r.score,
    module: r.module,
    type: r.type,
  };
}

/**
 * Keyword and Strong's search shaping (paging, per-book counts, rejected queries, word family and
 * occurrence counts), shared by the web route and the phone worker. Moved out of the web `/keyword` and
 * `/strongs` routes; the web response bodies are unchanged.
 */
export class SearchApiService {
  constructor(
    private host: SearchHost,
    private limits: SearchApiLimits = { maxKeyword: 5000, maxStrongs: 5000 },
  ) {}

  private service(modules: string[] | undefined): SearchEngine {
    return this.host.searchService(modules) ?? this.unavailable();
  }

  private unavailable(): never {
    throw new ServiceError('unavailable', 'Search not available');
  }

  /**
   * Why this host will not run a well-formed keyword query, or null when it will.
   * W-001: `/pattern/` is a regular-expression search tested against every verse; W-003: verse proximity
   * beyond the caps above.
   */
  rejectedReason(query: string): string | null {
    const parsed = this.service(undefined).parseQuery(query);
    return SearchApiService.rejectedFor(parsed);
  }

  static rejectedFor(parsed: { searchType: string; verseProximity?: { terms: string[]; distance: number } }): string | null {
    if (parsed.searchType === 'regex') return PATTERN_SEARCH_UNAVAILABLE;
    if (parsed.searchType === 'verse-proximity' && parsed.verseProximity) {
      if (parsed.verseProximity.terms.length > MAX_VERSE_PROXIMITY_TERMS) {
        return `Verse proximity search takes at most ${MAX_VERSE_PROXIMITY_TERMS} terms`;
      }
      if (parsed.verseProximity.distance > MAX_VERSE_PROXIMITY_DISTANCE) {
        return `Verse proximity search reaches at most ${MAX_VERSE_PROXIMITY_DISTANCE} verses`;
      }
    }
    return null;
  }

  /**
   * Searches out to the ceiling regardless of the page asked for: `bookCounts` has to describe every match,
   * not the handful rendered. Throws ServiceError('invalid_input') for a rejected query and
   * ServiceError('unavailable') when there is no search service.
   */
  async keywordSearch(q: string, modules: string[], o: KeywordApiSearchOptions = {}): Promise<SearchResultSet> {
    const mods = modules.length > 0 ? modules : undefined;
    const svc = this.service(mods);
    // Parsed with default options: the rejection is on the parsed type (a regex query must parse as one).
    const rejected = SearchApiService.rejectedFor(svc.parseQuery(q));
    if (rejected) throw new ServiceError('invalid_input', rejected);

    const pageSize = clampPage(o.pageSize, this.limits.maxKeyword, DEFAULT_KEYWORD_PAGE_SIZE);
    const results = await svc.search(q, {
      modules: mods,
      maxResults: this.limits.maxKeyword,
      // W-001: never run a user-supplied regular expression.
      allowRegex: false,
    });

    let rows = results.map(toRow);
    if (o.filter) rows = await o.filter(rows);

    // Counted after the filter, so a plugin that drops results drops them from the chart too. Approximate
    // spellings are left out: they are not occurrences of the term the reader searched for.
    const bookCounts: Record<number, number> = {};
    for (const r of rows) {
      if (r.type === 'fuzzy') continue;
      const { bookNumber } = VerseIdHelper.parse(r.verseId);
      bookCounts[bookNumber] = (bookCounts[bookNumber] ?? 0) + 1;
    }

    const page = rows.slice(0, pageSize);
    return { results: page, total: page.length, totalAvailable: rows.length, bookCounts };
  }

  async strongsSearch(number: string, o: StrongsSearchOptions = {}): Promise<StrongsSearchResult> {
    if (!StrongsNumberHelper.parse(number)) throw new ServiceError('invalid_input', `Invalid Strong's number: ${number}`);
    const scope = o.scope;
    if (scope !== undefined && !(Number.isInteger(scope) && scope >= 1 && scope <= 66)) {
      throw new ServiceError('invalid_input', 'Query parameter "scope" must be a book number from 1 to 66');
    }
    const includeRelated = o.includeRelated === true;
    const modules = o.modules && o.modules.length > 0 ? o.modules : undefined;

    const wordFamilyService = this.host.wordFamily();
    const searchService = this.service(modules);
    if (wordFamilyService) searchService.setWordFamilyService(wordFamilyService as never);

    const maxResults = clampPage(o.maxResults, this.limits.maxStrongs, DEFAULT_STRONGS_PAGE_SIZE);
    const searchOptions: Record<string, unknown> = { modules, maxResults, includeRelatedWords: includeRelated };
    if (scope) searchOptions.range = { startBook: scope, endBook: scope };

    const displayNum = StrongsNumberHelper.toDisplayFormat(number)!;
    const results = await searchService.search(displayNum, searchOptions as never);

    let wordFamily: StrongsSearchResult['wordFamily'] = [];
    let entry: StrongsSearchResult['entry'] = null;
    const groupedCounts: Record<string, number> = {};

    // Occurrences are counted in a Strong's-tagged Bible: KJV when installed, otherwise whichever tagged
    // Bible is. Naming KJV outright counted zero on an install without it.
    const countingModule = this.host.countingBible();
    const countingRepo = countingModule ? this.host.bibleRepo(countingModule) : null;

    if (wordFamilyService) {
      const family = wordFamilyService.getWordFamily(displayNum);
      if (family) {
        entry = {
          strongsNumber: family.primary.strongsNumber,
          word: family.primary.word ?? '',
          transliteration: family.primary.transliteration ?? '',
          gloss: family.primary.gloss,
        };
        wordFamily = family.members
          .filter((m) => m.strongsNumber !== displayNum)
          .map((m) => ({
            strongsNumber: m.strongsNumber,
            word: m.word ?? '',
            transliteration: m.transliteration ?? '',
            gloss: m.gloss,
            relationship: m.relationship,
          })) as StrongsSearchResult['wordFamily'];
        if (countingRepo) {
          for (const member of family.members) {
            const variants = StrongsNumberHelper.toInterlinearVariants(member.strongsNumber);
            groupedCounts[member.strongsNumber] = countingRepo.searchByStrongsNumber(variants).length;
          }
        }
      }
    }

    // `total` only reports the capped page; count the rest straight from the interlinear index, summed per
    // module per number without de-duplication, as BibleSearchService assembles its list.
    const numbersToCount = [displayNum];
    if (includeRelated && wordFamilyService) numbersToCount.push(...wordFamilyService.getRelatedNumbers(displayNum));
    let occurrences = 0;
    const countedModules = modules ?? (countingModule ? [countingModule] : []);
    for (const abbr of countedModules) {
      const repo = this.host.bibleRepo(abbr);
      if (!repo) continue;
      for (const num of numbersToCount) {
        const variants = StrongsNumberHelper.toInterlinearVariants(num);
        if (variants.length === 0) continue;
        const verseIds = repo.searchByStrongsNumber(variants);
        occurrences += scope
          ? verseIds.filter((id) => VerseIdHelper.parse(id).bookNumber === scope).length
          : verseIds.length;
      }
    }
    // A search with no explicit modules spans every loaded Bible, which the count above cannot see.
    const totalAvailable = Math.max(occurrences, results.length);

    return {
      entry,
      wordFamily,
      results: results.map(toRow),
      total: results.length,
      totalAvailable,
      groupedCounts,
    };
  }
}

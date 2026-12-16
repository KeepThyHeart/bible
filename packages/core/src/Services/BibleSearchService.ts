import { ISearchService } from './ISearchService';
import { SearchQueryParser } from './SearchQueryParser';
import { compileKeywordQuery } from '../Data/Access/Fts5/Fts5QueryCompiler';
import { InModuleFts5Provider } from '../Data/Access/Fts5/InModuleFts5Provider';
import { Fts5Highlighter } from '../Data/Access/Fts5/Fts5Highlighter';
import {
  KeywordIndexRegistry,
  indexTargetKey,
  IndexTarget,
  KeywordQuery,
  KeywordSearchResponse,
  RuntimeEnvironment,
} from '../Data/Access';
import { KeywordCapability } from '../Data/Access/Capabilities';
import { IBibleRepository } from '../Data/Repositories/IBibleRepository';
import { IBibleBookRepository } from '../Data/Repositories/IBibleBookRepository';
import { SearchResult, SearchOptions, ParsedQuery, Match, MatchType, BooleanExpression, BibleRange } from '../types/search';
import { VerseId, VerseIdHelper } from '../Data/Core/Types';
import { markedRangesOfVerse, markUp, type TextRange } from './SearchMarkup';
import { StrongsNumberHelper } from '../Data/Core/StrongsNumberHelper';
import { isReadOnlyDatabaseError } from '../Data/Core/Errors';
import { BibleVerse } from '../Data/Models/Bible/BibleVerse';
import { WordFamilyService, WordFamilyMember } from './WordFamilyService';
import { ENGLISH_STOP_WORDS } from './Search/StopWords';
import {
  buildVocabulary,
  isStopWord,
  isWordForm,
  maxEditsForLength,
  nearWords,
  stemPrefix,
  suggestCorrection,
  wordsOf,
  type Vocabulary,
} from './Search/FuzzyMatching';
import { foldWord, isEnglishLanguage, isPlainWord, plainWordMatch, usesQueryStemming } from '../Data/Access/Fts5/Fts5Language';
import { hasModuleTable, moduleKeywordIndex } from '../Data/Access/Fts5/ModuleKeywordIndex';

/**
 * Whether a Bible module is searched by `InModuleFts5Provider` - i.e. is NOT a
 * v0.2 module, whose verses are in `bible_verse` with no `bible_verse_fts`
 * beside them, and whose index is therefore the sidecar.
 *
 * Anything else stays in-module: a v0.1 file with its own table, and a
 * repository whose connection says nothing either way (a test double that
 * answers `searchVersesWithHighlighting()` itself) - which is what every
 * repository was before v0.2.
 */
function shipsInModuleIndex(repository: IBibleRepository): boolean {
  try {
    const sql = repository.getSql();
    return !(hasModuleTable(sql, 'bible_verse') && !hasModuleTable(sql, 'bible_verse_fts'));
  } catch {
    return true;
  }
}

/**
 * Bible Search Service
 *
 * Comprehensive search implementation using SQLite FTS5.
 * Supports all search types: multi-word, phrase, proximity, boolean, fuzzy, regex, Strong's.
 *
 * Key features:
 * - Auto-indexing for proximity searches
 * - Result highlighting with match positions
 * - Deduplication across modules
 * - Auto-fuzzy fallback when < 10 results
 *
 * Note: this service does not record what users search for. Query logging was
 * removed for privacy, and with it the last reason the service held an
 * IBibleSearchRepository -- saved searches are the SearchController's business,
 * not this one's.
 */
/** {@link SearchOptions} plus what only this service reads. */
export interface BibleSearchOptions extends SearchOptions {
  /**
   * Run `/pattern/` queries as regular-expression searches. On by default (the
   * desktop app offers it). The web server passes `false`, and such a query
   * then throws a `SearchQueryRejectedError` (W-001: a pattern like
   * `/^(\w+\s?)*$/` is tested against every verse synchronously and can hang
   * the process).
   */
  allowRegex?: boolean;
}

const matchRanges = (matches: Match[]): TextRange[] => matches.map(m => ({ start: m.startPos, end: m.endPos }));

/** How many glosses a Strong's result highlights, and how often the build loop yields. */
const STRONGS_MAX_HIGHLIGHT_GLOSSES = 12;
const STRONGS_YIELD_EVERY = 25;

export class BibleSearchService implements ISearchService {
  private parser: SearchQueryParser;
  private wordFamilyService: WordFamilyService | null = null;

  // -- Keyword-index registry wiring (task 0026, revision 2, subtask M3) ---
  //
  // See `indexTargetFor()` / `registerModuleWithProvider()` below for the
  // full explanation of the IndexTarget <-> moduleAbbr <-> repo bridge this
  // service builds. Short version: `searchMultiWord`, `searchPhrase`,
  // `searchVerseProximity` and `searchBoolean` now go through
  // `keywordIndexRegistry.search()` instead of calling each module's
  // repository directly in a loop; `fts5Provider` is the (currently only)
  // provider registered with it, wrapping today's `bible_verse_fts` tables
  // unchanged. `searchProximity` (the book-level `~Nw` word-proximity path,
  // over the SEPARATE `book_search_index` derived cache) deliberately does
  // NOT go through the registry in this pass - see that method's comment.
  private readonly keywordIndexRegistry: KeywordIndexRegistry;
  private readonly fts5Provider: InModuleFts5Provider;
  /**
   * `IndexTarget` key (`indexTargetKey()`) -> moduleAbbr. The reverse of
   * what `fts5Provider` tracks (target -> repo): a `KeywordHit` carries only
   * a `target`, not an abbreviation, but `SearchResult.module` and the repo
   * lookups the search methods still need (to fetch full verse data) both
   * speak `moduleAbbr`. Kept here, not on the provider, so the provider
   * stays generic - it has no reason to know "moduleAbbr" is a concept.
   */
  private readonly targetKeyToAbbr = new Map<string, string>();
  /**
   * One {@link Fts5Highlighter} per module abbreviation, created lazily and
   * reused for the life of this service (F7, task 0027 revision 2). See
   * `highlighterFor()`.
   */
  private readonly highlighters = new Map<string, Fts5Highlighter>();
  /**
   * Targets skipped by the most recently completed `search()` call (task
   * 0026 subtask M3). `search()`'s public return type is unchanged in this
   * pass - `SearchResult[]`, same as always; surfacing capability to the UI
   * is M9's job - so this is the escape hatch for a caller that wants to
   * know what got skipped rather than it vanishing unremarked. Also logged
   * via `console.warn` as each one is observed; see `reportSkippedTargets()`.
   * Reset at the top of every `search()` call and accumulated across every
   * keyword-index call that one `search()` makes (multi-word/phrase/etc.,
   * the character-variant retry, and the auto-fuzzy supplement).
   */
  private lastSkippedTargets: KeywordSearchResponse['skipped'] = [];
  /** Extra name -> registered module name, for a Bible added again under another name (W-002). */
  private readonly moduleAliases = new Map<string, string>();
  /**
   * Each module's word list, built on first need (a misspelled query or a
   * `~word` search) and kept for the life of the repository object. See
   * `vocabularyFor()`.
   */
  private readonly vocabularies = new WeakMap<IBibleRepository, Vocabulary>();

  constructor(
    private bibleModules: Map<string, IBibleRepository>,
    private bibleBookRepo: IBibleBookRepository
  ) {
    this.parser = new SearchQueryParser();

    // `RuntimeEnvironment` is part of the `IKeywordIndexProvider.supports()`
    // signature (M1), but `InModuleFts5Provider.supports()` does not
    // currently look at it - see that class's doc comment: for this pass,
    // "supported" means "registered with this provider instance", full
    // stop. This value is therefore a valid-but-unused placeholder until a
    // later subtask (M11) threads a real environment down from wherever the
    // app composes its data-access layer.
    //
    // A v0.2 module ships no `bible_verse_fts` at all; its index is the
    // sidecar the composition root configured (`configureModuleKeywordIndex`).
    // Registration order is the routing: the registry asks providers in
    // order, the in-module provider only ever accepts modules registered with
    // it (see `registerModuleWithProvider()`, which registers only those that
    // carry their own table), and everything else falls through to the
    // sidecar. `indexDir` is what `SidecarFts5Provider.supports()` checks.
    const sidecar = moduleKeywordIndex();
    const env: RuntimeEnvironment = {
      runtime: 'node-server',
      sqlite: { fts5: true, writableModules: false },
      codecs: new Set(),
      indexDir: sidecar?.indexDirectory ?? null,
    };
    this.keywordIndexRegistry = new KeywordIndexRegistry(env);
    this.fts5Provider = new InModuleFts5Provider();
    this.keywordIndexRegistry.register(this.fts5Provider);
    if (sidecar) {
      this.keywordIndexRegistry.register(sidecar);
    }

    // Modules passed in through the constructor need registering with the
    // provider exactly like a module added later through addBibleModule()
    // does - route both through the same helper instead of duplicating the
    // registration logic.
    for (const [abbreviation, repository] of this.bibleModules) {
      this.registerModuleWithProvider(abbreviation, repository);
    }
  }

  /**
   * Set the WordFamilyService for Strong's word-root searches.
   * Must be called before using searchStrongs with includeRelatedWords.
   */
  setWordFamilyService(service: WordFamilyService): void {
    this.wordFamilyService = service;
  }

  /**
   * Add a Bible module to the search service
   * Used to dynamically add modules when searching across all Bibles
   */
  addBibleModule(abbreviation: string, repository: IBibleRepository): void {
    if (this.bibleModules.has(abbreviation) || this.moduleAliases.has(abbreviation)) return;
    // W-002: the same Bible under a second name ("kjv" after "KJV") must not
    // become a second module. It used to: every search without `modules`
    // scanned that Bible once per name, and the second registration overwrote
    // `targetKeyToAbbr` for the shared IndexTarget, so hits for the first name
    // no longer mapped back and its searches found nothing until a restart.
    // The new name now just points at the module already registered.
    const existing = this.registeredNameFor(repository);
    if (existing !== undefined) {
      this.moduleAliases.set(abbreviation, existing);
      return;
    }
    this.bibleModules.set(abbreviation, repository);
    this.registerModuleWithProvider(abbreviation, repository);
  }

  /**
   * The name a repository is already registered under: the same instance, or
   * one whose IndexTarget is already mapped (see `targetKeyToAbbr`).
   */
  private registeredNameFor(repository: IBibleRepository): string | undefined {
    for (const [name, repo] of this.bibleModules) {
      if (repo === repository) return name;
    }
    // `indexTargetFor` falls back to the abbreviation for a module with no
    // uuid; only a real uuid identifies the Bible regardless of its name.
    if (!repository.getModuleInfo()?.moduleUuid) return undefined;
    const name = this.targetKeyToAbbr.get(indexTargetKey(this.indexTargetFor('', repository)));
    return name !== undefined && this.bibleModules.has(name) ? name : undefined;
  }

  /** The registered module name for `abbreviation`, following W-002 aliases. */
  private canonicalModuleName(abbreviation: string): string {
    return this.moduleAliases.get(abbreviation) ?? abbreviation;
  }

  /**
   * Get list of currently registered module abbreviations
   */
  getRegisteredModules(): string[] {
    return Array.from(this.bibleModules.keys());
  }

  // ========================================================================
  // Keyword-index registry bridge (task 0026, revision 2, subtask M3)
  // ========================================================================

  /**
   * Derive this module's `IndexTarget`.
   *
   * `IndexTarget` (M1) is keyed by `{ moduleUuid, contentSha256 }`, but
   * there is no real module registry yet (M7/M11) that can resolve one from
   * a `moduleAbbr` or vice versa - so this service derives it itself,
   * straight from the repository's own `module_info` row:
   *
   * - `moduleUuid` comes from `getModuleInfo()?.moduleUuid`, falling back to
   *   the abbreviation - the same fallback `BaseModuleInfo.getIdentity()`
   *   uses - for a module that carries no v2 identity block at all.
   * - `contentSha256` comes from `getModuleInfo()?.contentSha256`, falling
   *   back to `''` when absent. F3 (not yet landed) is what computes this
   *   reliably; until then this is a KNOWN GAP: two modules that both lack a
   *   hash collide on the same `IndexTarget` key (`uuid:''`). It is
   *   harmless today only because this service ALSO keys everything by
   *   `moduleAbbr` via `bibleModules`/`targetKeyToAbbr`, so a collision here
   *   cannot misroute a query to the wrong repository - the abbr, not the
   *   target, is what ultimately selects which repo answers a hit. A real
   *   module registry (M7/M11) will need a better answer once modules can
   *   be looked up BY target alone.
   *
   * Deterministic and side-effect-free, so it is safe to call again at
   * search time (see `targetsForModules()`) rather than caching a second
   * abbr -> target map alongside `targetKeyToAbbr`.
   */
  private indexTargetFor(abbreviation: string, repository: IBibleRepository): IndexTarget {
    const info = repository.getModuleInfo();
    return {
      moduleUuid: info?.moduleUuid ?? abbreviation,
      moduleType: 'bible',
      contentSha256: info?.contentSha256 ?? '',
      languageCode: info?.languageCode,
    };
  }

  /**
   * Register a module's repository with `fts5Provider` and record the
   * `IndexTarget -> moduleAbbr` reverse mapping. Called from the
   * constructor (for the initial module map) and from `addBibleModule()`
   * (for a module added later) - the single place either path touches the
   * provider, so they can never drift apart.
   */
  private registerModuleWithProvider(abbreviation: string, repository: IBibleRepository): void {
    const target = this.indexTargetFor(abbreviation, repository);
    if (shipsInModuleIndex(repository)) {
      this.fts5Provider.register(target, repository);
    }
    this.targetKeyToAbbr.set(indexTargetKey(target), abbreviation);
  }

  /** `IndexTarget[]` for every module in a `moduleAbbr -> repo` map (typically `getModulesToSearch()`'s result). */
  private targetsForModules(modules: Map<string, IBibleRepository>): IndexTarget[] {
    const targets: IndexTarget[] = [];
    for (const [abbreviation, repository] of modules) {
      targets.push(this.indexTargetFor(abbreviation, repository));
    }
    return targets;
  }

  /** The `language_code` of a registered module (undefined when unknown, which counts as English). */
  private languageOf(moduleAbbr: string): string | undefined {
    const repo = this.bibleModules.get(this.canonicalModuleName(moduleAbbr));
    if (!repo) return undefined;
    // Cached per repository instance: a reopened module is a new instance, so it is read again.
    if (this.languageCache.get(repo) === undefined) {
      this.languageCache.set(repo, { value: repo.getModuleInfo()?.languageCode });
    }
    return this.languageCache.get(repo)!.value;
  }
  private readonly languageCache = new WeakMap<object, { value: string | undefined }>();

  /** The registered modules among `options`' selection whose language is English. */
  private englishOnlyOptions<T extends SearchOptions>(options: T): T | null {
    const names = [...this.getModulesToSearch(options).keys()].filter(n => isEnglishLanguage(this.languageOf(n)));
    return names.length === 0 ? null : { ...options, modules: names };
  }

  /** The inverse of `indexTargetFor()`, via `targetKeyToAbbr`. */
  private abbrForTarget(target: IndexTarget): string | undefined {
    return this.targetKeyToAbbr.get(indexTargetKey(target));
  }

  /**
   * Record targets the keyword-index registry could not search (a module
   * with no usable index for it - see `KeywordIndexRegistry`'s and
   * `InModuleFts5Provider`'s degrade-rather-than-fail behaviour). Never
   * throws and never lets `skipped` affect the returned `SearchResult[]`
   * beyond simply not containing that module's hits - the whole point of
   * this subtask is that one bad module no longer kills the rest of the
   * search. See `lastSkippedTargets`'s doc comment for what a caller can do
   * with this.
   */
  private reportSkippedTargets(skipped: KeywordSearchResponse['skipped']): void {
    if (skipped.length === 0) return;

    this.lastSkippedTargets.push(...skipped);
    for (const s of skipped) {
      const abbr = this.abbrForTarget(s.target) ?? s.target.moduleUuid;
      console.warn(
        `[BibleSearchService] module "${abbr}" skipped during keyword search: ${JSON.stringify(s.reason)}`
      );
    }
  }

  /**
   * Targets skipped by the most recently completed `search()` call. See
   * `lastSkippedTargets`'s doc comment.
   */
  getLastSkippedModules(): ReadonlyArray<{ target: IndexTarget; reason: KeywordCapability }> {
    return this.lastSkippedTargets;
  }

  /**
   * Run a `KeywordQuery` across `modules` via the keyword-index registry -
   * ONE registry call, fanning out across every target internally - and
   * reconstruct `SearchResult[]` from the returned hits using the exact
   * same downstream formatting (`verseToSearchResultWithHighlight`) the
   * direct-repo-call loop used before this refactor. Shared by
   * `searchMultiWord`, `searchPhrase` and `searchBoolean` - the three
   * methods whose "how do I find matching verse rows across N modules" step
   * was, and remains, "one MATCH query per module", just executed by the
   * registry/provider now instead of a direct repo call.
   *
   * `highlightTerms` is passed through to `verseToSearchResultWithHighlight`
   * as the FALLBACK terms for snippet extraction if `query` itself carries
   * no matches for `Fts5Highlighter` to find - it does not affect which
   * verses match.
   *
   * F7 (task 0027, revision 2): matches (and the `<strong><u>` markup built
   * from them) now come from `Fts5Highlighter.spans(text, query)` -  the SAME
   * transient-FTS5-table mechanism whichever provider answered this hit -
   * rather than from parsing a provider's own `highlight()` output. A hit's
   * `KeywordHit.snippet` (only ever populated by `InModuleFts5Provider`
   * today; `SidecarFts5Provider`'s is always `undefined`, since its `kw`
   * table is contentless) is therefore no longer read here - see
   * `verseToSearchResultWithHighlight`'s doc comment for the full reasoning.
   */
  /**
   * One registry search per module, merged.
   *
   * `limit` here means "up to this many hits from EACH module" - every
   * provider applies it per target. The registry treats `limit` as a total
   * instead, and stops asking later provider groups once it is reached. With
   * one provider that never mattered; with the in-module provider for v0.1
   * Bibles and the sidecar for v0.2 ones, a common query would fill the limit
   * from the first group and drop every module in the second. Asking per
   * module keeps each module's own limit, whichever provider serves it.
   */
  private async searchEachModule(
    query: KeywordQuery,
    targets: IndexTarget[],
    limit: number
  ): Promise<KeywordSearchResponse> {
    const merged: KeywordSearchResponse = { hits: [], skipped: [], truncated: false };
    for (const target of targets) {
      const response = await this.keywordIndexRegistry.search(query, { targets: [target], limit });
      merged.hits.push(...response.hits);
      merged.skipped.push(...response.skipped);
      merged.truncated = merged.truncated || response.truncated;
    }
    return merged;
  }

  private async searchViaKeywordIndex(
    query: KeywordQuery,
    modules: Map<string, IBibleRepository>,
    options: SearchOptions,
    highlightTerms: string[]
  ): Promise<SearchResult[]> {
    const targets = this.targetsForModules(modules);
    const response = await this.searchEachModule(query, targets, options.maxResults || 200);

    this.reportSkippedTargets(response.skipped);

    const allResults: SearchResult[] = [];

    let handled = 0;
    for (const hit of response.hits) {
      // One thread serves every visitor: hand it back between batches.
      if (++handled % 100 === 0) await new Promise<void>(resolve => setImmediate(resolve));
      const abbr = this.abbrForTarget(hit.target);
      if (!abbr) continue; // defensive: every hit's target came from `targets` above
      const repo = modules.get(abbr);
      if (!repo) continue;

      const verseId = hit.rowId as VerseId;

      // Pre-filter by range before the getVerse()/highlight work below -
      // same optimization `searchMultiWord` always had, now shared by every
      // caller of this helper (harmless for the two that previously relied
      // solely on the central filter in `search()`, since that filter still
      // runs afterward and would remove the same rows).
      if (options.range && !this.isVerseInRange(verseId, options.range)) continue;

      const verse = repo.getVerse(verseId);
      if (!verse) continue;

      allResults.push(
        await this.verseToSearchResultWithHighlight(
          verse,
          abbr,
          repo,
          query,
          highlightTerms,
          'exact'
        )
      );
    }

    return allResults;
  }

  // ========================================================================
  // Main Search Method
  // ========================================================================

  /**
   * Execute a Bible text search across one or more modules.
   *
   * Parses the query to determine search type (multi-word, phrase, proximity,
   * boolean, fuzzy, regex, or Strong's number), routes to the appropriate
   * implementation, then applies deduplication, ranking, and result limiting.
   *
   * Additional behaviors:
   * - Auto-promotes multi-word queries to proximity when options.proximityDistance is set
   * - Retries with Unicode character variants (e.g., "Aenon" -> "Ænon") on zero results
   * - Auto-supplements with fuzzy matches when result count is between 1-9
   * - Tracks the search in history for suggestions
   *
   * @param query - The search query string. Supports quoted phrases, "~N" proximity,
   *                Strong's numbers (e.g., "G25"), regex with "/pattern/", and boolean operators.
   * @param options - Search configuration: modules to search, book range, result limit,
   *                  proximity distance, fuzzy settings, etc.
   * @returns Array of {@link SearchResult} objects sorted by relevance (exact before fuzzy,
   *          then phrase-match boost, then Bible order)
   * @throws Error if the query has invalid syntax
   */
  async search(query: string, options: BibleSearchOptions): Promise<SearchResult[]> {
    // Reset the skipped-targets record for this top-level call; see
    // `lastSkippedTargets`'s doc comment. Accumulated (not overwritten) by
    // `reportSkippedTargets()` across every keyword-index call this one
    // `search()` invocation makes below.
    this.lastSkippedTargets = [];

    // Validate query
    const validationError = this.parser.validate(query, { allowRegex: options.allowRegex });
    if (validationError) {
      throw new Error(validationError);
    }

    // Parse query to determine search type
    const parsed = this.parseQuery(query, options);

    // The query parser can't detect proximity intent from plain text alone;
    // the advanced search dialog sets proximityDistance explicitly, so we
    // promote multi-word -> proximity here to honor that UI setting.
    if (parsed.searchType === 'multi-word' && options.proximityDistance && options.proximityDistance > 0) {
      parsed.searchType = 'proximity';
      parsed.proximity = {
        terms: parsed.terms || [],
        distance: options.proximityDistance,
      };
    }

    // Route to appropriate search method based on type
    let results: SearchResult[] = [];

    switch (parsed.searchType) {
      case 'multi-word':
        results = await this.searchMultiWord(parsed.terms || [], options);
        break;

      case 'phrase':
        results = await this.searchPhrase(parsed.phrase || '', options);
        break;

      case 'proximity':
        results = await this.searchProximity(
          parsed.proximity?.terms || [],
          parsed.proximity?.distance || 10,
          options
        );
        break;

      case 'verse-proximity':
        results = await this.searchVerseProximity(
          parsed.verseProximity?.terms || [],
          parsed.verseProximity?.distance || 5,
          options
        );
        break;

      case 'boolean':
        if (parsed.boolean) {
          results = await this.searchBoolean(parsed.boolean, options);
        }
        break;

      case 'fuzzy':
        results = await this.searchFuzzy(
          parsed.fuzzy?.term || '',
          parsed.fuzzy?.distance || 2,
          options
        );
        break;

      case 'regex':
        results = await this.searchRegex(parsed.regex || '', options);
        break;

      case 'strongs':
        results = await this.searchStrongs(parsed.strongs || '', options);
        break;

      default:
        throw new Error(`Unknown search type: ${parsed.searchType}`);
    }

    // KJV and older translations use Unicode ligatures (Æ, œ, ſ) that users
    // won't type on a modern keyboard. Retry with mapped variants so "Aenon"
    // finds "Ænon" without requiring the user to know the original encoding.
    if (results.length === 0) {
      const variantQuery = this.generateCharacterVariantQuery(query);
      if (variantQuery && variantQuery !== query) {
        // English modules only: the ligature spellings are an old-English
        // artefact, and rewriting 'ae'/'th' in another language would only
        // search for nonsense.
        const englishOptions = this.englishOnlyOptions(options);
        const variantParsed = this.parseQuery(variantQuery, options);
        // Re-run the same search type with variant query
        if (englishOptions) switch (variantParsed.searchType) {
          case 'multi-word':
            results = await this.searchMultiWord(variantParsed.terms || [], englishOptions);
            break;
          case 'phrase':
            results = await this.searchPhrase(variantParsed.phrase || '', englishOptions);
            break;
          default:
            // For other search types, try the variant terms directly
            if (variantParsed.terms) {
              results = await this.searchMultiWord(variantParsed.terms, englishOptions);
            }
            break;
        }
      }
    }

    // Auto-fuzzy, two cases (see docs/features/search.md, "Approximate matches"):
    //  - A few exact hits (1-9): add verses that match most of the query's
    //    meaningful words (addFuzzyMatches). Never verses that share one word.
    //  - None at all: if a word is not in the Bible's vocabulary, search again
    //    with the nearest real word (correctSpelling). A query whose words all
    //    exist but never occur together stays empty - nothing suggests a typo.
    if (options.autoFuzzy !== false && results.length < 10 && results.length > 0) {
      // English modules only (task 0244, C4): the wildcard supplement, the
      // spelling correction and their stop-word gate are tuned for English word forms.
      const englishOptions = this.englishOnlyOptions(options);
      if (englishOptions) {
        const fuzzyResults = await this.addFuzzyMatches(parsed, results, englishOptions);
        results = [...results, ...fuzzyResults];
      }
    } else if (options.autoFuzzy !== false && results.length === 0) {
      const englishOptions = this.englishOnlyOptions(options);
      if (englishOptions) results = await this.correctSpelling(parsed, englishOptions);
    }

    // Scope results to the requested book/chapter range.
    //
    // Applied centrally rather than inside each search-type implementation
    // because only multi-word and Strong's ever did it: a phrase, regex, fuzzy,
    // boolean or proximity search silently ignored the range the user chose, so
    // "Advanced Search -> specific range" appeared to do nothing for most query
    // shapes. Running it here also covers the character-variant retry and the
    // auto-fuzzy supplement above, which produce results after those paths.
    if (options.range) {
      results = results.filter(r => this.isVerseInRange(r.verseId, options.range!));
    }

    // Deduplicate and rank results
    results = this.deduplicateResults(results);
    results = this.rankResults(results, options, query);

    // Apply result limit
    const limit = options.maxResults || 200;
    results = results.slice(0, limit);

    // Note: search history tracking removed for user privacy

    return results;
  }

  /**
   * Whether a verse falls inside a search range.
   *
   * Chapter/verse bounds refine only the first and last book - "Genesis 3 to
   * Exodus 5" means from Gen 3:1 through Exo 5:end, not chapters 3-5 of every
   * book in between. Comparing calculated verse IDs gets that for free, since
   * IDs sort in canonical order; doing it field by field would not.
   *
   * The open-ended defaults (chapter 999 / verse 999) mirror the ceiling the
   * Strong's path has always used: no book has that many chapters or verses, so
   * they act as "to the end of the book".
   */
  private isVerseInRange(verseId: VerseId, range: BibleRange): boolean {
    const { startVerseId, endVerseId } = this.rangeToVerseIdBounds(range);
    return verseId >= startVerseId && verseId <= endVerseId;
  }

  /**
   * Collapse a {@link BibleRange} to inclusive verse-ID bounds.
   *
   * Shared by the in-memory filter above and the Strong's path, which pushes the
   * same bounds down into SQL rather than filtering in JS.
   */
  private rangeToVerseIdBounds(range: BibleRange): { startVerseId: number; endVerseId: number } {
    return {
      startVerseId: VerseIdHelper.calculate(
        range.startBook ?? 1,
        range.startChapter ?? 1,
        range.startVerse ?? 1
      ),
      endVerseId: VerseIdHelper.calculate(
        range.endBook ?? 66,
        range.endChapter ?? 999,
        range.endVerse ?? 999
      ),
    };
  }

  /**
   * Parse a search query string into its structured components without executing a search.
   * Useful for UI display of search type or pre-validation.
   *
   * @param query - The raw search query string
   * @returns Parsed query with detected search type, terms, and type-specific fields
   */
  parseQuery(query: string, options?: Pick<BibleSearchOptions, 'symbolOperators' | 'allowRegex'>): ParsedQuery {
    return this.parser.parse(query, { symbolOperators: options?.symbolOperators, allowRegex: options?.allowRegex });
  }

  // ========================================================================
  // Search Type Implementations
  // ========================================================================

  /**
   * Multi-word search: All terms must match (AND logic)
   * Uses verse-level FTS5 from each Bible module
   */
  private async searchMultiWord(terms: string[], options: SearchOptions): Promise<SearchResult[]> {
    const modules = this.getModulesToSearch(options);

    // "all: true" keeps the explicit AND-join multi-word search has always
    // used, since FTS5 defaults to OR when terms are merely space-separated.
    // Compiled by the provider (task 0026 subtask M3), not here - this
    // service now builds the provider-neutral KeywordQuery (M1) and hands
    // it to the keyword-index registry, which fans it out across every
    // module's repository (subtask M2's compileKeywordQuery() call moved
    // into InModuleFts5Provider, the one place that now executes it).
    const query: KeywordQuery = { kind: 'terms', terms, all: true };

    return this.searchViaKeywordIndex(query, modules, options, terms);
  }

  /**
   * Phrase search: Exact word sequence
   * Uses verse-level FTS5 with quoted phrase
   */
  private async searchPhrase(phrase: string, options: SearchOptions): Promise<SearchResult[]> {
    const modules = this.getModulesToSearch(options);

    // Phrase query - escaped/quoted by the provider (task 0026 subtask M3;
    // was compiled here directly through M2's compileKeywordQuery before
    // this refactor) so a phrase containing a literal `"` still produces
    // valid MATCH syntax.
    const query: KeywordQuery = { kind: 'phrase', phrase };

    return this.searchViaKeywordIndex(query, modules, options, [phrase]);
  }

  /**
   * Verse proximity search: Terms within N verses of each other
   * Uses verse-level FTS5 index and verse distance calculation
   */
  /**
   * KAN-22: Now supports fuzzy matching when options.fuzzyDistance is set
   */
  private async searchVerseProximity(
    terms: string[],
    verseDistance: number,
    options: SearchOptions
  ): Promise<SearchResult[]> {
    const modules = this.getModulesToSearch(options);
    const allResults: SearchResult[] = [];
    const fuzzyDistance = options.fuzzyDistance || 0;
    const targets = this.targetsForModules(modules);

    // KAN-22: Build fuzzy patterns for search if fuzzyDistance is set. Built
    // as provider-neutral KeywordQuery objects (task 0026 subtask M3) rather
    // than pre-compiled MATCH strings - Fts5QueryCompiler's escaping (so a
    // term with an apostrophe or hyphen doesn't break the query) now runs
    // inside the provider, once per query, when it actually executes.
    const termQueries: KeywordQuery[] = fuzzyDistance > 0
      ? terms.map((t): KeywordQuery => ({ kind: 'prefix', stem: t }))
      : terms.map((t): KeywordQuery => ({ kind: 'terms', terms: [t], all: true }));

    // 1. Search each term independently to build per-module verse sets.
    //
    // One registry call PER TERM, fanning out across every target module
    // internally, replaces what used to be a module-outer/term-inner loop
    // calling each repo directly - and, same as `searchMultiWord` etc., a
    // module whose FTS5 table is missing or broken now degrades to
    // `skipped` (see `reportSkippedTargets`) instead of throwing and taking
    // down verse-proximity search for every OTHER module too (the direct
    // `repo.searchVerses()` call this replaced had no try/catch at all).
    //
    // Every module gets an entry for every term, even one with zero hits,
    // matching the invariant the untouched code below (steps 2-4) depends
    // on: `termVerseMap.get(terms[i])!` is a non-null assertion, so a term
    // with no matches must still map to an EMPTY Set, never a missing key.
    const perModuleTermVerseMap = new Map<string, Map<string, Set<VerseId>>>();
    for (const moduleAbbr of modules.keys()) {
      const termVerseMap = new Map<string, Set<VerseId>>();
      for (const term of terms) {
        termVerseMap.set(term, new Set<VerseId>());
      }
      perModuleTermVerseMap.set(moduleAbbr, termVerseMap);
    }

    for (let i = 0; i < terms.length; i++) {
      const response = await this.searchEachModule(termQueries[i], targets, 10000);
      this.reportSkippedTargets(response.skipped);

      for (const hit of response.hits) {
        const abbr = this.abbrForTarget(hit.target);
        if (!abbr) continue; // defensive: every hit's target came from `targets` above
        perModuleTermVerseMap.get(abbr)?.get(terms[i])?.add(hit.rowId as VerseId);
      }
    }

    for (const [moduleAbbr, repo] of modules) {
      const termVerseMap = perModuleTermVerseMap.get(moduleAbbr)!;

      // 2. Check if all terms were found
      //
      // Pre-existing dead code, unchanged: this `continue` only skips to the
      // next term-verseSet PAIR within this inner for-loop, not the module -
      // it never actually did what its own comment says. Not this
      // subtask's to fix (pure refactor; see the M-guardrail), but flagged
      // here since a future subtask touching this method should know.
      for (const [_term, verseSet] of termVerseMap) {
        if (verseSet.size === 0) {
          // At least one term not found, skip this module
          continue;
        }
      }

      // 3. Find matching constellations (verses where all terms appear within verseDistance)
      const matchingVerses = this.findVerseProximityMatches(
        terms.map(term => termVerseMap.get(term)!),
        verseDistance
      );
      // One thread serves every visitor: hand it back between modules.
      await new Promise<void>(resolve => setImmediate(resolve));

      // 4. Group consecutive verses and format results
      if (matchingVerses.size > 0) {
        const sortedVerses = Array.from(matchingVerses).sort((a, b) => a - b);
        const groups = this.groupConsecutiveVerses(sortedVerses);

        for (const group of groups) {
          if (group.length === 1) {
            // Single verse result
            const verse = repo.getVerse(group[0]);
            if (verse) {
              // KAN-22: Find actual matched words for highlighting (supports fuzzy)
              const verseText = verse.textPlain || verse.text;
              const highlightTerms = fuzzyDistance > 0
                ? this.findFuzzyMatchedWords(verseText, terms, fuzzyDistance)
                : terms;
              const finalHighlightTerms = highlightTerms.length > 0 ? highlightTerms : terms;
              const matchType: MatchType = fuzzyDistance > 0 ? 'fuzzy' : 'exact';

              allResults.push(await this.verseToSearchResult(verse, moduleAbbr, finalHighlightTerms, matchType));
            }
          } else {
            // Multi-verse result - show full range
            const verses = group.map(vid => repo.getVerse(vid)).filter(v => v !== undefined) as BibleVerse[];
            if (verses.length === 0) continue;

            const firstVerse = verses[0];
            const lastVerse = verses[verses.length - 1];
            const combinedText = verses.map(v => v.textPlain || v.text).join(' ');

            // KAN-22: Find actual matched words for highlighting (supports fuzzy)
            const highlightTerms = fuzzyDistance > 0
              ? this.findFuzzyMatchedWords(combinedText, terms, fuzzyDistance)
              : terms;
            const finalHighlightTerms = highlightTerms.length > 0 ? highlightTerms : terms;

            // Create snippet with context
            const snippet = this.createSnippet(combinedText, finalHighlightTerms, 200, this.languageOf(moduleAbbr));

            allResults.push({
              verseId: firstVerse.verseId,
              verseIds: group,
              module: moduleAbbr,
              reference: this.formatVerseRange(firstVerse.verseId, lastVerse.verseId),
              text: await this.highlightMatches(combinedText, finalHighlightTerms, this.languageOf(moduleAbbr)),
              snippet: await this.highlightMatches(snippet, finalHighlightTerms, this.languageOf(moduleAbbr)),
              matches: this.extractMatches(combinedText, finalHighlightTerms, this.languageOf(moduleAbbr)),
              score: 1.0,
              type: fuzzyDistance > 0 ? 'fuzzy' : 'exact',
            });
          }
        }
      }
    }

    return allResults;
  }

  /**
   * Proximity search: Terms within N words of each other
   * Uses book-level FTS5 index at module level, auto-indexes if needed
   * KAN-22: Now supports fuzzy matching when options.fuzzyDistance is set
   */
  private async searchProximity(
    terms: string[],
    distance: number,
    options: SearchOptions
  ): Promise<SearchResult[]> {
    const modules = this.getModulesToSearch(options);
    const allResults: SearchResult[] = [];
    const fuzzyDistance = options.fuzzyDistance || 0;

    for (const [moduleAbbr, repo] of modules) {
      // Ensure search tables exist in this module
      repo.ensureSearchTablesExist();

      // Get all books to search
      const books = await this.getBooksInScope(options);

      for (const bookNumber of books) {
        // Ensure book is indexed
        const isIndexed = repo.isBookIndexed(bookNumber);

        if (!isIndexed) {
          // Auto-index the book (now done at module level).
          //
          // R-12: the index lives inside the module database, and a module is
          // an immutable artifact - so on a read-only module this cannot be
          // built. Skip proximity search for that module rather than failing the
          // whole query; the user still gets results from every other search
          // mode and every writable module.
          //
          // `ensureSearchTablesExist()` is necessary but NOT sufficient: it
          // returns true whenever the tables are already present, and a shipped
          // module can carry empty index tables while still being read-only. The
          // guard therefore passes and the writes inside `buildBookIndex` throw.
          // That is not hypothetical - it is the normal state of a bundled module
          // on macOS (inside a `.app`) or Linux (inside a mounted AppImage),
          // where the whole resources directory is read-only.
          if (!repo.ensureSearchTablesExist()) continue;
          try {
            repo.buildBookIndex(bookNumber);
          } catch (e) {
            // Degrade exactly as the missing-tables branch above does. Anything
            // that is not a read-only refusal is a real fault and still throws.
            if (isReadOnlyDatabaseError(e)) continue;
            throw e;
          }
        }

        // Build FTS5 NEAR query (with fuzzy prefix patterns if enabled),
        // through the single compiler (task 0026 subtask M2) so a hyphenated
        // or apostrophe'd term no longer breaks NEAR() syntax. KeywordQuery's
        // 'near' kind escapes plain terms; the fuzzy/prefix-wildcard variant
        // isn't part of that shape, so each term is compiled as its own
        // 'prefix' query and NEAR(...) is assembled from the results.
        const moduleLanguage = repo.getModuleInfo()?.languageCode;
        const fts5Query = fuzzyDistance > 0
          ? `NEAR(${terms.map(t => compileKeywordQuery({ kind: 'prefix', stem: t }, moduleLanguage)).join(' ')}, ${distance})`
          : compileKeywordQuery({ kind: 'near', terms, distance }, moduleLanguage);

        // Perform proximity search (now at module level)
        const matches = repo.searchBookFTS5(bookNumber, fts5Query);

        // If we got matches, find the specific verses.
        //
        // R-M2: `searchBookFTS5` only ever runs offsets() for a non-NEAR
        // query, and this method only ever sends it NEAR(...) (see
        // `fts5Query` above) - so `matches[*].offsets` is always '' and the
        // offsets()-based branch that used to live here was unreachable dead
        // code. Removed along with its counterpart in
        // `BibleRepository.searchBookFTS5`; see that method's comment.
        if (matches.length > 0) {
          // Use searchProximityInBook to find matching verses
          // Pass original terms (without wildcards) for the proximity check
          const matchingVerseIds = repo.searchProximityInBook(bookNumber, terms, distance);

          if (matchingVerseIds.length === 0) continue;

          // Get all verses involved in the match
          const verses = matchingVerseIds.map(id => repo.getVerse(id)).filter(v => v !== undefined) as BibleVerse[];

          if (verses.length === 0) continue;

          if (verses.length === 1) {
            // Single verse result
            const verse = verses[0];
            const verseText = verse.textPlain || verse.text;

            // KAN-22: Find actual matched words for highlighting (supports fuzzy)
            const highlightTerms = fuzzyDistance > 0
              ? this.findFuzzyMatchedWords(verseText, terms, fuzzyDistance)
              : terms;
            // Fall back to original terms if no fuzzy matches found
            const finalHighlightTerms = highlightTerms.length > 0 ? highlightTerms : terms;

            allResults.push({
              verseId: verse.verseId,
              module: moduleAbbr,
              reference: this.formatReference(verse.verseId),
              text: await this.highlightMatches(verseText, finalHighlightTerms, this.languageOf(moduleAbbr)),
              matches: this.extractMatches(verseText, finalHighlightTerms, this.languageOf(moduleAbbr)),
              score: 1.0,
              type: fuzzyDistance > 0 ? 'fuzzy' : 'exact',
            });
          } else {
            // Multi-verse result - show full range from first to last verse
            // Sort verses to ensure proper order
            const sortedVerses = verses.sort((a, b) => a.verseId - b.verseId);
            const firstVerse = sortedVerses[0];
            const lastVerse = sortedVerses[sortedVerses.length - 1];
            const combinedText = sortedVerses.map(v => v.textPlain || v.text).join(' ');

            // KAN-22: Find actual matched words for highlighting (supports fuzzy)
            const highlightTerms = fuzzyDistance > 0
              ? this.findFuzzyMatchedWords(combinedText, terms, fuzzyDistance)
              : terms;
            // Fall back to original terms if no fuzzy matches found
            const finalHighlightTerms = highlightTerms.length > 0 ? highlightTerms : terms;

            // Create snippet showing matched terms with context and ellipses
            const snippet = this.createSnippet(combinedText, finalHighlightTerms, 200, this.languageOf(moduleAbbr));

            allResults.push({
              verseId: firstVerse.verseId,
              verseIds: matchingVerseIds,
              module: moduleAbbr,
              reference: this.formatVerseRange(firstVerse.verseId, lastVerse.verseId),
              text: await this.highlightMatches(combinedText, finalHighlightTerms, this.languageOf(moduleAbbr)),
              snippet: await this.highlightMatches(snippet, finalHighlightTerms, this.languageOf(moduleAbbr)),
              matches: this.extractMatches(combinedText, finalHighlightTerms, this.languageOf(moduleAbbr)),
              score: 1.0,
              type: fuzzyDistance > 0 ? 'fuzzy' : 'exact',
            });
          }
        }
      }
    }

    return allResults;
  }

  /**
   * Boolean search: AND, OR, NOT operators
   * Simplified implementation - full boolean would use expression tree evaluation
   */
  private async searchBoolean(
    expression: BooleanExpression,
    options: SearchOptions
  ): Promise<SearchResult[]> {
    const query: KeywordQuery = { kind: 'boolean', expr: expression };

    // Only an unsatisfiable expression compiles to '' - today that means a
    // bare negation such as `(NOT evil)`. FTS5's NOT is binary: it excludes
    // from a left-hand match set, and there is no "every verse" operand to
    // subtract from, so the alternative would be a full-corpus scan on a query
    // that asks for almost the whole Bible. Returning nothing is the honest
    // answer; returning the *matches* for `evil` here would be the exact
    // opposite of what was asked.
    //
    // This is the one remaining direct call to compileKeywordQuery() in this
    // service (task 0026 subtask M3 moved every other call into
    // InModuleFts5Provider, the one place that now executes a compiled
    // query against SQLite) - it is a pure business-logic short-circuit, not
    // a duplicate execution: it never touches the registry/provider or SQL
    // at all, and the provider still does its own internal compile of the
    // same `query` object below when (and only when) it actually runs it.
    if (compileKeywordQuery(query) === '') return [];

    const modules = this.getModulesToSearch(options);
    const terms = this.collectPositiveTerms(expression);

    return this.searchViaKeywordIndex(query, modules, options, terms);
  }

  /**
   * The terms a matching verse actually contains, for highlighting.
   *
   * Everything under a NOT is excluded: those words are guaranteed absent from
   * every result, so highlighting them would be highlighting nothing.
   */
  private collectPositiveTerms(expression: BooleanExpression | string): string[] {
    if (typeof expression === 'string') {
      return this.parser.parse(expression).terms || [];
    }

    const { operator, left, right } = expression;

    if (operator === 'NOT') {
      // Binary `a NOT b` keeps the left side; unary NOT contributes nothing.
      return right === undefined ? [] : this.collectPositiveTerms(left);
    }

    const terms = this.collectPositiveTerms(left);
    if (right !== undefined && !this.isBareNegation(right)) {
      terms.push(...this.collectPositiveTerms(right));
    }

    return [...new Set(terms)];
  }

  /**
   * Is this operand a negation with nothing of its own to exclude from?
   *
   * Used only by `collectPositiveTerms` above (a bare-negation right operand
   * contributes no positive terms to highlight). The FTS5-syntax version of
   * this same check now lives with the rest of the boolean-to-MATCH compiler
   * in `Fts5QueryCompiler`; this copy is about highlighting, not syntax.
   */
  private isBareNegation(operand: BooleanExpression | string): boolean {
    return (
      typeof operand !== 'string' &&
      operand.operator === 'NOT' &&
      operand.right === undefined
    );
  }

  /**
   * Fuzzy search: Find similar words (Levenshtein distance)
   * Uses FTS5 with wildcard patterns
   * Applies intelligent distance based on word length
   */
  private async searchFuzzy(
    term: string,
    distance: number,
    options: SearchOptions
  ): Promise<SearchResult[]> {
    // `~word`: the word and its forms (a prefix search, as it always was),
    // plus the real words spelled nearest to it. The distance is capped by
    // length (maxEditsForLength: two edits from "God" is almost every
    // three-letter word), and only the nearest spellings are kept - "sheperd"
    // means "shepherd" (one edit), not "shewed" (two).
    const prefixRows = await this.searchMultiWord([this.buildFuzzyPattern(term, distance)], options);
    const maxEdits = Math.min(distance, maxEditsForLength(term.length));
    const near = new Set<string>();
    for (const [, repo] of this.getModulesToSearch(options)) {
      const candidates = nearWords(term, this.vocabularyFor(repo), maxEdits);
      const nearest = candidates.filter(c => c.distance === candidates[0].distance);
      for (const { word } of nearest.slice(0, BibleSearchService.FUZZY_MAX_NEAR_WORDS)) near.add(word);
    }
    if (near.size === 0) return prefixRows;

    const words = [...near];
    const nearRows = await this.searchViaKeywordIndex(
      { kind: 'terms', terms: words, all: false },
      this.getModulesToSearch(options),
      options,
      words
    );
    const seen = new Set(prefixRows.map(r => `${r.module}|${r.verseId}`));
    for (const row of nearRows) {
      if (seen.has(`${row.module}|${row.verseId}`)) continue;
      row.type = 'fuzzy';
      prefixRows.push(row);
    }
    return prefixRows;
  }

  /**
   * Regex search: Pattern-based matching.
   * FTS5 doesn't support arbitrary regex, so we must load all verses and filter
   * in JavaScript. This is O(n) over the entire Bible - intentionally slow but
   * necessary for advanced patterns like look-aheads or character classes.
   */
  private async searchRegex(pattern: string, options: SearchOptions): Promise<SearchResult[]> {
    const modules = this.getModulesToSearch(options);
    const allResults: SearchResult[] = [];
    const regex = new RegExp(pattern, options.caseSensitive ? '' : 'i');

    for (const [moduleAbbr, repo] of modules) {
      // Get all verses in scope (expensive!)
      const books = await this.getBooksInScope(options);

      for (const bookNumber of books) {
        const verses = repo.getBook(bookNumber);

        for (const verse of verses) {
          const text = verse.textPlain || verse.text;
          if (regex.test(text)) {
            allResults.push(await this.verseToSearchResult(verse, moduleAbbr, [pattern], 'exact'));
          }
        }
      }
    }

    return allResults;
  }

  /**
   * The renderings to highlight for a Strong's number. A common number (G3588)
   * has thousands of distinct glosses and building three regexes per gloss per
   * verse cost ~24 ms a result (B-164), so keep the most frequent distinct ones
   * (the repository returns them most common first), minus stop words.
   */
  private pickHighlightGlosses(glosses: string[]): string[] {
    const seen = new Set<string>();
    const picked: string[] = [];
    for (const gloss of glosses) {
      const key = gloss.trim().toLowerCase();
      if (!key || seen.has(key) || ENGLISH_STOP_WORDS.has(key)) continue;
      seen.add(key);
      picked.push(gloss.trim());
      if (picked.length >= STRONGS_MAX_HIGHLIGHT_GLOSSES) break;
    }
    return picked;
  }

  /**
   * Strong's number search: Find all verses with specific Greek/Hebrew word.
   * Searches the interlinear_word table for matching Strong's numbers.
   * Optionally includes word family members (related roots/derivations).
   */
  private async searchStrongs(strongsNumber: string, options: SearchOptions): Promise<SearchResult[]> {
    const parsed = StrongsNumberHelper.parse(strongsNumber);
    if (!parsed) {
      console.warn(`[BibleSearchService] Invalid Strong's number: ${strongsNumber}`);
      return [];
    }

    // Build list of Strong's numbers to search
    const numbersToSearch: string[] = [StrongsNumberHelper.toDisplayFormat(strongsNumber)!];

    // If includeRelatedWords, add word family members
    if (options.includeRelatedWords && this.wordFamilyService) {
      const related = this.wordFamilyService.getRelatedNumbers(strongsNumber);
      numbersToSearch.push(...related);
    }

    // Build verse ID range for scope filtering - pushed down into SQL below
    // rather than filtered in memory, since the interlinear table is large.
    const range = options.range ? this.rangeToVerseIdBounds(options.range) : undefined;

    const modules = this.getModulesToSearch(options);
    const allResults: SearchResult[] = [];
    const primaryDisplay = StrongsNumberHelper.toDisplayFormat(strongsNumber)!;

    for (const [moduleAbbr, repo] of modules) {
      // Search for each Strong's number
      for (const num of numbersToSearch) {
        const variants = StrongsNumberHelper.toInterlinearVariants(num);
        if (variants.length === 0) continue;

        const verseIds = repo.searchByStrongsNumber(variants, range);
        if (verseIds.length === 0) continue;

        // Get glosses for highlighting
        const glosses = this.pickHighlightGlosses(repo.getGlossesForStrongs(variants));

        // Demote word-family relatives so the exact Strong's number
        // the user searched for sorts above derivations and cognates.
        const isPrimary = num === primaryDisplay;
        const score = isPrimary ? 1.0 : 0.8;

        // Fetch verse text and build results
        const limit = options.maxResults || 200;
        const idsToProcess = verseIds.slice(0, limit);

        let built = 0;
        for (const verseId of idsToProcess) {
          // The server is one thread: let other requests run between batches.
          if (++built % STRONGS_YIELD_EVERY === 0) await new Promise<void>(resolve => setImmediate(resolve));
          const verse = repo.getVerse(verseId);
          if (!verse) continue;

          const text = verse.textPlain || verse.text;
          const matches: Match[] = glosses.length > 0
            ? this.extractMatches(text, glosses, this.languageOf(moduleAbbr))
            : [];
          // B-167: where the verse's HTML marks the divine name, keep it in the result.
          const { divine, christ } = markedRangesOfVerse(verse, text);
          const hasDivine = (!!divine && divine.length > 0) || (!!christ && christ.length > 0);
          const highlightedText = hasDivine
            ? markUp(text, 0, text.length, matchRanges(matches), divine ?? [], christ ?? [])
            : glosses.length > 0
              ? await this.highlightMatches(text, glosses, this.languageOf(moduleAbbr))
              : text;

          let snippet: string | undefined;
          if (text.length > 100 && matches.length > 0) {
            const rawSnippet = this.createSnippet(text, glosses, 120, this.languageOf(moduleAbbr));
            snippet = (hasDivine ? this.markUpSnippet(text, rawSnippet, matches, divine ?? [], christ ?? [], this.languageOf(moduleAbbr)) : null)
              ?? await this.highlightMatches(rawSnippet, glosses, this.languageOf(moduleAbbr));
          }

          allResults.push({
            verseId,
            module: moduleAbbr,
            reference: this.formatReference(verseId),
            text: highlightedText || text,
            snippet,
            matches,
            score,
            type: 'exact',
          });
        }
      }
    }

    return allResults;
  }

  /**
   * Get the word family for a Strong's number (for UI display).
   * Returns null if WordFamilyService is not configured.
   */
  getWordFamily(strongsNumber: string): { primary: WordFamilyMember; members: WordFamilyMember[] } | null {
    if (!this.wordFamilyService) return null;
    return this.wordFamilyService.getWordFamily(strongsNumber);
  }

  /**
   * Get cached Strong's entry info (word, transliteration, gloss).
   * Returns null if WordFamilyService is not configured.
   */
  getStrongsEntryInfo(strongsNumber: string): { word?: string; transliteration?: string; gloss: string } | null {
    if (!this.wordFamilyService) return null;
    return this.wordFamilyService.getEntryInfo(strongsNumber);
  }

  // ========================================================================
  // Helper Methods
  // ========================================================================

  /**
   * Convert BibleVerse to SearchResult with highlighting
   * Creates a snippet that prioritizes showing the matched text
   */
  private async verseToSearchResult(
    verse: BibleVerse,
    moduleAbbr: string,
    searchTerms: string[],
    matchType: MatchType
  ): Promise<SearchResult> {
    const text = verse.textPlain || verse.text;
    const highlightedText = await this.highlightMatches(text, searchTerms, this.languageOf(moduleAbbr));
    const matches = this.extractMatches(text, searchTerms, this.languageOf(moduleAbbr));

    // Create a snippet that prioritizes the matched text (for live search display)
    // Only needed for longer verses where matches might not be visible at the start
    let snippet: string | undefined;
    if (text.length > 100 && matches.length > 0) {
      // Use the actual matched terms (not search terms) to ensure fuzzy/stem matches are highlighted
      const matchedTerms = matches.map(m => m.term);
      const rawSnippet = this.createSnippet(text, matchedTerms.length > 0 ? matchedTerms : searchTerms, 120, this.languageOf(moduleAbbr));
      snippet = await this.highlightMatches(rawSnippet, matchedTerms.length > 0 ? matchedTerms : searchTerms, this.languageOf(moduleAbbr));
    }

    return {
      verseId: verse.verseId,
      module: moduleAbbr,
      reference: this.formatReference(verse.verseId),
      // Last line of defence for the same failure the repository guards: a
      // result carrying a reference but no text renders as an empty row, which
      // reads as "this translation has nothing here" rather than as the
      // highlighting problem it is.
      text: highlightedText || text,
      snippet,
      matches,
      score: 1.0,
      type: matchType,
    };
  }

  /**
   * Convert BibleVerse to SearchResult, highlighting through {@link Fts5Highlighter}
   * (task 0027, revision 2, subtask F7) - which correctly highlights stemmed
   * variants (e.g., searching "walk" highlights "walking", "walked") because
   * it runs the SAME compiled `query` through the SAME tokenizer FTS5 itself
   * used to find the hit, rather than a hand-rolled regex. Also creates a
   * snippet that prioritizes showing the matched text.
   *
   * ## One highlighter, used regardless of which provider answered (F7's
   * design intent, design doc §4.5)
   *
   * `InModuleFts5Provider` still runs its own `highlight()` against
   * `bible_verse_fts` internally (unchanged by this subtask - see that
   * class), so a hit it produces arrives with `KeywordHit.snippet` already
   * carrying `<strong><u>`-marked text. This method does NOT consume that:
   * un-highlighting it back to plain text just to feed it through
   * `Fts5Highlighter` would be wasted work for no behavioural difference (the
   * two mechanisms use the identical tokenizer and the identical compiled
   * query, so they agree on every match), and computing matches straight
   * from `verse.textPlain`/`verse.text` - which this method already reads,
   * for the snippet - is both simpler and the one path a future
   * `SidecarFts5Provider`-sourced hit (whose `snippet` is always `undefined`,
   * since its index is contentless) can share unchanged. That sharing is the
   * whole point of F7: one highlighting mechanism, not one per provider.
   *
   * KAN-22: For fuzzy/stem matches, we use the actual matched words (not the
   * original search terms) to ensure the snippet shows the matched variants.
   */
  private async verseToSearchResultWithHighlight(
    verse: BibleVerse,
    moduleAbbr: string,
    repo: IBibleRepository,
    query: KeywordQuery,
    searchTerms: string[],
    matchType: MatchType
  ): Promise<SearchResult> {
    const text = verse.textPlain || verse.text;

    // F7: offset spans from the transient-FTS5-table highlighter, keyed by
    // module so every hit from the same module reuses one highlighter (and
    // therefore one `temp.hl` table) instead of paying `CREATE VIRTUAL
    // TABLE` again per verse - see `highlighterFor()`.
    const matches = this.highlighterFor(moduleAbbr, repo).spans(text, query);
    // B-167: where the verse's HTML marks the divine name, keep it in the result.
    const { divine, christ } = markedRangesOfVerse(verse, text);
    const hasDivine = (!!divine && divine.length > 0) || (!!christ && christ.length > 0);
    const highlightedText = hasDivine
      ? markUp(text, 0, text.length, matchRanges(matches), divine ?? [], christ ?? [])
      : this.applyHighlightMarkup(text, matches);

    // Create a snippet that prioritizes the matched text (for live search display)
    // Only needed for longer verses where matches might not be visible at the start
    let snippet: string | undefined;
    if (text.length > 100 && matches.length > 0) {
      // KAN-22: Use the actual matched terms (from Fts5Highlighter) to
      // ensure fuzzy/stem matches are properly highlighted in the snippet
      const matchedTerms = matches.map(m => m.term);
      const termsForSnippet = matchedTerms.length > 0 ? matchedTerms : searchTerms;
      const rawSnippet = this.createSnippet(text, termsForSnippet, 120, this.languageOf(moduleAbbr));
      snippet = (hasDivine ? this.markUpSnippet(text, rawSnippet, matches, divine ?? [], christ ?? [], this.languageOf(moduleAbbr)) : null)
        ?? await this.highlightMatches(rawSnippet, termsForSnippet, this.languageOf(moduleAbbr));
    }

    return {
      verseId: verse.verseId,
      module: moduleAbbr,
      reference: this.formatReference(verse.verseId),
      // Last line of defence for the same failure the repository guards: a
      // result carrying a reference but no text renders as an empty row, which
      // reads as "this translation has nothing here" rather than as the
      // highlighting problem it is.
      text: highlightedText || text,
      snippet,
      matches,
      score: 1.0,
      type: matchType,
    };
  }

  /**
   * The snippet's pieces (separated by "...") located in the full text, laid
   * over with match and divine-name markup. Null when a piece cannot be found,
   * so the caller falls back to the plain highlighter.
   */
  private markUpSnippet(text: string, rawSnippet: string, matches: Match[], divine: TextRange[], christ: TextRange[] = [], language?: string): string | null {
    const lead = rawSnippet.startsWith('...') && !text.startsWith('...');
    const trail = rawSnippet.endsWith('...') && !text.endsWith('...') && rawSnippet.length > 3;
    const core = rawSnippet.slice(lead ? 3 : 0, trail ? -3 : undefined);
    const parts: string[] = [];
    let cursor = 0;
    for (const piece of core.split('...')) {
      const at = piece ? text.indexOf(piece, cursor) : -1;
      if (at < 0) return null;
      parts.push(markUp(text, at, at + piece.length, matchRanges(isEnglishLanguage(language) ? matches.filter(m => !ENGLISH_STOP_WORDS.has(m.term.toLowerCase())) : matches), divine, christ));
      cursor = at + piece.length;
    }
    return (lead ? '...' : '') + parts.join('...') + (trail ? '...' : '');
  }

  /**
   * This module's {@link Fts5Highlighter}, created on first use and reused
   * for the life of this service (F7). One per module rather than one
   * shared instance: a highlighter's `temp.hl` table lives on the `ISql`
   * connection it was built on (`repo.getSql()`), and different modules are
   * different connections.
   */
  private highlighterFor(moduleAbbr: string, repo: IBibleRepository): Fts5Highlighter {
    let highlighter = this.highlighters.get(moduleAbbr);
    if (!highlighter) {
      // A v0.1 module's own `bible_verse_fts` is always Porter and is queried without a
      // language, so its highlighter must behave the same way (no language = English).
      highlighter = new Fts5Highlighter(
        repo.getSql(),
        undefined,
        shipsInModuleIndex(repo) ? undefined : repo.getModuleInfo()?.languageCode
      );
      this.highlighters.set(moduleAbbr, highlighter);
    }
    return highlighter;
  }

  /**
   * Wrap each of `matches` in `<strong><u>...</u></strong>`, the markup
   * convention every consumer of `SearchResult.text` already expects (see
   * `BibleSearchService.test.ts`'s "Result Highlighting"/"FTS5 Stemmed
   * Highlighting" suites). `matches` must be in ascending, non-overlapping
   * order - exactly what `Fts5Highlighter.spans()` returns, since
   * `highlight()` never nests or overlaps its own markers.
   *
   * An empty `matches` returns `text` unchanged, which is also the "no
   * matches" case `text: highlightedText || text` below guards - kept
   * anyway as the same last line of defence the repository-level highlight
   * path always had.
   */
  private applyHighlightMarkup(text: string, matches: Match[]): string {
    if (matches.length === 0) return text;

    let result = '';
    let cursor = 0;
    for (const match of matches) {
      result += text.slice(cursor, match.startPos);
      result += `<strong><u>${text.slice(match.startPos, match.endPos)}</u></strong>`;
      cursor = match.endPos;
    }
    result += text.slice(cursor);

    return result;
  }

  /**
   * Highlight matched terms in text
   * Wraps matches in <strong><u>...</u></strong> tags
   */
  private async highlightMatches(text: string, terms: string[], language?: string): Promise<string> {
    let highlighted = text;

    if (!isEnglishLanguage(language)) {
      // Folding-aware: marks the text as written ("Señor" for `senor`, "ё" for `е`).
      const ranges = this.foldedTermRanges(text, terms, language)
        .sort((a, b) => a.startPos - b.startPos || b.endPos - a.endPos);
      let out = '';
      let cursor = 0;
      for (const r of ranges) {
        if (r.startPos < cursor) continue;
        out += `${text.slice(cursor, r.startPos)}<strong><u>${text.slice(r.startPos, r.endPos)}</u></strong>`;
        cursor = r.endPos;
      }
      return out + text.slice(cursor);
    }

    for (const term of terms) {
      // Skip common stop words - they match nearly every verse and add noise
      if (isEnglishLanguage(language) && ENGLISH_STOP_WORDS.has(term.toLowerCase())) continue;
      const regex = new RegExp(`(${this.escapeRegex(term)})`, 'gi');
      highlighted = highlighted.replace(regex, '<strong><u>$1</u></strong>');
    }

    return highlighted;
  }

  /**
   * Where each term occurs in `text` when diacritics (and Russian ё) are ignored,
   * as the module's index ignores them. The fold keeps one character per
   * character, so offsets are valid in the original text.
   */
  private foldedTermRanges(text: string, terms: string[], language?: string): Match[] {
    const fold = (s: string): string =>
      Array.from(s).map(ch => {
        const f = foldWord(ch, language);
        return f.length === ch.length ? f : ch;
      }).join('');
    const folded = fold(text);
    const out: Match[] = [];
    for (const term of terms) {
      const t = fold(term);
      if (!t) continue;
      if (usesQueryStemming(language) && isPlainWord(term)) {
        // Matched as the index matches it: the light stem as a prefix of a word
        // ("corazones" finds "corazón"), else the whole word; marked to the word's end.
        const { key, prefix } = plainWordMatch(term, language);
        const wordRe = new RegExp(`(?<![\\p{L}\\p{N}_])${this.escapeRegex(key)}${prefix ? '[\\p{L}\\p{N}_]*' : '(?![\\p{L}\\p{N}_])'}`, 'gu');
        let w;
        while ((w = wordRe.exec(folded)) !== null) {
          out.push({ term, startPos: w.index, endPos: w.index + w[0].length });
          if (w[0].length === 0) wordRe.lastIndex++;
        }
        continue;
      }
      const regex = new RegExp(this.escapeRegex(t), 'g');
      let m;
      while ((m = regex.exec(folded)) !== null) {
        out.push({ term, startPos: m.index, endPos: m.index + t.length });
      }
    }
    return out;
  }

  /**
   * Extract match positions from text
   */
  private extractMatches(text: string, terms: string[], language?: string): Match[] {
    if (!isEnglishLanguage(language)) return this.foldedTermRanges(text, terms, language);
    const matches: Match[] = [];

    for (const term of terms) {
      if (isEnglishLanguage(language) && ENGLISH_STOP_WORDS.has(term.toLowerCase())) continue;
      const regex = new RegExp(this.escapeRegex(term), 'gi');
      let match;

      while ((match = regex.exec(text)) !== null) {
        matches.push({
          term,
          startPos: match.index,
          endPos: match.index + term.length,
        });
      }
    }

    return matches;
  }

  /**
   * Format verse ID as human-readable reference
   */
  private formatReference(verseId: VerseId): string {
    const { bookNumber, chapter, verse } = VerseIdHelper.parse(verseId);
    const bookInfo = this.bibleBookRepo.getByBookNumber(bookNumber);
    const bookName = bookInfo?.bookName || `Book ${bookNumber}`;

    return `${bookName} ${chapter}:${verse}`;
  }

  /**
   * Format verse range as human-readable reference (e.g., "Proverbs 6:6-7")
   */
  private formatVerseRange(startVerseId: VerseId, endVerseId: VerseId): string {
    const start = VerseIdHelper.parse(startVerseId);
    const end = VerseIdHelper.parse(endVerseId);
    const bookInfo = this.bibleBookRepo.getByBookNumber(start.bookNumber);
    const bookName = bookInfo?.bookName || `Book ${start.bookNumber}`;

    // Same verse
    if (startVerseId === endVerseId) {
      return `${bookName} ${start.chapter}:${start.verse}`;
    }

    // Same chapter
    if (start.bookNumber === end.bookNumber && start.chapter === end.chapter) {
      return `${bookName} ${start.chapter}:${start.verse}-${end.verse}`;
    }

    // Different chapters
    return `${bookName} ${start.chapter}:${start.verse}-${end.chapter}:${end.verse}`;
  }

  /**
   * Group consecutive verse IDs into arrays
   * Example: [6006, 6007, 6009, 6010] -> [[6006, 6007], [6009, 6010]]
   */
  private groupConsecutiveVerses(verseIds: VerseId[]): VerseId[][] {
    if (verseIds.length === 0) return [];

    const sorted = [...verseIds].sort((a, b) => a - b);
    const groups: VerseId[][] = [];
    let currentGroup: VerseId[] = [sorted[0]];

    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const current = sorted[i];

      // Check if consecutive (verse IDs differ by 1)
      if (current === prev + 1) {
        currentGroup.push(current);
      } else {
        // Start new group
        groups.push(currentGroup);
        currentGroup = [current];
      }
    }

    // Add final group
    groups.push(currentGroup);

    return groups;
  }

  /**
   * Find the start of the word at or before the given position
   * Moves backward to avoid cutting off the beginning of a word
   */
  private findWordStart(text: string, position: number): number {
    // If we're at the beginning, return 0
    if (position <= 0) return 0;

    // Clamp position to valid range
    position = Math.min(position, text.length - 1);

    // If we're in the middle of a word, move backward to find the start
    if (position < text.length && /[a-zA-Z0-9']/.test(text[position])) {
      while (position > 0 && /[a-zA-Z0-9']/.test(text[position - 1])) {
        position--;
      }
      return position;
    }

    // If we're in whitespace/punctuation, move backward to find the previous word's end,
    // then forward to find the next word's start
    // First try moving forward to find the next word
    let forward = position;
    while (forward < text.length && /[\s.,;:!?'"()-]/.test(text[forward])) {
      forward++;
    }

    // If we found a word ahead, use that position
    if (forward < text.length) {
      return forward;
    }

    // Otherwise, move backward to find the start of the previous word
    let backward = position;
    while (backward > 0 && /[\s.,;:!?'"()-]/.test(text[backward - 1])) {
      backward--;
    }
    while (backward > 0 && /[a-zA-Z0-9']/.test(text[backward - 1])) {
      backward--;
    }

    return backward;
  }

  /**
   * Find the end of the word at or after the given position
   * Extends to include the complete word to avoid breaking words at the end
   */
  private findWordEnd(text: string, position: number): number {
    // If we're at or past the end, return the length
    if (position >= text.length) return text.length;

    // If we're in the middle of a word, move forward to the end of it
    if (/[a-zA-Z0-9']/.test(text[position])) {
      while (position < text.length && /[a-zA-Z0-9']/.test(text[position])) {
        position++;
      }
      return position;
    }

    // If we're in whitespace/punctuation, we're already at a word boundary
    // But check if there's a word just before us that we should include
    if (position > 0 && /[a-zA-Z0-9']/.test(text[position - 1])) {
      // We're right after a word, position is fine
      return position;
    }

    // Move backward to find if there's a word to include
    let searchPos = position;
    while (searchPos > 0 && /[\s.,;:!?'"()-]/.test(text[searchPos - 1])) {
      searchPos--;
    }

    // If we found a word, return position after it
    if (searchPos > 0 && /[a-zA-Z0-9']/.test(text[searchPos - 1])) {
      return searchPos;
    }

    return position;
  }

  /**
   * Create snippet with ellipses showing matched terms in context
   * Example: "...Go to the ant, thou sluggard...there is no guide, overseer, or ruler..."
   */
  private createSnippet(text: string, terms: string[], maxLength: number, language?: string): string {
    // Find positions of all matched terms (deduplicated by position to avoid counting overlapping matches)
    const matchPositions: Array<{ pos: number; term: string }> = [];

    if (!isEnglishLanguage(language)) {
      for (const m of this.foldedTermRanges(text, terms, language)) matchPositions.push({ pos: m.startPos, term: m.term });
    }

    for (const term of isEnglishLanguage(language) ? terms : []) {
      if (isEnglishLanguage(language) && ENGLISH_STOP_WORDS.has(term.toLowerCase())) continue;
      const regex = new RegExp(this.escapeRegex(term), 'gi');
      let match;

      while ((match = regex.exec(text)) !== null) {
        matchPositions.push({ pos: match.index, term });
      }
    }

    // If no matches, return beginning of text
    if (matchPositions.length === 0) {
      return text.substring(0, maxLength) + (text.length > maxLength ? '...' : '');
    }

    // Sort by position
    matchPositions.sort((a, b) => a.pos - b.pos);

    // Find the range that includes all matches
    const firstMatch = matchPositions[0].pos;
    const lastMatch = matchPositions[matchPositions.length - 1].pos;
    const lastMatchTerm = matchPositions[matchPositions.length - 1].term;
    const matchRange = lastMatch - firstMatch + lastMatchTerm.length;

    // If all matches fit within maxLength, center them
    if (matchRange < maxLength) {
      const contextBefore = Math.floor((maxLength - matchRange) / 2);
      let start = Math.max(0, firstMatch - contextBefore);
      let end = Math.min(text.length, start + maxLength);

      // Adjust to word boundaries to avoid breaking words
      const adjustedStart = this.findWordStart(text, start);
      const adjustedEnd = this.findWordEnd(text, end);

      let snippet = text.substring(adjustedStart, adjustedEnd);

      // Add ellipses only if text is truncated and we're not at word boundaries
      if (adjustedStart > 0) snippet = '...' + snippet;
      if (adjustedEnd < text.length) snippet = snippet + '...';

      return snippet;
    }

    // Matches are too far apart - show context around key matches
    // Limit to at most 3 snippet regions to ensure adequate context per region
    const maxRegions = 3;
    const minContextSize = 40; // Minimum chars per region for readability

    // Select representative match positions (first, middle, last) if too many
    let selectedPositions = matchPositions;
    if (matchPositions.length > maxRegions) {
      selectedPositions = [
        matchPositions[0],
        matchPositions[Math.floor(matchPositions.length / 2)],
        matchPositions[matchPositions.length - 1],
      ];
    }

    // Calculate context size per region
    const contextSize = Math.max(minContextSize, Math.floor(maxLength / selectedPositions.length));

    const snippets: string[] = [];
    const snippetStarts: number[] = [];
    const snippetEnds: number[] = [];
    let lastEndPos = -1;

    for (const { pos, term } of selectedPositions) {
      // Calculate context window centered on the match
      const halfContext = Math.floor((contextSize - term.length) / 2);
      let start = Math.max(0, pos - halfContext);
      let end = Math.min(text.length, pos + term.length + halfContext);

      // Adjust to word boundaries
      const adjustedStart = this.findWordStart(text, start);
      const adjustedEnd = this.findWordEnd(text, end);

      // Skip if this region overlaps with the previous one
      if (adjustedStart <= lastEndPos) {
        // Merge with previous region by extending its end
        if (snippetEnds.length > 0) {
          snippetEnds[snippetEnds.length - 1] = Math.max(snippetEnds[snippetEnds.length - 1], adjustedEnd);
          snippets[snippets.length - 1] = text.substring(snippetStarts[snippetStarts.length - 1], snippetEnds[snippetEnds.length - 1]).trim();
          lastEndPos = snippetEnds[snippetEnds.length - 1];
        }
        continue;
      }

      const snippetText = text.substring(adjustedStart, adjustedEnd).trim();

      // Only add non-empty snippets
      if (snippetText.length > 0) {
        snippets.push(snippetText);
        snippetStarts.push(adjustedStart);
        snippetEnds.push(adjustedEnd);
        lastEndPos = adjustedEnd;
      }
    }

    // If no valid snippets were created, fall back to showing the beginning
    if (snippets.length === 0) {
      const fallbackEnd = Math.min(text.length, maxLength);
      return text.substring(0, fallbackEnd) + (text.length > fallbackEnd ? '...' : '');
    }

    // Join snippets with ellipses
    let result = snippets.join('...');

    // Add leading ellipsis only if first snippet doesn't start at beginning
    if (snippetStarts[0] > 0) {
      result = '...' + result;
    }

    // Add trailing ellipsis only if last snippet doesn't end at text end
    if (snippetEnds[snippetEnds.length - 1] < text.length) {
      result = result + '...';
    }

    return result;
  }

  /**
   * Get modules to search based on options
   */
  private getModulesToSearch(options: SearchOptions): Map<string, IBibleRepository> {
    if (options.modules && options.modules.length > 0) {
      const filtered = new Map<string, IBibleRepository>();
      for (const requested of options.modules) {
        const abbr = this.canonicalModuleName(requested);
        const repo = this.bibleModules.get(abbr);
        if (repo) {
          filtered.set(abbr, repo);
        }
      }
      return filtered;
    }

    // Default: search all modules
    return this.bibleModules;
  }

  /**
   * Get book numbers in scope based on search options
   */
  private async getBooksInScope(options: SearchOptions): Promise<number[]> {
    if (options.range) {
      // Use specified range
      const { startBook, endBook } = options.range;
      if (startBook && endBook) {
        const books: number[] = [];
        for (let i = startBook; i <= endBook; i++) {
          books.push(i);
        }
        return books;
      }
    }

    // Default: all 66 books
    return Array.from({ length: 66 }, (_, i) => i + 1);
  }

  /**
   * Index a book for proximity search (now handled at module level)
   */
  private async indexBook(
    _moduleAbbr: string,
    bookNumber: number,
    repo: IBibleRepository
  ): Promise<void> {
    // Ensure search tables exist
    repo.ensureSearchTablesExist();

    // Build index at module level
    repo.buildBookIndex(bookNumber);
  }

  /**
   * Deduplicate results (same verse in multiple modules)
   */
  private deduplicateResults(results: SearchResult[]): SearchResult[] {
    const seen = new Set<VerseId>();
    const unique: SearchResult[] = [];

    for (const result of results) {
      if (!seen.has(result.verseId)) {
        seen.add(result.verseId);
        unique.push(result);
      }
    }

    return unique;
  }

  /**
   * Rank and sort results
   */
  private rankResults(results: SearchResult[], _options: SearchOptions, query?: string): SearchResult[] {
    // For multi-word queries, boost results containing the exact phrase
    const queryLower = query?.toLowerCase().trim();
    const isMultiWord = queryLower && queryLower.includes(' ') && !queryLower.startsWith('"');

    // Pre-compute exact phrase matches (strip HTML tags from highlighted text)
    const phraseMatchCache = new Map<SearchResult, boolean>();
    if (isMultiWord) {
      for (const r of results) {
        const plainText = (r.text ?? '').replace(/<[^>]*>/g, '').toLowerCase();
        phraseMatchCache.set(r, plainText.includes(queryLower));
      }
    }

    // Three-tier sort: exact > fuzzy, then phrase-match boost, then Bible order.
    // Bible order (by verseId) feels natural to users who think in canonical sequence.
    return results.sort((a, b) => {
      // Exact matches come first
      if (a.type === 'exact' && b.type !== 'exact') return -1;
      if (a.type !== 'exact' && b.type === 'exact') return 1;

      // For multi-word queries, boost results containing the exact phrase
      if (isMultiWord) {
        const aHasPhrase = phraseMatchCache.get(a) ?? false;
        const bHasPhrase = phraseMatchCache.get(b) ?? false;
        if (aHasPhrase && !bHasPhrase) return -1;
        if (!aHasPhrase && bHasPhrase) return 1;
      }

      // Approximate rows from the 'coverage' gate carry how much of the query
      // they matched: more of the query first, then the tighter cluster.
      if (a.termCoverage !== undefined && b.termCoverage !== undefined) {
        if (a.termCoverage !== b.termCoverage) return b.termCoverage - a.termCoverage;
        if (a.matchSpan !== undefined && b.matchSpan !== undefined && a.matchSpan !== b.matchSpan) {
          return a.matchSpan - b.matchSpan;
        }
      }

      // Within same type, sort by verse ID (Bible order)
      return a.verseId - b.verseId;
    });
  }

  /**
   * Approximate rows for a query that found only a few (1-9) exact verses.
   *
   * Only a plain multi-word query is supplemented, and only through the
   * coverage gate ({@link addCoverageFuzzyMatches}). A one-word query gets
   * nothing: its word forms are already exact hits (the index stems), and
   * anything else would be a different word.
   */
  private async addFuzzyMatches(
    parsed: ParsedQuery,
    existingResults: SearchResult[],
    options: SearchOptions
  ): Promise<SearchResult[]> {
    if (parsed.searchType !== 'multi-word') return [];
    const terms = parsed.terms || [];
    if (terms.length < 2) return [];
    return this.addCoverageFuzzyMatches(terms, existingResults, options);
  }

  /**
   * Spelling recovery for a query that found nothing.
   *
   * Each word the searched Bible does not contain is replaced by the nearest
   * word it does contain ({@link suggestCorrection}: same first letter, an
   * edit distance that grows with length, never for stop words or words under
   * four letters), and the query runs again. A word that cannot be corrected
   * ends it: an empty result beats a guess. Rows found this way are `'fuzzy'`.
   *
   * Applies to plain multi-word queries and quoted phrases; operators, regex,
   * Strong's numbers and proximity are taken literally.
   */
  private async correctSpelling(parsed: ParsedQuery, options: SearchOptions): Promise<SearchResult[]> {
    const isPhrase = parsed.searchType === 'phrase';
    if (parsed.searchType !== 'multi-word' && !isPhrase) return [];
    const terms = isPhrase ? wordsOf(parsed.phrase || '') : (parsed.terms || []);
    if (terms.length === 0 || terms.length > BibleSearchService.FUZZY_MAX_TERMS) return [];

    const vocabularies = [...this.getModulesToSearch(options).values()].map(repo => this.vocabularyFor(repo));
    if (vocabularies.length === 0) return [];
    // "lord's" is stored as "lord" + "s": a term is known when all its pieces are.
    const known = (word: string) => {
      const pieces = wordsOf(word);
      return pieces.length > 0 && pieces.every(piece => vocabularies.some(v => v.has(piece)));
    };

    let changed = false;
    const corrected: string[] = [];
    for (const term of terms) {
      const lower = term.toLowerCase();
      if (known(lower) || isStopWord(lower)) { corrected.push(term); continue; }
      const fix = vocabularies.map(v => suggestCorrection(lower, v)).find(w => w !== undefined);
      if (!fix) return [];
      corrected.push(fix);
      changed = true;
    }
    if (!changed) return [];

    let rows = isPhrase
      ? await this.searchPhrase(corrected.join(' '), options)
      : await this.searchMultiWord(corrected, options);
    // These match the whole corrected query: rank them as full coverage, ahead
    // of the partial-coverage rows added below (rankResults compares coverage
    // only between rows that both carry it).
    for (const row of rows) { row.termCoverage = 1; row.matchSpan = 0; }
    if (rows.length < 10 && !isPhrase && corrected.length > 1) {
      rows = [...rows, ...(await this.addCoverageFuzzyMatches(corrected, rows, options))];
    }
    for (const row of rows) row.type = 'fuzzy';
    return rows;
  }

  /** A module's words and their counts, read once from its verse text. */
  private vocabularyFor(repo: IBibleRepository): Vocabulary {
    let vocab = this.vocabularies.get(repo);
    if (!vocab) {
      const texts: string[] = [];
      for (let book = 1; book <= 66; book++) {
        for (const verse of repo.getBook(book)) texts.push(verse.textPlain || verse.text);
      }
      vocab = buildVocabulary(texts);
      this.vocabularies.set(repo, vocab);
    }
    return vocab;
  }

  /**
   * The gate for approximate matches to a multi-word query.
   *
   * The historical supplement (task 0248 removed it) searched each term
   * on its own and keeps whatever any of them finds. For "God so loved the
   * world" that means every verse with "God*", "so*" or "the*" in it — a
   * 20-row slice of them per term, taken in Bible order, which is how Genesis
   * 1:1 came to lead the approximate list. A verse that shares one common word
   * with the query is not an approximation of it.
   *
   * Here a verse qualifies only if it matches enough of the query:
   *
   *  1. Stop words ("so", "the", "thou", ...) neither count towards coverage
   *     nor are required, so they cannot carry a verse in.
   *  2. With N significant terms left, a verse must match at least
   *     `max(2, ceil(0.6 * N))` of them: 2 of 2, 2 of 3, 3 of 4, 3 of 5, 4 of 6.
   *     Word forms count ("loved" finds "loveth" and "loving": the stem plus a
   *     short inflectional ending, see `isWordForm`), which is what
   *     "approximate" is for; a different word that merely starts the same way
   *     ("knowledge" for "know", "seventy" for "seven") does not, and neither
   *     does a single stray word.
   *  3. When fewer than two significant terms remain (the query is mostly stop
   *     words, e.g. "God so"), there is nothing to weigh coverage against, so
   *     every term must match, as a word form.
   *
   * Qualifying verses are found by ANDing combinations of the terms, from all
   * of them down to the minimum (so each database query is selective, unlike a
   * lone "God"), then ranked by coverage, then by how tightly the matches
   * cluster, then by Bible order. See {@link rankResults}.
   */
  private async addCoverageFuzzyMatches(
    terms: string[],
    existingResults: SearchResult[],
    options: SearchOptions
  ): Promise<SearchResult[]> {
    const significant = terms.filter(t => !isStopWord(t));
    const useCoverage = significant.length >= 2;
    const scored = useCoverage ? significant : terms;
    const requiredAll = useCoverage
      ? Math.max(2, Math.ceil(scored.length * BibleSearchService.FUZZY_COVERAGE_RATIO))
      : scored.length;

    // Repeated and surplus terms add nothing to coverage but multiply the
    // combinations below (a 120-word query ran for minutes, B-169).
    const prefixes = [...new Set(scored.map(t => stemPrefix(t)))]
      .slice(0, BibleSearchService.FUZZY_MAX_TERMS);
    const required = Math.min(requiredAll, prefixes.length);
    // Largest combinations first: a verse matching every term is the best
    // approximate match there is, and the per-query row cap (taken in Bible
    // order) must not be spent on smaller combinations before it is found.
    const combos: number[][] = [];
    for (let size = prefixes.length; size >= required && combos.length < BibleSearchService.FUZZY_MAX_COMBINATIONS; size--) {
      combos.push(...BibleSearchService.combinations(prefixes.length, size, BibleSearchService.FUZZY_MAX_COMBINATIONS - combos.length));
    }

    const existingIds = new Set(existingResults.map(r => r.verseId));
    const found = new Map<string, SearchResult>();
    for (const combo of combos) {
      // A 'prefixes' query, not 'terms': a term containing `*` is quoted by the
      // compiler and so turns the prefix into a literal ("lov*" would then
      // match only the token "lov").
      const stems = combo.map(i => prefixes[i]);
      const query: KeywordQuery = { kind: 'prefixes', stems, all: true };
      const rows = await this.searchViaKeywordIndex(query, this.getModulesToSearch(options), {
        ...options,
        maxResults: BibleSearchService.FUZZY_PER_COMBINATION_LIMIT,
      }, stems);
      for (const row of rows) {
        if (existingIds.has(row.verseId)) continue;
        found.set(`${row.module}|${row.verseId}`, row);
      }
    }

    const ranked: SearchResult[] = [];
    for (const row of found.values()) {
      const { matched, span } = this.measureCoverage(row.text, prefixes);
      // The AND queries guarantee `required` terms, but the stem prefixes are
      // looser than the tokenizer's, so confirm against the text itself.
      if (matched < required) continue;
      row.type = 'fuzzy';
      row.termCoverage = matched / prefixes.length;
      row.matchSpan = span;
      ranked.push(row);
    }

    ranked.sort((a, b) =>
      (b.termCoverage! - a.termCoverage!) ||
      (a.matchSpan! - b.matchSpan!) ||
      (a.verseId - b.verseId));
    return ranked.slice(0, BibleSearchService.FUZZY_MAX_RESULTS);
  }

  /** Share of significant query terms an approximate match must cover (see addCoverageFuzzyMatches). */
  private static readonly FUZZY_COVERAGE_RATIO = 0.6;
  /** Most approximate rows a coverage-gated search adds. */
  private static readonly FUZZY_MAX_RESULTS = 30;
  /** Row cap for each term-combination query. */
  private static readonly FUZZY_PER_COMBINATION_LIMIT = 100;
  /** Guard against a very long query fanning out into hundreds of queries. */
  private static readonly FUZZY_MAX_COMBINATIONS = 30;
  /** Distinct significant terms weighed for coverage; the rest of a very long query is ignored. */
  private static readonly FUZZY_MAX_TERMS = 8;
  /** Most near spellings a `~word` search adds, per module. */
  private static readonly FUZZY_MAX_NEAR_WORDS = 10;

  /** All k-element index subsets of 0..n-1, in lexicographic order. */
  private static combinations(n: number, k: number, limit = Infinity): number[][] {
    const out: number[][] = [];
    const walk = (start: number, chosen: number[]): void => {
      if (out.length >= limit) return;
      if (chosen.length === k) { out.push([...chosen]); return; }
      for (let i = start; i < n && out.length < limit; i++) {
        chosen.push(i);
        walk(i + 1, chosen);
        chosen.pop();
      }
    };
    walk(0, []);
    return out;
  }

  /**
   * How many of `prefixes` occur in `text` as a word form (`isWordForm`), and how many
   * words the smallest window holding one occurrence of each matched prefix
   * spans (1 = a single word; larger = more spread out).
   */
  private measureCoverage(text: string, prefixes: string[]): { matched: number; span: number } {
    const words = wordsOf(text);
    const positions: number[][] = prefixes.map(() => []);
    words.forEach((word, idx) => {
      // A word counts for one term at most - the longest stem it is a form of -
      // so "seventy" cannot stand in for both "seventy" and "seven".
      let best = -1;
      prefixes.forEach((prefix, p) => {
        if (isWordForm(word, prefix) && (best < 0 || prefix.length > prefixes[best].length)) best = p;
      });
      if (best >= 0) positions[best].push(idx);
    });
    const present = positions.filter(list => list.length > 0);
    if (present.length === 0) return { matched: 0, span: Number.MAX_SAFE_INTEGER };

    // Smallest window containing at least one position of every matched term.
    const tagged = present.flatMap((list, t) => list.map(pos => ({ pos, t }))).sort((a, b) => a.pos - b.pos);
    const counts = new Array<number>(present.length).fill(0);
    let covered = 0;
    let best = Number.MAX_SAFE_INTEGER;
    let left = 0;
    for (let right = 0; right < tagged.length; right++) {
      if (counts[tagged[right].t]++ === 0) covered++;
      while (covered === present.length) {
        best = Math.min(best, tagged[right].pos - tagged[left].pos + 1);
        if (--counts[tagged[left].t] === 0) covered--;
        left++;
      }
    }
    return { matched: present.length, span: best };
  }

  /**
   * Build fuzzy pattern with wildcards
   * Uses intelligent distance calculation based on word length
   */
  private buildFuzzyPattern(term: string, distance: number): string {
    // For very short words (distance 1), only use exact prefix match with wildcard
    // This prevents "God" from matching "good", "gold", etc. too broadly
    if (distance <= 1) {
      return `${term}*`;
    }

    // For longer words, we still use wildcard suffix
    // A full implementation would use Levenshtein distance or edit distance algorithms
    return `${term}*`;
  }

  /**
   * KAN-22: Find words in text that match fuzzy patterns
   * Used to determine actual matched words for highlighting in fuzzy/proximity searches
   */
  private findFuzzyMatchedWords(text: string, searchTerms: string[], fuzzyDistance: number): string[] {
    const matchedWords: Set<string> = new Set();

    // Extract words from text (letters and apostrophes only)
    const words = text.match(/[a-zA-Z']+/g) || [];

    for (const term of searchTerms) {
      const termLower = term.toLowerCase();

      for (const word of words) {
        const wordLower = word.toLowerCase();

        // Check for exact match
        if (wordLower === termLower) {
          matchedWords.add(word);
          continue;
        }

        // Check for prefix match (fuzzy wildcard style)
        if (wordLower.startsWith(termLower)) {
          matchedWords.add(word);
          continue;
        }

        // Check for fuzzy match using simple Levenshtein distance
        if (fuzzyDistance > 0 && this.levenshteinDistance(termLower, wordLower) <= fuzzyDistance) {
          matchedWords.add(word);
        }
      }
    }

    return Array.from(matchedWords);
  }

  /**
   * Calculate Levenshtein distance between two strings
   * Used for fuzzy matching
   */
  private levenshteinDistance(a: string, b: string): number {
    if (a.length === 0) return b.length;
    if (b.length === 0) return a.length;

    const matrix: number[][] = [];

    // Initialize first column
    for (let i = 0; i <= b.length; i++) {
      matrix[i] = [i];
    }

    // Initialize first row
    for (let j = 0; j <= a.length; j++) {
      matrix[0][j] = j;
    }

    // Fill in the rest of the matrix
    for (let i = 1; i <= b.length; i++) {
      for (let j = 1; j <= a.length; j++) {
        if (b.charAt(i - 1) === a.charAt(j - 1)) {
          matrix[i][j] = matrix[i - 1][j - 1];
        } else {
          matrix[i][j] = Math.min(
            matrix[i - 1][j - 1] + 1, // substitution
            matrix[i][j - 1] + 1,     // insertion
            matrix[i - 1][j] + 1      // deletion
          );
        }
      }
    }

    return matrix[b.length][a.length];
  }

  /**
   * Escape special regex characters
   */
  private escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // ========================================================================
  // Character Variant Support
  // ========================================================================

  /**
   * Character variant mappings for old/archaic text (KJV, etc.)
   * Maps modern ASCII sequences to their Unicode equivalents and vice versa.
   * Used for fallback search when exact matches return no results.
   */
  private static readonly CHARACTER_VARIANTS: [string, string][] = [
    // Ligatures
    ['ae', 'æ'],
    ['Ae', 'Æ'],
    ['AE', 'Æ'],
    ['oe', 'œ'],
    ['Oe', 'Œ'],
    ['OE', 'Œ'],
    // Long s (archaic)
    ['s', 'ſ'],
    // Eth and thorn (Old English, rare in KJV but possible)
    ['th', 'ð'],
    ['Th', 'Ð'],
  ];

  /**
   * Generate a variant query by replacing ASCII sequences with Unicode equivalents
   * and vice versa. Returns null if no variants are possible.
   *
   * For example:
   * - "Aenon" -> "Ænon" (ae->æ)
   * - "Ænon" -> "Aenon" (æ->ae)
   * - "oeconomy" -> "œconomy" (oe->œ)
   */
  private generateCharacterVariantQuery(query: string): string | null {
    let variantQuery = query;
    let hasVariant = false;
    const usedUnicodeChars = new Set<string>();

    for (const [ascii, unicode] of BibleSearchService.CHARACTER_VARIANTS) {
      // Skip the generic 's' -> 'ſ' mapping unless the query explicitly contains ſ
      if (ascii === 's' && !query.includes('ſ')) {
        continue;
      }
      if (ascii === 's' && query.includes('ſ')) {
        variantQuery = variantQuery.replace(/ſ/g, 's');
        hasVariant = true;
        continue;
      }

      // Skip if this unicode char was already introduced by a previous mapping
      // (prevents e.g. 'AE'->'Æ' from reversing a prior 'Ae'->'Æ' replacement)
      if (usedUnicodeChars.has(unicode)) {
        continue;
      }

      if (variantQuery.includes(ascii)) {
        variantQuery = variantQuery.replace(new RegExp(this.escapeRegExp(ascii), 'g'), unicode);
        hasVariant = true;
        usedUnicodeChars.add(unicode);
      } else if (variantQuery.includes(unicode)) {
        variantQuery = variantQuery.replace(new RegExp(this.escapeRegExp(unicode), 'g'), ascii);
        hasVariant = true;
      }
    }

    return hasVariant ? variantQuery : null;
  }

  /**
   * Escape special regex characters in a string
   */
  private escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // ========================================================================
  // Verse Distance Calculation (for Verse Proximity Search)
  // ========================================================================

  /** bookNumber -> (chapter -> verse count); see chapterVerseCounts. */
  private readonly chapterVerseCountCache = new Map<number, Map<number, number>>();

  /**
   * Chapter -> verse count for a book, or null when the book has no chapter
   * info. Cached: a DB query per pair of candidate verses once made
   * cross-chapter verse proximity take ~10s on the KJV. A book without chapter
   * info is not cached, as before.
   */
  private chapterVerseCounts(bookNumber: number): Map<number, number> | null {
    let chapterMap = this.chapterVerseCountCache.get(bookNumber);
    if (!chapterMap) {
      const chapterInfoList = this.bibleBookRepo.getChapterInfoByBookNumber(bookNumber);
      if (chapterInfoList.length === 0) return null;
      chapterMap = new Map<number, number>();
      for (const info of chapterInfoList) {
        chapterMap.set(info.chapter, info.verseCount);
      }
      this.chapterVerseCountCache.set(bookNumber, chapterMap);
    }
    return chapterMap;
  }

  /**
   * The verses of every verse-proximity "constellation": each first-term verse
   * that has, for every other term, a verse within `verseDistance`, plus every
   * term's verses within `verseDistance` of it.
   *
   * W-003: this used to compare each first-term verse with every verse of
   * every other term (`Array.from(set).some(...)`), O(n^2) with up to 10,000
   * hits a term, synchronously - `the and of ~3v` held the event loop for ~8 s
   * on the KJV. Each verse now gets an ordinal within its book (verses in the
   * earlier chapters plus its own number); the difference of two ordinals is
   * exactly the verse count the old `countVersesBetween` computed, so per-book
   * arrays sorted by ordinal give every candidate within the distance by
   * binary search. Candidates are then held to the old `isWithinVerseDistance`
   * rules (`near` below), so the result is the set the pairwise scan found
   * (BibleSearchService.verseProximity.test.ts keeps that scan as the
   * reference). A book without chapter info keeps the old meaning: only verses
   * in the same chapter are near each other.
   */
  private findVerseProximityMatches(termSets: Set<VerseId>[], verseDistance: number): Set<VerseId> {
    type Entry = { id: VerseId; chapter: number; verse: number; ord: number };
    const matching = new Set<VerseId>();
    if (termSets.length === 0) return matching;
    const d = verseDistance;

    // bookNumber -> chapter -> verses in the book's earlier chapters (null: no chapter info).
    const offsets = new Map<number, ((chapter: number) => number) | null>();
    const offsetFor = (book: number): ((chapter: number) => number) | null => {
      if (offsets.has(book)) return offsets.get(book)!;
      const counts = this.chapterVerseCounts(book);
      let fn: ((chapter: number) => number) | null = null;
      if (counts) {
        const keys = Array.from(counts.keys()).sort((a, b) => a - b);
        const memo = new Map<number, number>();
        fn = (chapter: number) => {
          let cum = memo.get(chapter);
          if (cum === undefined) {
            cum = 0;
            for (const k of keys) {
              if (k >= chapter) break;
              cum += counts.get(k) ?? 0;
            }
            memo.set(chapter, cum);
          }
          return cum;
        };
      }
      offsets.set(book, fn);
      return fn;
    };

    // Without chapter info, chapters sit far apart so only same-chapter verses share a window.
    const NO_INFO_CHAPTER_SPAN = 1_000_000;
    const index = (set: Set<VerseId>): Map<number, Entry[]> => {
      const byBook = new Map<number, Entry[]>();
      for (const id of set) {
        const { bookNumber, chapter, verse } = VerseIdHelper.parse(id);
        const offset = offsetFor(bookNumber);
        const ord = offset ? offset(chapter) + verse : chapter * NO_INFO_CHAPTER_SPAN + verse;
        let list = byBook.get(bookNumber);
        if (!list) byBook.set(bookNumber, (list = []));
        list.push({ id, chapter, verse, ord });
      }
      for (const list of byBook.values()) list.sort((a, b) => a.ord - b.ord);
      return byBook;
    };

    // The old isWithinVerseDistance(), for two verses of the same book: same
    // chapter by verse number; otherwise no more than `d` chapters apart and
    // within `d` verses counted across the chapter boundaries.
    const near = (a: Entry, b: Entry, hasInfo: boolean): boolean => {
      if (a.chapter === b.chapter) return Math.abs(a.verse - b.verse) <= d;
      if (Math.abs(a.chapter - b.chapter) > d) return false;
      if (!hasInfo) return false;
      const [first, second] = a.chapter < b.chapter ? [a, b] : [b, a];
      return second.ord - first.ord <= d;
    };

    const lowerBound = (list: Entry[], ord: number): number => {
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (list[mid].ord < ord) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };

    const indexed = termSets.map(index);
    for (const [book, baseList] of indexed[0]) {
      const hasInfo = offsetFor(book) !== null;
      const lists = indexed.map(byBook => byBook.get(book) ?? []);
      for (const base of baseList) {
        let all = true;
        for (let i = 1; i < lists.length && all; i++) {
          const list = lists[i];
          let found = false;
          for (let j = lowerBound(list, base.ord - d); j < list.length && list[j].ord <= base.ord + d; j++) {
            if (near(base, list[j], hasInfo)) { found = true; break; }
          }
          all = found;
        }
        if (!all) continue;

        matching.add(base.id);
        for (const list of lists) {
          for (let j = lowerBound(list, base.ord - d); j < list.length && list[j].ord <= base.ord + d; j++) {
            if (near(base, list[j], hasInfo)) matching.add(list[j].id);
          }
        }
      }
    }
    return matching;
  }

  // ========================================================================
  // ISearchService Interface Methods
  // ========================================================================

  /**
   * Get search suggestions for auto-complete based on search history and spelling.
   *
   * @param partialQuery - The partial query typed so far
   * @param limit - Maximum number of suggestions to return (default 10)
   * @returns Array of suggested query strings
   */
  async getSuggestions(partialQuery: string, _limit: number = 10): Promise<string[]> {
    // KJV spelling variants are English-only: offer them only when an English module is registered.
    const hasEnglish = [...this.bibleModules.keys()].some(n => isEnglishLanguage(this.languageOf(n)));
    return hasEnglish ? this.parser.getSuggestions(partialQuery) : [];
  }

  /**
   * Get the proximity search index status for one or more modules.
   * Reports how many of the 66 books are indexed for each module.
   *
   * @param modules - Array of module abbreviations to check
   * @returns Map of module abbreviation to index status
   */
  async getIndexStatus(modules: string[]): Promise<Map<string, {
    indexed: boolean;
    lastIndexed?: string;
    booksIndexed?: number;
    totalBooks?: number;
  }>> {
    const statusMap = new Map();

    for (const moduleAbbr of modules) {
      const repo = this.bibleModules.get(this.canonicalModuleName(moduleAbbr));
      if (!repo) continue;

      const totalBooks = 66;
      let booksIndexed = 0;
      let lastIndexed: string | undefined;

      // Check each book's index status at module level
      for (let bookNumber = 1; bookNumber <= totalBooks; bookNumber++) {
        if (repo.isBookIndexed(bookNumber)) {
          booksIndexed++;
        }
      }

      statusMap.set(moduleAbbr, {
        indexed: booksIndexed === totalBooks,
        lastIndexed,
        booksIndexed,
        totalBooks,
      });
    }

    return statusMap;
  }

  /**
   * Build the proximity search index for a module.
   * Indexes book-level concatenated text and verse position mappings into FTS5.
   *
   * @param module - Module abbreviation (e.g., "KJV")
   * @param books - Optional array of book numbers to index (default: all 66 books)
   * @param onProgress - Optional callback invoked after each book is indexed
   * @throws Error if the module is not registered
   */
  async buildIndex(
    module: string,
    books?: number[],
    onProgress?: (progress: { current: number; total: number; bookName: string }) => void
  ): Promise<void> {
    const repo = this.bibleModules.get(this.canonicalModuleName(module));
    if (!repo) {
      throw new Error(`Module not found: ${module}`);
    }

    const booksToIndex = books || Array.from({ length: 66 }, (_, i) => i + 1);

    for (let i = 0; i < booksToIndex.length; i++) {
      const bookNumber = booksToIndex[i];
      const bookInfo = this.bibleBookRepo.getByBookNumber(bookNumber);

      // Report progress
      if (onProgress) {
        onProgress({
          current: i + 1,
          total: booksToIndex.length,
          bookName: bookInfo?.bookName || `Book ${bookNumber}`,
        });
      }

      // Index the book
      await this.indexBook(module, bookNumber, repo);
    }
  }
}

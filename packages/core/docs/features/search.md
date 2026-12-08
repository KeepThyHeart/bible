# Search

Two independent search stacks live in `@bible/core`: a complete, self-contained keyword/FTS5 engine (`BibleSearchService`), and the *contracts and pure scoring functions* for semantic search - whose embedder, vector index, and reranker implementations live in the platform packages, not here.

## Files

### Keyword search (FTS5)

| File | Purpose |
|---|---|
| `src/Services/ISearchService.ts` | The contract `BibleSearchService` implements: `search`, `parseQuery`, `getSuggestions`, `getIndexStatus`, `buildIndex`. |
| `src/Services/BibleSearchService.ts` | The engine (1,800 lines). Routes by parsed query type, runs FTS5, highlights, dedups, ranks, limits. |
| `src/Services/BibleSearchService.test.ts` | Runs against a real KJV fixture via `KJVTestHelper`; covers each search type, highlighting, dedup, ranking, auto-fuzzy, character variants. |
| `src/Services/SearchQueryParser.ts` | Pure syntax classifier: Strong's, regex, `~Nv`, `~N`/`~Nw`, `~fuzzy`, boolean, phrase, multi-word. Also `validate`, `isReference`, `extractPhrases`, KJV spelling suggestions. |
| `src/Services/SearchQueryParser.test.ts` | Query-type detection, term extraction, proximity/boolean parsing, validation, reference detection. |
| `src/Data/Access/Fts5/Fts5QueryCompiler.ts` | `escapeFts5Term` / `escapeFts5Query` - quote the terms FTS5 would otherwise read as syntax; `compileKeywordQuery(query, language?)` also stems es/pt/ru terms and phrases CJK ones. |
| `src/Data/Access/Fts5/Fts5Language.ts` | Per-language tokenizer, index-text preparation (CJK spacing, `ё`), folding and stemming helpers. |
| `src/Services/BibleSearchLanguages.test.ts` | es/pt/ru/zh-Hans/en fixture modules: tokenizer choice, phrases, folding, stemming, highlighting, two-character Chinese words, proximity, mixed-language isolation, English-only pieces. |
| `src/Data/Access/Fts5/Fts5QueryCompiler.test.ts` | Escaping rules, including reserved words and embedded quotes. |
| `src/types/search.ts` | `SearchResult`, `Match`, `MatchType`, `ParsedQuery`, `BooleanExpression`, plus re-exports of `SearchOptions`/`SearchScope`/`BibleRange`/`SavedSearch` from the `SavedSearch` model. |
| `src/Data/Repositories/IBibleSearchRepository.ts` | Interface for the search tables: index metadata, verse positions, saved searches. |
| `src/Data/Repositories/BibleSearchRepository.ts` | Implementation over `bible_search_index`, `bible_search_index_metadata`, `bible_search_verse_positions`, `saved_search`. |
| `src/__tests__/BibleSearchRepository.test.ts` | Repository-level tests against a full `main.db` schema. |
| `src/__tests__/BibleSearchHighlightColumns.test.ts` | Guards `searchVersesWithHighlighting` against modules whose `bible_verse` and `bible_verse_fts` column shapes disagree (silent empty-text results). |
| `src/Controllers/SearchController.ts` | Stateful wrapper for UI: in-flight guard, saved searches, index build progress. See [Controllers](controllers.md). |
| `src/Data/Access/Fts5/ModuleKeywordIndex.ts` | `configureModuleKeywordIndex` / `moduleKeywordIndex`: the one sidecar provider every repository searches through; `hasModuleTable` tells a v0.1 module (own `*_fts`) from a v0.2 one. |
| `src/Data/Repositories/ModuleKeywordIndexes.ts` | `ensureModuleKeywordIndexes`: build the missing/stale sidecar indexes for a set of module files. |
| `src/Data/Repositories/ModuleKeywordSearch.test.ts` | Which index a repository search uses (own table, sidecar, none), on small on-disk fixtures, including compressed content. |

### Semantic search

| File | Purpose |
|---|---|
| `src/Services/SemanticSearchService.ts` | Brute-force in-memory cosine search over a `semantic_embeddings` SQLite table, float32 or int8, in whatever width and centring the index's `index_metadata` declares. Also exports `cosineSimilarity`. |
| `src/Services/SemanticSearchService.test.ts` | `cosineSimilarity`, plus format-1 (legacy float32) and format-2 (truncated, centred int8) indexes built in memory: query transform, declared threshold and query model, level filtering, passage collapsing, and rejection of malformed indexes. |
| `src/Services/SearchOrchestrationService.ts` | Framework-agnostic orchestration on top of an `ISearchPipeline`: fuse -> consolidate -> tag-rerank -> topic-expand -> enrich -> min-score -> optional hybrid merge. |

### Pipeline contracts and pure functions - `src/Services/Search/`

| File | Purpose |
|---|---|
| `src/Services/Search/index.ts` | Barrel for everything below. Re-exported wholesale from `src/index.ts`. |
| `src/Services/Search/IEmbedder.ts` | `initialize` / `embedQuery(query): Float32Array` / `dispose`. |
| `src/Services/Search/IVectorSearch.ts` | `search(queryVector, {topN, minScore, levels}): SearchCandidate[]`. |
| `src/Services/Search/IReranker.ts` | `rerank(query, candidates, topN): RerankResult[]`. |
| `src/Services/Search/ISearchPipeline.ts` | The composed embed -> search -> rerank operation. |
| `src/Services/Search/SearchTypes.ts` | `SearchCandidate`, `RerankResult`, `VectorSearchOptions`, `PipelineSearchOptions`, `PipelineTimings`, `PipelineSearchResult`. |
| `src/Services/Search/SearchPipelineConfig.ts` | Discriminated-union config a factory switches on: embedder (`api` / `local-onnx` / `browser-onnx`), vector search (`sqlite` / `native-cli` / `browser` / `usearch`), reranker (`api` / `local-onnx` / `none`), plus `ScoringConfig` and `TopicSourcesConfig`. |
| `src/Services/Search/ScoringUtils.ts` | Scoring defaults + `resolveScoringConfig`, `resolveTopicSources`, `filterTopicEntries`, `applyMainFacetPreference` (and a plain-object variant for CLI scripts). |
| `src/Services/Search/ScoreFusion.ts` | `minMaxNormalize`, `linearBlend` (default alpha 0.4), `reciprocalRankFusion` (k=60), `fuse`. |
| `src/Services/Search/Consolidation.ts` | `rangesOverlap` + `consolidate`: cluster overlapping verse ranges, pick a representative (prefers paragraph > chapter > verse within 5% of best), boost by cluster size. |
| `src/Services/Search/TopicExpansion.ts` | `expandTopics`: turn matched topic embeddings into scored verse lists, cap them below the best non-topic score ("leapfrog cap"), merge and dedup. |
| `src/Services/Search/TagReranking.ts` | `tagRerank`: add `boost * tagStrength` (default 0.10) to verses carrying a matched enrichment tag. |
| `src/Services/Search/StopWords.ts` | `ENGLISH_STOP_WORDS` + `extractMeaningfulTerms`. English-only by design; see the file's own note. |
| `src/Services/Search/SearchQueryLimits.ts` | `MAX_SEARCH_QUERY_CHARS` (512) and `clampSearchQuery`, with the measured O(n^2) attention cost that motivates it. |

## How it works

### Keyword path

```
SearchController.performSearch(query, options)
  -> BibleSearchService.search()
      -> SearchQueryParser.validate() / .parse()   ->  ParsedQuery.searchType
      -> switch -> searchMultiWord | searchPhrase | searchProximity
                | searchVerseProximity | searchBoolean | searchFuzzy
                | searchRegex | searchStrongs
      -> (0 results?) retry with generateCharacterVariantQuery()   // "Aenon" -> "Ænon"
      -> (1..9 results?) addFuzzyMatches()          // coverage gate, multi-word only
      -> (0 results?)    correctSpelling()          // misspelled words -> nearest real word
      -> filter by options.range
      -> deduplicateResults() -> rankResults() -> slice(maxResults ?? 200)
```

Modules are held in a `Map<abbreviation, IBibleRepository>` passed to the constructor; `addBibleModule` registers more at runtime, which is what a "try in another translation" path needs. Per-module FTS work goes through `IBibleRepository`, not `IBibleSearchRepository`:

- `searchVersesWithHighlighting(fts5Query, {limit})` - verse-level FTS5 with `highlight()`, returning `<strong><u>...</u></strong>` markup. `extractMatchesFromHighlightedText` walks that markup to recover match offsets in plain text, which is how stemmed matches ("walk" -> "walked") get highlighted correctly.
- Proximity uses a **book-level** index inside the module DB: `ensureSearchTablesExist()`, `isBookIndexed(book)`, `buildBookIndex(book)`, then `searchBookFTS5(book, "NEAR(a b, 10)")`. When FTS5 returns no `offsets()` for the NEAR query, the service falls back to `searchProximityInBook(book, terms, distance)`; otherwise it maps character offsets back to verses via `getVerseIdAtPosition` / `getVersePosition`.
- Strong's search goes to `searchByStrongsNumber(variants, range)` on the interlinear table, with the range pushed into SQL. `WordFamilyService` (injected via `setWordFamilyService`) supplies related numbers when `options.includeRelatedWords` is set; relatives score 0.8 against the primary's 1.0.

### Approximate (fuzzy) matches

One rule set, in core, for desktop, web and every other caller (task 0248; the
web-only `fuzzyGate: 'coverage'` option and the old `'any-term'` default are
gone). The rules themselves live in `src/Services/Search/FuzzyMatching.ts`; the
service applies them. All of it is behind `options.autoFuzzy` (default on), and
every row it adds has `type: 'fuzzy'`.

- **1-9 exact hits, multi-word query** (`addFuzzyMatches` ->
  `addCoverageFuzzyMatches`): stop words (`ENGLISH_STOP_WORDS` plus
  thou/thee/thy/thine/ye/unto/hath/doth/shalt/wilt/art/o) neither count nor are
  required. With N significant terms a verse must match `max(2, ceil(0.6 N))` of
  them; with fewer than two significant terms, every term. A term matches a
  verse word only if the word is one of its *forms* (`isWordForm`: the stem plus
  one short inflectional ending - `loved` -> love, loveth, loving, lovers - with
  a doubled final consonant allowed: `sin` -> sinned). A different word that
  merely starts the same way does not count ("knowledge" for "know", "seventy"
  for "seven", "against" for "again", "faithfully" for "faith"), and one word
  counts for one term at most. Ranked by coverage, then match span, then Bible
  order; at most 30 rows. One-word queries get nothing (the index already
  stems), and phrase/boolean/proximity/regex/Strong's queries are not
  supplemented.
- **0 hits, multi-word query or quoted phrase** (`correctSpelling`): each word
  the module's vocabulary lacks is replaced by `suggestCorrection` - the nearest
  vocabulary word with the same first letter, within `maxEditsForLength` edits
  (under 4 letters: none; 4-5: 1; 6-8: 2; 9+: 3; an adjacent swap is one edit),
  ties to the more frequent word; stop words are never corrected. The query
  then runs again (plus the coverage supplement if that finds under 10). If any
  unknown word has no correction the result stays empty, and so does a query
  whose words all exist but never occur together ("prodigal son") - an empty
  list, and the Ideas suggestion, beat a guess. The vocabulary is read once per
  repository (`vocabularyFor`, ~0.3 s for the KJV) and cached.
- **`~word`** (`searchFuzzy`): the prefix search it always was, plus the
  vocabulary words at the *nearest* edit distance (capped by length), so
  `~sheperd` finds "shepherd" and not "shewed".

Tests: `src/Services/Search/FuzzyMatching.test.ts` (the rules),
`BibleSearchService.fuzzyGate.test.ts` (in-memory stand-in, no module data) and
`BibleSearchService.fuzzyRegression.test.ts` (real KJV: expected verses present,
known junk absent, misspellings recovered).

### Where the keyword index lives

Module schema v0.2 ships **no** FTS5 table (see [Module format](module-format.md)). A v0.2 module is searched through a sidecar `.kwi` - one per module revision, keyed by `module_uuid` + `content_sha256` - that `SidecarFts5Provider` builds from the repository's `getIndexSource()` (compressed cells decoded, markup stripped). A v0.1 module that still ships its own `*_fts` table keeps using it.

- **Composition roots configure it once:** `configureModuleKeywordIndex(provider)` - the web server's `DatabaseManager` (`<data-dir>/keyword-index`), the desktop's `configureDesktopKeywordSearch()` (`<userData>/index/keyword`), and the core test setup. Every repository and `BibleSearchService` created afterwards reads it.
- **Repositories** (`searchVerses`, `searchVersesWithHighlighting`, `searchEntries`, `searchSections`, `searchTopics`, filtered topic paging/counts) call `BaseModuleRepository.keywordIndexTable()`, which returns the module's own `*_fts` table or ATTACHes the sidecar as `kwi` and returns `kwi.kw`. Queries join on rowid exactly as before; `rank` works, but the sidecar is contentless, so `searchVersesWithHighlighting` marks verses up through `Fts5Highlighter.highlightMatch()` instead of `highlight()`. No index at all means no results for that module (logged once), never an exception.
- **`BibleSearchService`** registers `InModuleFts5Provider` only for Bibles that ship `bible_verse_fts`, and the configured sidecar provider after it for the rest. It asks the registry once per module, because `maxResults` is a per-module limit and the registry treats `limit` as a total across provider groups.
- **Building:** `ensureModuleKeywordIndexes()` builds whatever a set of module files is missing (current indexes cost one small read). `init:modules` runs it for the web target; the web server runs it before `listen`; the desktop builds after install and catches up at startup (`KeywordIndexService.buildMissingIndexes`).

### Search per module language (task 0244)

The keyword stack picks its behaviour from each module's `language_code` (primary subtag, so `zh-Hans` is `zh` and `pt-BR` is `pt`). `src/Data/Access/Fts5/Fts5Language.ts` holds the one set of helpers; the sidecar builder, `Fts5Highlighter`, `compileKeywordQuery(query, language)` and the book-level proximity index in `BibleRepository` all call it, so index time and query time agree.

| Module language | Tokenizer (`kwi_meta.tokenizer`) | Query terms |
|---|---|---|
| `en`, or none recorded | `porter unicode61` (unchanged) | as typed; Porter stems both sides |
| `es`, `pt`, `ru` | `unicode61 remove_diacritics 2`, no Porter | light stem from `Text/stemmers.ts`, searched as `stem*` |
| other Latin/Cyrillic/Greek/Hebrew | `unicode61 remove_diacritics 2` | as typed |
| `zh`, `ja` | `unicode61 remove_diacritics 2` | a CJK term becomes the FTS5 phrase of its single characters (`神爱世人` -> `"神 爱 世 人"`) |

- **Folding.** `remove_diacritics 2` folds `á`, `ç`, `ã`, `ê` on both sides. Russian `ё` is folded to `е` by `prepareIndexText` in the indexed text and the highlighter's scratch table (same length, offsets unchanged) and by the stemmer's fold in the query.
- **CJK.** `unicode61` would index a whole clause as one token, so the text fed to the index gets a space between consecutive Han/Kana characters (sidecar build, `getBookTextForIndex`, and the `verse_positions` offsets, which count the spaced text). The highlighter uses an invisible separator (U+200B) instead and strips it from the output, so match offsets stay in the verse's own text. Trigram was rejected: most Chinese words are two characters, which a 3-gram index cannot match. The book-level word proximity (`searchProximityInBook`) splits CJK text into letter runs because Chinese punctuation is not followed by a space; as every character is then its own word, a multi-character term (`神爱`) matches a run of consecutive characters, and the run counts as one word (at its first position) for the distance.
- **Stemming.** The index is not stemmed for es/pt/ru; the query is. `condenar` -> `conden*` finds `condene`. Highlighting marks the word that matched, since the highlighter runs the same compiled query over the same tokenizer. A caller-supplied `prefix` query (auto-fuzzy, `~fuzzy`) is not stemmed. The `*` is added only when the stemmer cut a suffix off and 3+ letters remain, or the word is 4+ letters (Russian: 3+); a short word such as `fe` is searched exactly, so it does not match `feliz`. Proximity and verse-distance results highlight with the same folding (`senor` marks `Señor`), and `Fts5Highlighter.highlightMatch` returns the caller's own text (ё stays ё).
- **Staleness.** `IndexTarget.languageCode` (filled by `buildIndexTarget` and `BibleSearchService.indexTargetFor`) selects the tokenizer; `status()` compares the stored tokenizer with the language's. Omit it and the language stored in `kwi_meta.language` is used, so a caller that does not know the language still queries correctly. `SIDECAR_BUILDER_VERSION` is `1.1.0`, so every index built before 0244 rebuilds once. The book-level proximity tables (`book_search_index`, `book_search_metadata`, `verse_positions`) carry a builder version (`book_search_builder`) and the language's tokenizer in their DDL; `ensureSearchTablesExist()` drops and recreates them when either differs, so an old Porter index on a Spanish module is rebuilt lazily (on a read-only module nothing changes and it reports not indexed).
- **English only.** Auto-fuzzy, the character-variant retry (`Aenon` -> `Ænon`), KJV spelling suggestions and the stop-word skipping in highlight/snippet helpers apply only to English modules (`BibleSearchService.englishOnlyOptions` narrows a mixed search to its English modules for the first two). `StopWords.ts` stays English.
- **Boolean operators** stay `AND`/`OR`/`NOT` in every language.
- **References.** `SearchQueryParser.isReference(query, uiLocale?, extraLocales?)` keeps the script-agnostic heuristic (`Ин 3:16`, `约翰福音3:16`) and, given a UI locale, also accepts anything `referenceEngineFor(uiLocale, extra)` parses once that locale's data is loaded. `SearchController.detectQueryType` forwards the same arguments.
- **Mixed module sets.** Each target compiles the query with its own language, so a search over KJV + Reina-Valera + Synodal + CUV never applies one language's tokenizer or stemmer to another's index. Tests: `src/Services/BibleSearchLanguages.test.ts` (fixture modules built in a temp directory; John 3:16-17 are the public-domain samples recorded in the desktop locale `meta.json` notes, other verses are synthetic).

Known gaps: an in-module `bible_verse_fts` (v0.1 modules) is always Porter, queried and highlighted without a language (English behaviour), so a v0.1 non-English module still searches Porter-style. Wave-1 non-English content must therefore be v0.2 (sidecar index) to get per-language search; `unicode61` does not segment Japanese words (single characters only); the Russian stemmer is single-pass, so a query inflected with a longer ending than the text (`возлюбили` vs `возлюбил`) can miss.

### Semantic paths

There are two, and they do not share code past the interfaces.

**Direct**, skipping the pipeline entirely - the shape a consumer uses when it embeds a query itself:

```
consumer's semantic-search entry point
  -> SemanticSearchService.getQueryModel()   // model id, dtype, prefix - declared by the index
  -> getQueryEmbedding()            // @huggingface/transformers with that model
  -> SemanticSearchService.search(queryEmbedding, {maxResults, levels, collapsePassages})
      -> loadEmbeddings() once (flat typed arrays, paged by rowid)
      -> prepareQuery(): truncate to embedding_dim, normalise, subtract mean_vector if any
      -> dot product x per-row inverse norm against every row at the requested levels
      -> floor at the index's min_similarity (0.3 for a format-1 index)
  -> formatSemanticReference() + verse-text enrichment by the caller
```

The index formats: **format 1** (no `index_format` key) is full-width float32, queried with `Xenova/nomic-embed-text-v1` at fp32 - the directory name the original packs used for the nomic v1.5 weights. **Format 2** declares `vector_encoding` (`float32` | `int8`), `embedding_dim`, an optional `mean_vector`, `min_similarity`, and `query_model` / `query_model_dtype` / `query_prefix`. Anything the reader does not recognise throws, rather than ranking on a guess.

**Via `ISearchPipeline`**, the full path:

```
SearchPipelineFactory(config) -> ISearchPipeline
SearchOrchestrationService.semanticSearch({query, pipeline, ...})
  1. pipeline.search()              // embed -> vector search -> rerank; 3x candidate over-fetch
  2. fuse(results, 'linear', {alpha: 0.4})
  3. consolidate(scored, maxResults)
  4. tagRerank(...)                 // only when topic entries survive filterTopicEntries()
  5. expandTopics(...)              // topic embeddings -> their verse lists
  6. enrich                         // real verse text via IBibleRepository, reference via VerseIdHelper
  7. filter score >= minScore (default 0.15)
  8. hybrid? fuseHybridResults(semantic, keyword)   // +0.05 boost, keyword-only appended
```

Topic data is *pre-fetched by the caller* - `fetchTagStrengths` and `prefetchTopicData` on the orchestration service hit `IEnrichmentRepository` and an `ITopicalRepoProvider`, then hand plain arrays to the pure functions. The pure functions never touch a database.


Ideas search in other languages: the hosted service indexes `en` only (KJV-based ids), so `RemoteSemanticClient` never sends a `lang` filter; the apps hydrate hits by verse id in the reader's own Bible. The installed `nomic-embed-text-v1` pack and the web's in-site engines are English-only. `RemoteSemantic.isLikelyNonEnglishQuery(query, uiLanguage)` (`RemoteSemantic/englishQuery.ts`) tells the UIs when to add an "English only" notice: no Latin-script letter, or a non-English UI and none of `COMMON_ENGLISH_WORDS`. It never blocks the search.

## What core does not provide

`src/Services/Search/` contains **no runtime search code**. Every file there is an interface, a config type, or a pure function; nothing in `@bible/core` constructs an embedder, opens a vector index, or loads a reranker model.

A consumer that wants semantic search supplies its own `IEmbedder`, `IVectorSearch` and `IReranker` - typically ONNX/transformers.js locally or a hosted API - and wires them into an `ISearchPipeline`. Core's job is to define those seams and to own the pure ranking stages behind them.

When chasing a ranking bug, trace where the target verse sits after each stage - that is the fastest way to tell a bad embedding from a bad fusion weight from an over-eager consolidation.

## Gotchas

- **`IBibleSearchRepository`'s index and proximity methods are dead weight on the live path.** They are keyed `(document, division)` against `main.db`; `BibleSearchService` indexes at *module* level through `IBibleRepository` instead. `BibleSearchService` no longer takes an `IBibleSearchRepository` at all - saved searches belong to `SearchController`.
- **Core does not record what users search for.** Query logging had already been disabled for privacy, leaving a history API that always returned nothing; the whole surface - `addSearchHistory`, `getSearchHistory`, `clearSearchHistory`, `deleteOldHistory`, and the service and controller wrappers over them - has since been removed. `getSuggestions()` returns KJV spelling variants only. The `search_history` table remains declared in the schemas but is never written.
- **`getIndexStatus` never populates `lastIndexed`.** The local is declared and returned but never assigned.
- **Boolean queries need parentheses.** `SearchQueryParser.hasBooleanOperators` returns true only when the query contains one, so `faith OR hope` is a literal multi-word search while `(faith OR hope)` is a boolean one. That is deliberate - it keeps `believed not` from being read as an operator - but it is not discoverable, and the operators are matched case-insensitively so `(love and peace)` works too.
- **Bare negation returns nothing.** FTS5's `NOT` is binary, so `(NOT wicked)` has no left-hand match set to subtract from and `searchBoolean` returns `[]` rather than scanning the whole Bible. Use the binary form, `(faith NOT works)` or `(faith AND NOT works)`. (Until this was fixed, `(NOT wicked)` returned the verses that *contain* "wicked" - the exact opposite of the query.)
- **Proximity search silently skips read-only modules.** The book index is written *into the module database*, so a bundled module inside a macOS `.app` or a mounted AppImage cannot be indexed. `ensureSearchTablesExist()` returning true is not sufficient - a shipped module can carry empty index tables - so `buildBookIndex` is wrapped and `isReadOnlyDatabaseError` failures `continue` rather than throw. That module contributes no proximity results at all, with no user-visible signal.
- **Approximate matches are word forms and spelling corrections, never "any word of the query".** See "Approximate (fuzzy) matches" above. Before task 0248 the desktop default added every verse sharing any single query word (Genesis 1:1 led the approximate list for almost any query), and zero results were never corrected.
- **Regex search is O(whole Bible) in JavaScript.** FTS5 cannot do it, so `searchRegex` calls `repo.getBook()` for every book in scope and tests each verse.
- **Deduplication is by `verseId` alone, across modules.** Searching KJV and ESV together yields each verse once, from whichever module the `Map` iterated first. Insertion order therefore decides which translation the user sees.
- **`score` is nearly decorative for keyword results.** Almost every path assigns `1.0` (Strong's word-family relatives get `0.8`). Ordering comes from `rankResults`: exact before fuzzy, then an exact-phrase boost for multi-word queries, then canonical verse order.
- **Two different `SemanticSearchResult` types exist.** `SemanticSearchService` exports one and `SearchOrchestrationService` exports another; `src/index.ts` re-exports the latter as `OrchestrationSearchResult` to keep the root barrel from colliding.
- **A centred or truncated index scores on its own scale.** Similarities from a 256-d mean-centred int8 index are not comparable with raw 768-d cosine, which is why the floor comes from the index (`min_similarity`) and callers should not pass a fixed one.
- **Nothing in `src/Services/Search/` has a unit test.** `ScoreFusion`, `Consolidation`, `TopicExpansion`, `TagReranking`, and `ScoringUtils` are pure and trivially testable, and are currently not covered at all.
- **Query length is capped at three layers on purpose.** HTTP routes reject over 512 chars with a 400; each embedder calls `clampSearchQuery` as a backstop for non-route callers. Do not "simplify" this to one layer.

## See also

- [Controllers](controllers.md) - `SearchController`'s state and saved-search handling.
- [Repositories](repositories.md) - `IBibleRepository`'s FTS and interlinear methods.
- [Verse identity](verse-identity.md) - `VerseIdHelper`, used for ranges, dedup, and reference formatting.

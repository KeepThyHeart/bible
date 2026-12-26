/**
 * `@bible/core/browser` - the platform-free subset of the core package.
 *
 * ## Why this exists
 *
 * The main entry point (`index.ts`) re-exports the whole Data layer, which
 * reaches `better-sqlite3` and Node's `fs`/`path`. That is correct for the
 * Electron main process and for the web *server*, but it cannot be bundled for
 * a browser. Before this barrel existed, the web client worked around that by
 * keeping hand-maintained copies of core modules under `src/utils/`:
 * `copyTemplateEngine.ts` (a verbatim copy of CopyService), `bibleSections.ts`,
 * and `HookRegistryClient.ts`. Each carried a comment explaining that core was
 * CommonJS-only and could not be imported - and each was free to drift from the
 * original, which for the copy-template engine meant the two apps could format
 * copied verses differently.
 *
 * Everything re-exported here is pure TypeScript: no imports outside this set,
 * no filesystem, no database driver, no Node globals. It is safe in a browser
 * bundle, a web worker, an Electron renderer, and a Node script alike.
 *
 * ## Adding to this barrel
 *
 * Only add a module if it (transitively) imports nothing platform-specific.
 * `packages/core/src/__tests__/browserBarrel.test.ts` enforces that by walking
 * the import graph, so a violation fails the build rather than the browser.
 */

// --- Verse identity and book names -----------------------------------------
export { VerseIdHelper, Book } from './Data/Core/Types';
export type { VerseId, BookNumber } from './Data/Core/Types';
export type { HighlightColor } from './Data/Core/Types';

// --- Highlight palette and stored-colour helpers (Colors.ts imports only Types) ---------
export {
  HIGHLIGHT_COLOR_NAMES,
  HIGHLIGHT_COLOR_HEX,
  normalizeMarkupColor,
  markupColorName,
  isHexColor,
} from './Data/Core/Colors';

export {
  BOOK_COUNT,
  ENGLISH_BOOK_NAMES,
  ENGLISH_DISPLAY_NAMES,
  ENGLISH_SINGLE_CHAPTER_BOOKS,
  LONG_NAMES,
  MAX_CHAPTERS,
  MEDIUM_NAMES,
  NT_BOOKS,
  OT_BOOKS,
  SHORT_NAMES,
  getBookName,
  getBookNumber,
  isSingleChapterBook,
} from './Data/Core/BookNames';
export type { BookNameFormat } from './Data/Core/BookNames';
export { VERSE_COUNTS, verseCount } from './Data/Core/VerseCounts';
export * from './Data/Versification/SynodalKjv';
export * from './Data/Versification/DisplayNumbering';
export * from './Data/Core/DefaultBible';
export {
  createLookUpRegistry, lookUpAll, isLookUpCandidate, normalizeLookUpText, orderLookUpGroups, strongsEntryKey,
} from './Services/LookUp';
export type { LookUpQuery, LookUpEntry, LookUpGroup, LookUpProvider, LookUpRegistry } from './Services/LookUp';
export { FONT_CATALOG, fontCatalogEntry, offeredFonts } from './Data/Core/FontCatalog';
export type { FontCatalogEntry, FontKind, FontOrigin } from './Data/Core/FontCatalog';

// --- Reference parsing / formatting ----------------------------------------
export { ReferenceParser } from './Services/ReferenceParser';
export type { ParsedReference, IReferenceParser, ReferenceParserConfig } from './Services/ReferenceParser';

// --- Locale identity and per-language processing ----------------------------
// Shared, translation-free locale metadata (direction, script, digits) plus
// the `Localizer` interface that gives every planned locale correct
// number/date/collation/case behavior today, and a place for a language's own
// book-name table once one is drafted. See `Data/Locales/Localizer.ts`.
export {
  LOCALE_REGISTRY,
  resolveLocaleDescriptor,
  directionForTag,
  uiDirection,
  isKnownUiLocale,
} from './Data/Locales/LocaleRegistry';
export type { LocaleDescriptor, LocaleDirection, DigitSystem } from './Data/Locales/LocaleRegistry';
export {
  EnglishLocalizer,
  createIntlLocalizer,
  getLocalizer,
  registerLocalizer,
} from './Data/Locales/Localizer';
export type { Localizer, DigitFormatOptions } from './Data/Locales/Localizer';
export { parseLocaleMeta } from './Data/Locales/LocaleMetadata';
export type { LocaleMetadata, LocaleStatus } from './Data/Locales/LocaleMetadata';
// Side-effect import: registers every built-in Localizer beyond `en` (see the
// module doc). Pure data, no platform deps, so it belongs in the browser barrel too.
export { SpanishLocalizer, ChineseSimplifiedLocalizer } from './Data/Locales/registerBuiltinLocalizers';
// Multilingual reference engine (task 0077): parse, scan, suggest and format
// references in any language with locale data; languages load on demand.
export * from './Reference';

export { collapseReferences, collapseReferencesStructured } from './Services/ReferenceCollapser';
export type { CollapseOptions, CollapsedSegment } from './Services/ReferenceCollapser';

// --- Bible structure --------------------------------------------------------
export { BIBLE_SECTIONS, getBibleSection } from './Services/BibleSections';
export type { BibleSectionKey, BibleSectionInfo } from './Services/BibleSections';

// --- Copy templates ---------------------------------------------------------
export { renderTemplate, BUILTIN_TEMPLATES, exportTemplates, importTemplates } from './Services/CopyService';
export type { SavedTemplate } from './Services/CopyService';

// --- Passage formatting (copy / insert) -------------------------------------
// The whole format engine: the numbered catalog, the block-tree renderer, the
// clipboard formats and the DOM-free verse-text extraction underneath them.
// See `Services/PassageFormat/index.ts` for which export answers which need.
export * from './Services/PassageFormat';

// --- Paragraph breaks ------------------------------------------------------
// Translation paragraph markers with a shared, version-independent fallback.
export * from './Services/Paragraphs';

// --- Dictionary definition rendering ----------------------------------------
export {
  dictionaryDefinitionToHtml,
  definitionHasHtmlMarkup,
  newlinesToLineBreaks,
  readNewlineHandling,
  resolveNewlineHandling,
  NEWLINE_HANDLING_KEY,
} from './Services/DictionaryDefinitionFormatter';
export type { NewlineHandling } from './Services/DictionaryDefinitionFormatter';

// --- Verse text formatting --------------------------------------------------
// The pure half of `VerseFormatter`: raw module text + word-range metadata in,
// display HTML out (Words of Christ, divine-name small caps, OSIS strip). The
// web client's offline read path calls this so it renders exactly what the
// server does; `formatVerseText(BibleVerse)` (the model adapter) stays out.
export {
  formatVerseFields,
  stripOsisTags,
  highlightSearchTerms,
  hasWordsOfChrist,
  getFootnotes,
  parseStoredVerseFormatting,
} from './Services/VerseTextFormatter';
export type { FormattedVerse, VerseFormattingData, VerseWordRange } from './Services/VerseTextFormatter';
export * from './Settings/suppliedWords';

// --- Word indexing and interlinear cells ------------------------------------
// The English-word index space (`extractWordsWithFormatting`) that interlinear
// rows, highlights and formatting spans all address, and the cell builder that
// partitions it for the interlinear view. DOM-free, so the desktop renderer,
// the web client and Node scripts tokenise a verse identically.
export {
  extractWordsWithFormatting,
  extractWords,
  countWordsInRange,
} from './Services/WordIndexing';
export type { WordInfo } from './Services/WordIndexing';
export {
  buildInterlinearCells,
  cellsPartitionWordSpace,
  cellStrongsNumbers,
} from './Services/InterlinearCells';
export type { InterlinearWord, InterlinearCell } from './Services/InterlinearCells';

// --- Annotations (highlights, decorations, find marks, selection capture) ----
// The React-free half of verse annotation painting: per-word classes/styles
// (`wordRenderAttrs`), the verse-to-HTML producer (`renderVerseWords`), the
// extension-decoration resolver, theme colour keys and the DOM selection
// mapping. Apps keep only their framework glue (store hooks, components).
// Flat exports: no name collides with the rest of this barrel.
export * from './Annotations';

// --- Extension panel iframe RPC (task 0062, S6/K6) -----------------------------
// Host side of the extension-iframe postMessage channel, plus the manifest UI-kit
// registry it authorizes against. Structural window types only (no DOM lib), so it
// serves the desktop renderer now and the web app later.
export { IframeRpcBridge, authorizeBridgeMethod } from './Extensions/IframeRpcBridge';
export type {
  AuthorizeResult,
  BridgeContext,
  BridgeEventSource,
  BridgeHandler,
  BridgeHandlers,
  BridgeMessageEvent,
  BridgePostTarget,
  IframeRpcBridgeOptions,
} from './Extensions/IframeRpcBridge';
export { isRpcEnvelope } from './Extensions/RpcEnvelope';
export type {
  RpcEnvelope,
  RpcErrorPayload,
  RpcEvent,
  RpcRequest,
  RpcRequestId,
  RpcResponse,
} from './Extensions/RpcEnvelope';
export { ExtensionApiError, PermissionDeniedError } from './Extensions/ExtensionApiErrors';
export {
  UI_KIT_COMPONENTS,
  UI_KIT_VERSIONS,
  isUiKitVersion,
  isUiKitMethodAllowed,
  validateUiKitDeclaration,
} from './Extensions/UiKit';
export type { UiKitComponentSpec, UiKitDeclaration, UiKitVersion } from './Extensions/UiKit';
export type { ExtensionPermission } from './Extensions/Permissions';
export type { ExtensionManifest } from './Extensions/ExtensionManifest';

// --- Readable stores (framework-neutral state seam) ---------------------------
// `subscribe` + `getSnapshot`: the shape `useSyncExternalStore` (React, and
// Preact via compat) consumes. `fromZustand` adapts a desktop store,
// `fromSelector` derives a stable slice, `createStore` is a tiny value store.
export { fromZustand, fromSelector, createStore } from './Ui/ReadableStore';
export type { ReadableStore, WritableStore, ZustandLike } from './Ui/ReadableStore';

// --- Popup positioning and hover intent (used by @bible/ui Popover / HoverCard / BottomSheet) ---
export { computePopupPosition, isPopupRect } from './Ui/popupPosition';
export type {
  PopupAnchor,
  PopupAlign,
  PopupDir,
  PopupPlacement,
  PopupPoint,
  PopupPositionInput,
  PopupPositionResult,
  PopupRect,
} from './Ui/popupPosition';
export { createHoverIntent, DEFAULT_SHOW_DELAY, DEFAULT_HIDE_DELAY } from './Ui/hoverIntent';
export type { HoverIntent, HoverIntentOptions } from './Ui/hoverIntent';

// --- Content text direction ---------------------------------------------------
// Direction of a *module's* text (by its language), independent of UI locale.
export { directionForLanguage, isRtlLanguage } from './Data/Locales/TextDirection';

// --- Bidi text and direction-aware geometry (task 0076) -------------------------
export {
  FSI,
  LRI,
  RLI,
  PDI,
  isolate,
  isolateParams,
  isolateMessageParams,
  simpleMessageArgs,
  isolateReference,
  stripBidiControls,
  hasBidiControls,
} from './Ui/bidi';
export { logicalArrow, logicalSwipe, scrollStart, setScrollStart, anchorAtPointer } from './Ui/directional';
export type { LogicalStep, HorizontalScroller } from './Ui/directional';

// --- Module catalog metadata ----------------------------------------------------
// Language-free module facts: which module is the AI digest, recommended
// translations, commentary sort order, machine-authorship detection. The prose
// and notice wording stay in each app's own localization.
export {
  DIGEST_MODULE_ABBR,
  isDigestModule,
  isAiGeneratedMetadata,
  getModuleProvenanceKind,
  isAiGeneratedModule,
  RECOMMENDED_BIBLES,
  DEFAULT_COMMENTARY_PRIORITY,
  COMMENTARY_PRIORITY,
  getCommentaryPriority,
} from './Services/ModuleDescriptions';
export type { ModuleProvenanceKind, ModuleProvenanceMetadata } from './Services/ModuleDescriptions';

// --- Text truncation --------------------------------------------------------
export { truncateAtWordBoundary, TRUNCATION_ELLIPSIS } from './Services/TextTruncation';
export type { TruncatedText } from './Services/TextTruncation';

// --- Strong's numbers -------------------------------------------------------
export { StrongsNumberHelper } from './Data/Core/StrongsNumberHelper';
export type { StrongsLanguage, ParsedStrongsNumber } from './Data/Core/StrongsNumberHelper';

// --- Plugin hook registry ---------------------------------------------------
export { HookRegistry } from './Plugin/HookRegistry';
export type { FilterHandler, ActionHandler } from './Plugin/HookRegistry';

// --- Data-provider seam (task 0034) -----------------------------------------
// DTO types plus the ten Promise-returning provider interfaces - pure data
// and interface declarations, no platform dependency. See `Providers/interfaces.ts`'s
// own doc comment for what this is and why it (not the module repositories)
// is where a remote/licensed content source plugs in. Namespaced (like
// `Extensions`/`Usfm` above) because two DTO names (`SearchOptions`,
// `TopicVerseData`) collide with pre-existing, differently-shaped root
// exports (`Data/Models/Main/SavedSearch.ts`, `Services/Search/TopicExpansion.ts`) -
// a flat `export *` would be ambiguous for both.
export * as Providers from './Providers';

// --- Crypto primitives (task 0078) -------------------------------------------
// Argon2id (hash-wasm, loaded lazily), HKDF-SHA-256 and AES-256-GCM over
// WebCrypto, plus strict base64url and KDF-parameter validation. Shared by the
// backup format and, later, by account sync so both use one implementation and
// one set of test vectors. Namespaced: the names are generic.
export * as Crypto from './Crypto';

// --- Backup format v1 (task 0078) ---------------------------------------------
// The encrypted container, ZIP payload, user-table registry and restore
// planner. Namespaced because the names are generic.
export * as Backup from './Backup';

// --- Word study (pure: tokenising, stemming, word groups, rendering grouping, DTOs) ---
export * from './WordStudy';
export * from './Services/WordGroupStore';
// primaryLanguage lives in Text (KeywordMarks re-exports it too); named here so it is exported explicitly.
export { primaryLanguage } from './Text';

// --- Shared text tools (task 0089) ------------------------------------------------
// Tokenising, normalising, stemming, stop words, word/phrase matching. KeywordMarks
// re-exports normalizeToken/tokenizePhrase/primaryLanguage from here, so those are
// left out of this list to avoid duplicate `export *` names.
export {
  canonicalLanguage, tokenizeVerseWords, foldWord, foldLemma, looseTranslit, trimEdgePunctuation,
  normalizeArchaic, ARCHAIC_EN,
  porterStem, getStemmer, hasStemmer, registerStemmer,
  getStopWords, registerStopWords, isStopWord,
  findSequences, findPhraseMatches, compileTermMatcher, countForms, parseTermQuery,
} from './Text';
export type { TextWord, Stemmer, TermMatcher, TermMatcherOptions, TermMatch } from './Text';

// --- Keyword marks (task 0065) --------------------------------------------------
// The matcher, connective lexicon, decoration-layer adapter, suggestions, JSON
// validation and the set service. Pure TypeScript; both apps wrap it in a UI.
export * from './KeywordMarks';
export { UserDataKeywordSetStore, KEYWORD_OWNER, KEYWORD_COLLECTION } from './KeywordMarks/UserDataKeywordSetStore';

// --- Genealogy explorer (task 0067): DTOs, graph queries, layouts, pan/zoom ---
export * from './Genealogy';

// --- Timeline (pure model, scale, layout and store; no DOM, no database) -------
export * from './Timeline';

// --- Quiz (types, pure engine, grading, progress stores; no DOM, no database) ---
export * from './Quiz';
// --- Quiz Practice (task 0284): endless adaptive practice; pure engine, ports for text and storage ---
export * as QuizPractice from './Quiz/Practice';
// --- Explore (task 0288): guided tours and patches; pure rules, progress store, review selection ---
export * as Explore from './Explore';

// --- Cross-reference graph (task 0068) -----------------------------------------
// Types, the edge-weight formula, canon geometry, chapter-pair packing and the
// budgeted ego-graph walk. Pure; the repository-backed service and index builder
// live in the Node entry point.
export * from './Services/XrefGraph';

// --- Web user-data store (task 0084) ------------------------------------------
// In-memory `IUserDataRepository` / `IVerseLinkRepository`, backup v1 export and
// import for them, and the localStorage migration helper. Namespaced: it re-exports
// a few model names that also exist on the main barrel.
export * as UserData from './UserData';

// --- Settings registry and feature flags (task 0087) ----------------------------
// Declarative settings (schema, defaults, scope, validation), a typed store over a
// storage port, the flat field model shared with extension settings, and the
// feature-flag resolver. Pure TypeScript.
export * from './Settings';

// --- Audio Bible (task 0059) -----------------------------------------------
// The contracts (provider, TTS engine, player, manifest source, locator,
// cache, ...), the recorded-chapter manifest and index validators plus their
// JSON Schemas, and the shared registry. Pure TypeScript, no DOM.
export * from './audio';

// --- Speech recognition and recitation (task 0071) ---------------------------
export * as Speech from './speech';
export * as Recite from './recite';

// --- Reading plans (task 0073) --------------------------------------------------
// Plan engine (builder, scheduler, stock library, store over user_data_item, service).
// Namespaced: names such as `Reading`, `addDays` and `vid` are too generic for the flat barrel.
export * as ReadingPlans from './ReadingPlans';
/** Direct export (not through the namespace) so a bundle that only needs verse counts stays small (ui kit budget). */
export { versesInChapter } from './ReadingPlans/versification';
export type { ReadingPlanReminderPort, PlanReminderRule } from './ReadingPlans/reminders';

// --- Notifications and reminders engine (task 0083) -------------------------------
// Rule model (fixed times, windows, one-offs, quiet hours), DST-safe expansion,
// missed-run collapse, the settings document and the scheduler both apps run.
// Pure TypeScript; apps supply timer, presenter and state ports.
export * from './Reminders';

// --- Weights, measures and money (task 0069) -------------------------------------
// Unit registry, verse-keyed occurrences (lazy, per testament), locale packs,
// converter, anchor resolver, decoration layer and popup view model. Pure.
export * from './Measures';

// --- Asset store (task 0090) -------------------------------------------------
// Download/cache manager for large optional assets: manifest, ports (transport,
// store, registry), streaming SHA-256 and the AssetManager. Pure TypeScript.
export * from './assets';

// --- Offline packs (task 0075) -----------------------------------------------
// Pack types, planner (dependencies, sizes, fit), presets from starter packs and
// the pack runner over per-kind installers. Pure TypeScript.
export * from './offline';

// --- Similar passages (task 0070) --------------------------------------------
// Types, ranking weights/policy, match explanations, the SNB1 neighbour table
// reader and the service that picks table or live source. Pure TypeScript; the
// Node-only vector source is on the main entry.
export * from './Services/Similar';

// --- Feature modules and the app host (task 0080) ------------------------------
// The feature-module contract (data-only manifests, activation events, the flag
// off switch, contribution-point registries) and the app host built on it: app
// descriptors, the `apps` registry, activation/keep-alive state, deep links and
// the lazy platform `AppBinding`. Framework-free; views are bound per platform.
export * from './Modules';
export * from './Apps';

// Online meaning search client (bibsearch), consent record and fallback chain (task 0190).
export * as RemoteSemantic from './RemoteSemantic';

// --- Accounts and sync (task 0150) ---------------------------------------------
// End-to-end encrypted sync: contracts, crypto, tracking, engine, account client. Browser-safe.
export * as Sync from './Sync';
// Core user schema (one DDL for desktop and web) and the Memory tables it owns.
export { createUserSchema, migrateUserSchema, USER_SCHEMA_DDL, MEMORY_DDL, MEMORY_TABLES, MEMORY_IMPORT_TABLE, installMemorySchema, ensureMemoryPassagePosition } from './Data/UserSchema';
export type { MemoryTable } from './Data/UserSchema';
// Browser-safe user repositories (notes, highlights, collections, ...), for the web user-DB worker.
export * as UserRepositories from './Data/Repositories/userRepositories';

// Shared API services (task 0279)
export * from './Services/Api/ServiceError';
export * from './Services/Api/ServiceContext';
export * from './Services/Api/types';
export * from './Services/Api/rpc';
export * from './Services/Api/modules/siteSettingsModel';
export * from './Services/Api/modules/types';
export * from './Services/Api/modules/ModuleListService';
export * from './Services/Api/commentary/CommentaryService';
export * from './Services/Api/commentary/types';
// highlightSearchTerms stays internal: it clashes with Services/VerseFormatter's export.
export { cleanContent, levelCode, expandChapterOverview, stripTags, formatVerseReference, createSnippet, extractSearchMatches } from './Services/Api/commentary/text';
export * from './Services/Api/bible/BibleService';
export * from './Services/Api/dictionary/DictionaryService';
export * from './Services/Api/dictionary/strongs';
export * from './Services/Api/interlinear/InterlinearReadService';
export * from './Services/Api/interlinear/StrongsService';
export * from './Services/Api/interlinear/briefMeaning';
export * from './Services/Api/xref/CrossRefService';
export * from './Services/Api/xref/types';
export * from './Services/Api/topical/TopicalService';
export * from './Services/Api/topical/types';
export * from './Services/Api/taggraph';
export * from './Services/Api/study';
export * from './Services/Api/wordstudy';
export * from './Services/Api/quiz';
export * from './Services/Api/timeline/TimelineService';
export * from './Services/Api/xrefgraph/XrefGraphFacade';
export * from './Services/Api/registry';

// Browser (phone worker) codecs, generated SQL and migrations (task 0279 N1/N2).
// BrowserCodecs is deliberately not in Codec/index.ts (it would pull fzstd into Node).
export * from './Data/Access/Codec/BrowserCodecs';
export * from './Data/Access/Codec/defaultRegistry';
export * from './Data/Access/Codec/FflateDeflateCodec';
export * from './Data/Access/Codec/FzstdCodec';
export { getSchemaSql, getSchemaNames } from './Data/Schema/getSchemaSql';
export { getMigrations } from './Data/Migration/getMigrations';

// Signed portable packs (task 0279 round 3, K1)
export * from './Data/Packs';
// Keyword and Strong's search shaping shared by the web route and the phone worker (task 0279 round 3, S2)
export * from './Services/Api/search/SearchApiService';


// Re-export @bible/core for ESM compatibility
// @bible/core is CJS, and Node.js ESM can't do named imports from CJS.
// This file uses createRequire to bridge the gap.
// Type-only imports work fine (erased at compile time), so we re-export types separately.
import { createRequire } from 'module';
import type {
  BibleBookRepository as BibleBookRepositoryType,
  ModuleMetadataRepository as ModuleMetadataRepositoryType,
  BibleRepository as BibleRepositoryType,
  CommentaryRepository as CommentaryRepositoryType,
  DictionaryRepository as DictionaryRepositoryType,
  BibleSearchRepository as BibleSearchRepositoryType,
  BibleSearchService as BibleSearchServiceType,
  SearchController as SearchControllerType,
  SemanticSearchService as SemanticSearchServiceType,
  VerseIdHelper as VerseIdHelperType,
  VerseOfTheDayService as VerseOfTheDayServiceType,
  CrossReferenceRepository as CrossReferenceRepositoryType,
  TopicalIndexRepository as TopicalIndexRepositoryType,
  TagGraphRepository as TagGraphRepositoryType,
  EnrichmentRepository as EnrichmentRepositoryType,
  WordFamilyService as WordFamilyServiceType,
  WordStudyService as WordStudyServiceType,
  StrongsNumberHelper as StrongsNumberHelperType,
  applyMainFacetPreference as applyMainFacetPreferenceType,
  resolveScoringConfig as resolveScoringConfigType,
  fuse as fuseType,
  consolidate as consolidateType,
  expandTopics as expandTopicsType,
  tagRerank as tagRerankType,
  formatVerseText as formatVerseTextType,
  stripOsisTags as stripOsisTagsType,
  extractMeaningfulTerms as extractMeaningfulTermsType,
  filterTopicEntries as filterTopicEntriesType,
  resolveTopicSources as resolveTopicSourcesType,
  HookRegistry as HookRegistryType,
  PluginLoader as PluginLoaderType,
  BibleViewService as BibleViewServiceType,
  SearchOrchestrationService as SearchOrchestrationServiceType,
  clampSearchQuery as clampSearchQueryType,
  readNewlineHandling as readNewlineHandlingType,
  looseTranslit as looseTranslitType,
} from '@bible/core';
import type {
  XrefGraphService as XrefGraphServiceType,
  XrefGraphIndexBuilder as XrefGraphIndexBuilderType,
} from '@bible/core';
import type { Explore as ExploreNs, encodeChapterArcs as encodeChapterArcsType, mergeCatalogs as mergeCatalogsType } from '@bible/core/browser';
import type {
  createFeatureFlags as createFeatureFlagsType,
  parseFlagOverrides as parseFlagOverridesType,
  FeatureFlagName as FeatureFlagNameType,
  FeatureFlags as FeatureFlagsType,
} from '@bible/core/browser';

import type {
  createFeatureModuleHost as createFeatureModuleHostType,
  parseFeatureModuleOverrides as parseFeatureModuleOverridesType,
  createStandardPoints as createStandardPointsType,
  standardPointList as standardPointListType,
  validateBuiltinManifest as validateBuiltinManifestType,
  FeatureModuleManifest as FeatureModuleManifestType,
  FeatureModuleHost as FeatureModuleHostType,
  StandardPoints as StandardPointsType,
} from '@bible/core/browser';

export type FeatureModuleManifest = FeatureModuleManifestType;
export type FeatureModuleHost = FeatureModuleHostType;
export type StandardPoints = StandardPointsType;
export type FeatureFlagName = FeatureFlagNameType;
export type FeatureFlags = FeatureFlagsType;

const require = createRequire(import.meta.url);
const core = require('@bible/core');
const coreBrowser = require('@bible/core/browser');

export const BibleBookRepository: typeof BibleBookRepositoryType = core.BibleBookRepository;
export const ModuleMetadataRepository: typeof ModuleMetadataRepositoryType = core.ModuleMetadataRepository;
export const BibleRepository: typeof BibleRepositoryType = core.BibleRepository;
export const CommentaryRepository: typeof CommentaryRepositoryType = core.CommentaryRepository;
export const DictionaryRepository: typeof DictionaryRepositoryType = core.DictionaryRepository;
export const BibleSearchRepository: typeof BibleSearchRepositoryType = core.BibleSearchRepository;
export const BibleSearchService: typeof BibleSearchServiceType = core.BibleSearchService;
export const SearchController: typeof SearchControllerType = core.SearchController;
export const SemanticSearchService: typeof SemanticSearchServiceType = core.SemanticSearchService;
export const VerseIdHelper: typeof VerseIdHelperType = core.VerseIdHelper;
export const getProvenanceAttribution: (metadata: unknown) => string | null = core.getProvenanceAttribution;
export const VerseOfTheDayService: typeof VerseOfTheDayServiceType = core.VerseOfTheDayService;
export const CrossReferenceRepository: typeof CrossReferenceRepositoryType = core.CrossReferenceRepository;
export const TopicalIndexRepository: typeof TopicalIndexRepositoryType = core.TopicalIndexRepository;
export const TagGraphRepository: typeof TagGraphRepositoryType = core.TagGraphRepository;
export const EnrichmentRepository: typeof EnrichmentRepositoryType = core.EnrichmentRepository;
export const WordFamilyService: typeof WordFamilyServiceType = core.WordFamilyService;
export const WordStudyService: typeof WordStudyServiceType = core.WordStudyService;
export const StrongsNumberHelper: typeof StrongsNumberHelperType = core.StrongsNumberHelper;
export const applyMainFacetPreference: typeof applyMainFacetPreferenceType = core.applyMainFacetPreference;
export const resolveScoringConfig: typeof resolveScoringConfigType = core.resolveScoringConfig;
export const fuse: typeof fuseType = core.fuse;
export const consolidate: typeof consolidateType = core.consolidate;
export const expandTopics: typeof expandTopicsType = core.expandTopics;
export const tagRerank: typeof tagRerankType = core.tagRerank;
export const formatVerseText: typeof formatVerseTextType = core.formatVerseText;
export const stripOsisTags: typeof stripOsisTagsType = core.stripOsisTags;
export const extractMeaningfulTerms: typeof extractMeaningfulTermsType = core.extractMeaningfulTerms;
export const filterTopicEntries: typeof filterTopicEntriesType = core.filterTopicEntries;
export const resolveTopicSources: typeof resolveTopicSourcesType = core.resolveTopicSources;
export const HookRegistry: typeof HookRegistryType = core.HookRegistry;
export const PluginLoader: typeof PluginLoaderType = core.PluginLoader;
export const BibleViewService: typeof BibleViewServiceType = core.BibleViewService;
export const SearchOrchestrationService: typeof SearchOrchestrationServiceType = core.SearchOrchestrationService;
export const clampSearchQuery: typeof clampSearchQueryType = core.clampSearchQuery;
export const MAX_SEARCH_QUERY_CHARS: number = core.MAX_SEARCH_QUERY_CHARS;
export const readNewlineHandling: typeof readNewlineHandlingType = core.readNewlineHandling;
export const looseTranslit: typeof looseTranslitType = core.looseTranslit;

// Cross-reference graph (task 0068). The service and index builder are Node-side; the byte encoder is in the pure browser barrel.
export const XrefGraphService: typeof XrefGraphServiceType = core.XrefGraphService;
export const XrefGraphIndexBuilder: typeof XrefGraphIndexBuilderType = core.XrefGraphIndexBuilder;
export const ExploreContentService: typeof ExploreNs.ExploreContentService = coreBrowser.Explore.ExploreContentService;
export type ExploreContentService = ExploreNs.ExploreContentService;
export const encodeChapterArcs: typeof encodeChapterArcsType = coreBrowser.encodeChapterArcs;
export const mergeCatalogs: typeof mergeCatalogsType = coreBrowser.mergeCatalogs;

// Feature flags (task 0087) come from the platform-free browser barrel: it is pure logic
// shared with both apps, and requiring it avoids loading the Data layer for config code.
export const createFeatureFlags: typeof createFeatureFlagsType = coreBrowser.createFeatureFlags;
export const parseFlagOverrides: typeof parseFlagOverridesType = coreBrowser.parseFlagOverrides;
export const FEATURE_FLAG_NAMES: readonly FeatureFlagNameType[] = coreBrowser.FEATURE_FLAG_NAMES;

// Feature modules (task 0113): pure logic from the browser barrel, like the flags above.
export const createFeatureModuleHost: typeof createFeatureModuleHostType = coreBrowser.createFeatureModuleHost;
export const parseFeatureModuleOverrides: typeof parseFeatureModuleOverridesType = coreBrowser.parseFeatureModuleOverrides;
export const createStandardPoints: typeof createStandardPointsType = coreBrowser.createStandardPoints;
export const standardPointList: typeof standardPointListType = coreBrowser.standardPointList;
export const validateBuiltinManifest: typeof validateBuiltinManifestType = coreBrowser.validateBuiltinManifest;

// Core API services (task 0279): `@bible/core` is CJS, so these come through the same require bridge.
import type {
  BibleService as BibleServiceType,
  CommentaryService as CommentaryServiceType,
  DictionaryService as DictionaryServiceType,
  InterlinearReadService as InterlinearReadServiceType,
  StrongsService as StrongsServiceType,
  CrossRefService as CrossRefServiceType,
  TopicalService as TopicalServiceType,
  TagGraphService as TagGraphServiceType,
  StudyOverviewService as StudyOverviewServiceType,
  ModuleListService as ModuleListServiceType,
  SearchApiService as SearchApiServiceType,
  WordStudyFacade as WordStudyFacadeType,
  QuizContentService as QuizContentServiceType,
  TimelineService as TimelineServiceType,
  XrefGraphFacade as XrefGraphFacadeType,
  ServiceError as ServiceErrorType,
  fail as failType,
  plainVerseTexts as plainVerseTextsType,
  createServices as createServicesType,
  parseEntityCategories as parseEntityCategoriesType,
  parseSubject as parseSubjectType,
  parseOverviewOptions as parseOverviewOptionsType,
  parseOccurrenceQuery as parseOccurrenceQueryType,
  parseRanges as parseRangesType,
  listParam as listParamType,
  checkEgoOptions as checkEgoOptionsType,
  WEB_LIMITS as WEB_LIMITSType,
  WEB_WORD_STUDY_LIMITS as WEB_WORD_STUDY_LIMITSType,
  MAX_QUIZ_RANGES as MAX_QUIZ_RANGESType,
  Services as ServicesType,
  ServiceExtras as ServiceExtrasType,
  ServiceContext as ServiceContextType,
} from '@bible/core';
export const BibleService: typeof BibleServiceType = core.BibleService;
export type BibleService = BibleServiceType;
export const CommentaryService: typeof CommentaryServiceType = core.CommentaryService;
export type CommentaryService = CommentaryServiceType;
export const DictionaryService: typeof DictionaryServiceType = core.DictionaryService;
export type DictionaryService = DictionaryServiceType;
export const InterlinearReadService: typeof InterlinearReadServiceType = core.InterlinearReadService;
export type InterlinearReadService = InterlinearReadServiceType;
export const StrongsService: typeof StrongsServiceType = core.StrongsService;
export type StrongsService = StrongsServiceType;
export const CrossRefService: typeof CrossRefServiceType = core.CrossRefService;
export type CrossRefService = CrossRefServiceType;
export const TopicalService: typeof TopicalServiceType = core.TopicalService;
export type TopicalService = TopicalServiceType;
export const TagGraphService: typeof TagGraphServiceType = core.TagGraphService;
export type TagGraphService = TagGraphServiceType;
export const StudyOverviewService: typeof StudyOverviewServiceType = core.StudyOverviewService;
export type StudyOverviewService = StudyOverviewServiceType;
export const ModuleListService: typeof ModuleListServiceType = core.ModuleListService;
export type ModuleListService = ModuleListServiceType;
export const SearchApiService: typeof SearchApiServiceType = core.SearchApiService;
export type SearchApiService = SearchApiServiceType;
export const WordStudyFacade: typeof WordStudyFacadeType = core.WordStudyFacade;
export type WordStudyFacade = WordStudyFacadeType;
export const QuizContentService: typeof QuizContentServiceType = core.QuizContentService;
export type QuizContentService = QuizContentServiceType;
export const TimelineService: typeof TimelineServiceType = core.TimelineService;
export type TimelineService = TimelineServiceType;
export const XrefGraphFacade: typeof XrefGraphFacadeType = core.XrefGraphFacade;
export type XrefGraphFacade = XrefGraphFacadeType;
export const ServiceError: typeof ServiceErrorType = core.ServiceError;
export type ServiceError = ServiceErrorType;
export const fail: typeof failType = core.fail;
export const plainVerseTexts: typeof plainVerseTextsType = core.plainVerseTexts;
export const createServices: typeof createServicesType = core.createServices;
export const parseEntityCategories: typeof parseEntityCategoriesType = core.parseEntityCategories;
export const parseSubject: typeof parseSubjectType = core.parseSubject;
export const parseOverviewOptions: typeof parseOverviewOptionsType = core.parseOverviewOptions;
export const parseOccurrenceQuery: typeof parseOccurrenceQueryType = core.parseOccurrenceQuery;
export const parseRanges: typeof parseRangesType = core.parseRanges;
export const listParam: typeof listParamType = core.listParam;
export const checkEgoOptions: typeof checkEgoOptionsType = core.checkEgoOptions;
export const WEB_LIMITS: typeof WEB_LIMITSType = core.WEB_LIMITS;
export const WEB_WORD_STUDY_LIMITS: typeof WEB_WORD_STUDY_LIMITSType = core.WEB_WORD_STUDY_LIMITS;
export const MAX_QUIZ_RANGES: typeof MAX_QUIZ_RANGESType = core.MAX_QUIZ_RANGES;
export type Services = ServicesType;
export type ServiceExtras = ServiceExtrasType;
export type ServiceContext = ServiceContextType;
export const strongsHelpers = {
  strongsLanguageOf: core.strongsLanguageOf as typeof import('@bible/core').strongsLanguageOf,
  parseStrongsKeyInput: core.parseStrongsKeyInput as typeof import('@bible/core').parseStrongsKeyInput,
  parseStrongsHead: core.parseStrongsHead as typeof import('@bible/core').parseStrongsHead,
  hebrewLemma: core.hebrewLemma as typeof import('@bible/core').hebrewLemma,
  looseStrongsMatches: core.looseStrongsMatches as typeof import('@bible/core').looseStrongsMatches,
};
export type { StrongsHead } from '@bible/core';

/**
 * The repository-construction half of the M11 seam (task 0026, "Swappable
 * Data Access", revision 2). See `ModuleStore.ts` for the connection half.
 *
 * ## Why there is deliberately NO generic `IModuleRepository`
 *
 * It is tempting to read "swap the factory" as "collapse the repositories
 * into one interface and give it a back end." That would be the wrong move,
 * and this design explicitly rejects it. The per-type interfaces that exist
 * today - `IBibleRepository`, `IDictionaryRepository`, `ICommentaryRepository`,
 * `IBookRepository`, `ITopicalIndexRepository`, `ICrossReferenceRepository`,
 * `ITagGraphRepository` - stay, unmerged, and {@link IModuleRepositoryFactory}
 * hands back whichever one the caller asked for. The reason is that the
 * storage scheme is not guaranteed to be uniform across module types: a
 * dictionary could ship as a flat CSV, a Bible never could (it needs the
 * verse-id index SQLite gives for free). A single `IModuleRepository`
 * interface wide enough to cover both would either leak SQL-shaped concepts
 * into a CSV reader or squash Bible's needs down to the CSV reader's level.
 *
 * What *is* shared is implementation, not interface. Every SQLite-backed
 * repository shares the same paging, the same `module_info` read, the same
 * parameter binding and the same row-mapping ceremony - see
 * `Data/Repositories/BaseModuleRepository.ts`, which every content repository
 * already extends. A CSV or JSON factory simply would not extend it. That is
 * the correct line: shared base classes inside one storage family; separate
 * public interfaces across module types.
 *
 * `ModuleRepositoryByType` is the ONLY thing that ties the per-type
 * interfaces together, and it ties them by name, not by a shared supertype.
 */

import type { ICodecRegistry } from './Codec/IContentCodec';
import type { ModuleCapabilities } from './Capabilities';
import type { RuntimeEnvironment } from './IKeywordIndexProvider';
import type { IModuleConnection } from './ModuleStore';
import type { ModuleType } from '../Core/Types';
import type { IBibleRepository } from '../Repositories/IBibleRepository';
import type { ICommentaryRepository } from '../Repositories/ICommentaryRepository';
import type { IDictionaryRepository } from '../Repositories/IDictionaryRepository';
import type { IBookRepository } from '../Repositories/IBookRepository';
import type { ITopicalIndexRepository } from '../Repositories/ITopicalIndexRepository';
import type { ICrossReferenceRepository } from '../Repositories/ICrossReferenceRepository';
import type { ITagGraphRepository } from '../Repositories/ITagGraphRepository';
import type { ITimelineRepository } from '../Repositories/ITimelineRepository';
import type { IQuizRepository } from '../Repositories/IQuizRepository';
import type { IExploreRepository } from '../Repositories/IExploreRepository';

/**
 * Every module type that has both a real content repository AND a public
 * interface for it today. Checked against `Data/Repositories/` and
 * `ModuleType` (`Data/Core/Types.ts`) as of this subtask: `devotional` and
 * `lexicon` are real `ModuleType`s but have no dedicated repository class
 * (dictionaries cover `lexicon` at the `DictionaryRepository` level; nothing
 * implements `devotional` yet), so neither appears here - there is nothing
 * for a factory to construct. `tagGraph` is included because `TagGraphRepository`
 * / `ITagGraphRepository` are a real, implemented content repository, even
 * though `TagGraphRepository` does not extend `BaseModuleRepository` (it has
 * no `module_info`-shaped identity block the way the other six do).
 */
export interface ModuleRepositoryByType {
  bible: IBibleRepository;
  commentary: ICommentaryRepository;
  dictionary: IDictionaryRepository;
  book: IBookRepository;
  topicalIndex: ITopicalIndexRepository;
  crossRef: ICrossReferenceRepository;
  tagGraph: ITagGraphRepository;
  timeline: ITimelineRepository;
  quiz: IQuizRepository;
  explore: IExploreRepository;
}

/**
 * Constructs a `ModuleRepositoryByType[K]` over an already-open
 * {@link IModuleConnection}. A factory may support ONE module type, or
 * several - nothing requires a back end to cover the whole library.
 */
export interface IModuleRepositoryFactory {
  /** 'sqlite', 'csv-dictionary', 'json-bible', ... */
  readonly id: string;
  supports<K extends keyof ModuleRepositoryByType>(conn: IModuleConnection, type: K): boolean;
  create<K extends keyof ModuleRepositoryByType>(
    conn: IModuleConnection,
    type: K,
    codecs: ICodecRegistry
  ): ModuleRepositoryByType[K] | null;
  capabilities(conn: IModuleConnection, env: RuntimeEnvironment): ModuleCapabilities;
}

/**
 * Maps a `ModuleType` (the published module-FILE taxonomy - what
 * `module_metadata.module_type` and a module's filename prefix carry) onto
 * the narrower key {@link IModuleRepositoryFactory} uses
 * ({@link ModuleRepositoryByType}). The two diverge exactly where
 * `ModuleRepositoryByType`'s own doc comment says they do: `lexicon` shares
 * `dictionary`'s repository (both are dictionary-shaped content), and
 * `devotional` has no repository class to construct at all yet. A caller
 * that discovers or indexes a module by its `ModuleType` (module detection,
 * keyword indexing - task 0034, finishing M11) uses this instead of
 * repeating the mapping inline at each call site.
 *
 * `null` means "this module type has no factory-constructible repository" -
 * never an error; every caller of this function already treats that as a
 * normal no-op (see `moduleDetector.ts`'s and `KeywordIndexService.ts`'s own
 * `'book' | 'devotional' | 'tag_graph'` / `'cross_reference' | 'tag_graph' |
 * 'devotional'` branches, which predate this helper and reflect the same
 * fact).
 */
export function moduleRepositoryTypeFor(moduleType: ModuleType): keyof ModuleRepositoryByType | null {
  switch (moduleType) {
    case 'bible':
      return 'bible';
    case 'commentary':
      return 'commentary';
    case 'dictionary':
    case 'lexicon':
      return 'dictionary';
    case 'book':
      return 'book';
    case 'topical_index':
      return 'topicalIndex';
    case 'cross_reference':
      return 'crossRef';
    case 'tag_graph':
      return 'tagGraph';
    case 'timeline':
      return 'timeline';
    case 'quiz':
      return 'quiz';
    case 'explore':
      return 'explore';
    case 'devotional':
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Why `IBibleSearchRepository` and `IBibleBookRepository` have no factory
// entry (task 0034, 0029 design doc §03/§04 S3c - "give each either a
// factory entry or an explicit, documented reason why not").
//
// `IModuleRepositoryFactory`/`IModuleStore` exist to make the storage scheme
// BEHIND A MODULE FILE swappable - a Bible, a commentary, a dictionary, ...
// one open connection per installed module. Both of these repositories
// instead read `main.db`, the single shared application database that is
// not a "module" in that sense at all (no `module_info`, no per-file
// identity, one instance for the whole app, opened once at startup - see
// `IBibleSearchRepository.ts`'s own doc comment for what it covers today:
// saved searches and search history; `IBibleBookRepository.ts` covers Bible
// book/chapter metadata the same way). There is nothing here for a second
// storage scheme to swap - a document store or a remote mirror still needs
// exactly one `main.db`-shaped place to keep saved searches and book
// metadata, however the MODULE content ends up stored - so folding either
// interface into `ModuleRepositoryByType` would misrepresent what the
// factory abstracts over. Every construction site for these two
// (`apps/web/server/DatabaseManager.ts`, `apps/desktop/electron/services/
// sharedMainDb.ts`, `apps/desktop/electron/ipc/collectionHandlers.ts`,
// `apps/desktop/electron/ipc/searchHandlers.ts`) keeps constructing them
// directly (`new BibleBookRepository(mainDb)` / `new
// BibleSearchRepository(mainDb)`) and points back to this comment instead of
// routing through the factory.
// ---------------------------------------------------------------------------

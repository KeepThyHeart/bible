import { existsSync } from 'fs';
import log from 'electron-log';
import { getSharedModuleMetadataRepo } from './sharedMainDb';
import { resolveModulePath } from '../utils/appPaths';
import { createRegistrySqlFactory } from './ModuleDatabaseRegistry';
import { dedupeMissingModuleLogs, type ModuleDiagnosis } from '../ipc/moduleErrors';
import { isModuleScanRunning, whenModuleScanSettled } from './moduleScan';
import {
  ModuleLoader as CoreModuleLoader,
  SqliteModuleStore,
  SqliteModuleRepositoryFactory,
  moduleRepositoryFactoryFor,
  nodeCodecRegistry,
} from '@bible/core';
import type {
  ModuleRepositoryByType,
  ModuleConnectionFactory,
  ICodecRegistry,
  BibleRepository,
  CommentaryRepository,
  DictionaryRepository,
  BookRepository,
  TopicalIndexRepository,
  CrossReferenceRepository,
  TagGraphRepository,
  TimelineRepository,
  QuizRepository,
} from '@bible/core';

/**
 * One `SqliteModuleRepositoryFactory` and one codec registry, shared by
 * every desktop `ModuleLoader` instance (task 0034, finishing M11's
 * construction migration - this is the same "cheap to construct, share it"
 * posture `apps/web/server/DatabaseManager.ts` already takes with its own
 * instances of these two).
 */
const repositoryFactory = new SqliteModuleRepositoryFactory();
const codecs: ICodecRegistry = nodeCodecRegistry();

/**
 * `IModuleRepositoryFactory.create()` (and so `moduleRepositoryFactoryFor()`)
 * is typed to hand back the per-type INTERFACE (`IBibleRepository`, ...) -
 * deliberately, per M11's design doc, so a caller of the factory abstraction
 * never depends on a concrete repository's extra surface. Every caller of
 * THIS class, unchanged by task 0034, was written against the CONCRETE class
 * (`BibleRepository`, not `IBibleRepository`) - matching every other desktop
 * file that already imports these types directly, and the extension bridges
 * (`extensions/bridges/*.ts`), whose `deps` interfaces name the concrete
 * classes too. This maps each `ModuleRepositoryByType` key to the concrete
 * class `SqliteModuleRepositoryFactory` is KNOWN to build for it - matching
 * `apps/web/server/DatabaseManager.ts`'s own `asConcreteFactory` for exactly
 * the same reason - so this class can keep returning the concrete type its
 * six callers already depend on.
 */
interface ConcreteModuleRepositoryByType {
  bible: BibleRepository;
  commentary: CommentaryRepository;
  dictionary: DictionaryRepository;
  book: BookRepository;
  topicalIndex: TopicalIndexRepository;
  crossRef: CrossReferenceRepository;
  tagGraph: TagGraphRepository;
  timeline: TimelineRepository;
  quiz: QuizRepository;
}

function asConcreteFactory<K extends keyof ModuleRepositoryByType>(
  factory: ModuleConnectionFactory<ModuleRepositoryByType[K]>
): ModuleConnectionFactory<ConcreteModuleRepositoryByType[K]> {
  return factory as unknown as ModuleConnectionFactory<ConcreteModuleRepositoryByType[K]>;
}

/**
 * Desktop-specific ModuleLoader that wraps the core ModuleLoader with
 * Electron platform bindings (electron-log, better-sqlite3, app paths).
 *
 * Task 0026, revision 2, subtask M11: internally this builds a
 * `SqliteModuleStore` (driven by the same `ModuleDatabaseRegistry`-backed
 * SQLite driver the old `sqlFactory` used).
 *
 * Task 0034 (finishing M11): the constructor's second parameter changed
 * from a raw `createRepo: (db: ISql) => TRepo` callback to `repoType: K`, a
 * key of `ModuleRepositoryByType` - every one of this class's six callers
 * passed exactly `(db) => new XRepository(db)` (or, for `'commentary'`,
 * with `codecs` already defaulted internally), which is now `moduleType`'s
 * own `X` looked up through the shared `IModuleRepositoryFactory` seam
 * instead of hand-rolled per call site. `TRepo` is now derived from `K`
 * (`ModuleRepositoryByType[K]`) rather than an independent type parameter -
 * every caller already constructed exactly that concrete class, so nothing
 * observable changes; see `ipc/bibleHandlers.ts` and its five siblings for
 * the updated call sites.
 *
 * A fourth, optional `readonly` parameter was added as a same-day follow-up
 * fix to M11's own commit, once independent verification caught what the
 * subtask's own "no production write path remains" check had missed: the
 * core `ModuleLoader`'s new `readonly: true` default is correct for every
 * OTHER desktop module type, but not for `'bible'`. `BibleRepository
 * .buildBookIndex()` - the book-level proximity ("word within N of word")
 * search index - still writes lazily into the module's own file on first
 * use; M3/M5 (task 0026, revision 2) deliberately left this path unmigrated
 * ("searchProximity ... deliberately NOT routed through the registry" - see
 * those subtasks' own notes), so it is a real, live, still-necessary write
 * path, not a leftover the M11 grep-for-write-methods check should have
 * ignored. `ipc/bibleHandlers.ts` passes `readonly: false` explicitly for
 * exactly this reason - see that file's own comment at its one call site.
 * Reproduced directly before this fix: opening a real installed Bible module
 * read-only and attempting the same `INSERT INTO book_search_index` write
 * `buildBookIndex()` performs throws `attempt to write a readonly database`;
 * `BibleSearchService`'s proximity-search caller catches exactly that error
 * and silently skips the module (`isReadOnlyDatabaseError(e)`) rather than
 * failing the whole query - so the regression this fixes was never a crash,
 * only a silent, total loss of proximity-search results for every Bible
 * module on desktop, which no existing test happened to cover (there is no
 * `buildBookIndex`/`searchProximity`/`book_search_index` test anywhere under
 * `apps/desktop/electron`).
 *
 * @example
 * ```typescript
 * const loader = new ModuleLoader('commentary', 'commentary');
 * await loader.ensure('mhc');       // opens (may await), caches
 * const repo = loader.get('mhc');   // cache hit - sync, cheap, safe in a loop
 * loader.closeAll();                // on app shutdown
 * ```
 */
export class ModuleLoader<K extends keyof ModuleRepositoryByType> {
  private core: CoreModuleLoader<ConcreteModuleRepositoryByType[K]>;
  private readonly moduleType: string;

  /** Every loader created in this process, so an uninstall can drop a module from all of them. */
  private static readonly instances = new Set<{ evict(abbreviation: string): void }>();

  /**
   * Be told whenever {@link evictEverywhere} runs: an install, an in-place
   * update or an uninstall of `abbreviation`. For code that holds a module's
   * repository outside a loader (the search service keeps its Bible and the
   * Strong's dictionaries for the life of the process), so it can drop the
   * handle the registry is about to close and reopen the module on next use.
   * Returns a function that removes the listener.
   */
  static onEvict(listener: (abbreviation: string) => void): () => void {
    const entry = { evict: listener };
    ModuleLoader.instances.add(entry);
    return () => {
      ModuleLoader.instances.delete(entry);
    };
  }

  /** Evict `abbreviation` from every loader (closes connections). Used when a module is installed, updated or uninstalled. */
  static evictEverywhere(abbreviation: string): void {
    for (const l of ModuleLoader.instances) {
      try {
        l.evict(abbreviation);
      } catch {
        // best effort
      }
    }
  }

  /**
   * @param moduleType - Expected module type string (e.g., 'bible', 'commentary')
   * @param repoType - Which `ModuleRepositoryByType` key this loader
   *   constructs - `moduleType` and `repoType` name the same content but do
   *   not always spell it the same way (`'cross_reference'` vs `'crossRef'`,
   *   `'topical_index'` vs `'topicalIndex'`); both are required because
   *   `moduleType` is also the string `module_metadata.module_type` stores.
   * @param onRepoCreated - Optional callback after a repo is created (e.g., for ensureSearchTablesExist)
   * @param readonly - Whether module connections open read-only. Defaults to
   *   `true` (matches the core `ModuleLoader`'s own default - see this
   *   class's doc comment for why `'bible'` is the one caller that must
   *   override it to `false` today).
   */
  constructor(
    moduleType: string,
    repoType: K,
    onRepoCreated?: (repo: ConcreteModuleRepositoryByType[K], abbreviation: string) => void,
    readonly?: boolean
  ) {
    // The store's driver delegates to ModuleDatabaseRegistry so every module
    // DB connection - whether opened via abbreviation (this class) or
    // numeric moduleId (studyHandlers) - shares a single handle owned by the
    // registry.
    ModuleLoader.instances.add(this);
    this.moduleType = moduleType;
    const store = new SqliteModuleStore(createRegistrySqlFactory(moduleType));

    this.core = new CoreModuleLoader<ConcreteModuleRepositoryByType[K]>({
      moduleType,
      metadataRepo: getSharedModuleMetadataRepo(),
      pathResolver: { resolveModulePath },
      store,
      factory: asConcreteFactory<K>(moduleRepositoryFactoryFor(repositoryFactory, repoType, codecs)),
      readonly,
      onRepoCreated,
      fileExists: existsSync,
      // A module whose file is gone is re-checked after the core's 30 s negative
      // cache expires; log that condition once per session, not every 30 s.
      logger: dedupeMissingModuleLogs(log),
    });
  }

  /**
   * Ensure a repository is loaded and cached for the given module
   * abbreviation - opening it if it is not already cached. Call this once
   * per module, before the (synchronous) `get()` reads that follow it - see
   * `@bible/core`'s `ModuleLoader.ensure()`/`.get()` doc comment (task 0034).
   */
  async ensure(abbreviation: string): Promise<ConcreteModuleRepositoryByType[K] | null> {
    const repo = await this.core.ensure(abbreviation);
    if (repo || !isModuleScanRunning()) return repo;
    // A miss while the startup scan is still registering module files may
    // just mean this one has not been reached yet (see moduleScan.ts): wait
    // for the scan, forget the miss, and look again.
    await whenModuleScanSettled();
    this.core.evict(abbreviation);
    return this.core.ensure(abbreviation);
  }

  /**
   * Get an already-cached repository for the given module abbreviation.
   * Returns null on a cache miss - call `ensure()` first to load one.
   */
  get(abbreviation: string): ConcreteModuleRepositoryByType[K] | null {
    return this.core.get(abbreviation);
  }

  /** Get all currently loaded repositories. */
  getAll(): Map<string, ConcreteModuleRepositoryByType[K]> {
    return this.core.getAll();
  }

  /**
   * Evict a single module from the cache and close its database connection.
   * Useful after a module has been reinstalled or updated on disk.
   */
  evict(abbreviation: string): void {
    this.core.evict(abbreviation);
  }

  /**
   * Why `get()`/`ensure()` came back null: no metadata row, or a row whose
   * file is absent from disk. Cheap (one indexed lookup + stat); used to pick
   * the `module_missing` vs `not_found` IPC code.
   */
  diagnose(abbreviation: string): { status: ModuleDiagnosis; databasePath?: string } {
    try {
      const meta = getSharedModuleMetadataRepo().getByAbbreviation(abbreviation);
      if (!meta || meta.moduleType !== this.moduleType) return { status: 'no_metadata' };
      const databasePath = resolveModulePath(meta.databasePath);
      return existsSync(databasePath) ? { status: 'ok', databasePath } : { status: 'file_missing', databasePath };
    } catch {
      return { status: 'no_metadata' };
    }
  }

  /** Close all database connections. Call on app shutdown. */
  closeAll(): void {
    this.core.closeAll();
  }
}

/**
 * `ModuleSource` (core `ServiceContext.modules`) over the pool and the in-memory registry. Services are synchronous,
 * so every file is already in the pool and opening it is a synchronous sahpool call: no `ensure()` step as on desktop.
 * Only usable modules are visible; `unsupported` and `invalid` files never reach a service.
 */
import type { ModuleSource } from '@bible/core/browser';
import type { ModuleMetadata, ModuleRepositoryByType, ModuleType } from './coreDeep';
import type { LocalRegistry } from './localRegistry';
import type { ModulePool, RepoType } from './modulePool';

/** Which registry module types a repository type serves (`lexicon` shares the dictionary repository). */
const MODULE_TYPES_FOR: Record<RepoType, ModuleType[]> = {
  bible: ['bible'],
  commentary: ['commentary'],
  dictionary: ['dictionary', 'lexicon'],
  book: ['book'],
  topicalIndex: ['topical_index'],
  crossRef: ['cross_reference'],
  tagGraph: ['tag_graph'],
  timeline: ['timeline'],
  quiz: ['quiz'],
  explore: ['explore'],
};

export class LocalModuleSource implements ModuleSource {
  constructor(
    private readonly registry: LocalRegistry,
    private readonly pool: ModulePool,
  ) {}

  list(type: ModuleType): ModuleMetadata[] {
    return this.registry.metadata.getByType(type);
  }

  listAll(): ModuleMetadata[] {
    return this.registry.metadata.getAll();
  }

  repo<K extends keyof ModuleRepositoryByType>(type: K, abbr: string): ModuleRepositoryByType[K] | null {
    for (const moduleType of MODULE_TYPES_FOR[type]) {
      const file = this.registry.fileFor(moduleType, abbr);
      if (file) return this.pool.repo(file, type);
    }
    return null;
  }

  single<K extends 'tagGraph' | 'timeline'>(type: K): ModuleRepositoryByType[K] | null {
    for (const moduleType of MODULE_TYPES_FOR[type]) {
      const file = this.registry.firstFile(moduleType);
      if (file) return this.pool.repo(file, type);
    }
    return null;
  }

  dictionary(name: string): ModuleRepositoryByType['dictionary'] | null {
    for (const moduleType of MODULE_TYPES_FOR.dictionary) {
      const file = this.registry.fileForName(moduleType, name);
      if (file) return this.pool.repo(file, 'dictionary');
    }
    return null;
  }

  books(): ReturnType<ModuleSource['books']> {
    return this.registry.books;
  }
}

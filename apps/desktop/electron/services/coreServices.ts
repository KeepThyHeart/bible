/**
 * Builds the `ServiceContext` core services run on in the desktop main process.
 *
 * Services are synchronous, so the async open stays in the handler: a handler
 * that needs a module `await loader.ensure(abbr)`s first, and the context then
 * finds the cached repository through `loader.get(abbr)`. Handler files register
 * the loaders they already own with {@link registerDesktopLoader} (no second
 * connection is opened). Desktop has no caps and no visibility filter.
 */
import { VerseOfTheDayService, createServices } from '@bible/core';
import type { Services } from '@bible/core';
import type { ModuleType } from '@bible/core';
import type { ModuleRepositoryByType } from '@bible/core';
import type {
  ServiceContext,
  ModuleSource,
} from '@bible/core';
import { getSharedBookRepo, getSharedModuleMetadataRepo } from './sharedMainDb';

/** The slice of the desktop `ModuleLoader` the context needs. */
export interface DesktopLoaderLike {
  get(abbreviation: string): unknown | null;
}

type RepoKey = keyof ModuleRepositoryByType;

const loaders = new Map<RepoKey, DesktopLoaderLike>();
const singles = new Map<'tagGraph' | 'timeline', () => unknown | null>();
let votd: VerseOfTheDayService | null = null;

/** Register the loader that serves a repository type (call at handler-module load). */
export function registerDesktopLoader(type: RepoKey, loader: DesktopLoaderLike): void {
  loaders.set(type, loader);
}

/** Register how to reach the single-instance repositories (tag graph, timeline). */
export function registerDesktopSingle(type: 'tagGraph' | 'timeline', get: () => unknown | null): void {
  singles.set(type, get);
}

/** Test helper: forget registrations and the cached VOTD service. */
export function resetDesktopServiceRegistry(): void {
  loaders.clear();
  singles.clear();
  votd = null;
  cachedServices = null;
}

function desktopModules(): ModuleSource {
  return {
    list: (type: ModuleType) => getSharedModuleMetadataRepo().getByType(type),
    repo: (type, abbr) => (loaders.get(type)?.get(abbr) ?? null) as never,
    single: (type) => (singles.get(type)?.() ?? null) as never,
    dictionary: (name) => (loaders.get('dictionary')?.get(name) ?? null) as never,
    books: () => getSharedBookRepo(),
  };
}

export function desktopServiceContext(): ServiceContext {
  return {
    modules: desktopModules(),
    limits: {},
    get votd() {
      return (votd ??= VerseOfTheDayService.fromDefault());
    },
  };
}

let cachedServices: Services | null = null;

/** Every core service group over the desktop context (built once; tests reset via resetDesktopServiceRegistry). */
export function desktopServices(): Services {
  return (cachedServices ??= createServices(desktopServiceContext(), {
    wordStudy: { checkModule: false },
    quiz: { maxQuestions: Infinity, emptyOk: true },
  }));
}

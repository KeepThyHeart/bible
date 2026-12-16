import type { IBibleBookRepository } from '../../Data/Repositories/IBibleBookRepository';
import type { IDictionaryRepository } from '../../Data/Repositories/IDictionaryRepository';
import type { IEnrichmentRepository } from '../../Data/Repositories/IEnrichmentRepository';
import type { ModuleRepositoryByType } from '../../Data/Access/ModuleRepositoryFactory';
import type { ModuleType } from '../../Data/Core/Types';
import type { ModuleMetadata } from '../../Data/Models/Main/ModuleMetadata';
import type { VerseOfTheDayService } from '../VerseOfTheDayService';
import type { SiteSettings } from './modules/siteSettingsModel';

/** Where a service finds module repositories. Each host (web, desktop, phone worker) supplies one. */
export interface ModuleSource {
  /** Registry rows for a module type, in host order. */
  list(type: ModuleType): ModuleMetadata[];
  /** Every registry row at once in host order (web's getAll()); optional, else per-type lists are concatenated. */
  listAll?(): ModuleMetadata[];
  /** Sync lookup; the host has already `ensure()`d (opened) the module. Null when absent. */
  repo<K extends keyof ModuleRepositoryByType>(type: K, abbr: string): ModuleRepositoryByType[K] | null;
  single<K extends 'tagGraph' | 'timeline'>(type: K): ModuleRepositoryByType[K] | null;
  /** Web keeps its filename/case-fold rule here. */
  dictionary(name: string): IDictionaryRepository | null;
  books(): IBibleBookRepository;
}

/** Web site settings. Desktop and phone leave it absent, meaning everything is visible. */
export interface ModuleVisibility {
  isVisible(type: ModuleType, abbr: string): boolean;
  display?(type: ModuleType, abbr: string): { abbreviation?: string; name?: string } | undefined;
}

export interface ServiceLimits {
  maxCommentaryModules?: number;
  maxTopicalModules?: number;
  maxPage?: number;
  maxVerseBatch?: number;
}

export interface ServiceContext {
  modules: ModuleSource;
  visibility?: ModuleVisibility;
  /** Web site settings for the module lists: undefined = all visible (desktop, phone), null = nothing listed. */
  site?: SiteSettings | null;
  /** Web: WEB_LIMITS. Phone: WEB_LIMITS. Desktop: {} (no caps). */
  limits: ServiceLimits;
  votd: VerseOfTheDayService;
  enrichment?: () => IEnrichmentRepository | null;
}

export const WEB_LIMITS: Readonly<ServiceLimits> = Object.freeze({
  maxCommentaryModules: 10,
  maxTopicalModules: 5,
  maxPage: 200,
  maxVerseBatch: 500,
});

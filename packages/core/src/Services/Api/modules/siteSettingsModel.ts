/**
 * Site settings model (web `settings.json`): the types and the pure helpers that read them.
 * Moved here from `apps/web/server/siteSettings.ts` so the module-list service can use them in any host.
 * The file loader (`loadSiteSettings`) stays in the web server: it needs `fs`.
 */
import type { ModuleType } from '../../../Data/Core/Types';

export interface ModuleEntry {
  active: boolean;
  shortName?: string;
  title?: string;
  description?: string;
  sortOrder?: number;
}

export interface ModuleSection {
  title: string;
  helpText?: string;
  modules: string[];
}

export interface ModuleTypeConfig {
  modules: Record<string, ModuleEntry>;
  sections: ModuleSection[];
}

export interface SiteSettings {
  about?: string;
  bibles?: ModuleTypeConfig;
  commentaries?: ModuleTypeConfig;
  dictionaries?: ModuleTypeConfig;
}

export type SettingsKey = 'bibles' | 'commentaries' | 'dictionaries';

/** Map module type strings to the settings key. Returns null for types not managed by settings. */
export function getSettingsKey(moduleType: string): SettingsKey | null {
  switch (moduleType) {
    case 'bible': return 'bibles';
    case 'commentary': return 'commentaries';
    case 'dictionary': return 'dictionaries';
    default: return null;
  }
}

/** Check if a module is active in settings (case-insensitive abbreviation lookup). */
export function isModuleActive(config: ModuleTypeConfig | undefined, abbreviation: string): boolean {
  if (!config) return false;
  const key = Object.keys(config.modules).find((k) => k.toLowerCase() === abbreviation.toLowerCase());
  if (!key) return false;
  return config.modules[key].active;
}

/** Get module entry from config (case-insensitive). */
export function getModuleEntry(config: ModuleTypeConfig | undefined, abbreviation: string): ModuleEntry | undefined {
  if (!config) return undefined;
  const key = Object.keys(config.modules).find((k) => k.toLowerCase() === abbreviation.toLowerCase());
  return key ? config.modules[key] : undefined;
}

/** Build sort order map from a module type config. Only includes modules with explicit sortOrder. */
export function buildSortOrders(config: ModuleTypeConfig | undefined): Record<string, number> {
  if (!config) return {};
  const result: Record<string, number> = {};
  for (const [abbr, entry] of Object.entries(config.modules)) {
    if (typeof entry.sortOrder === 'number') result[abbr] = entry.sortOrder;
  }
  return result;
}

/** Build description overrides from a module type config. */
export function buildDescriptions(
  config: ModuleTypeConfig | undefined,
): Record<string, { title?: string; description?: string }> {
  if (!config) return {};
  const result: Record<string, { title?: string; description?: string }> = {};
  for (const [abbr, entry] of Object.entries(config.modules)) {
    if (entry.title || entry.description) {
      result[abbr] = {};
      if (entry.title) result[abbr].title = entry.title;
      if (entry.description) result[abbr].description = entry.description;
    }
  }
  return result;
}

/**
 * The visibility filter `GET /api/modules` applies: types managed by settings (bible, commentary,
 * dictionary) must be active; other types pass through.
 */
export function isModuleVisibleBySettings(
  settings: SiteSettings,
  moduleType: ModuleType | string,
  abbreviation: string | undefined,
): boolean {
  if (!abbreviation) return false;
  const key = getSettingsKey(moduleType);
  if (!key) return true;
  return isModuleActive(settings[key], abbreviation);
}

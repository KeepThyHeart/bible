/**
 * Which installed modules have an update in the catalogs (task 0250).
 *
 * Pure functions over the installed registry and the cached catalog entries:
 * no I/O, no network. The desktop app runs them after every catalog refresh to
 * set `module_metadata.update_available`, and the Updates view lists what they
 * return.
 *
 * ## Matching an installed module to a catalog entry
 *
 * `module_uuid` is the module's stable identity (see `ModuleMetadata`); an
 * abbreviation is a display string two publishers can share. So:
 *
 *   1. A catalog entry that carries a `module_uuid` matches only the installed
 *      module with that same uuid - never another module that happens to share
 *      its abbreviation.
 *   2. An entry without a `module_uuid` (an older catalog) falls back to the
 *      abbreviation, compared case-insensitively, within the same module type.
 *
 * ## When it is an update
 *
 * Only when `compareModuleVersions(catalog, installed)` says `newer`. `same`,
 * `older` (never offer a downgrade) and `incomparable` (dates, edition years,
 * missing versions) are not updates - the same rule the pack importer's
 * `replace-if-newer` uses. A catalog entry whose `format_version` this build
 * cannot read is not offered either: installing it would fail.
 */
import type { CatalogModule } from './CatalogTypes';
import { compareModuleVersions } from './ModuleVersion';
import { isReadableFormatVersion } from '../Format/ModuleFormat';

/** The installed-module fields the detection reads. */
export interface InstalledModuleForUpdate {
  moduleId?: number;
  moduleUuid?: string | null;
  moduleType: string;
  moduleName: string;
  abbreviation?: string;
  version?: string;
}

/** One installed module with a newer version in a catalog. */
export interface ModuleUpdateCandidate {
  /** `module_metadata.module_id` of the installed copy. */
  installedModuleId: number;
  moduleUuid?: string;
  moduleType: string;
  name: string;
  abbreviation: string;
  installedVersion: string;
  availableVersion: string;
  /** Catalog `module_id`: the key an install takes. */
  catalogModuleId: string;
  /** Compressed download size, bytes (0 when the catalog does not say). */
  downloadSizeBytes: number;
}

const sameText = (a: string | undefined | null, b: string | undefined | null): boolean =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Does this catalog entry describe this installed module? See "Matching" above. */
export function catalogEntryMatches(installed: InstalledModuleForUpdate, entry: CatalogModule): boolean {
  if (entry.module_uuid) {
    return !!installed.moduleUuid && sameText(entry.module_uuid, installed.moduleUuid);
  }
  // Without a uuid the abbreviation only identifies a module within its type:
  // a "TSK" cross-reference module is not an update of a "TSK" commentary.
  return entry.module_type === installed.moduleType && sameText(entry.abbreviation, installed.abbreviation);
}

/**
 * The newest catalog entry for an installed module that is a real upgrade,
 * or undefined. When several catalogs offer the module, the highest version
 * wins; entries whose versions cannot be ordered against it are skipped.
 */
export function findModuleUpdate(
  installed: InstalledModuleForUpdate,
  catalog: readonly CatalogModule[]
): CatalogModule | undefined {
  let best: CatalogModule | undefined;
  for (const entry of catalog) {
    if (!catalogEntryMatches(installed, entry)) continue;
    if (entry.format_version && !isReadableFormatVersion(entry.format_version)) continue;
    if (compareModuleVersions(entry.version, installed.version) !== 'newer') continue;
    if (!best || compareModuleVersions(entry.version, best.version) === 'newer') best = entry;
  }
  return best;
}

/** Every installed module with an update, in the order the registry lists them. */
export function detectModuleUpdates(
  installed: readonly InstalledModuleForUpdate[],
  catalog: readonly CatalogModule[]
): ModuleUpdateCandidate[] {
  const updates: ModuleUpdateCandidate[] = [];
  for (const module of installed) {
    if (module.moduleId === undefined) continue;
    const entry = findModuleUpdate(module, catalog);
    if (!entry) continue;
    updates.push({
      installedModuleId: module.moduleId,
      moduleUuid: module.moduleUuid ?? undefined,
      moduleType: module.moduleType,
      name: module.moduleName,
      abbreviation: module.abbreviation ?? entry.abbreviation,
      installedVersion: module.version ?? '',
      availableVersion: entry.version,
      catalogModuleId: entry.module_id,
      downloadSizeBytes: entry.download_size_bytes || 0,
    });
  }
  return updates;
}

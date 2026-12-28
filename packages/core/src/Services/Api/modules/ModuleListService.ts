import type { ModuleType } from '../../../Data/Core/Types';
import { MODULE_TYPES } from '../../../Data/Core/Types';
import type { ModuleMetadata } from '../../../Data/Models/Main/ModuleMetadata';
import { displayVersificationOf } from '../../../Data/Versification/SynodalKjv';
import type { ModuleSource, ServiceContext } from '../ServiceContext';
import {
  buildDescriptions,
  buildSortOrders,
  getModuleEntry,
  getSettingsKey,
  isModuleVisibleBySettings,
  type SiteSettings,
  type ModuleTypeConfig,
} from './siteSettingsModel';
import type { BookListItem, ModuleListItem, ModuleSectionGroup, ModuleSectionsResponse } from './types';

/** A module source that can also list every registry row at once (web's `getAll()`), keeping host order. */
export interface ModuleSourceWithAll extends ModuleSource {
  listAll?(): ModuleMetadata[];
}

/**
 * Module lists, books and the site's module sections (web shapes).
 *
 * `site` decides visibility:
 *  - `undefined`: the host has no site settings (desktop, phone): everything is listed, no renames.
 *  - `null`: a web host whose `settings.json` is missing: fail-safe, no modules are listed.
 *  - a `SiteSettings`: bible, commentary and dictionary modules must be active; names come from the settings.
 */
export class ModuleListService {
  constructor(
    private readonly ctx: ServiceContext,
    private readonly site?: SiteSettings | null,
  ) {}

  /** Module registry rows, filtered by site visibility, optionally of one type. */
  listModules(type?: ModuleType): ModuleListItem[] {
    const site = this.site;
    if (site === null) return [];
    const rows = this.rows(type);
    const visible = site === undefined ? rows : rows.filter((m) => isModuleVisibleBySettings(site, m.moduleType, abbrOf(m)));
    return visible.map((m) => {
      const abbr = abbrOf(m);
      const key = site ? getSettingsKey(m.moduleType) : null;
      const entry = site && key ? getModuleEntry(site[key], abbr || '') : undefined;
      return {
        module_id: m.moduleId,
        abbreviation: entry?.shortName || abbr,
        name: entry?.title || m.moduleName,
        type: m.moduleType,
        language_code: m.languageCode,
        module_uuid: m.moduleUuid || undefined,
        display_versification: displayVersificationOf(m.metadata),
      };
    });
  }

  /** One registry row by abbreviation (any case), or null when absent or hidden by the site. */
  findModule(name: string): ModuleMetadata | null {
    const lower = name.toLowerCase();
    const mod = this.rows().find((m) => abbrOf(m)?.toLowerCase() === lower);
    if (!mod) return null;
    const site = this.site;
    if (site && !isModuleVisibleBySettings(site, mod.moduleType, abbrOf(mod))) return null;
    return mod;
  }

  /** The Bible books table. */
  getBooks(): BookListItem[] {
    return this.ctx.modules.books().getAll().map((b) => ({
      book_number: b.bookNumber,
      book_name: b.bookName,
      book_abbreviation: b.bookAbbreviation,
      testament: b.testament,
      chapter_count: b.chapterCount,
    }));
  }

  /** Sections, descriptions and sort orders for the module pickers. */
  getModuleSections(): ModuleSectionsResponse {
    const site = this.site;
    if (!site) return { configured: false };
    return {
      configured: true,
      about: site.about || null,
      bibles: group(site.bibles),
      commentaries: group(site.commentaries),
      dictionaries: group(site.dictionaries),
    };
  }

  private rows(type?: ModuleType): ModuleMetadata[] {
    const src = this.ctx.modules as ModuleSourceWithAll;
    if (type) return src.list(type);
    if (src.listAll) return src.listAll();
    return MODULE_TYPES.flatMap((t) => src.list(t));
  }
}

function abbrOf(m: ModuleMetadata): string | undefined {
  return m.abbreviation || m.getAbbreviation();
}

function group(config: ModuleTypeConfig | undefined): ModuleSectionGroup {
  return {
    sections: config?.sections || [],
    descriptions: buildDescriptions(config),
    sortOrders: buildSortOrders(config),
  };
}

import { describe, it, expect } from 'vitest';
import { ModuleMetadata } from '../../../../Data/Models/Main/ModuleMetadata';
import type { ServiceContext } from '../../ServiceContext';
import { ModuleListService } from '../ModuleListService';
import { buildDescriptions, buildSortOrders, isModuleActive, getModuleEntry, getSettingsKey } from '../siteSettingsModel';
import type { SiteSettings } from '../siteSettingsModel';

const mod = (id: number, moduleType: string, abbreviation: string, moduleName: string, extra: object = {}) =>
  new ModuleMetadata({ moduleId: id, moduleType, moduleName, abbreviation, languageCode: 'en', ...extra } as never);

const rows = [
  mod(1, 'bible', 'KJV', 'King James'),
  mod(2, 'bible', 'ASV', 'American Standard'),
  mod(3, 'commentary', 'MHC', 'Matthew Henry'),
  mod(4, 'topical_index', 'NAV', 'Nave'),
];
const books = [
  { bookNumber: 1, bookName: 'Genesis', bookAbbreviation: 'Gen', testament: 'OT', chapterCount: 50 },
  { bookNumber: 40, bookName: 'Matthew', bookAbbreviation: undefined, testament: 'NT', chapterCount: 28 },
];

function ctx(withAll: boolean): ServiceContext {
  const modules: Record<string, unknown> = {
    list: (t: string) => rows.filter((r) => r.moduleType === t),
    books: () => ({ getAll: () => books }),
  };
  if (withAll) modules.listAll = () => rows;
  return { modules, limits: {} } as unknown as ServiceContext;
}

const site: SiteSettings = {
  about: 'Hello',
  bibles: {
    modules: { kjv: { active: true, shortName: 'AV', title: 'Authorised', sortOrder: 2, description: 'd' }, ASV: { active: false } },
    sections: [{ title: 'Main', modules: ['KJV'] }],
  },
  commentaries: { modules: { MHC: { active: true } }, sections: [] },
};

describe('ModuleListService.listModules', () => {
  it('lists everything with no site settings (desktop/phone)', () => {
    const s = new ModuleListService(ctx(true));
    expect(s.listModules().map((m) => m.abbreviation)).toEqual(['KJV', 'ASV', 'MHC', 'NAV']);
    expect(s.listModules('bible').map((m) => m.module_id)).toEqual([1, 2]);
  });
  it('returns [] when settings are missing (fail-safe)', () => {
    expect(new ModuleListService(ctx(true), null).listModules()).toEqual([]);
  });
  it('filters by activity, passes unmanaged types, and applies names (case-insensitive)', () => {
    const s = new ModuleListService(ctx(true), site);
    expect(s.listModules()).toEqual([
      { module_id: 1, abbreviation: 'AV', name: 'Authorised', type: 'bible', language_code: 'en', display_versification: 'kjv' },
      { module_id: 3, abbreviation: 'MHC', name: 'Matthew Henry', type: 'commentary', language_code: 'en', display_versification: 'kjv' },
      { module_id: 4, abbreviation: 'NAV', name: 'Nave', type: 'topical_index', language_code: 'en', display_versification: 'kjv' },
    ]);
  });
  it('without listAll, concatenates per type', () => {
    const all = new ModuleListService(ctx(false)).listModules();
    expect(all.map((m) => m.module_id).sort()).toEqual([1, 2, 3, 4]);
  });
  it('a managed type missing from the settings is hidden', () => {
    const s = new ModuleListService(ctx(true), { bibles: site.bibles });
    expect(s.listModules('commentary')).toEqual([]);
  });
});

describe('ModuleListService.findModule', () => {
  it('finds by abbreviation in any case and respects visibility', () => {
    const s = new ModuleListService(ctx(true), site);
    expect(s.findModule('kjv')?.moduleId).toBe(1);
    expect(s.findModule('ASV')).toBeNull();
    expect(s.findModule('nope')).toBeNull();
    expect(new ModuleListService(ctx(true)).findModule('asv')?.moduleId).toBe(2);
  });
});

describe('ModuleListService.getBooks / getModuleSections', () => {
  it('maps books to the web shape', () => {
    expect(new ModuleListService(ctx(true)).getBooks()).toEqual([
      { book_number: 1, book_name: 'Genesis', book_abbreviation: 'Gen', testament: 'OT', chapter_count: 50 },
      { book_number: 40, book_name: 'Matthew', book_abbreviation: undefined, testament: 'NT', chapter_count: 28 },
    ]);
  });
  it('is unconfigured without settings', () => {
    expect(new ModuleListService(ctx(true), null).getModuleSections()).toEqual({ configured: false });
    expect(new ModuleListService(ctx(true)).getModuleSections()).toEqual({ configured: false });
  });
  it('builds sections, descriptions and sort orders', () => {
    expect(new ModuleListService(ctx(true), site).getModuleSections()).toEqual({
      configured: true,
      about: 'Hello',
      bibles: {
        sections: [{ title: 'Main', modules: ['KJV'] }],
        descriptions: { kjv: { title: 'Authorised', description: 'd' } },
        sortOrders: { kjv: 2 },
      },
      commentaries: { sections: [], descriptions: {}, sortOrders: {} },
      dictionaries: { sections: [], descriptions: {}, sortOrders: {} },
    });
  });
});

describe('siteSettingsModel helpers', () => {
  it('handle missing config', () => {
    expect(isModuleActive(undefined, 'x')).toBe(false);
    expect(getModuleEntry(undefined, 'x')).toBeUndefined();
    expect(buildSortOrders(undefined)).toEqual({});
    expect(buildDescriptions(undefined)).toEqual({});
    expect(getSettingsKey('topical_index')).toBeNull();
  });
});

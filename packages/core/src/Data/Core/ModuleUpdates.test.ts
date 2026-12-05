import { describe, it, expect } from 'vitest';
import {
  catalogEntryMatches,
  findModuleUpdate,
  detectModuleUpdates,
  type InstalledModuleForUpdate,
} from './ModuleUpdates';
import type { CatalogModule } from './CatalogTypes';

function entry(overrides?: Partial<CatalogModule>): CatalogModule {
  return {
    module_id: 'kjv',
    module_type: 'bible',
    name: 'King James Version',
    abbreviation: 'KJV',
    language_code: 'en',
    version: '1.1',
    description: '',
    license: 'Public Domain',
    download_url: 'https://catalog.example.com/kjv.db.gz',
    download_size_bytes: 1234,
    installed_size_bytes: 5000,
    checksum: '',
    features: [],
    tags: [],
    recommended: false,
    created_date: '2024-01-01',
    updated_date: '2024-01-01',
    ...overrides,
  };
}

function installed(overrides?: Partial<InstalledModuleForUpdate>): InstalledModuleForUpdate {
  return {
    moduleId: 7,
    moduleUuid: 'uuid-1',
    moduleType: 'bible',
    moduleName: 'King James Version',
    abbreviation: 'KJV',
    version: '1.0',
    ...overrides,
  };
}

describe('catalogEntryMatches', () => {
  it('matches by uuid even when the abbreviation differs', () => {
    expect(catalogEntryMatches(installed(), entry({ module_uuid: 'uuid-1', abbreviation: 'OTHER' }))).toBe(true);
  });

  it('matches uuids case-insensitively', () => {
    expect(catalogEntryMatches(installed({ moduleUuid: 'ABC' }), entry({ module_uuid: 'abc' }))).toBe(true);
  });

  it('does not match a different uuid that shares the abbreviation', () => {
    expect(catalogEntryMatches(installed(), entry({ module_uuid: 'uuid-2' }))).toBe(false);
  });

  it('does not match a uuid entry when the installed module has no uuid', () => {
    expect(catalogEntryMatches(installed({ moduleUuid: null }), entry({ module_uuid: 'uuid-1' }))).toBe(false);
  });

  it('falls back to the abbreviation, case-insensitively, when the entry has no uuid', () => {
    expect(catalogEntryMatches(installed(), entry({ abbreviation: 'kjv' }))).toBe(true);
    expect(catalogEntryMatches(installed(), entry({ module_uuid: null, abbreviation: 'NIV' }))).toBe(false);
  });

  it('without a uuid, the same abbreviation in a different module type is not a match', () => {
    expect(catalogEntryMatches(installed(), entry({ module_uuid: null, module_type: 'commentary' }))).toBe(false);
    expect(catalogEntryMatches(installed(), entry({ module_uuid: null, module_type: 'bible' }))).toBe(true);
  });
});

describe('findModuleUpdate', () => {
  const find = (inst: Partial<InstalledModuleForUpdate>, ...entries: CatalogModule[]) =>
    findModuleUpdate(installed(inst), entries);

  it('offers a newer version', () => {
    expect(find({ version: '1.0' }, entry({ version: '1.1' }))?.version).toBe('1.1');
  });

  it('never offers a downgrade', () => {
    expect(find({ version: '1.1' }, entry({ version: '1.0' }))).toBeUndefined();
  });

  it('treats 1.0 and 1.0.0 as the same', () => {
    expect(find({ version: '1.0' }, entry({ version: '1.0.0' }))).toBeUndefined();
  });

  it('orders numerically: 2.0 is newer than 1.10', () => {
    expect(find({ version: '1.10' }, entry({ version: '2.0' }))).toBeDefined();
    expect(find({ version: '2.0' }, entry({ version: '1.10' }))).toBeUndefined();
  });

  it('a final release is newer than its prerelease, not the reverse', () => {
    expect(find({ version: '1.0.0-beta.1' }, entry({ version: '1.0.0' }))).toBeDefined();
    expect(find({ version: '1.0.0' }, entry({ version: '1.0.0-beta.1' }))).toBeUndefined();
  });

  it('edition years are incomparable, not an update', () => {
    expect(find({ version: '1611' }, entry({ version: '1769' }))).toBeUndefined();
  });

  it('a missing installed version is not an update', () => {
    expect(find({ version: undefined }, entry({ version: '1.1' }))).toBeUndefined();
  });

  it('skips an entry whose format_version cannot be read', () => {
    expect(find({}, entry({ version: '2.0', format_version: '0.99' }))).toBeUndefined();
    expect(find({}, entry({ version: '2.0', format_version: 'garbage' }))).toBeUndefined();
  });

  it('accepts readable and absent format_versions', () => {
    expect(find({}, entry({ version: '2.0', format_version: '0.2' }))).toBeDefined();
    expect(find({}, entry({ version: '2.0' }))).toBeDefined();
  });

  it('falls through an unreadable newer entry to a readable one', () => {
    const best = find(
      {},
      entry({ module_id: 'bad', version: '3.0', format_version: '0.99' }),
      entry({ module_id: 'ok', version: '1.5', format_version: '0.2' })
    );
    expect(best?.module_id).toBe('ok');
  });

  it('picks the highest version when several catalogs offer the module', () => {
    const best = find(
      {},
      entry({ module_id: 'a', version: '1.2' }),
      entry({ module_id: 'b', version: '1.10' }),
      entry({ module_id: 'c', version: '1.3' })
    );
    expect(best?.module_id).toBe('b');
  });

  it('ignores entries for other modules', () => {
    expect(find({}, entry({ module_uuid: 'uuid-other', version: '9.0' }))).toBeUndefined();
  });
});

describe('detectModuleUpdates', () => {
  it('reports the candidate fields', () => {
    const result = detectModuleUpdates(
      [installed()],
      [entry({ module_id: 'kjv-cat', version: '1.2', download_size_bytes: 999 })]
    );
    expect(result).toEqual([
      {
        installedModuleId: 7,
        moduleUuid: 'uuid-1',
        moduleType: 'bible',
        name: 'King James Version',
        abbreviation: 'KJV',
        installedVersion: '1.0',
        availableVersion: '1.2',
        catalogModuleId: 'kjv-cat',
        downloadSizeBytes: 999,
      },
    ]);
  });

  it('uses 0 when the catalog gives no size', () => {
    const [c] = detectModuleUpdates([installed()], [entry({ download_size_bytes: undefined as unknown as number })]);
    expect(c!.downloadSizeBytes).toBe(0);
  });

  it('skips modules without a moduleId and modules without updates', () => {
    const result = detectModuleUpdates(
      [installed({ moduleId: undefined }), installed({ moduleId: 8, moduleUuid: 'x', abbreviation: 'NIV', version: '5.0' }), installed({ moduleId: 9 })],
      [entry({ version: '1.1' })]
    );
    expect(result.map((r) => r.installedModuleId)).toEqual([9]);
  });
});

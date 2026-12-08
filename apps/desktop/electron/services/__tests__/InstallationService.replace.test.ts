// @vitest-environment node
/**
 * Updating a module (task 0250): `replaceModuleId` swaps the installed file for
 * the new one and updates the SAME registry row, so user data keyed to the
 * module id survives, and a bad download or a failure mid-swap never costs the
 * user the version they had. Runs against a real temp dir and a real
 * `module_metadata` table (node:sqlite, so no native-ABI dependency).
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createHash } from 'crypto';
import { createRequire } from 'module';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ISql } from '@bible/core';

vi.mock('../runValidationInWorker', () => ({
  runValidationInWorker: vi.fn().mockResolvedValue({ ok: true, errors: [], warnings: [] }),
}));

import { InstallationService } from '../InstallationService';

interface DatabaseSync {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
  close(): void;
}
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => DatabaseSync;
};

function sqlOver(db: DatabaseSync): ISql {
  return {
    queryOne: (sql: string, params: unknown[] = []) => db.prepare(sql).get(...(params as never[])) as never,
    queryAll: (sql: string, params: unknown[] = []) => db.prepare(sql).all(...(params as never[])) as never,
    execute: (sql: string, params: unknown[] = []) => {
      const r = db.prepare(sql).run(...(params as never[]));
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) } as never;
    },
    transaction: <T>(fn: () => T): T => fn(),
  } as unknown as ISql;
}

const UUID = '00000000-0000-0000-0000-000000000003';
const INFO = {
  moduleType: 'bible' as const,
  moduleName: 'Test',
  abbreviation: 'TEST',
  moduleUuid: UUID,
  version: '2.0',
};

describe('InstallationService - replaceModuleId', () => {
  let root: string;
  let db: DatabaseSync;
  let dbPath: string;
  let oldFile: string;
  let service: InstallationService;
  let uninstall: ReturnType<typeof vi.spyOn>;
  let oldId: number;

  const row = () =>
    db.prepare('SELECT * FROM module_metadata WHERE module_id = ?').get(oldId) as Record<string, unknown>;
  const sha = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const leftovers = () =>
    fs.readdirSync(path.join(root, 'modules')).filter((f) => f.endsWith('.old') || f.endsWith('.new'));

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bible-replace-'));
    fs.mkdirSync(path.join(root, 'downloads'));
    fs.mkdirSync(path.join(root, 'modules'));
    dbPath = path.join(root, 'downloads', 'bible_test_v2.db');
    fs.writeFileSync(dbPath, 'new module bytes');
    oldFile = path.join(root, 'modules', 'bible_test.db');
    fs.writeFileSync(oldFile, 'old module bytes');

    db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE module_metadata (
        module_id INTEGER PRIMARY KEY AUTOINCREMENT,
        module_uuid TEXT NOT NULL,
        module_type TEXT NOT NULL,
        module_name TEXT NOT NULL,
        abbreviation TEXT,
        version TEXT,
        language_code TEXT,
        installed_date TEXT,
        last_updated TEXT,
        database_path TEXT NOT NULL,
        size_bytes INTEGER,
        is_indexed INTEGER DEFAULT 0,
        last_indexed_date TEXT,
        features TEXT,
        sword_metadata TEXT,
        metadata TEXT,
        update_available INTEGER DEFAULT 0
      );
    `);
    oldId = Number(
      db
        .prepare(
          `INSERT INTO module_metadata (module_uuid, module_type, module_name, abbreviation, version,
             installed_date, database_path, size_bytes, update_available)
           VALUES (?, 'bible', 'Test', 'TEST', '1.0', '2026-01-01', 'modules/bible_test.db', 16, 1)`
        )
        .run(UUID).lastInsertRowid
    );

    service = new InstallationService(sqlOver(db), path.join(root, 'modules'));
    vi.spyOn(service, 'verifyModule').mockResolvedValue(true);
    uninstall = vi.spyOn(service, 'uninstallModule');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const untouched = () => {
    expect(fs.readFileSync(oldFile, 'utf8')).toBe('old module bytes');
    expect(row()).toMatchObject({ module_id: oldId, version: '1.0', update_available: 1 });
    expect(leftovers()).toEqual([]);
    expect(uninstall).not.toHaveBeenCalled();
  };

  it('keeps the installed module when the download fails its checksum', async () => {
    const result = await service.installModule(dbPath, INFO, { sha256: 'ab'.repeat(32) }, undefined, { replaceModuleId: oldId });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Checksum verification failed/);
    untouched();
  });

  it('keeps the installed module when the file fails verification', async () => {
    vi.spyOn(service, 'verifyModule').mockResolvedValue(false);

    const result = await service.installModule(dbPath, INFO, undefined, undefined, { replaceModuleId: oldId });

    expect(result).toMatchObject({ success: false, error: 'Module verification failed' });
    untouched();
  });

  it('keeps the installed module when the new file has no uuid', async () => {
    vi.spyOn(service, 'extractModuleInfo').mockResolvedValue({} as never);

    const result = await service.installModule(
      dbPath,
      { ...INFO, moduleUuid: undefined },
      undefined,
      undefined,
      { replaceModuleId: oldId }
    );

    expect(result.success).toBe(false);
    untouched();
  });

  it('swaps the file and updates the same row in place', async () => {
    const result = await service.installModule(dbPath, INFO, { sha256: sha(dbPath) }, undefined, { replaceModuleId: oldId });

    expect(result).toMatchObject({ success: true, moduleId: oldId });
    expect(row()).toMatchObject({
      module_id: oldId,
      version: '2.0',
      database_path: 'modules/bible_test.db',
      size_bytes: 'new module bytes'.length,
      update_available: 0,
      installed_date: '2026-01-01',
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM module_metadata').get()).toEqual({ n: 1 });
    expect(fs.readFileSync(oldFile, 'utf8')).toBe('new module bytes');
    expect(leftovers()).toEqual([]);
    expect(uninstall).not.toHaveBeenCalled();
  });

  it('removes the downloaded source after success', async () => {
    const result = await service.installModule(dbPath, INFO, undefined, undefined, { replaceModuleId: oldId });

    expect(result.success).toBe(true);
    expect(fs.existsSync(dbPath)).toBe(false);
  });

  it('restores the old file and row when the row update fails after the swap', async () => {
    const repo = (service as unknown as { moduleMetadataRepo: { update: () => unknown } }).moduleMetadataRepo;
    vi.spyOn(repo, 'update').mockImplementation(() => {
      throw new Error('disk full');
    });

    const result = await service.installModule(dbPath, INFO, undefined, undefined, { replaceModuleId: oldId });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/disk full/);
    untouched();
    expect(fs.existsSync(dbPath)).toBe(false);
  });

  it('restores the old file when reading the new size fails', async () => {
    vi.spyOn(service, 'getModuleSize').mockRejectedValue(new Error('stat failed'));

    const result = await service.installModule(dbPath, INFO, undefined, undefined, { replaceModuleId: oldId });

    expect(result.success).toBe(false);
    untouched();
  });

  it('fails cleanly when the module to replace is not registered', async () => {
    const result = await service.installModule(dbPath, INFO, undefined, undefined, { replaceModuleId: 999 });

    expect(result.success).toBe(false);
    expect(fs.existsSync(dbPath)).toBe(false);
    expect(fs.readFileSync(oldFile, 'utf8')).toBe('old module bytes');
  });

  it('does not touch the registry without replaceModuleId', async () => {
    vi.spyOn(service, 'registerModule').mockResolvedValue(9);
    const result = await service.installModule(dbPath, { ...INFO, abbreviation: 'OTHER', moduleUuid: 'u-2' });
    expect(result.success).toBe(true);
    expect(uninstall).not.toHaveBeenCalled();
  });
});

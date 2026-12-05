/**
 * Updating a module (task 0250): `replaceModuleId` removes the installed copy
 * only after the new file passed every check, so a bad download never costs
 * the user the version they had.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createHash } from 'crypto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ISql } from '@bible/core';

vi.mock('../runValidationInWorker', () => ({
  runValidationInWorker: vi.fn().mockResolvedValue({ ok: true, errors: [], warnings: [] }),
}));

import { InstallationService } from '../InstallationService';

const INFO = {
  moduleType: 'bible' as const,
  moduleName: 'Test',
  abbreviation: 'TEST',
  moduleUuid: '00000000-0000-0000-0000-000000000003',
};

describe('InstallationService - replaceModuleId', () => {
  let root: string;
  let dbPath: string;
  let service: InstallationService;
  let calls: string[];
  let uninstall: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bible-replace-'));
    fs.mkdirSync(path.join(root, 'downloads'));
    dbPath = path.join(root, 'downloads', 'bible_test_v2.db');
    fs.writeFileSync(dbPath, 'new module bytes');
    calls = [];
    service = new InstallationService({} as unknown as ISql, path.join(root, 'modules'));
    vi.spyOn(service, 'verifyModule').mockResolvedValue(true);
    uninstall = vi.spyOn(service, 'uninstallModule').mockImplementation(async () => {
      calls.push('uninstall');
      return true;
    });
    vi.spyOn(service, 'registerModule').mockImplementation(async () => {
      calls.push('register');
      return 9;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('keeps the installed module when the download fails its checksum', async () => {
    const result = await service.installModule(dbPath, INFO, { sha256: 'ab'.repeat(32) }, undefined, { replaceModuleId: 5 });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Checksum verification failed/);
    expect(uninstall).not.toHaveBeenCalled();
  });

  it('keeps the installed module when the file fails verification', async () => {
    vi.spyOn(service, 'verifyModule').mockResolvedValue(false);

    const result = await service.installModule(dbPath, INFO, undefined, undefined, { replaceModuleId: 5 });

    expect(result).toMatchObject({ success: false, error: 'Module verification failed' });
    expect(uninstall).not.toHaveBeenCalled();
  });

  it('keeps the installed module when the new file has no uuid', async () => {
    vi.spyOn(service, 'extractModuleInfo').mockResolvedValue({} as never);

    const result = await service.installModule(
      dbPath,
      { ...INFO, moduleUuid: undefined },
      undefined,
      undefined,
      { replaceModuleId: 5 }
    );

    expect(result.success).toBe(false);
    expect(uninstall).not.toHaveBeenCalled();
  });

  it('uninstalls the replaced module after the checks, before registering the new one', async () => {
    const bytes = fs.readFileSync(dbPath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    const result = await service.installModule(dbPath, INFO, { sha256 }, undefined, { replaceModuleId: 5 });

    expect(result).toMatchObject({ success: true, moduleId: 9 });
    expect(uninstall).toHaveBeenCalledWith(5, false);
    expect(calls).toEqual(['uninstall', 'register']);
  });

  it('fails the install, leaving the new file in place, when the old one cannot be removed', async () => {
    uninstall.mockResolvedValue(false);

    const result = await service.installModule(dbPath, INFO, undefined, undefined, { replaceModuleId: 5 });

    expect(result.success).toBe(false);
    expect(calls).toEqual([]);
    expect(fs.existsSync(path.join(root, 'modules', 'bible_test.db'))).toBe(false);
  });

  it('does not uninstall anything without replaceModuleId', async () => {
    const result = await service.installModule(dbPath, INFO);
    expect(result.success).toBe(true);
    expect(uninstall).not.toHaveBeenCalled();
  });
});

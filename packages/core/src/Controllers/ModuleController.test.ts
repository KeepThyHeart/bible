import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ModuleController } from './ModuleController';
import { IModuleMetadataRepository } from '../Data/Repositories/IModuleMetadataRepository';
import { IDownloadQueueRepository } from '../Data/Repositories/IDownloadQueueRepository';
import { IDownloadService } from '../Services/IDownloadService';
import { IInstallationService } from '../Services/IInstallationService';
import { IModuleCatalogService } from '../Services/IModuleCatalogService';
import { CatalogModule } from '../Data/Core/CatalogTypes';
import { DownloadQueue } from '../Data/Models/Main/DownloadQueue';

/**
 * Minimal mock of IModuleMetadataRepository for testing ModuleController.
 * Only the methods ModuleController calls need real logic.
 */
function createMockModuleMetadataRepo(
  overrides?: Partial<IModuleMetadataRepository>
): IModuleMetadataRepository {
  return {
    getById: vi.fn(() => undefined),
    getByUuid: vi.fn(() => undefined),
    getByAbbreviation: vi.fn(() => undefined),
    getAll: vi.fn(() => []),
    getByType: vi.fn(() => []),
    getByLanguage: vi.fn(() => []),
    getUnindexedModules: vi.fn(() => []),
    create: vi.fn((entity) => entity),
    update: vi.fn((entity) => entity),
    delete: vi.fn(() => true),
    markAsIndexed: vi.fn(),
    search: vi.fn(() => []),
    getByFeature: vi.fn(() => []),
    ...overrides,
  };
}

/**
 * Minimal mock of IDownloadQueueRepository for testing ModuleController.
 */
function createMockDownloadQueueRepo(
  overrides?: Partial<IDownloadQueueRepository>
): IDownloadQueueRepository {
  return {
    getById: vi.fn(() => undefined),
    create: vi.fn((entity: DownloadQueue) => {
      entity.queueId = entity.queueId ?? 1;
      return entity;
    }),
    update: vi.fn((entity) => entity),
    delete: vi.fn(() => true),
    getAll: vi.fn(() => []),
    getByStatus: vi.fn(() => []),
    getActive: vi.fn(() => []),
    updateProgress: vi.fn(),
    updateStatus: vi.fn(),
    clearCompleted: vi.fn(() => 0),
    getByModuleId: vi.fn(() => undefined),
    cancel: vi.fn(),
    ...overrides,
  };
}

/**
 * Minimal mock of IDownloadService for testing ModuleController.
 */
function createMockDownloadService(overrides?: Partial<IDownloadService>): IDownloadService {
  return {
    startDownload: vi.fn(async (_queueId, _url, destination) => destination),
    pauseDownload: vi.fn(),
    resumeDownload: vi.fn(async () => {}),
    cancelDownload: vi.fn(),
    getProgress: vi.fn(() => undefined),
    verifyChecksum: vi.fn(async () => true),
    onProgress: vi.fn(),
    offProgress: vi.fn(),
    onComplete: vi.fn(),
    onError: vi.fn(),
    getActiveDownloads: vi.fn(() => []),
    clearCompleted: vi.fn(),
    ...overrides,
  };
}

/**
 * Minimal mock of IInstallationService for testing ModuleController.
 */
function createMockInstallationService(
  overrides?: Partial<IInstallationService>
): IInstallationService {
  return {
    installModule: vi.fn(async () => ({ success: true, moduleId: 1, moduleName: 'Test' })),
    verifyModule: vi.fn(async () => true),
    registerModule: vi.fn(async () => 1),
    uninstallModule: vi.fn(async () => true),
    getModulePath: vi.fn(() => '/modules/test.db'),
    decompressModule: vi.fn(async () => {}),
    getModuleSize: vi.fn(async () => 0),
    extractModuleInfo: vi.fn(async () => ({})),
    ...overrides,
  };
}

/**
 * Minimal mock of IModuleCatalogService for testing ModuleController.
 */
function createMockCatalogService(
  overrides?: Partial<IModuleCatalogService>
): IModuleCatalogService {
  return {
    fetchCatalog: vi.fn(async () => {
      throw new Error('not implemented in mock');
    }),
    refreshCatalog: vi.fn(async () => {
      throw new Error('not implemented in mock');
    }),
    refreshAllCatalogs: vi.fn(async () => []),
    getCachedCatalog: vi.fn(() => undefined),
    searchModules: vi.fn(() => []),
    getAllAvailableModules: vi.fn(() => []),
    getModuleInfo: vi.fn(() => undefined),
    validateCatalog: vi.fn(() => true),
    ...overrides,
  };
}

/** A realistic CatalogModule fixture, overridable per test. */
function makeCatalogModule(overrides?: Partial<CatalogModule>): CatalogModule {
  return {
    module_id: 'kjv',
    module_type: 'bible',
    name: 'King James Version',
    abbreviation: 'KJV',
    language_code: 'en',
    version: '1.0',
    description: 'A classic English translation',
    license: 'Public Domain',
    download_url: 'https://catalog.example.com/modules/kjv_v1.0.db.gz',
    download_size_bytes: 1000,
    installed_size_bytes: 2000,
    checksum: 'sha256:' + 'a'.repeat(64),
    features: [],
    tags: [],
    recommended: false,
    created_date: '2024-01-01',
    updated_date: '2024-01-01',
    ...overrides,
  };
}

describe('ModuleController', () => {
  let moduleMetadataRepo: IModuleMetadataRepository;
  let downloadQueueRepo: IDownloadQueueRepository;
  let downloadService: IDownloadService;
  let installationService: IInstallationService;
  let catalogService: IModuleCatalogService;
  let controller: ModuleController;

  beforeEach(() => {
    moduleMetadataRepo = createMockModuleMetadataRepo();
    downloadQueueRepo = createMockDownloadQueueRepo();
    downloadService = createMockDownloadService();
    installationService = createMockInstallationService();
    catalogService = createMockCatalogService();
    controller = new ModuleController(
      moduleMetadataRepo,
      downloadQueueRepo,
      downloadService,
      installationService,
      catalogService,
      '/tmp/downloads'
    );
  });

  // ==========================================================================
  // installModule - format_version gate
  // ==========================================================================

  describe('installModule - format_version gate', () => {
    it('refuses a catalog entry whose format_version is not readable, before downloading it', async () => {
      const catalogModule = makeCatalogModule({ format_version: '0.99' });
      (catalogService.getModuleInfo as ReturnType<typeof vi.fn>).mockReturnValue(catalogModule);

      const result = await controller.installModule('kjv');

      expect(result.success).toBe(false);
      expect(result.error).toContain('0.99');
      expect(downloadService.startDownload).not.toHaveBeenCalled();
      expect(installationService.installModule).not.toHaveBeenCalled();
    });

    it('installs normally when format_version is absent (older catalog)', async () => {
      const catalogModule = makeCatalogModule();
      delete (catalogModule as { format_version?: string }).format_version;
      (catalogService.getModuleInfo as ReturnType<typeof vi.fn>).mockReturnValue(catalogModule);

      const result = await controller.installModule('kjv');

      expect(result.success).toBe(true);
      expect(downloadService.startDownload).toHaveBeenCalledTimes(1);
    });

    it.each(['0.1', '0.2', '2.0'])(
      'installs normally when format_version (%s) is readable',
      async (version) => {
        const catalogModule = makeCatalogModule({ format_version: version });
        (catalogService.getModuleInfo as ReturnType<typeof vi.fn>).mockReturnValue(catalogModule);

        const result = await controller.installModule('kjv');

        expect(result.success).toBe(true);
        expect(downloadService.startDownload).toHaveBeenCalledTimes(1);
      }
    );
  });

  // ==========================================================================
  // download progress carries the real module identity
  // ==========================================================================

  describe('download progress module identity', () => {
    const blank = (queueId: number) => ({
      queueId,
      moduleId: '',
      moduleName: '',
      status: 'downloading' as const,
      progressBytes: 10,
      progressPercentage: 1,
      speedBps: 1,
      speedMBps: 0,
    });

    it('fills moduleId/moduleName from the queue row for progress events and getters', () => {
      (downloadQueueRepo.getById as ReturnType<typeof vi.fn>).mockReturnValue({
        queueId: 7,
        moduleId: 'kjv',
        moduleName: 'King James Version',
      });
      const listener = (downloadService.onProgress as ReturnType<typeof vi.fn>).mock.calls[0][0];
      const event = blank(7);
      listener(event);
      expect(event.moduleId).toBe('kjv');
      expect(event.moduleName).toBe('King James Version');

      (downloadService.getProgress as ReturnType<typeof vi.fn>).mockReturnValue(blank(7));
      expect(controller.getDownloadProgress(7)?.moduleId).toBe('kjv');
      (downloadService.getActiveDownloads as ReturnType<typeof vi.fn>).mockReturnValue([blank(7)]);
      expect(controller.getActiveDownloads()[0]!.moduleName).toBe('King James Version');
    });

    it('uses the catalog identity during an install', async () => {
      (catalogService.getModuleInfo as ReturnType<typeof vi.fn>).mockReturnValue(makeCatalogModule());
      const listener = (downloadService.onProgress as ReturnType<typeof vi.fn>).mock.calls[0][0];
      const event = blank(1);
      (downloadService.startDownload as ReturnType<typeof vi.fn>).mockImplementation(
        async (_q: number, _u: string, dest: string) => {
          listener(event);
          return dest;
        }
      );
      await controller.installModule('kjv');
      expect(event.moduleId).toBe('kjv');
      expect(event.moduleName).toBe('King James Version');
    });
  });

  // ==========================================================================
  // installModule - temp filename extension
  // ==========================================================================

  describe('installModule - temp filename extension', () => {
    it('uses a .gz-suffixed temp filename when download_url ends in .gz', async () => {
      const catalogModule = makeCatalogModule({
        download_url: 'https://catalog.example.com/modules/kjv_v1.0.db.gz',
      });
      (catalogService.getModuleInfo as ReturnType<typeof vi.fn>).mockReturnValue(catalogModule);

      await controller.installModule('kjv');

      const [, , destination] = (downloadService.startDownload as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(destination).toBe('/tmp/downloads/kjv_v1.0.db.gz');
    });

    it('does not append .gz to the temp filename when download_url does not end in .gz', async () => {
      const catalogModule = makeCatalogModule({
        download_url: 'https://catalog.example.com/modules/kjv_v1.0.db',
      });
      (catalogService.getModuleInfo as ReturnType<typeof vi.fn>).mockReturnValue(catalogModule);

      await controller.installModule('kjv');

      const [, , destination] = (downloadService.startDownload as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(destination).toBe('/tmp/downloads/kjv_v1.0.db');
      expect(destination.endsWith('.gz')).toBe(false);
    });
  });

  // ==========================================================================
  // installModule - existing behaviour (unaffected by this subtask)
  // ==========================================================================

  describe('installModule - existing behaviour', () => {
    it('returns an error when the module is not found in the catalog', async () => {
      (catalogService.getModuleInfo as ReturnType<typeof vi.fn>).mockReturnValue(undefined);

      const result = await controller.installModule('missing');

      expect(result).toEqual({ success: false, error: 'Module not found in catalog' });
      expect(downloadService.startDownload).not.toHaveBeenCalled();
    });

    it('returns an error when the module is already installed', async () => {
      const catalogModule = makeCatalogModule();
      (catalogService.getModuleInfo as ReturnType<typeof vi.fn>).mockReturnValue(catalogModule);
      (moduleMetadataRepo.getByAbbreviation as ReturnType<typeof vi.fn>).mockReturnValue({
        moduleId: 1,
      });

      const result = await controller.installModule('kjv');

      expect(result).toEqual({ success: false, error: 'Module already installed' });
      expect(downloadService.startDownload).not.toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // updates (task 0250)
  // ==========================================================================

  describe('updates', () => {
    const installedKjv = (overrides?: Record<string, unknown>) => ({
      moduleId: 5,
      moduleUuid: 'uuid-1',
      moduleType: 'bible',
      moduleName: 'King James Version',
      abbreviation: 'KJV',
      version: '1.0',
      ...overrides,
    });

    const setup = (installed: unknown, catalog: CatalogModule[]) => {
      (moduleMetadataRepo.getById as ReturnType<typeof vi.fn>).mockReturnValue(installed);
      (catalogService.getAllAvailableModules as ReturnType<typeof vi.fn>).mockReturnValue(catalog);
    };

    it('updateModule installs with replaceModuleId and never uninstalls itself', async () => {
      setup(installedKjv(), [makeCatalogModule({ module_uuid: 'uuid-1', version: '1.1' })]);

      const result = await controller.updateModule(5);

      expect(result.success).toBe(true);
      const call = (installationService.installModule as ReturnType<typeof vi.fn>).mock.calls[0]!;
      expect(call[4]).toEqual({ replaceModuleId: 5 });
      expect(call[1].version).toBe('1.1');
      expect(installationService.uninstallModule).not.toHaveBeenCalled();
    });

    it('a failed download leaves the installed module alone', async () => {
      setup(installedKjv(), [makeCatalogModule({ module_uuid: 'uuid-1', version: '1.1' })]);
      (downloadService.startDownload as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('network down'));

      const result = await controller.updateModule(5);

      expect(result.success).toBe(false);
      expect(result.error).toBe('network down');
      expect(installationService.uninstallModule).not.toHaveBeenCalled();
      expect(installationService.installModule).not.toHaveBeenCalled();
    });

    it.each(['1.0', '1.0.0', '0.9'])('reports "No update available" when the catalog has %s', async (v) => {
      setup(installedKjv(), [makeCatalogModule({ module_uuid: 'uuid-1', version: v })]);

      const result = await controller.updateModule(5);

      expect(result).toEqual({ success: false, error: 'No update available' });
      expect(downloadService.startDownload).not.toHaveBeenCalled();
    });

    it('updateModule reports an unknown module', async () => {
      const result = await controller.updateModule(99);
      expect(result).toEqual({ success: false, error: 'Module not found' });
    });

    it('checkForUpdate reports a real upgrade', async () => {
      setup(installedKjv(), [makeCatalogModule({ module_uuid: 'uuid-1', version: '1.1' })]);
      const r = await controller.checkForUpdate(5);
      expect(r).toMatchObject({ hasUpdate: true, currentVersion: '1.0', availableVersion: '1.1' });
    });

    it('checkForUpdate does not report a downgrade', async () => {
      setup(installedKjv({ version: '2.0' }), [makeCatalogModule({ module_uuid: 'uuid-1', version: '1.0' })]);
      const r = await controller.checkForUpdate(5);
      expect(r.hasUpdate).toBe(false);
      expect(r.currentVersion).toBe('2.0');
    });

    it('checkForUpdate ignores an abbreviation clash with a different uuid', async () => {
      setup(installedKjv(), [makeCatalogModule({ module_uuid: 'uuid-other', version: '9.0' })]);
      expect((await controller.checkForUpdate(5)).hasUpdate).toBe(false);
    });

    it('syncUpdateMarks records the ids of the modules with updates', () => {
      const setUpdateAvailable = vi.fn();
      (moduleMetadataRepo as unknown as { setUpdateAvailable: unknown }).setUpdateAvailable = setUpdateAvailable;
      (moduleMetadataRepo.getAll as ReturnType<typeof vi.fn>).mockReturnValue([
        installedKjv({ moduleId: 5 }),
        installedKjv({ moduleId: 6, moduleUuid: 'uuid-2', abbreviation: 'NIV', version: '3.0' }),
      ]);
      (catalogService.getAllAvailableModules as ReturnType<typeof vi.fn>).mockReturnValue([
        makeCatalogModule({ module_uuid: 'uuid-1', version: '1.1' }),
      ]);

      const updates = controller.syncUpdateMarks();

      expect(updates.map((u) => u.installedModuleId)).toEqual([5]);
      expect(setUpdateAvailable).toHaveBeenCalledWith([5]);
    });
  });
});

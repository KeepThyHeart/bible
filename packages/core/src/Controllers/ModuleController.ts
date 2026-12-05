import { ModuleMetadata, ModuleFeature } from '../Data/Models/Main/ModuleMetadata';
import { DownloadQueue } from '../Data/Models/Main/DownloadQueue';
import { IModuleMetadataRepository } from '../Data/Repositories/IModuleMetadataRepository';
import { IDownloadQueueRepository } from '../Data/Repositories/IDownloadQueueRepository';
import { IDownloadService } from '../Services/IDownloadService';
import { IInstallationService, InstallHooks } from '../Services/IInstallationService';
import { IModuleCatalogService } from '../Services/IModuleCatalogService';
import {
  CatalogModule,
  ModuleFilter,
  DownloadProgress,
  InstallationResult,
  UpdateCheckResult
} from '../Data/Core/CatalogTypes';
import { isReadableFormatVersion } from '../Data/Format/ModuleFormat';
import {
  detectModuleUpdates,
  findModuleUpdate,
  type ModuleUpdateCandidate
} from '../Data/Core/ModuleUpdates';

/**
 * Module Controller
 * Orchestrates module discovery, download, installation, and management.
 *
 * Accepts repository interfaces (not ISql) so callers control database lifecycle
 * and the controller remains testable without a real database.
 */
export class ModuleController {
  constructor(
    private moduleMetadataRepo: IModuleMetadataRepository,
    private downloadQueueRepo: IDownloadQueueRepository,
    private downloadService: IDownloadService,
    private installationService: IInstallationService,
    private catalogService: IModuleCatalogService,
    private tempDownloadPath: string
  ) {
    this.setupDownloadCallbacks();
  }

  /** Module identity per in-flight queue entry, so progress can name its module. */
  private readonly queueModules = new Map<number, { moduleId: string; moduleName: string }>();

  /**
   * Fill in the moduleId/moduleName the download service leaves blank. Uses the
   * identity recorded at install time, else the queue row. Mutates in place so
   * every progress listener sharing the object sees the real values.
   */
  private withModuleInfo(progress: DownloadProgress): DownloadProgress {
    let info = this.queueModules.get(progress.queueId);
    if (!info) {
      const row = this.downloadQueueRepo.getById(progress.queueId);
      if (row) info = { moduleId: row.moduleId, moduleName: row.moduleName };
    }
    if (info) {
      progress.moduleId = info.moduleId;
      progress.moduleName = info.moduleName;
    }
    return progress;
  }

  /**
   * Search available modules
   */
  searchModules(filter: ModuleFilter): CatalogModule[] {
    return this.catalogService.searchModules(filter);
  }

  /**
   * Get all available modules
   */
  getAvailableModules(): CatalogModule[] {
    return this.catalogService.getAllAvailableModules();
  }

  /**
   * Get all installed modules
   */
  getInstalledModules(): ModuleMetadata[] {
    return this.moduleMetadataRepo.getAll();
  }

  /**
   * Get module details
   */
  getModuleDetails(moduleId: number): ModuleMetadata | undefined {
    return this.moduleMetadataRepo.getById(moduleId);
  }

  /**
   * Install a module.
   *
   * @param catalogModuleId - The catalog module id to install.
   * @param catalogId - When given, resolve `catalogModuleId` only against
   *                    that catalog (see `IModuleCatalogService.getModuleInfo`)
   *                    rather than across every enabled catalog. First-run
   *                    starter-pack installs always pass this, so a
   *                    third-party catalog can never satisfy an install the
   *                    user believes is coming from the official one.
   */
  async installModule(
    catalogModuleId: string,
    catalogId?: number,
    hooks?: InstallHooks
  ): Promise<InstallationResult> {
    try {
      // Get module info from catalog
      const moduleInfo = this.catalogService.getModuleInfo(catalogModuleId, catalogId);
      if (!moduleInfo) {
        return {
          success: false,
          error: 'Module not found in catalog'
        };
      }

      // Check if already installed
      const existing = this.moduleMetadataRepo.getByAbbreviation(moduleInfo.abbreviation);
      if (existing) {
        return {
          success: false,
          error: 'Module already installed'
        };
      }

      // Refuse a format_version this build cannot read before any network
      // request for the module payload starts - the whole point of carrying
      // format_version in the catalog is to make that refusal possible before
      // the download, not after it. Allow-list lookup only, never a numeric
      // comparison (see ModuleFormat.ts's doc comment on why a range would be
      // wrong). Absence of the field is not a violation - an older catalog
      // that predates it, or an entry this catalog schema has no opinion on,
      // simply has nothing to check (mirrors validateModuleFile.ts's posture).
      if (moduleInfo.format_version && !isReadableFormatVersion(moduleInfo.format_version)) {
        return {
          success: false,
          error: `"${moduleInfo.name}" uses format_version ${moduleInfo.format_version}, which this version of the app cannot read. Update the app to install this module.`
        };
      }

      return await this.downloadAndInstall(moduleInfo, hooks);
    } catch (error) {
      return {
        success: false,
        error: (error as Error).message
      };
    }
  }

  /**
   * Download a catalog module and hand it to the installation service.
   * `replaceModuleId` makes it an update: the installed copy is replaced only
   * after the new file has been downloaded and verified (see
   * `IInstallationService.installModule`). Throws on a failed download.
   */
  private async downloadAndInstall(
    moduleInfo: CatalogModule,
    hooks?: InstallHooks,
    replaceModuleId?: number
  ): Promise<InstallationResult> {
    // Create download queue entry
    const downloadQueue = new DownloadQueue({
      moduleId: moduleInfo.module_id,
      moduleName: moduleInfo.name,
      downloadUrl: moduleInfo.download_url,
      downloadSizeBytes: moduleInfo.download_size_bytes,
      status: 'pending'
    });

    const queueEntry = this.downloadQueueRepo.create(downloadQueue);
    this.queueModules.set(queueEntry.queueId!, {
      moduleId: moduleInfo.module_id,
      moduleName: moduleInfo.name
    });
    hooks?.onQueued?.(queueEntry.queueId!);
    hooks?.onStage?.('downloading');

    // Determine temp file path. The extension follows what download_url
    // actually names, rather than assuming `.db.gz`: InstallationService's
    // own installModule() downstream branches on `sourcePath.endsWith('.gz')`
    // to decide whether to decompress, so this temp filename must agree with
    // the real payload or that branch picks the wrong path (attempts to
    // gunzip a non-gzip file, or skips decompressing one that needs it).
    // `.gz` (transport compression) is stripped first so a `.db.gz` payload
    // still contributes its real `.db` extension underneath, rather than
    // collapsing to just `.gz`.
    const downloadUrlPath = new URL(moduleInfo.download_url).pathname;
    const isGzipped = downloadUrlPath.endsWith('.gz');
    const withoutGz = isGzipped ? downloadUrlPath.slice(0, -'.gz'.length) : downloadUrlPath;
    const lastDot = withoutGz.lastIndexOf('.');
    const baseExtension = lastDot >= 0 ? withoutGz.slice(lastDot) : '.db';
    const extension = isGzipped ? `${baseExtension}.gz` : baseExtension;
    const fileName = `${moduleInfo.module_id}_v${moduleInfo.version}${extension}`;
    const tempFilePath = `${this.tempDownloadPath}/${fileName}`;

    // Start download. The catalog's checksum covers the unpacked module, so
    // the installation service checks it after unpacking, not the download.
    let downloadedPath: string;
    try {
      downloadedPath = await this.downloadService.startDownload(
        queueEntry.queueId!,
        moduleInfo.download_url,
        tempFilePath
      );
    } catch (downloadError) {
      // Leave the queue row honest: a failed or cancelled download is not 'pending' forever.
      try {
        this.downloadQueueRepo.updateStatus(queueEntry.queueId!, 'failed', (downloadError as Error).message);
      } catch {
        /* best effort */
      }
      throw downloadError;
    } finally {
      this.queueModules.delete(queueEntry.queueId!);
    }

    // Mark download as completed in queue
    this.downloadQueueRepo.updateStatus(queueEntry.queueId!, 'completed');

    // Install module
    const installResult = await this.installationService.installModule(downloadedPath, {
      moduleType: moduleInfo.module_type,
      moduleName: moduleInfo.name,
      abbreviation: moduleInfo.abbreviation,
      version: moduleInfo.version,
      languageCode: moduleInfo.language_code,
      features: moduleInfo.features as ModuleFeature[],
      metadata: {
        description: moduleInfo.description,
        author: moduleInfo.author,
        publisher: moduleInfo.publisher,
        year_published: moduleInfo.year_published,
        license: moduleInfo.license,
        license_url: moduleInfo.license_url,
      }
    }, moduleInfo.checksum
      ? {
          sha256: moduleInfo.checksum.replace('sha256:', ''),
          maxBytes: moduleInfo.installed_size_bytes || undefined,
        }
      : undefined, hooks,
      replaceModuleId !== undefined ? { replaceModuleId } : undefined);

    return installResult;
  }

  /**
   * Uninstall a module
   */
  async uninstallModule(moduleId: number, removeUserData: boolean = false): Promise<boolean> {
    return this.installationService.uninstallModule(moduleId, removeUserData);
  }

  /**
   * Update an installed module to the newest version its catalogs offer.
   *
   * Safe order: the new version is downloaded and verified first, and the old
   * one is replaced only then (`replaceModuleId`), so a failed download or a
   * file that fails verification leaves the installed module untouched. User
   * data keyed to the module (highlights, notes) is kept: the installation
   * service keeps the registry row (and its id) and updates it in place.
   */
  async updateModule(moduleId: number, hooks?: InstallHooks): Promise<InstallationResult> {
    try {
      const currentModule = this.moduleMetadataRepo.getById(moduleId);
      if (!currentModule) {
        return { success: false, error: 'Module not found' };
      }

      const catalogModule = findModuleUpdate(currentModule, this.catalogService.getAllAvailableModules());
      if (!catalogModule) {
        return { success: false, error: 'No update available' };
      }

      return await this.downloadAndInstall(catalogModule, hooks, moduleId);
    } catch (error) {
      return {
        success: false,
        error: (error as Error).message
      };
    }
  }

  /**
   * Check one installed module for an update in the cached catalogs (no
   * network). Matches by module uuid, then abbreviation, and only reports a
   * provably newer version - never a downgrade (see `ModuleUpdates.ts`).
   */
  async checkForUpdate(moduleId: number): Promise<UpdateCheckResult> {
    const module = this.moduleMetadataRepo.getById(moduleId);
    if (!module) {
      return {
        hasUpdate: false,
        currentVersion: ''
      };
    }

    const catalogModule = findModuleUpdate(module, this.catalogService.getAllAvailableModules());
    if (!catalogModule) {
      return {
        hasUpdate: false,
        currentVersion: module.version || ''
      };
    }

    return {
      hasUpdate: true,
      currentVersion: module.version || '',
      availableVersion: catalogModule.version,
      downloadUrl: catalogModule.download_url,
      downloadSizeBytes: catalogModule.download_size_bytes
    };
  }

  /**
   * Every installed module with an update in the cached catalogs. No network:
   * call after a catalog refresh to see what it brought.
   */
  getModuleUpdates(): ModuleUpdateCandidate[] {
    return detectModuleUpdates(this.moduleMetadataRepo.getAll(), this.catalogService.getAllAvailableModules());
  }

  /**
   * `getModuleUpdates`, and record the result in the registry
   * (`update_available`), so the Module Manager's badge and filter agree with
   * the Updates view. Run after every catalog refresh.
   */
  syncUpdateMarks(): ModuleUpdateCandidate[] {
    const updates = this.getModuleUpdates();
    this.moduleMetadataRepo.setUpdateAvailable?.(updates.map((u) => u.installedModuleId));
    return updates;
  }

  /**
   * Get download progress
   */
  getDownloadProgress(queueId: number): DownloadProgress | undefined {
    const progress = this.downloadService.getProgress(queueId);
    return progress ? this.withModuleInfo(progress) : undefined;
  }

  /**
   * Get all active downloads
   */
  getActiveDownloads(): DownloadProgress[] {
    return this.downloadService.getActiveDownloads().map((p) => this.withModuleInfo(p));
  }

  /**
   * Pause download
   */
  pauseDownload(queueId: number): void {
    this.downloadService.pauseDownload(queueId);
    this.downloadQueueRepo.updateStatus(queueId, 'paused');
  }

  /**
   * Resume download
   */
  async resumeDownload(queueId: number): Promise<void> {
    await this.downloadService.resumeDownload(queueId);
    this.downloadQueueRepo.updateStatus(queueId, 'downloading');
  }

  /**
   * Cancel download
   */
  cancelDownload(queueId: number): void {
    this.downloadService.cancelDownload(queueId);
    this.downloadQueueRepo.updateStatus(queueId, 'failed', 'Cancelled by user');
  }

  /**
   * Setup download service callbacks
   */
  private setupDownloadCallbacks(): void {
    // Progress callback
    this.downloadService.onProgress((progress) => {
      this.withModuleInfo(progress);
      this.downloadQueueRepo.updateProgress(
        progress.queueId,
        progress.progressBytes,
        progress.speedBps
      );
    });

    // Error callback
    this.downloadService.onError((queueId, error) => {
      this.downloadQueueRepo.updateStatus(queueId, 'failed', error.message);
    });
  }
}

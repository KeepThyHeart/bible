import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import * as crypto from 'crypto';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import log from 'electron-log';
import type { ISql } from '@bible/core';
import {
  ModuleMetadata,
  ModuleMetadataRepository,
  normalizeModuleType,
  hasSqliteHeader,
} from '@bible/core';
import type { InstallationResult } from '@bible/core';
import type { IInstallationService, InstallVerification, InstallHooks, InstallOptions } from '@bible/core';
import { readHeaderBytes, validateModuleFileForInstall } from './moduleInstallValidation';
import { runValidationInWorker } from './runValidationInWorker';
import { getSharedUserDb } from './sharedUserDb';
import { stabilizeModuleLinkage } from './moduleLinkStability';
import { normalizeRegistryPath } from './moduleRegistryIntegrity';
import type { KeywordIndexService } from './KeywordIndexService';
import { ModuleLoader } from './ModuleLoader';
import { getModuleDatabaseRegistry } from './ModuleDatabaseRegistry';

/**
 * Installation service implementation
 * Handles module installation, verification, and removal
 */
/** SHA-256 of a file, streamed so a large module is never held in memory whole. */
async function sha256OfFile(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

/** Module types whose files are named with a shorter prefix than the type. */
const FILE_PREFIX_BY_TYPE: Readonly<Record<string, string>> = {
  topical_index: 'topical',
  cross_reference: 'xref',
};

export class InstallationService implements IInstallationService {
  private moduleMetadataRepo: ModuleMetadataRepository;
  private modulesBasePath: string;
  private mainDb: ISql;

  /**
   * Optional: when supplied, a successful install triggers a best-effort
   * keyword-index build (F8, task 0027 revision 2) and a successful uninstall
   * prunes that module's index. Optional so every existing caller - including
   * every test in `__tests__/` that constructs this service directly - keeps
   * working unchanged; `moduleHandlers.ts`'s `initializeModuleManager()` is
   * the one real caller that supplies it.
   */
  constructor(
    mainDb: ISql,
    modulesBasePath: string,
    private readonly keywordIndexService?: KeywordIndexService
  ) {
    this.mainDb = mainDb;
    this.moduleMetadataRepo = new ModuleMetadataRepository(mainDb);
    this.modulesBasePath = modulesBasePath;
  }

  /**
   * Install a native format module
   *
   * @param verification - For a download: the checksum its catalog publishes
   *   for the unpacked module, and the unpacked size to stop at. The file is
   *   checked against it before anything opens it, and discarded if it fails.
   */
  async installModule(
    sourcePath: string,
    moduleInfo: Partial<ModuleMetadata>,
    verification?: InstallVerification,
    hooks?: InstallHooks,
    /**
     * `keepSource`: the file is the user's own (Upload Module, drag-and-drop),
     * not a download this app staged. It is copied into the modules folder and
     * left where it was, so uninstalling never deletes the user's only copy.
     *
     * `replaceModuleId`: an update (task 0250). That installed module is
     * removed - keeping its user data - only here, after the new file passed
     * every check above, so a bad download never costs the user the version
     * they had.
     */
    options?: InstallOptions
  ): Promise<InstallationResult> {
    try {
      hooks?.onStage?.('verifying');
      // Verify source file exists
      if (!fs.existsSync(sourcePath)) {
        return {
          success: false,
          error: 'Source file not found'
        };
      }

      // Decompress if .gz file
      const dbPath = sourcePath.endsWith('.gz') ? sourcePath.replace(/\.gz$/, '') : sourcePath;
      try {
        if (dbPath !== sourcePath) {
          await this.decompressModule(sourcePath, dbPath, verification?.maxBytes);
        }

        // A download is checked against the checksum its catalog publishes -
        // which covers the unpacked module - before anything opens it. Until
        // then the file is untrusted, and SQLite parsing a hostile database is
        // a far larger attack surface than gunzip.
        if (verification) {
          const actual = await sha256OfFile(dbPath);
          if (actual !== verification.sha256.toLowerCase()) {
            throw new Error(`Checksum verification failed (expected ${verification.sha256}, got ${actual})`);
          }
        }
      } catch (error) {
        // A download that fails is discarded rather than kept to be resumed or
        // retried from. A user's own file (no verification) is never deleted.
        if (verification) {
          for (const file of new Set([sourcePath, dbPath])) {
            fs.rmSync(file, { force: true });
          }
        }
        throw error;
      }

      // Verify module - file-format header check first, then a structural +
      // canon conformance gate (E3). A downloaded module is UNTRUSTED: a
      // shifted-canon module resolves every reference to plausible text from the
      // wrong book, silently and permanently, so it must be refused before it is
      // ever registered - not merely "is this a SQLite file".
      // A download refused below is discarded too; a user's own file is kept.
      const discardRefusedDownload = () => {
        if (!verification) return;
        for (const file of new Set([sourcePath, dbPath])) fs.rmSync(file, { force: true });
      };
      const isValid = await this.verifyModule(dbPath);
      if (!isValid) {
        discardRefusedDownload();
        return {
          success: false,
          error: 'Module verification failed'
        };
      }

      const conformance = await runValidationInWorker(dbPath, this.loadCanonChapters());
      if (!conformance.ok) {
        discardRefusedDownload();
        return {
          success: false,
          error: `Module failed conformance validation: ${conformance.errors.join('; ')}`
        };
      }

      // Stable identity gate. `module_metadata.module_uuid` is NOT NULL and
      // carries a full UNIQUE index, and core's schema is explicit that a
      // module file without a UUID is not installable -- reject it at import
      // rather than registering it with a NULL (see the 2.1 Module Metadata
      // note in packages/core/sql/schemas/initial/MainDatabase.sql). Pre-2.0
      // modules have no `module_info.module_uuid` and fail here; they also fail
      // `scripts/validate-module.js` for the same reason.
      //
      // This runs BEFORE the rename below: a refused module must be left where
      // it was found, not moved into the modules tree.
      //
      // A catalog entry does not carry the module's identity; the file does, and
      // it has passed every check above, so it is safe to read it from there.
      const moduleUuid = moduleInfo.moduleUuid ?? (await this.extractModuleInfo(dbPath)).moduleUuid;
      if (!moduleUuid) {
        return {
          success: false,
          error:
            'Module has no module_info.module_uuid. Pre-2.0 modules cannot be ' +
            'registered; re-export the module in the current format.'
        };
      }

      hooks?.onStage?.('installing');

      if (options?.replaceModuleId !== undefined) {
        return await this.replaceInPlace(options.replaceModuleId, sourcePath, dbPath, moduleInfo, moduleUuid);
      }

      // Determine module type and ID from filename or metadata
      const moduleType = moduleInfo.moduleType!;
      const moduleId = moduleInfo.abbreviation || path.basename(dbPath, '.db');

      // Get final destination path
      const destinationPath = this.getModulePath(moduleType, moduleId);

      // Ensure parent directory exists
      const parentDir = path.dirname(destinationPath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }

      const tempDecompressed = dbPath !== sourcePath;
      if (options?.keepSource) {
        // The user's own file: copy, never move. Only a decompressed temporary
        // of ours (and its sidecars) is cleaned up; the chosen file stays.
        await fs.promises.copyFile(dbPath, destinationPath);
        if (tempDecompressed) {
          for (const ext of ['', '-wal', '-shm', '-journal']) fs.rmSync(dbPath + ext, { force: true });
        }
      } else {
        // Move module to final location
        try {
          fs.renameSync(dbPath, destinationPath);
        } catch (moveError) {
          // The downloads folder and the modules folder can be on different
          // volumes (a data directory moved to another drive); rename cannot
          // cross them, so copy and then remove the source.
          if ((moveError as NodeJS.ErrnoException).code !== 'EXDEV') throw moveError;
          await fs.promises.copyFile(dbPath, destinationPath);
          fs.rmSync(dbPath, { force: true });
        }

        // The checks above opened the file at its download path; SQLite may have
        // left -wal/-shm/-journal there. Only the .db moved, so drop the orphans.
        for (const ext of ['-wal', '-shm', '-journal']) {
          fs.rmSync(dbPath + ext, { force: true });
        }
      }

      // Get module size
      const sizeBytes = await this.getModuleSize(destinationPath);

      // Create metadata entity
      const metadata = new ModuleMetadata({
        moduleType: moduleType,
        // Carried through from `module_info.module_uuid` so the registry row
        // has the stable identity the install-policy check keys on. Guaranteed
        // present by the gate above.
        moduleUuid,
        moduleName: moduleInfo.moduleName!,
        abbreviation: moduleInfo.abbreviation,
        version: moduleInfo.version,
        languageCode: moduleInfo.languageCode,
        // Forward slashes on every platform: the registry's stored form, which
        // the start-up scan compares against (see `toRegistryPath`).
        databasePath: normalizeRegistryPath(path.relative(path.dirname(this.modulesBasePath), destinationPath)),
        sizeBytes,
        isIndexed: false,
        features: moduleInfo.features || [],
        metadata: moduleInfo.metadata
      });

      // Register in database
      const registeredModuleId = await this.registerModule(metadata);

      // A reader that asked for this module before it was installed got a
      // miss, and the module loaders remember a miss for 30 s; an update may
      // also have a connection open on the file just replaced. Drop both so the
      // very next request opens the module that is now on disk.
      if (metadata.abbreviation) {
        try {
          ModuleLoader.evictEverywhere(metadata.abbreviation);
        } catch (error) {
          log.warn(`[InstallationService] Failed to reset cached handles for ${metadata.abbreviation}:`, error);
        }
      }

      // Best-effort keyword-index build (F8, task 0027 revision 2). The
      // module is already fully installed and readable at this point -
      // registerModule() above succeeded - so this is a strictly separate,
      // NON-blocking second phase: fire-and-forget, never awaited, so a slow
      // or failed build can never add latency to this call or turn a
      // successful install into a reported failure. See
      // `KeywordIndexService.triggerBuildAfterInstall`'s doc comment for the
      // full reasoning behind not awaiting it even wrapped in a try/catch.
      this.keywordIndexService?.triggerBuildAfterInstall({
        moduleType,
        absoluteDatabasePath: destinationPath,
      });

      // Clean up compressed file if it exists
      if (sourcePath.endsWith('.gz') && fs.existsSync(sourcePath)) {
        fs.unlinkSync(sourcePath);
      }

      return {
        success: true,
        moduleId: registeredModuleId,
        moduleName: metadata.moduleName
      };
    } catch (error) {
      return {
        success: false,
        error: (error as Error).message
      };
    }
  }

  /**
   * Update an installed module in place (task 0250). Called only once the new
   * file has passed every check.
   *
   * The registry row is UPDATED, not deleted and re-created, so its
   * `module_id` - which highlights, pins, per-module display options and
   * history in the user database point at - stays the same. The file swap is
   * staged so that any failure puts the old version back:
   *
   *   1. the new file is moved beside the destination as `<dest>.new`;
   *   2. open handles on the old file are closed and it is renamed `<old>.old`;
   *   3. `<dest>.new` becomes `<dest>`, and the row is updated;
   *   4. only then is `<old>.old` deleted.
   *
   * On an error in 2-3 the new file is removed and `<old>.old` renamed back,
   * and the row is left as it was.
   */
  private async replaceInPlace(
    replaceModuleId: number,
    sourcePath: string,
    dbPath: string,
    moduleInfo: Partial<ModuleMetadata>,
    moduleUuid: string
  ): Promise<InstallationResult> {
    const discardDownload = () => {
      for (const file of new Set([sourcePath, dbPath])) {
        for (const ext of ['', '-wal', '-shm', '-journal']) fs.rmSync(file + ext, { force: true });
      }
    };

    const existing = this.moduleMetadataRepo.getById(replaceModuleId);
    if (!existing) {
      discardDownload();
      return { success: false, error: 'The installed version to replace was not found' };
    }

    const moduleType = moduleInfo.moduleType ?? existing.moduleType;
    const oldPath = path.resolve(path.dirname(this.modulesBasePath), existing.databasePath);
    // The update takes the old file's place. Only a change of type moves it,
    // and never onto a file that is already there (another module's).
    const destinationPath = moduleType === existing.moduleType
      ? oldPath
      : this.getModulePath(moduleType, moduleInfo.abbreviation || existing.abbreviation || path.basename(dbPath, '.db'));
    if (destinationPath !== oldPath && fs.existsSync(destinationPath)) {
      discardDownload();
      return { success: false, error: 'Another module already uses the file this update would be installed to' };
    }
    const stagedPath = `${destinationPath}.new`;
    const backupPath = `${oldPath}.old`;
    fs.mkdirSync(path.dirname(destinationPath), { recursive: true });

    // 1. Stage the new file next to its destination (same volume, so the swap is a rename).
    try {
      fs.rmSync(stagedPath, { force: true });
      try {
        fs.renameSync(dbPath, stagedPath);
      } catch (moveError) {
        if ((moveError as NodeJS.ErrnoException).code !== 'EXDEV') throw moveError;
        await fs.promises.copyFile(dbPath, stagedPath);
      }
    } catch (error) {
      fs.rmSync(stagedPath, { force: true });
      discardDownload();
      return { success: false, error: `Could not stage the update: ${(error as Error).message}` };
    }
    discardDownload();

    // 2-3. Swap the files and update the row, rolling back on any error.
    let movedOld = false;
    let movedNew = false;
    try {
      try {
        if (existing.abbreviation) ModuleLoader.evictEverywhere(existing.abbreviation);
        getModuleDatabaseRegistry().close(oldPath);
      } catch (error) {
        log.warn(`[InstallationService] Failed to close handles for module ${replaceModuleId}:`, error);
      }
      if (fs.existsSync(oldPath)) {
        fs.renameSync(oldPath, backupPath);
        movedOld = true;
      }
      for (const ext of ['-wal', '-shm', '-journal']) fs.rmSync(oldPath + ext, { force: true });
      fs.renameSync(stagedPath, destinationPath);
      movedNew = true;

      const updated = new ModuleMetadata({
        moduleId: replaceModuleId,
        moduleUuid,
        moduleType,
        moduleName: moduleInfo.moduleName ?? existing.moduleName,
        abbreviation: moduleInfo.abbreviation ?? existing.abbreviation,
        version: moduleInfo.version ?? existing.version,
        languageCode: moduleInfo.languageCode ?? existing.languageCode,
        installedDate: existing.installedDate,
        lastUpdated: new Date().toISOString(),
        databasePath: normalizeRegistryPath(path.relative(path.dirname(this.modulesBasePath), destinationPath)),
        sizeBytes: await this.getModuleSize(destinationPath),
        isIndexed: false,
        features: moduleInfo.features ?? existing.features,
        swordMetadata: existing.swordMetadata,
        // Keep what the user set on the row (usage, hidden) and take the catalog's description fields.
        metadata: { ...(existing.metadata ?? {}), ...(moduleInfo.metadata ?? {}) },
      });
      // One transaction: the row moves to the new version whole, or not at all.
      this.mainDb.transaction(() => {
        this.moduleMetadataRepo.update(updated);
        this.mainDb.execute('UPDATE module_metadata SET update_available = 0 WHERE module_id = ?', [replaceModuleId]);
      });
    } catch (error) {
      log.error(`[InstallationService] Update of module ${replaceModuleId} failed; restoring the installed version:`, error);
      try {
        if (movedNew) fs.rmSync(destinationPath, { force: true });
        fs.rmSync(stagedPath, { force: true });
        if (movedOld) fs.renameSync(backupPath, oldPath);
      } catch (restoreError) {
        log.error('[InstallationService] Could not restore the installed version:', restoreError);
      }
      return { success: false, error: `Could not replace the installed version: ${(error as Error).message}` };
    }

    // 4. Committed. Everything from here is best-effort cleanup: a failure is
    // logged and never turns the finished update into a reported failure.
    const abbreviation = moduleInfo.abbreviation ?? existing.abbreviation;
    if (abbreviation) {
      try {
        ModuleLoader.evictEverywhere(abbreviation);
      } catch (error) {
        log.warn(`[InstallationService] Failed to reset cached handles for ${abbreviation}:`, error);
      }
    }
    try {
      fs.rmSync(backupPath, { force: true });
      if (oldPath !== destinationPath) {
        for (const ext of ['-wal', '-shm', '-journal']) fs.rmSync(oldPath + ext, { force: true });
      }
    } catch (error) {
      log.warn(`[InstallationService] Could not delete the replaced file ${backupPath}:`, error);
    }
    // The content changed, so the keyword index is rebuilt (best-effort, not awaited).
    if (this.keywordIndexService) {
      for (const uuid of new Set([existing.moduleUuid, moduleUuid].filter(Boolean))) {
        try {
          await this.keywordIndexService.pruneIndex(uuid, existing.moduleType);
        } catch (error) {
          log.warn(`[InstallationService] Failed to prune keyword index for module ${replaceModuleId}:`, error);
        }
      }
      this.keywordIndexService.triggerBuildAfterInstall({ moduleType, absoluteDatabasePath: destinationPath });
    }

    return { success: true, moduleId: replaceModuleId, moduleName: moduleInfo.moduleName ?? existing.moduleName };
  }

  /**
   * Verify module integrity
   */
  async verifyModule(dbPath: string): Promise<boolean> {
    try {
      // Check if file exists and is readable
      if (!fs.existsSync(dbPath)) {
        return false;
      }

      const stats = fs.statSync(dbPath);
      if (stats.size === 0) {
        return false;
      }

      // The byte comparison itself lives once, in packages/core, so this and
      // `validateModuleForInstall`'s own header gate (and moduleDetector's)
      // never drift against each other - see hasSqliteHeader's doc comment.
      const header = readHeaderBytes(dbPath);
      return header !== null && hasSqliteHeader(header);
    } catch (error) {
      return false;
    }
  }

  /**
   * Register module in main database
   */
  async registerModule(moduleInfo: ModuleMetadata): Promise<number> {
    // Set installation date if not already set
    if (!moduleInfo.installedDate) {
      moduleInfo.installedDate = new Date().toISOString();
    }

    // Create the module
    const created = this.moduleMetadataRepo.create(moduleInfo);
    const newModuleId = created.moduleId!;

    // A7: module_id is a fresh AUTOINCREMENT value on every (re-)registration,
    // but highlights in the user DB are keyed to it. Remap any highlights from
    // this module's previous id so removing and re-adding a translation doesn't
    // orphan them. Best-effort - never blocks the install.
    await stabilizeModuleLinkage(
      this.mainDb,
      () => getSharedUserDb(),
      moduleInfo.moduleType,
      moduleInfo.abbreviation,
      newModuleId
    );

    return newModuleId;
  }

  /**
   * Uninstall a module
   */
  async uninstallModule(moduleId: number, _removeUserData: boolean = false): Promise<boolean> {
    try {
      // Get module metadata
      const module = this.moduleMetadataRepo.getById(moduleId);
      if (!module) {
        return false;
      }

      // Prune this module's keyword index (F8, task 0027 revision 2) before
      // the module file itself is deleted below, so nothing is left pointing
      // at a file that is about to disappear. Best-effort and awaited (unlike
      // the post-install build): this is a bounded delete of at most one
      // small `.kwi` file and one `keyword_index` row, not a build, so there
      // is no latency concern - but a failure here must still never stop the
      // uninstall itself from completing, which is why it is swallowed rather
      // than propagated. `module.moduleUuid` can be null/empty for a module
      // registered before stable identity existed (pre-F3); such a module was
      // never a valid `SidecarFts5Provider` target in the first place (see
      // that provider's `unsupportedReason()`), so there is nothing to prune.
      if (this.keywordIndexService && module.moduleUuid) {
        try {
          await this.keywordIndexService.pruneIndex(module.moduleUuid, module.moduleType);
        } catch (error) {
          log.warn(`[InstallationService] Failed to prune keyword index for module ${moduleId}:`, error);
        }
      }

      // Delete module file - resolve relative databasePath against modules base
      const absolutePath = path.resolve(path.dirname(this.modulesBasePath), module.databasePath);
      // Close every open handle first (loader caches + registry), or the
      // removed module keeps being served and -wal/-shm sidecars are orphaned.
      try {
        if (module.abbreviation) ModuleLoader.evictEverywhere(module.abbreviation);
        getModuleDatabaseRegistry().close(absolutePath);
      } catch (error) {
        log.warn(`[InstallationService] Failed to close handles for module ${moduleId}:`, error);
      }
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        fs.rmSync(absolutePath + suffix, { force: true });
      }

      // Remove from database
      this.moduleMetadataRepo.delete(moduleId);

      // TODO: If removeUserData is true, delete user highlights, notes, etc.
      // This would require access to user database

      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * Get module installation path
   * Uses flat layout: modules/bible_asv.db (matching moduleDetector convention)
   */
  getModulePath(moduleType: string, moduleId: string): string {
    // File names keep the short prefixes `moduleDetector` recognises
    // (`topical_*`, `xref_*`); `cross_reference_*` would not be found by it.
    const filePrefix = FILE_PREFIX_BY_TYPE[moduleType] ?? moduleType;
    const filename = `${filePrefix}_${moduleId.toLowerCase()}.db`;
    return path.join(this.modulesBasePath, filename);
  }

  /**
   * Decompress a gzipped module file
   *
   * With `maxBytes`, unpacking stops once the output passes it, so a small
   * download cannot inflate to fill the disk. A partial or over-long output is
   * removed rather than left to be mistaken for a module.
   */
  async decompressModule(sourcePath: string, destinationPath: string, maxBytes?: number): Promise<void> {
    let unpacked = 0;
    const cap = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        unpacked += chunk.length;
        if (maxBytes !== undefined && unpacked > maxBytes) {
          callback(new Error(`Module unpacks to more than the ${maxBytes} bytes its catalog declares`));
          return;
        }
        callback(null, chunk);
      }
    });

    try {
      await pipeline(
        fs.createReadStream(sourcePath),
        zlib.createGunzip(),
        cap,
        fs.createWriteStream(destinationPath)
      );
    } catch (error) {
      fs.rmSync(destinationPath, { force: true });
      throw error;
    }
  }

  /**
   * Get module size on disk
   */
  async getModuleSize(dbPath: string): Promise<number> {
    try {
      const stats = fs.statSync(dbPath);
      return stats.size;
    } catch (error) {
      return 0;
    }
  }

  /**
   * Structural + canon conformance gate for the untrusted install path (E3),
   * plus the install column of the F5 module-file rule table (design doc
   * §2.8): a readable `format_version` is now an install-time hard error, not
   * just a nice-to-have, and an unregistered `compression` codec is a
   * warning that lets the install proceed with reduced capability rather than
   * failing it.
   *
   * Mirrors the critical MUST checks of `scripts/validate-module.js`, but runs
   * under Electron's `better-sqlite3` (the script's `sqlite3` driver cannot be
   * loaded in the main process). The module is opened READ-ONLY so this never
   * mutates the file being validated.
   *
   * Checks: the SQLite file header (real byte check, before the file is even
   * opened - see `hasSqliteHeader`'s doc comment for why); `module_info`
   * present with a single `info_id = 1` row; a valid `module_uuid`; a
   * `format_version` this build can read; `compression` (when the column
   * exists) naming a codec this build has - all four of those last routed
   * through `validateModuleFile()` in `@bible/core`, the one place the F5
   * rule table is implemented, rather than re-checked here by hand; `canon` /
   * `versification` carrying the only accepted values (bespoke to this app,
   * not part of the design doc's table); `verse_link` and `schema_version`
   * present; and no Bible verse falling outside the 66-book canon or
   * exceeding a book's canonical chapter/verse counts (the shifted-canon
   * rejection). Text-hygiene checks are intentionally omitted here - they
   * gauge conversion quality, not reference-space safety.
   */
  validateModuleForInstall(dbPath: string): { ok: boolean; errors: string[]; warnings: string[] } {
    return validateModuleFileForInstall(dbPath, this.loadCanonChapters());
  }

  /**
   * The canonical (book -> per-chapter verse counts) map, from `main.db`.
   * Returns an empty map when the reference space is unpopulated, in which case
   * the canon check is skipped rather than failing a valid module.
   */
  private loadCanonChapters(): Map<number, number[]> {
    const chapters = new Map<number, number[]>();
    try {
      const rows = this.mainDb.queryAll<{ book_number: number; chapter: number; verse_count: number }>(`
        SELECT b.book_number AS book_number, ci.chapter AS chapter, ci.verse_count AS verse_count
        FROM chapter_info ci
        JOIN bible_book b ON b.book_id = ci.book_id
        ORDER BY b.book_number, ci.chapter
      `);
      for (const row of rows) {
        if (!chapters.has(row.book_number)) chapters.set(row.book_number, []);
        chapters.get(row.book_number)![row.chapter - 1] = row.verse_count;
      }
    } catch {
      // main.db reference space unavailable - caller skips the canon check.
    }
    return chapters;
  }

  /**
   * Extract module information from a module database file
   * @param dbPath Path to module database (.db or .db.gz)
   * @returns Module metadata extracted from module_info table
   */
  async extractModuleInfo(dbPath: string): Promise<Partial<ModuleMetadata>> {
    let tempPath: string | undefined;
    let dbToRead = dbPath;

    try {
      // If .gz file, decompress to temp location first
      if (dbPath.endsWith('.gz')) {
        tempPath = dbPath.replace(/\.gz$/, '.temp.db');
        await this.decompressModule(dbPath, tempPath);
        dbToRead = tempPath;
      }

      // Verify it's a valid SQLite database
      const isValid = await this.verifyModule(dbToRead);
      if (!isValid) {
        throw new Error('Invalid module database file');
      }

      // Open database and read module_info table
      // Note: We need to use better-sqlite3 for synchronous access
      const Database = require('better-sqlite3-multiple-ciphers');
      const db = new Database(dbToRead, { readonly: true });

      try {
        // Check if module_info table exists
        const tableExists = db.prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='module_info'"
        ).get();

        if (!tableExists) {
          throw new Error('module_info table not found - invalid module format');
        }

        // Read module_info
        const info = db.prepare('SELECT * FROM module_info LIMIT 1').get();

        if (!info) {
          throw new Error('module_info table is empty');
        }

        // Extract metadata. v2 renamed columns: `name` -> `full_name`,
        // `version` -> `content_version`. Fall back to the v1 names so a legacy
        // module still reads, but prefer the v2 columns.
        const metadata: Partial<ModuleMetadata> = {
          moduleType: normalizeModuleType(info.module_type),
          // v2 identity. Absent in v1 modules; the conformance gate in
          // `validateModuleConformance` is what requires it for new content,
          // so reading it optionally here keeps legacy files importable.
          moduleUuid: info.module_uuid ?? undefined,
          moduleName: info.full_name ?? info.name ?? info.title,
          abbreviation: info.abbreviation,
          version: info.content_version ?? info.version,
          languageCode: info.language_code,
          features: info.features ? JSON.parse(info.features) : [],
          metadata: info.metadata ? JSON.parse(info.metadata) : {}
        };

        return metadata;
      } finally {
        db.close();
      }
    } catch (error) {
      throw new Error(`Failed to extract module info: ${(error as Error).message}`);
    } finally {
      // Clean up temp file if we created one
      if (tempPath && fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
      }
    }
  }

}

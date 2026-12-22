// Module Manager API - single chokepoint that unwraps `Result<T>` envelopes.
//
// The main-process handlers in `electron/ipc/moduleHandlers.ts` have been
// migrated to `ipcHandler` (cleanup item 2.3a) and now return
// `{ ok, value } | { ok: false, error }` via the preload bridge.
// `moduleManagerAPI` calls `unwrap()` on every method so downstream slices
// receive plain values and errors throw as `IpcResultError`.
import { requireElectronAPI } from '../../services/electronAPI';
import { unwrap } from '../../services/ipcResult';
import { searchAPI } from '../../services/electronAPI';
import type { KeywordIndexStatusDto } from '../../../../electron/services/KeywordIndexService';

import type { InstallJob } from '../../../../electron/services/ModuleInstallManager';
import type { ModuleUpdateCandidate } from '@bible/core';

export type { KeywordIndexStatusDto, InstallJob, ModuleUpdateCandidate };

export const moduleAPI = {
  async init() {
    return unwrap(requireElectronAPI().moduleManager.init());
  },
  async getAvailableModules(filter?: any) {
    return unwrap(requireElectronAPI().moduleManager.getAvailableModules(filter));
  },
  async getInstalledModules() {
    return unwrap(requireElectronAPI().moduleManager.getInstalledModules());
  },
  async searchModules(filter: any) {
    return unwrap(requireElectronAPI().moduleManager.searchModules(filter));
  },
  async installModule(moduleId: string, catalogId?: number) {
    return unwrap(requireElectronAPI().moduleManager.installModule(moduleId, catalogId));
  },
  async startInstall(moduleId: string, catalogId?: number): Promise<InstallJob> {
    return unwrap(requireElectronAPI().moduleManager.startInstall(moduleId, catalogId));
  },
  async getInstallJobs(): Promise<InstallJob[]> {
    return unwrap(requireElectronAPI().moduleManager.getInstallJobs());
  },
  async cancelInstall(jobId: number): Promise<boolean> {
    return unwrap(requireElectronAPI().moduleManager.cancelInstall(jobId));
  },
  async retryInstall(jobId: number): Promise<InstallJob | null> {
    return unwrap(requireElectronAPI().moduleManager.retryInstall(jobId));
  },
  async dismissInstall(jobId: number): Promise<void> {
    return unwrap(requireElectronAPI().moduleManager.dismissInstall(jobId));
  },
  async getFreeSpace(): Promise<number | null> {
    return unwrap(requireElectronAPI().moduleManager.getFreeSpace());
  },
  async installFromFile() {
    return unwrap(requireElectronAPI().moduleManager.installFromFile());
  },
  async installFromPath(filePath: string, allowOverwrite?: boolean) {
    return unwrap(requireElectronAPI().moduleManager.installFromPath(filePath, allowOverwrite));
  },
  async installPackFromPath(
    archivePath: string,
    allowOverwrite?: boolean,
    options?: { acceptUnverified?: boolean }
  ) {
    return unwrap(requireElectronAPI().moduleManager.installPackFromPath(archivePath, allowOverwrite, options));
  },
  async inspectPack(archivePath: string) {
    return unwrap(requireElectronAPI().moduleManager.inspectPack(archivePath));
  },
  async uninstallModule(moduleId: number, removeUserData?: boolean) {
    return unwrap(requireElectronAPI().moduleManager.uninstallModule(moduleId, removeUserData));
  },
  async updateModule(moduleId: number) {
    return unwrap(requireElectronAPI().moduleManager.updateModule(moduleId));
  },
  async checkForUpdates(moduleId: number) {
    return unwrap(requireElectronAPI().moduleManager.checkForUpdates(moduleId));
  },
  /** Installed modules with a newer catalog version, from the cached catalogs (no network). */
  async getUpdates(): Promise<ModuleUpdateCandidate[]> {
    return unwrap(requireElectronAPI().moduleManager.getUpdates());
  },
  /** Queue a background update; progress arrives through `getInstallJobs`. */
  async startUpdate(installedModuleId: number): Promise<InstallJob> {
    return unwrap(requireElectronAPI().moduleManager.startUpdate(installedModuleId));
  },
  async getModuleDetails(moduleId: number) {
    return unwrap(requireElectronAPI().moduleManager.getModuleDetails(moduleId));
  },
  async getModuleProvenance(moduleId: number) {
    return unwrap(requireElectronAPI().moduleManager.getModuleProvenance(moduleId));
  },
  async getKeywordIndexStatus(moduleId: number): Promise<KeywordIndexStatusDto> {
    return unwrap(requireElectronAPI().moduleManager.getKeywordIndexStatus(moduleId));
  },
  async rebuildKeywordIndex(moduleId: number): Promise<KeywordIndexStatusDto> {
    return unwrap(requireElectronAPI().moduleManager.rebuildKeywordIndex(moduleId));
  },
  async deleteKeywordIndex(moduleId: number): Promise<KeywordIndexStatusDto> {
    return unwrap(requireElectronAPI().moduleManager.deleteKeywordIndex(moduleId));
  },
  async getDownloadProgress(queueId: number) {
    return unwrap(requireElectronAPI().moduleManager.getDownloadProgress(queueId));
  },
  async getActiveDownloads() {
    return unwrap(requireElectronAPI().moduleManager.getActiveDownloads());
  },
  async pauseDownload(queueId: number) {
    return unwrap(requireElectronAPI().moduleManager.pauseDownload(queueId));
  },
  async resumeDownload(queueId: number) {
    return unwrap(requireElectronAPI().moduleManager.resumeDownload(queueId));
  },
  async cancelDownload(queueId: number) {
    return unwrap(requireElectronAPI().moduleManager.cancelDownload(queueId));
  },
  async getAllRepositories() {
    return unwrap(requireElectronAPI().moduleManager.getAllRepositories());
  },
  async refreshCatalog(repositoryId: number) {
    return unwrap(requireElectronAPI().moduleManager.refreshCatalog(repositoryId));
  },
  async refreshAllCatalogs() {
    return unwrap(requireElectronAPI().moduleManager.refreshAllCatalogs());
  },
  async getCatalog(repositoryId: number) {
    return unwrap(requireElectronAPI().moduleManager.getCatalog(repositoryId));
  },
  async addRepository(name: string, url: string, type: string, abbreviation?: string) {
    return unwrap(requireElectronAPI().moduleManager.addRepository(name, url, type, abbreviation));
  },
  async removeRepository(repositoryId: number) {
    return unwrap(requireElectronAPI().moduleManager.removeRepository(repositoryId));
  },
  async updateRepositoryUrl(repositoryId: number, newUrl: string) {
    return unwrap(requireElectronAPI().moduleManager.updateRepositoryUrl(repositoryId, newUrl));
  },
  async setRepositoryEnabled(repositoryId: number, enabled: boolean) {
    return unwrap(requireElectronAPI().moduleManager.setRepositoryEnabled(repositoryId, enabled));
  },
  async reindexModule(abbrev: string, onProgress?: (progress: any) => void) {
    return searchAPI.buildIndex([abbrev], onProgress);
  }
};

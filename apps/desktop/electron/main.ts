// First: some modules below log while they load, and this sets what the log file keeps.
import { logStartup, setDetailedLogging } from './services/logLevel';
import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import { join, basename, extname } from 'path';
import { mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import log from 'electron-log';
import { registerBibleHandlers, closeBibleDb } from './ipc/bibleHandlers';
import { registerCommentaryHandlers, closeCommentaryDbs } from './ipc/commentaryHandlers';
import { registerDictionaryHandlers, closeDictionaryDbs } from './ipc/dictionaryHandlers';
import { registerBookHandlers, closeBookDbs } from './ipc/bookHandlers';
import { registerTopicalIndexHandlers, closeTopicalDbs } from './ipc/topicalIndexHandlers';
import { registerCrossReferenceHandlers, closeXrefDbs } from './ipc/crossReferenceHandlers';
import { registerTagGraphHandlers, closeTagGraphDb } from './ipc/tagGraphHandlers';
import { registerSearchHandlers, closeSearchDb, isLocalSemanticAvailable } from './ipc/searchHandlers';
import { registerSessionHandlers, closeSessionDb } from './ipc/sessionHandlers';
import { registerNotesHandlers, initializeNotesDatabase, closeNotesDatabase } from './ipc/notesHandlers';
import { registerCollectionHandlers, closeCollectionService } from './ipc/collectionHandlers';
import { registerRemoteSemanticHandlers } from './ipc/remoteSemanticHandlers';
import { registerNoteDirectionHandlers, resetNoteDirectionStore } from './ipc/noteDirectionHandlers';
import { registerHighlightHandlers, initializeHighlightRepository, closeHighlightRepository } from './ipc/highlightHandlers';
import { registerModuleHandlers, closeModuleManager, buildMissingKeywordIndexesInBackground } from './ipc/moduleHandlers';
import { configureDesktopKeywordSearch } from './services/KeywordIndexService';
import { registerAssetHandlers } from './ipc/assetHandlers';
import { closeAssetService } from './services/assets/AssetService';
import { registerFeaturePackHandlers, closeFeaturePackHandlers } from './ipc/featurePackHandlers';
import { registerI18nHandlers } from './ipc/i18nHandlers';
import { loadMainCatalogs, t, getMainLocale } from './services/MainI18n';
import { pickDefaultBible } from './ipc/defaultBible';
import {
  ElectronReminderHost,
  NotificationStateFile,
  TrayController,
  createVotdSource,
  setActiveReminderHost,
  setLoginItem,
  isLoginItemSupported,
} from './notifications';
import { resolveAppId } from './notifications/appId';
import { isExtensionNotifyAllowed as isExtensionNotifyAllowedFor } from './notifications/extensionAllowed';
import { runOnce } from './utils/runOnce';
import { ensureBibleRepository } from './ipc/bibleHandlers';
import { registerMainModules, closeMainModules } from './modules/mainModules';
import { createPermissionHandlers, fakeMicSwitches, isReciteEnabled } from './modules/speech/permissions';
import { notifySpeechWindowGone } from './modules/speech/hub';
import { UserDataRepository } from '@bible/core';
import { NotificationSettingsStore } from '@bible/core/browser';
import { initializeUserSchema } from './schema/userSchema';
import { registerBackupHandlers } from './ipc/backupHandlers';
import { registerUserDataHandlers } from './ipc/userDataHandlers';
import { registerFileNotesHandlers, initializeFileNotesService } from './ipc/fileNotesHandlers';
import {
  registerDiagnosticsHandlers,
  initializeDiagnosticsService,
  getDiagnosticsService,
  getDiagnosticsQueue,
  getDiagnosticsConfig,
  getTroubleshootingLog,
  getDiagnosticsUploader,
} from './ipc/diagnosticsHandlers';
import { registerStudyHandlers } from './ipc/studyHandlers';
import { registerNetworkHandlers, initializeNetworkService } from './ipc/networkHandlers';
import { registerUpdateHandlers, setBlocklistRefresher } from './ipc/updateHandlers';
import { MenuBuilder, registerMenuRebuildHandler } from './menu/menuBuilder';
import { detectAndRegisterModulesAsync } from './utils/moduleDetector';
import { runModuleScan } from './services/moduleScan';
import { ModuleLoader } from './services/ModuleLoader';
import { initializeMainDatabase } from './utils/initMainDatabase';
import { windowManager } from './services/WindowManager';
import { WindowStateService } from './services/WindowStateService';
import { getPaneConfig, resolveDetachedWindowSize } from './config/paneConfig';
import { APP_CONFIG } from './config/appConfig';
import { SESSION_SAVE_SHUTDOWN_TIMEOUT_MS } from './config/constants';
import {
  getBundledMainDbPath,
  getDataPath,
  getUserDataPath,
  resolveAppIconPath,
  resolveMainDbPath,
  resolveModulePath,
} from './utils/appPaths';
import { readModuleFileUuid, repairModuleRegistry } from './services/moduleRegistryIntegrity';
import { applyWindowSecurity, lockDownNavigation, openExternalUrl } from './utils/windowSecurity';
import { closeSharedMainDb } from './services/sharedMainDb';
import { closeStudyCache } from './services/StudyCacheService';
import { startStudyCacheSweep, stopStudyCacheSweep } from './services/StudyCacheSweeper';
import { closeSharedUserDb, getSharedUserDb } from './services/sharedUserDb';
import { getModuleDatabaseRegistry } from './services/ModuleDatabaseRegistry';
import { ExtensionHost } from './extensions/ExtensionHost';
import { ContributionRegistry } from './extensions/ContributionRegistry';
import { DeclaredContributions } from './extensions/DeclaredContributions';
import { ExtensionDevConfig } from './extensions/ExtensionDevConfig';
import { electronUtilityProcessFactory } from './extensions/electronUtilityProcessFactory';
import { BibleBridge } from './extensions/bridges/BibleBridge';
import { CommentaryBridge } from './extensions/bridges/CommentaryBridge';
import { DictionaryBridge } from './extensions/bridges/DictionaryBridge';
import { BookBridge } from './extensions/bridges/BookBridge';
import { RendererCommandBridge } from './extensions/bridges/RendererCommandBridge';
import { RendererContextBridge } from './extensions/bridges/RendererContextBridge';
import { RendererUiBridge } from './extensions/bridges/RendererUiBridge';
import { RendererWorkspaceBridge } from './extensions/bridges/RendererWorkspaceBridge';
import { RendererTaskStatusBridge } from './extensions/bridges/RendererTaskStatusBridge';
import { RendererL10nBridge } from './extensions/bridges/RendererL10nBridge';
import { CollectionsBridge } from './extensions/bridges/CollectionsBridge';
import { CollectionRepository, CollectionService, Extensions } from '@bible/core';
import { createRendererConsentPrompter } from './extensions/bridges/RendererConsentPrompter';
import { SafeStorageSecretsKeychain } from './extensions/SecretsKeychain';
import { ExtensionDatabaseRegistry } from './extensions/ExtensionDatabaseRegistry';
import type { ExtensionPort } from './services/backup/nodeAdapters';
import { openHardenedExtensionDatabase } from './extensions/ExtensionSqlGuard';
import {
  ElectronNetworkGateway,
  defaultExtensionSessionFactory,
} from './extensions/gateways/ExtensionNetworkGateway';
import { getBibleRepository } from './ipc/bibleHandlers';
import { getCommentaryRepository } from './ipc/commentaryHandlers';
import { getDictionaryRepository } from './ipc/dictionaryHandlers';
import { getBookRepository } from './ipc/bookHandlers';
import { getSharedBookRepo, getSharedModuleMetadataRepo } from './services/sharedMainDb';
import { registerExtensionHandlers } from './ipc/extensionHandlers';
import { RELEASE_EXTENSIONS_ENABLED } from './config/releaseProfile';
import { registerMarketplaceHandlers } from './ipc/marketplaceHandlers';
import { ExtensionCatalogService } from './extensions/marketplace/ExtensionCatalogService';
import { ExtensionBlocklistService } from './extensions/marketplace/ExtensionBlocklistService';
import {
  registerExtUiProtocol,
  registerExtUiSchemePrivileged,
} from './extensions/extUiProtocol';
import { AUDIO_SCHEME_PRIVILEGE } from './modules/audio/audioScheme';
import { setActiveHostTheme } from './extensions/hostThemeCss';
import { isZoomInAlias } from './zoomShortcuts';
import { startScrollDiagnostics } from './services/ScrollDiagnostics';
import { DiagnosticsConfig } from './services/DiagnosticsConfig';
import { clampZoomLevel, readZoomLevel, writeZoomLevel } from './zoomState';

// EPIPE occurs when the parent process (e.g. Playwright, IDE terminal) closes
// stdout/stderr before Electron finishes writing. Without this wrapper, an
// unhandled EPIPE crashes the app during E2E tests and CI pipelines.
try {
  log.transports.console.level = 'debug';

  const consoleTransport = log.transports.console as any;
  const fileTransport = log.transports.file as any;
  const originalConsoleLog = consoleTransport.log;
  consoleTransport.log = function(message: any) {
    try {
      originalConsoleLog.call(this, message);
    } catch (error: unknown) {
      const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
      if (code !== 'EPIPE' && code !== 'ERR_STREAM_WRITE_AFTER_END') {
        // Fall back to file-only logging for unexpected stream errors
        fileTransport.log(message);
      }
    }
  };
} catch (error) {
  // If console transport setup fails, disable it and continue with file logging only
  log.transports.console.level = false;
}

// Warnings and errors only, until the user's setting is read (`logStartup`, once the app is ready).
setDetailedLogging(false);

// Override console methods to use electron-log
console.log = log.log.bind(log);
console.info = log.info.bind(log);
console.warn = log.warn.bind(log);
console.error = log.error.bind(log);
console.debug = log.debug.bind(log);

// Install diagnostics capture hooks for main-process errors. Must run before
// any code that might crash so we don't miss early-startup failures.
// Uploader / report UI wiring is not built yet; today we only enqueue
// payloads and raise the in-app crash dialog.
function handleMainProcessError(err: unknown, source: string): void {
  try {
    const svc = getDiagnosticsService();
    const queue = getDiagnosticsQueue();
    const config = getDiagnosticsConfig();
    if (!svc || !queue) return;
    const payload = svc.captureMainError(err, source);
    if (!payload) return;
    const id = queue.enqueue(payload);
    if (config?.get().dontAskAgain) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('diagnostics:crash-detected', { id });
    }
  } catch (hookErr) {
    log.error('[diagnostics] error inside crash hook:', hookErr);
  }
}

process.on('uncaughtException', (err) => {
  log.error('[uncaughtException]', err);
  handleMainProcessError(err, 'uncaughtException');
});
process.on('unhandledRejection', (reason) => {
  log.error('[unhandledRejection]', reason);
  handleMainProcessError(reason, 'unhandledRejection');
});

// Disable sandbox in development and test modes to avoid SUID/shm permission issues.
// Gated on `!app.isPackaged` so a *packaged* build launched with NODE_ENV=test can
// never be tricked into dropping the sandbox - a real install always keeps it on.
if (!app.isPackaged) {
  app.commandLine.appendSwitch('no-sandbox');
  log.info('Running with --no-sandbox flag (development/test mode)');
}

// In test mode, disable /dev/shm usage so the renderer process doesn't FATAL-crash
// in environments where shared memory creation fails (e.g. certain CI/headless setups).
// Also gated on `!app.isPackaged` so it never applies to a real install.
if (!app.isPackaged && process.env.NODE_ENV === 'test') {
  app.commandLine.appendSwitch('disable-dev-shm-usage');
  log.info('Running with --disable-dev-shm-usage flag (test mode)');
}

// Dev/demo only: replace the microphone with a WAV file (`KTH_FAKE_MIC_WAV`), for repeatable
// speech e2e runs and demo videos. Never applies to a packaged build.
for (const [name, value] of fakeMicSwitches(app.isPackaged)) {
  if (value === undefined) app.commandLine.appendSwitch(name);
  else app.commandLine.appendSwitch(name, value);
}

// Allow E2E tests to isolate user data per worker by pointing userData at a
// temp directory via the ELECTRON_USER_DATA env var. Must be called before
// app.whenReady() so all app.getPath('userData') calls use the right path.
if (process.env.ELECTRON_USER_DATA) {
  app.setPath('userData', process.env.ELECTRON_USER_DATA);
  log.info(`[test] userData path overridden to: ${process.env.ELECTRON_USER_DATA}`);
}

// Windows only shows toast notifications for an app whose AppUserModelID matches
// its installer shortcut (electron-builder derives that from `appId`).
// Unpackaged dev builds have no matching shortcut, so the id is only set when packaged.
if (process.platform === 'win32' && app.isPackaged) {
  app.setAppUserModelId(resolveAppId());
}

// One instance per user-data directory: the tray and `--hidden` make a second
// launch routine, and two reminder schedulers would double-fire and share
// notifications.json and the user database. The lock is per userData, so E2E
// workers that each set ELECTRON_USER_DATA do not contend.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  log.info('Another instance is already running; quitting this one.');
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
/**
 * The notifications engine (task 0083): created in `whenReady`, started once
 * the user database is open. `remindersBridge` and `setExtensionCallbacks` on it
 * are how the extension host is connected (see `initializeExtensionHostInBackground`).
 */
let reminderHost: ElectronReminderHost | null = null;
/**
 * Launched by the login item: start in the tray, no window - only honoured when the tray is on.
 * Windows and Linux pass `--hidden`; macOS login items get no arguments (and `openAsHidden` is
 * deprecated), so there `wasOpenedAtLogin` stands in.
 */
function wasLaunchedHidden(): boolean {
  if (process.argv.includes('--hidden')) return true;
  if (process.platform !== 'darwin') return false;
  try {
    return app.getLoginItemSettings().wasOpenedAtLogin === true;
  } catch {
    return false;
  }
}
const launchedHidden = wasLaunchedHidden();
/** The window was created hidden for a `--hidden` launch and nobody has shown it yet. */
let startedHidden = false;
/** The saved maximized state, applied when a hidden-start window is first shown. */
let pendingMaximize = false;
let menuBuilder: MenuBuilder | null = null;
/**
 * Remembers the main window's size/position/maximized state between launches,
 * and starts a fresh install maximized. Constructed lazily inside
 * `createWindow()` - its default file path reads `app.getPath('userData')`,
 * which must not be touched before the `ELECTRON_USER_DATA` override above.
 */
let windowStateService: WindowStateService | null = null;
let extensionHost: ExtensionHost | null = null;
let extensionBibleBridge: BibleBridge | null = null;
let extensionDatabaseRegistryRef: ExtensionDatabaseRegistry | null = null;

/**
 * What a backup needs from the extension host: each installed extension's
 * `userData` declaration, and its database files. Undefined until the host has
 * booted (it starts in the background after the handlers register), in which
 * case a backup simply carries no extension databases.
 */
function getBackupExtensionPort(): ExtensionPort | undefined {
  const host = extensionHost;
  const registry = extensionDatabaseRegistryRef;
  if (!host || !registry) return undefined;
  return {
    listEntries: () => host.listEntries().map(({ id, entry }) => ({ id, manifest: entry.manifest })),
    dbRoot: join(getUserDataPath(), 'extensions'),
    openReadonly: (filePath) => openHardenedExtensionDatabase(filePath, { readonly: true }) as ReturnType<ExtensionPort['openReadonly']>,
    closeDatabases: (id) => registry.closeAll(id),
  };
}

/**
 * Register window management IPC handlers
 */
function zoomStatePath(): string {
  return join(app.getPath('userData'), 'zoom.json');
}

/** Set, clamp and remember the main window's zoom (B-106). */
function setMainZoom(level: number): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const clamped = clampZoomLevel(level);
  mainWindow.webContents.setZoomLevel(clamped);
  writeZoomLevel(zoomStatePath(), clamped);
}

function zoomIn(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  setMainZoom(mainWindow.webContents.getZoomLevel() + 0.5);
}

function registerWindowHandlers(): void {
  // Detach pane to new window
  ipcMain.handle('window:detach-pane', async (_event, paneType: string, initialState: any) => {
    try {
      log.info(`[IPC] Detaching pane: ${paneType}`);

      const config = getPaneConfig(paneType as any);
      if (!config) {
        throw new Error(`Unknown pane type: ${paneType}`);
      }

      // A contributed panel type may ask for its own window size; the payload
      // is where it travels, alongside `panelTitle`, which `titleFormat` already
      // reads from the same place. `resolveDetachedWindowSize` treats it as
      // untrusted and falls back to the pane config's defaults.
      const requestedSize = (initialState as { defaultWindowSize?: unknown } | null | undefined)
        ?.defaultWindowSize;
      const { width, height } = resolveDetachedWindowSize(
        config,
        requestedSize as Parameters<typeof resolveDetachedWindowSize>[1],
      );

      const windowId = windowManager.detachPane({
        paneType,
        title: config.titleFormat(initialState),
        width,
        height,
        initialState
      });

      log.info(`[IPC] Pane detached successfully: ${windowId}`);
      return { success: true, windowId };
    } catch (error) {
      log.error('[IPC] Error detaching pane:', error);
      return { success: false, error: (error as Error).message };
    }
  });

  // Close detached window
  ipcMain.handle('window:close-detached', async (_event, windowId: string) => {
    try {
      log.info(`[IPC] Closing detached window: ${windowId}`);
      const success = windowManager.closeDetachedWindow(windowId);
      return { success };
    } catch (error) {
      log.error('[IPC] Error closing detached window:', error);
      return { success: false, error: (error as Error).message };
    }
  });

  // Get all detached windows
  ipcMain.handle('window:get-detached-windows', async () => {
    try {
      const windows = windowManager.getAllDetachedWindows().map(w => ({
        id: w.id,
        paneType: w.paneType,
        linkedToMain: w.linkedToMain
      }));
      return { success: true, windows };
    } catch (error) {
      log.error('[IPC] Error getting detached windows:', error);
      return { success: false, error: (error as Error).message };
    }
  });

  // Theme and font settings live in the main window's renderer. A popped-out window is its own
  // renderer, so the main window publishes them here and every detached window follows (and asks
  // for the latest on open: `window:get-appearance`).
  let lastAppearance: unknown = null;
  ipcMain.handle('window:broadcast-appearance', async (event, appearance: unknown) => {
    if (!appearance || typeof appearance !== 'object') return { success: false, error: 'Invalid appearance' };
    lastAppearance = appearance;
    windowManager.sendToDetached('appearance-changed', appearance, event.sender.id);
    return { success: true };
  });
  ipcMain.handle('window:get-appearance', async () => lastAppearance);

  // A detached window (notes, commentary, ...) has no Bible pane: a reference clicked there opens in the
  // main window's Bible pane, which is brought to the front.
  ipcMain.handle('window:navigate-main-to-verse', async (_event, verseId: number, newPanel?: boolean) => {
    try {
      if (!Number.isInteger(verseId) || verseId <= 0) return { success: false, error: 'Invalid verse id' };
      if (!mainWindow || mainWindow.isDestroyed()) return { success: false, error: 'No main window' };
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      mainWindow.webContents.send('window:navigate-to-verse', verseId, newPanel === true);
      return { success: true };
    } catch (error) {
      log.error('[IPC] Error navigating main window to verse:', error);
      return { success: false, error: (error as Error).message };
    }
  });

  // The Bible pane loaded another chapter: tell the detached windows (a popped-out Notes pane in
  // Chapter mode follows it). Not a verse pick, so extensions and study panes are not told.
  ipcMain.handle('window:broadcast-chapter-change', async (event, verseId: number) => {
    windowManager.sendToDetached('bible-chapter-changed', verseId, event.sender.id);
    return { success: true };
  });

  // Broadcast verse change to every *other* window (for syncing)
  ipcMain.handle('window:broadcast-verse-change', async (event, verseId: number, moduleId?: string) => {
    try {
      log.info('[IPC] Broadcasting verse change');
      const senderId = event.sender.id;
      windowManager.broadcastVerseChange(verseId, senderId);
      // The main window is a listener too, not just a sender. A Bible pane that
      // has been popped out is still the reader's Bible pane: without this,
      // clicking a verse in the detached window left the main window's
      // commentary, study and topics panes on whatever verse they had, and
      // opening a commentary there did nothing at all because no pane in that
      // window knew of a verse to load it for.
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.id !== senderId) {
        mainWindow.webContents.send('verse-changed', verseId);
      }
      // Also fan the change out to any extension worker that subscribed to
      // `verse.activeChanged` via `api.events.subscribe`.
      extensionBibleBridge?.notifyActiveVerse(verseId, moduleId);
      return { success: true };
    } catch (error) {
      log.error('[IPC] Error broadcasting verse change:', error);
      return { success: false, error: (error as Error).message };
    }
  });
}

/** The webContents of the hidden window a note is rendered into. */
type NoteRenderContents = BrowserWindow['webContents'];

/** What both note-rendering channels reply with. Not the `Result<T>` envelope
 *  the `file-notes:*` handlers use - these two are registered here, beside the
 *  window plumbing they need, rather than through `ipcHandler`. */
interface NoteRenderResult {
  success: boolean;
  /** True when the user cancelled the save or print dialog: nothing was written or printed. */
  canceled?: boolean;
  error?: string;
}

/**
 * Render a note's standalone HTML document in a hidden, locked-down
 * BrowserWindow and hand the loaded page to `use`.
 *
 * Printing and PDF export need byte-identical setup - the sanitized document,
 * the injected CSP, the temp file, the navigation lock-down - so it lives here
 * once and the two channels differ only in what they ask the loaded page for.
 * The window and the temp file are disposed on every path, including a load
 * failure and a throw out of `use`.
 */
async function renderNoteDocument<T>(
  html: string,
  use: (contents: NoteRenderContents) => Promise<T>
): Promise<T> {
  // `require` rather than a top-level import, matching the rest of this file's
  // lazily-loaded node builtins.
  const fs = require('fs');

  // Electron's loadURL() with data: URLs is capped (~2MB on some platforms);
  // user notes with embedded images easily exceed that, so we write to a
  // temp file and loadFile() instead. Don't "simplify" this back to a data URL.
  //
  // Defense-in-depth: the renderer already sanitizes the note body before
  // building this document, but we inject a restrictive CSP here too so a
  // sanitizer miss cannot load remote resources, run scripts, or phone home.
  const tempPath = join(
    tmpdir(),
    `bible-print-${Date.now()}-${Math.random().toString(36).slice(2)}.html`
  );
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'none'">`;
  const hardenedHtml = html.includes('<head>')
    ? html.replace('<head>', `<head>${csp}`)
    : `<!DOCTYPE html><html><head>${csp}</head><body>${html}</body></html>`;
  fs.writeFileSync(tempPath, hardenedHtml, 'utf-8');

  const renderWindow = new BrowserWindow({
    width: 800,
    height: 600,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      javascript: false
    }
  });

  // This window renders one locally-written temp file and nothing else, so it
  // gets the strictest policy: no navigation, no child windows, no shell
  // hand-off.
  lockDownNavigation(renderWindow.webContents, 'print window');

  try {
    await new Promise<void>((resolve, reject) => {
      renderWindow.webContents.once('did-finish-load', () => resolve());
      renderWindow.webContents.once('did-fail-load', (_e, code, desc) => {
        reject(new Error(`Failed to load print content: ${desc} (${code})`));
      });
      renderWindow.loadFile(tempPath);
    });
    return await use(renderWindow.webContents);
  } finally {
    // Both disposals are unconditional: a print the user cancelled, a PDF that
    // failed to write and a page that never loaded all leave the same window
    // and the same temp file behind.
    if (!renderWindow.isDestroyed()) renderWindow.destroy();
    fs.rmSync(tempPath, { force: true });
  }
}

function describeRenderError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Register the two channels that render a note outside the editor: sending it
 * to the printer, and writing it out as a PDF. Both go through
 * {@link renderNoteDocument}, so a printed note and an exported one are the
 * same page.
 */
function registerPrintHandler(): void {
  // `document:print` is the same page-to-printer path for anything that is not a note (the Bible pane's
  // Print passage); it exists as its own channel so a caller is named for what it prints, and both share one
  // handler, so one sanitising / CSP / lock-down policy.
  const printHtml = async (_event: unknown, html: string): Promise<NoteRenderResult> => {
    if (typeof html !== 'string' || html.length > 20 * 1024 * 1024) {
      return { success: false, error: 'Invalid document' };
    }
    return renderNoteDocument(
      html,
      contents =>
        new Promise<NoteRenderResult>(resolve => {
          contents.print({ silent: false }, (success, failureReason) => {
            if (success) return resolve({ success: true });
            // Electron reports a dismissed dialog as failureReason 'cancelled'.
            const canceled = !failureReason || /cancel/i.test(failureReason);
            resolve(
              canceled
                ? { success: false, canceled: true }
                : { success: false, error: failureReason }
            );
          });
        })
    ).catch(err => {
      log.error('[IPC] document print failed:', err);
      return { success: false, error: describeRenderError(err) };
    });
  };
  ipcMain.handle('notes:print', printHtml);
  ipcMain.handle('document:print', printHtml);

  // Save a text file the renderer built (reading-plan .ics, keyword-set JSON).
  // A hidden <a download> click was silently dropped here (B-078); a native save
  // dialog, like the note exports, always shows the user where the file went.
  ipcMain.handle(
    'app:save-text-file',
    async (_event, defaultName: unknown, content: unknown): Promise<{ success: boolean; canceled?: boolean; filePath?: string; error?: string }> => {
      if (typeof defaultName !== 'string' || typeof content !== 'string' || content.length > 50 * 1024 * 1024) {
        return { success: false, error: 'Invalid file' };
      }
      const safeName = basename(defaultName).replace(/[\\/:*?"<>|\0]/g, '_') || 'export.txt';
      const ext = extname(safeName).slice(1);
      const parent = BrowserWindow.getFocusedWindow();
      const options = {
        defaultPath: join(app.getPath('downloads'), safeName),
        filters: [
          ...(ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : []),
          { name: t('main.filter.allFiles'), extensions: ['*'] }
        ]
      };
      try {
        const saved = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
        if (saved.canceled || !saved.filePath) return { success: false, canceled: true };
        writeFileSync(saved.filePath, content, 'utf-8');
        return { success: true, filePath: saved.filePath };
      } catch (err) {
        log.error('[IPC] app:save-text-file failed:', err);
        return { success: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  // PDF export. The renderer hands over exactly the document it would print,
  // and the save dialog comes first - mirroring `file-notes:export-markdown`,
  // and meaning a cancelled dialog costs no rendering at all. A cancel is
  // reported as `{ success: false, canceled: true }` so no caller can mistake
  // it for a written file.
  // `document:export-pdf` is the same path for the Bible pane's printed passage, named for what it saves
  // (as `document:print` is beside `notes:print`). The suggested name is reduced to a bare file name.
  const exportPdf = async (_event: unknown, html: string, defaultName: string): Promise<NoteRenderResult> => {
      if (typeof html !== 'string' || html.length > 20 * 1024 * 1024) {
        return { success: false, error: 'Invalid document' };
      }
      const safeName = basename(typeof defaultName === 'string' ? defaultName : '')
        .replace(/[\\/:*?"<>|\0]/g, '-').trim() || 'document';
      const parent = BrowserWindow.getFocusedWindow();
      const options = {
        title: t('main.dialog.exportPdf'),
        defaultPath: `${safeName}.pdf`,
        filters: [
          { name: t('main.filter.pdf'), extensions: ['pdf'] },
          { name: t('main.filter.allFiles'), extensions: ['*'] }
        ]
      };
      const saved = parent
        ? await dialog.showSaveDialog(parent, options)
        : await dialog.showSaveDialog(options);
      if (saved.canceled || !saved.filePath) return { success: false, canceled: true };
      const filePath = saved.filePath;

      return renderNoteDocument(html, contents => contents.printToPDF({ printBackground: true }))
        .then(pdf => {
          const fs = require('fs');
          fs.writeFileSync(filePath, pdf);
          return { success: true };
        })
        .catch(err => {
          log.error('[IPC] PDF export failed:', err);
          return { success: false, error: describeRenderError(err) };
        });
  };
  ipcMain.handle('notes:export-pdf', exportPdf);
  ipcMain.handle('document:export-pdf', exportPdf);
}

let windowShownOnce = false;

/** Show and focus the main window, restoring or re-creating it as needed. */
async function showMainWindow(): Promise<BrowserWindow | null> {
  if (!mainWindow || mainWindow.isDestroyed()) {
    await createWindow();
  }
  const win = mainWindow;
  if (!win || win.isDestroyed()) return null;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) {
    if (pendingMaximize && !win.isMaximized()) win.maximize();
    win.show();
  }
  pendingMaximize = false;
  startedHidden = false;
  win.focus();
  return win;
}

/** Set once `extensionHost.loadAll()` has populated the registry; before that nothing can be vetoed. */
let extensionRegistryLoaded = false;

function isExtensionNotifyAllowed(extensionId: string): boolean {
  // Until the registry is loaded it is empty, which would wrongly veto (and consume) due reminders.
  return isExtensionNotifyAllowedFor(
    extensionRegistryLoaded && extensionHost ? extensionHost.listEntries() : null,
    extensionId,
  );
}

/** Notifications engine: built before the window, started when the user DB opens. */
function createReminderHost(): ElectronReminderHost {
  const iconPath = resolveAppIconPath();
  const tray = new TrayController({
    iconPath: () => iconPath,
    tooltip: () => APP_CONFIG.productName,
    labels: () => ({
      open: t('main.notifications.tray.open'),
      settings: t('main.notifications.tray.settings'),
      quit: t('main.notifications.tray.quit'),
    }),
    showWindow: () => void showMainWindow(),
    openSettings: () => {
      void showMainWindow().then((win) =>
        reminderHost?.sendOpenTarget({ kind: 'route', route: 'settings/notifications' }, win),
      );
    },
    quit: () => app.quit(),
  });
  const host = new ElectronReminderHost({
    getSettingsStore: async () => {
      const db = await getSharedUserDb();
      initializeUserSchema(db);
      return new NotificationSettingsStore(new UserDataRepository(db));
    },
    stateFile: new NotificationStateFile(join(app.getPath('userData'), 'notifications.json'), (err, context) =>
      log.warn(`[notifications] ${context}:`, err),
    ),
    getMainWindow: () => mainWindow,
    showWindow: showMainWindow,
    isExtensionAllowed: isExtensionNotifyAllowed,
    tray,
    loginItem: { isSupported: () => isLoginItemSupported(), set: (on) => setLoginItem(on, { appName: APP_CONFIG.productName }) },
  });
  host.registerSource(
    createVotdSource({
      getVerseText: async (verseId) => {
        // The default Bible: one in the UI language when installed, else KJV.
        let abbreviation = 'KJV';
        try {
          abbreviation =
            pickDefaultBible(
              getSharedModuleMetadataRepo()
                .getByType('bible')
                .map((m) => ({ abbreviation: m.abbreviation || m.getAbbreviation(), language_code: m.languageCode })),
              undefined,
              getMainLocale(),
            ) ?? 'KJV';
        } catch {
          /* fall back to KJV */
        }
        const repo = await ensureBibleRepository(abbreviation);
        const verse = repo?.getVerse(verseId);
        return verse ? verse.textPlain || verse.text || null : null;
      },
    }),
  );
  return host;
}

/**
 * Register every IPC handler exactly once. `ipcMain.handle` throws on a duplicate
 * channel, and the window can be re-created (tray, notification click, macOS
 * `activate`), so this must not live in `createWindow()`. Handlers that need the
 * window read the module-level `mainWindow` when they run.
 */
const registerAllHandlersOnce = runOnce(() => {
  // Register IPC handlers (synchronous - handlers must be ready before UI loads)
  registerBibleHandlers(ipcMain);
  registerCommentaryHandlers(ipcMain);
  registerDictionaryHandlers(ipcMain);
  registerBookHandlers(ipcMain);
  // `getExtensionHost: () => extensionHost` is a lazy accessor, not the host
  // itself: these three handlers (search, notes, cross-reference) are the
  // task 0024 round 3 (P0.3) filter/provider call sites
  // (`search.beforeQuery`, `notes.beforeDelete`, `crossReferences.requested`),
  // and IPC handlers are registered here, well before `extensionHost` is
  // constructed further down this function. The closure reads the
  // module-level `let extensionHost` at call time, once it exists.
  registerSearchHandlers(ipcMain, { getExtensionHost: () => extensionHost });
  // Registered synchronously; the promise it returns resolves when the
  // encrypted user DB is actually open, and every session handler awaits that
  // internally (see `sessionRepoReady` in sessionHandlers.ts). Deliberately not
  // awaited here: awaiting it put SQLCipher's key derivation in front of
  // `loadURL` below, so the renderer could not even start fetching its bundle
  // until the key had been derived.
  void registerSessionHandlers(ipcMain);
  registerNotesHandlers({ getExtensionHost: () => extensionHost });
  registerCollectionHandlers();
  registerHighlightHandlers();
  registerNoteDirectionHandlers();
  registerRemoteSemanticHandlers({ localAvailable: isLocalSemanticAvailable });
  registerModuleHandlers(ipcMain);
  registerFeaturePackHandlers(ipcMain);
  registerAssetHandlers(ipcMain);
  registerI18nHandlers(ipcMain);
  registerTopicalIndexHandlers(ipcMain);
  registerCrossReferenceHandlers(ipcMain, { getExtensionHost: () => extensionHost });
  registerTagGraphHandlers(ipcMain);
  registerStudyHandlers(ipcMain);
  // Feature modules (task 0113): enabled modules' main-process code, loaded lazily. Quiz and
  // Reading plans live here; handlers are registered before the window loads in the common
  // case, and a failure here must never block startup.
  mainModulesReady = registerMainModules(
    ipcMain,
    {
      userDataPath: app.getPath('userData'),
      getWindows: () => (mainWindow && !mainWindow.isDestroyed() ? [mainWindow] : []),
      log,
      getReminderHost: () => reminderHost,
      getExtensions: () => {
        const host = extensionHost;
        if (!host) return null;
        return {
          ready: () => extensionRegistryLoaded,
          isEnabled: (id) => host.listEntries().some((e) => e.id === id && e.entry.enabled),
          disable: (id) => host.disable(id),
          kvSyncOptIn: (id) =>
            host.listEntries().some((e) => e.id === id && e.entry.enabled && e.entry.manifest.userData?.sync === true),
        };
      },
    },
    { packaged: app.isPackaged },
  ).catch((error) => log.error('[modules] registerMainModules failed:', error));
  registerBackupHandlers({ getExtensionPort: getBackupExtensionPort });
  registerUserDataHandlers();
  initializeFileNotesService();
  registerFileNotesHandlers();
  // Initialize the single network egress gateway + master offline switch
  // BEFORE anything that can reach the network (the diagnostics uploader
  // resolves the gateway singleton at construction time).
  initializeNetworkService();
  registerNetworkHandlers(ipcMain);
  // Manual "Check for Updates". Registered AFTER the network gateway
  // so the service can resolve the singleton; it only ever reaches the network
  // when the user clicks the menu item (no launch/timer entry point).
  registerUpdateHandlers(ipcMain);
  initializeDiagnosticsService();
  registerDiagnosticsHandlers(ipcMain);
  const troubleshootingLog = getTroubleshootingLog();
  if (troubleshootingLog) startScrollDiagnostics(troubleshootingLog);
  // Always start the background uploader, so feedback the user submitted while
  // offline still goes out later. It only ever sends reports the user chose to
  // send (see the consent notes in DiagnosticsUploader.ts); a tick with
  // nothing eligible makes no request. Its first tick is a few seconds after
  // start so app boot isn't competing with an HTTP POST.
  getDiagnosticsUploader()?.start();

  // Register window management handlers
  registerWindowHandlers();

  // Register print handler
  registerPrintHandler();

  // Register menu state update handlers.
  //
  // This channel is also how the main process learns the active theme at all.
  // The theme is renderer state (`usePreferencesStore`, applied as
  // `<html data-theme>` and persisted inside the renderer-owned session blob);
  // main has no preferences store to read it from. Rather than invent a second
  // notification path - or worse, poll - `ext-ui://host/theme.css` rides on
  // this existing one, so the extension panels' token sheet re-renders on
  // exactly the events that already move the View menu's radio buttons.
  // Feature-flag override text for the renderer (KTH_FLAGS), only when not packaged: read once, synchronously,
  // by the preload (src/ui/settings/featureFlags.ts). A packaged install always gets ''.
  ipcMain.on('app:dev-flag-overrides', (event) => {
    event.returnValue = app.isPackaged ? '' : (process.env.KTH_FLAGS ?? '');
  });

  ipcMain.on('menu:update-theme', (_event, themeId: string) => {
    menuBuilder?.updateTheme(themeId);
    setActiveHostTheme(themeId);
  });

  // App-level shell commands invoked by renderer command handlers (the menu
  // and command palette dispatch through the registry, which fires DOM
  // events; the React layer routes those to these IPCs when they need main
  // process capabilities like dialog/devtools/external links).
  ipcMain.handle('app:show-about', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    // The build id is appended as its own paragraph rather than folded into
    // `main.about.detail`, so a build that has none (a source-zip build, or
    // `electron-vite dev` with no git) shows the dialog it always showed
    // instead of a stray "Build" label with nothing after it.
    const detail = t('main.about.detail', {
      version: app.getVersion(),
      year: APP_CONFIG.copyrightYear,
    });
    const credits = `\n\n${t('main.about.credits')}`;
    const build = APP_CONFIG.buildId
      ? `\n\n${t('main.about.build', { buildId: APP_CONFIG.buildId })}`
      : '';
    dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: t('main.about.title', { productName: APP_CONFIG.productName }),
      message: APP_CONFIG.productName,
      detail: detail + credits + build,
      buttons: [t('main.about.ok')]
    });
  });
  ipcMain.handle('app:toggle-dev-tools', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.toggleDevTools();
  });
  ipcMain.handle('app:zoom-in', () => zoomIn());
  ipcMain.handle('app:zoom-out', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    setMainZoom(mainWindow.webContents.getZoomLevel() - 0.5);
  });
  ipcMain.handle('app:actual-size', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    setMainZoom(0);
  });
  // `app:open-external` is reachable from the renderer (it's in
  // ALLOWED_IPC_CHANNELS), so the URL is untrusted input: `shell.openExternal`
  // hands whatever it's given to the OS shell, which on Windows happily acts on
  // `file:`, `smb:` and other schemes. `openExternalUrl` validates the scheme
  // against the https/mailto allowlist and logs rejections. It resolves with a
  // result object rather than throwing so a rejected URL doesn't surface as an
  // unhandled rejection in the renderer.
  ipcMain.handle('app:open-external', async (_event, url: unknown) => {
    return openExternalUrl(url, 'app:open-external');
  });
});

/** Resolves once enabled main-process feature modules have registered their IPC (never rejects). */
let mainModulesReady: Promise<void> = Promise.resolve();

async function createWindow(): Promise<void> {
  log.info('Creating main window...');

  // Restore the geometry the user left the app in. A first run - and any run
  // where the state file is missing, unreadable, or points at a monitor that is
  // no longer plugged in - lands on 1400x900, maximized. See
  // services/WindowStateService.ts.
  windowStateService = new WindowStateService();
  const windowState = windowStateService.read();
  log.info(
    `Restoring window geometry: ${windowState.width}x${windowState.height}` +
      `${windowState.x !== undefined ? ` at ${windowState.x},${windowState.y}` : ' (centred)'}` +
      `${windowState.isMaximized ? ', maximized' : ''}${windowState.isFullScreen ? ', full screen' : ''}`
  );

  mainWindow = new BrowserWindow({
    width: windowState.width,
    height: windowState.height,
    // Omitted rather than passed as undefined when there is no usable saved
    // position, so Electron applies its own centred placement.
    ...(windowState.x !== undefined && windowState.y !== undefined
      ? { x: windowState.x, y: windowState.y }
      : {}),
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: true,
      // Renderer process sandbox is enabled. The preload script only imports
      // `electron` (contextBridge/ipcRenderer) and `electron-log/renderer`,
      // both of which are sandbox-compatible. better-sqlite3 and SQLCipher
      // run in the main process via IPC handlers, so the renderer never needs
      // direct native-module access.
      sandbox: true
    },
    title: APP_CONFIG.productName,
    icon: resolveAppIconPath(),
    backgroundColor: '#FFFFFF',
    show: false // Show when ready
  });

  // Microphone (0151): audio only, for the main window's own page, with `recite` on. Other
  // permissions keep Electron's default (granted); the print window and ext-ui frames get no media.
  {
    const mainContents = mainWindow.webContents;
    const devUrl = process.env.ELECTRON_RENDERER_URL;
    const perms = createPermissionHandlers(
      {
        enabled: () => isReciteEnabled(app.isPackaged),
        isMainContents: (wc) => wc === mainContents,
        isOwnUrl: (url) =>
          app.isPackaged || !devUrl ? url.startsWith('file://') : url.startsWith(new URL(devUrl).origin),
      },
      true,
    );
    mainContents.session.setPermissionRequestHandler((wc, permission, callback, details) =>
      perms.request(wc, permission, callback, details as unknown as Record<string, unknown>),
    );
    mainContents.session.setPermissionCheckHandler((wc, permission, origin, details) =>
      perms.check(wc, permission, origin, details as unknown as Record<string, unknown>),
    );
  }

  // Block renderer-initiated navigation away from the app and deny child
  // windows (which would otherwise inherit the preload bridge). See
  // utils/windowSecurity.ts. Installed before the first load so nothing in the
  // initial page can slip past.
  applyWindowSecurity(mainWindow.webContents, 'main window');

  // Maximize (or go full screen) NOW, while the window is still hidden, and
  // start persisting every later geometry change. Doing it after `show()` would
  // paint the window small and then visibly snap it to full size.
  windowStateService.applyAndTrack(mainWindow, windowState);

  registerAllHandlersOnce();
  // The renderer may call `module:<id>:*` as soon as it loads: wait for the modules' handlers.
  await mainModulesReady;

  // The application menu is built by the renderer (which owns the command
  // registry, i18n catalogs, and keybinding service) and shipped to main via
  // the `menu:rebuild` IPC channel. Until the renderer dispatches its first
  // spec the window has no application menu, which Electron handles
  // gracefully on all platforms.
  menuBuilder = new MenuBuilder();

  // Load the app
  if (process.env.ELECTRON_RENDERER_URL) {
    // Development mode
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    // Production mode
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }

  // Show window when ready
  // Started by the login item with the tray on: stay hidden until the user (or a
  // notification click) shows the window. With the tray off `--hidden` is ignored.
  const startHidden = launchedHidden && !windowShownOnce && reminderHost?.trayEnabled === true;
  windowShownOnce = true;
  startedHidden = startHidden;
  pendingMaximize = startHidden && windowState.isMaximized && !windowState.isFullScreen;
  // Bring back the zoom the user left (B-106).
  mainWindow.webContents.once('did-finish-load', () => {
    const level = readZoomLevel(zoomStatePath());
    if (level !== 0) mainWindow?.webContents.setZoomLevel(level);
  });

  mainWindow.once('ready-to-show', () => {
    // Still hidden: stay so (showMainWindow may already have shown it before the page was ready).
    if (startHidden && !mainWindow?.isVisible()) {
      log.info('Main window ready; staying hidden (launched at login with the tray on)');
      return;
    }
    log.info('Main window ready, showing...');
    // Belt and braces: some Linux window managers ignore `maximize()` on a
    // window that has never been mapped. Re-asserting it here is still before
    // `show()`, so it costs nothing visually when the first call did work.
    if (windowState.isMaximized && !windowState.isFullScreen && mainWindow && !mainWindow.isMaximized()) {
      mainWindow.maximize();
    }
    mainWindow?.show();

    // Open DevTools AFTER window shows (opening DevTools blocks rendering)
    if (process.env.NODE_ENV === 'development') {
      mainWindow?.webContents.openDevTools();
    }
  });

  // Save session before closing.
  // isClosing prevents re-entrance: preventDefault() keeps the window alive,
  // so without this flag the 'close' event would fire again from destroy().
  let isClosing = false;
  // Ctrl+Shift+= (key "+") also zooms in; Ctrl+= is the menu accelerator.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (isZoomInAlias(input)) {
      event.preventDefault();
      zoomIn();
    }
  });

  mainWindow.on('close', async (event) => {
    if (isClosing) return;

    // Tray mode: closing the window keeps the app (and its reminders) running.
    if (!quitRequested && reminderHost?.trayMode) {
      event.preventDefault();
      mainWindow?.hide();
      return;
    }

    event.preventDefault();
    isClosing = true;

    try {
      log.info('Saving session before close...');

      // Ask the renderer to serialize its Zustand state to the session DB.
      // Uses ipcMain.once (not handle) because the renderer fires back an
      // event rather than returning a response - this avoids needing the
      // renderer to await the main process during teardown.
      mainWindow?.webContents.send('session:save-requested');

      // Hard timeout ensures the app closes even if the renderer is frozen
      // or has already been garbage-collected during shutdown. See
      // SESSION_SAVE_SHUTDOWN_TIMEOUT_MS in config/constants.ts.
      const result = await new Promise<{ success: boolean; message?: string }>((resolve) => {
        const timeout = setTimeout(
          () => resolve({ success: false, message: 'Timeout' }),
          SESSION_SAVE_SHUTDOWN_TIMEOUT_MS
        );
        ipcMain.once('session:save-result', (_event, data) => {
          clearTimeout(timeout);
          resolve(data);
        });
      });

      if (result?.success) {
        log.info('Session saved successfully before close');
      } else {
        log.warn('Failed to save session before close:', result?.message);
      }
    } catch (error) {
      log.error('Error saving session before close:', error);
    } finally {
      isClosing = false;
      mainWindow?.destroy();
      // Preventing the close cancelled any quit in progress; resume it.
      if (quitRequested) app.quit();
    }
  });

  // Windows shutdown or logoff: let the close through instead of hiding to the tray.
  mainWindow.on('session-end', () => {
    quitRequested = true;
  });

  mainWindow.on('closed', () => {
    notifySpeechWindowGone();
    mainWindow = null;
    menuBuilder = null;
    windowStateService = null;
  });
}

/**
 * Boot the ExtensionHost. Discovers extensions installed under
 * data/extensions/, validates their manifests, and populates the registry.
 * Worker spawn / activation is wired up separately - this just makes the
 * host available so the renderer can list extensions.
 */
async function initializeExtensionHostInBackground(): Promise<void> {
  if (!RELEASE_EXTENSIONS_ENABLED) {
    log.info('[Background] Extensions disabled by the release profile; ExtensionHost not started.');
    return;
  }
  try {
    log.info('[Background] Booting ExtensionHost...');
    const userDb = await getSharedUserDb();
    const extensionsRoot = join(getDataPath(), 'extensions');
    // Where extension *state* is written, as opposed to where extension *code*
    // is read from.
    //
    // Discovery and installs still use `extensionsRoot` above; only the two
    // components that write per-extension files move here. That split is
    // deliberate and partial - see `docs/features/extensions.md`.
    //
    // `getDataPath()` is `process.resourcesPath/data` in a packaged app: root
    // owned under `/opt/<Name>` for a .deb/.rpm, inside the signed bundle on
    // macOS (where writing also invalidates the signature), and a read-only
    // squashfs mount for an AppImage. Only Windows with `perMachine: false`
    // lets those writes succeed, which is why the failure was invisible here
    // and total everywhere else. `getUserDataPath()` is
    // `app.getPath('userData')/data`, which is writable on every platform and
    // survives upgrades - the same reasoning `resolveMainDbPath()` documents
    // at length for `main.db`.
    //
    // In development and under e2e (`app.isPackaged` false) both helpers
    // return the identical `apps/desktop/data` directory, so this is a no-op
    // for developers and CI and changes only packaged builds.
    const extensionWritableRoot = join(getUserDataPath(), 'extensions');
    try {
      mkdirSync(extensionWritableRoot, { recursive: true });
    } catch (err) {
      // Non-fatal on purpose. Per-extension databases and lifecycle logs both
      // create their own directories lazily and both already degrade rather
      // than throw; failing the whole host boot because a log directory could
      // not be pre-created would be a far worse outcome than the warning.
      log.warn(
        `[Background] Could not create the extension state root ${extensionWritableRoot}:`,
        err,
      );
    }

    // Production BibleBridge wired against the existing shared module
    // loaders. The bridge is constructed before the host so
    // we can hand it in via the `bibleBridge` option and keep a reference
    // for the active-verse fan-out below.
    const bibleBridge = new BibleBridge({
      getBibleRepository,
      listBibleModules: () =>
        getSharedModuleMetadataRepo()
          .getByType('bible')
          .map((m) => ({
            moduleId: m.moduleId !== undefined ? String(m.moduleId) : (m.abbreviation || m.getAbbreviation()),
            abbreviation: m.abbreviation || m.getAbbreviation(),
            moduleName: m.moduleName,
            languageCode: m.languageCode,
            version: m.version,
          })),
      listAllBooks: () => getSharedBookRepo().getAll(),
      listChapterVerseCounts: (bookNumber: number) =>
        getSharedBookRepo()
          .getChapterInfoByBookNumber(bookNumber)
          .map((info) => ({ chapter: info.chapter, verseCount: info.verseCount })),
      getDefaultModuleAbbreviation: () => {
        const bibles = getSharedModuleMetadataRepo().getByType('bible');
        const first = bibles[0];
        if (!first) return null;
        return first.abbreviation || first.getAbbreviation() || null;
      },
      sendNavigateToVerse: (verseId: number) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('extension:navigate-to-verse', verseId);
        }
      },
    });
    extensionBibleBridge = bibleBridge;

    // Ordered passage collections over the user's own `pinned_item` rows.
    //
    // The repository and the reference formatter are both resolved lazily: the
    // encrypted user database is already open by the time this function runs
    // (it is awaited above), but `CollectionService` also needs the shared
    // book repository, and building either eagerly here would mean a second
    // `CollectionRepository` on the same connection alongside the one
    // `collectionHandlers` owns. One connection, two readers, no second cache.
    const collectionsBridge = new CollectionsBridge({
      getRepository: () => new CollectionRepository(userDb),
      // `referenceText` is written by the app's own bookmark flow, so most
      // rows already carry one; this fills the gap for rows an extension
      // created. A verse id outside the installed versification resolves to a
      // "Book 66:1:1" style placeholder rather than throwing, which is what
      // the rest of the app shows for the same input.
      formatReference: (start, end) => {
        try {
          const bookRepo = getSharedBookRepo();
          const service = new CollectionService(new CollectionRepository(userDb), bookRepo);
          return start === end
            ? service.formatVerseReference(start)
            : service.formatPassageReference(start, end);
        } catch (err) {
          log.warn('[Background] Could not format a collection reference:', err);
          return undefined;
        }
      },
    });

    // Production module bridges for commentary, dictionary, and book
    // modules. Each bridge resolves repos lazily through the existing
    // module loader getters from `<type>Handlers.ts`.
    const commentaryBridge = new CommentaryBridge({
      getCommentaryRepository,
      listCommentaryModules: () =>
        getSharedModuleMetadataRepo()
          .getByType('commentary')
          .map((m) => ({
            moduleId: m.moduleId !== undefined ? String(m.moduleId) : (m.abbreviation || m.getAbbreviation()),
            abbreviation: m.abbreviation || m.getAbbreviation(),
            moduleName: m.moduleName,
            languageCode: m.languageCode,
            version: m.version,
          })),
    });
    const dictionaryBridge = new DictionaryBridge({
      getDictionaryRepository,
      listDictionaryModules: () =>
        getSharedModuleMetadataRepo()
          .getByType('dictionary')
          .map((m) => ({
            moduleId: m.moduleId !== undefined ? String(m.moduleId) : (m.abbreviation || m.getAbbreviation()),
            abbreviation: m.abbreviation || m.getAbbreviation(),
            moduleName: m.moduleName,
            languageCode: m.languageCode,
            version: m.version,
          })),
    });
    const bookBridge = new BookBridge({
      getBookRepository,
      listBookModules: () =>
        getSharedModuleMetadataRepo()
          .getByType('book')
          .map((m) => ({
            moduleId: m.moduleId !== undefined ? String(m.moduleId) : (m.abbreviation || m.getAbbreviation()),
            abbreviation: m.abbreviation || m.getAbbreviation(),
            moduleName: m.moduleName,
            languageCode: m.languageCode,
            version: m.version,
          })),
    });

    // Production renderer-backed bridges. Each one talks
    // to the renderer's services (CommandRegistry, WhenContextService,
    // notification stack, useLayoutStore, I18nService) over a small IPC
    // protocol owned by `extensions/bridges/RendererBridgeRpc.ts`. The
    // renderer side of the protocol lives in
    // `src/ui/extensions/extensionRendererBridge.ts`.
    const getMainWindow = (): BrowserWindow | null => mainWindow;
    // Set once `extensionHost.loadAll()` has run, further down this
    // function (task 0024 round 3, P1.5). `commandBridge` below is
    // constructed first and only calls into it through the lazy accessors
    // it is handed, the same pattern `getExtensionHost: () => extensionHost`
    // already uses a few lines up for the search/notes/xref handlers.
    let declaredContributions: DeclaredContributions | null = null;
    // Activate a declared command's owner on its first invocation: fire the
    // matching `onCommand:` event (best-effort - `fireActivationEvent`
    // already logs a per-extension failure and continues, so a rejection
    // here would only be something structural) and then activate directly
    // regardless, so the command still works even if the manifest forgot to
    // declare a matching `activationEvents` entry. Both go through the same
    // coalesced `activate()`, so this never double-spawns a worker.
    const activateForDeclaredCommand = async (
      extensionId: string,
      activationEvent: string,
    ): Promise<void> => {
      try {
        await extensionHost!.fireActivationEvent(activationEvent);
      } catch {
        /* see comment above - the direct activate() below surfaces a real failure */
      }
      await extensionHost!.activate(extensionId);
    };
    const commandBridge = new RendererCommandBridge(getMainWindow, {
      activate: activateForDeclaredCommand,
      callWorkerEndpoint: (extensionId, endpoint, args) =>
        extensionHost!.callWorkerEndpoint(extensionId, endpoint, args),
      log: (extensionId, level, message) =>
        extensionHost!.appendLog(extensionId, { ts: Date.now(), level, message }),
      onRendererReady: () => declaredContributions?.syncAll(),
      // A command the user ran (renderer-reported activation) counts as a gesture for `api.apps.open`.
      onUserGesture: (extensionId) => extensionHost?.grantUserGesture(extensionId),
    });
    const contextBridge = new RendererContextBridge(getMainWindow);
    // Created explicitly (rather than left to `ExtensionHost`'s internal
    // `opts.contributionRegistry ?? new ContributionRegistry()` default) so
    // `uiBridge`'s `VerseDecorationService` - constructed here, before
    // `ExtensionHost` exists - registers verse decorators/hovers into the
    // SAME registry `attachApiImpls` hands every other api-impl as
    // `ctx.contributionRegistry` (task 0036, P0.1a).
    const contributionRegistry = new ContributionRegistry();
    const uiBridge = new RendererUiBridge(getMainWindow, { contributionRegistry });
    const workspaceBridge = new RendererWorkspaceBridge(getMainWindow);
    const l10nBridge = new RendererL10nBridge(getMainWindow);
    // `ITasksApi.run` has always documented "the host shows a progress entry
    // in the status bar" and lets an extension ask for a completion toast
    // (`notifyOnComplete`) - both piggy-back on `uiBridge` rather than a
    // bridge of their own. See `RendererTaskStatusBridge.ts` for why the
    // status surface is the existing status bar API, not a new one.
    const taskStatusBridge = new RendererTaskStatusBridge(uiBridge);
    const taskNotifier = (extensionId: string, message: Extensions.LocalizedString): void => {
      void uiBridge.showNotification(extensionId, message).catch(() => undefined);
    };

    // Secrets tier (safeStorage-backed per-extension files) + per-extension
    // SQLite database registry. Both adapters are owned by
    // the host across the process lifetime so files persist across
    // activate/deactivate cycles.
    const secretsKeychain = new SafeStorageSecretsKeychain();
    const extensionDatabaseRegistry = new ExtensionDatabaseRegistry({
      // Databases are state, not code: they belong under user data.
      extensionsRoot: extensionWritableRoot,
      factory: {
        // Hardened open (trusted_schema off, query_only on read-only
        // handles). Statement-level admission control lives in
        // `ExtensionSqlGuard.assertExtensionSqlAllowed`, applied by the
        // registry itself.
        open: (filePath, dbOpts) =>
          openHardenedExtensionDatabase(filePath, { readonly: dbOpts.readonly }),
      },
    });

    // Outbound HTTP. One gateway per extension, each on its own `Session`
    // partition so cookies, cache, and HTTP auth cannot bleed
    // across extensions or in from the user's browsing profile.
    //
    // This stayed deliberately unwired while extensions ran as full Node.js:
    // there was no sandbox, so there was no safe egress to enable. The
    // QuickJS realm removed that reason. Every defense the pipeline needs is
    // already in `NetworkApiImpl` (manifest host allowlist, DNS-resolve +
    // private-IP rejection, per-hop redirect re-validation, cross-origin
    // credential stripping, request + bandwidth throttles) and the gateway
    // routes through the app-wide `NetworkGateway`, so the master offline
    // switch turns extension egress off with everything else.
    //
    // The namespace is still attached only for extensions that both declare
    // and were granted `network`; see `attachApiImpls`.
    const extensionSessionFactory = defaultExtensionSessionFactory();
    const networkGatewayFactory = (extensionId: string): ElectronNetworkGateway =>
      new ElectronNetworkGateway({ extensionId, sessionFactory: extensionSessionFactory });

    // Marketplace. Both services are inert on a build with no
    // catalog or blocklist URL configured (the shipped state today): the
    // catalog lists only sources the user added, and the blocklist blocks
    // nothing. Wiring them now costs nothing and means the seam is exercised.
    const blocklist = new ExtensionBlocklistService({ db: userDb });
    const catalogService = new ExtensionCatalogService({ db: userDb });

    extensionDatabaseRegistryRef = extensionDatabaseRegistry;
    extensionHost = new ExtensionHost({
      blocklist,
      db: userDb,
      extensionsRoot,
      // Lifecycle and crash logs are state too. Kept a separate option rather
      // than moving `extensionsRoot` wholesale because discovery and installs
      // still resolve against the bundled tree.
      logRoot: extensionWritableRoot,
      workerFactory: electronUtilityProcessFactory,
      networkGatewayFactory,
      consentPrompter: createRendererConsentPrompter(getMainWindow),
      // Developer Mode is off until the user turns it on; passing the config is
      // what makes the toggle exist at all.
      devConfig: new ExtensionDevConfig(),
      contributionRegistry,
      bibleBridge,
      commentaryBridge,
      dictionaryBridge,
      bookBridge,
      commandBridge,
      contextBridge,
      uiBridge,
      workspaceBridge,
      l10nBridge,
      collectionsBridge,
      secretsKeychain,
      extensionDatabaseRegistry,
      taskStatusBridge,
      taskNotifier,
      // `api.reminders`: extension reminders go through the main-process scheduler.
      remindersBridge: reminderHost?.remindersBridge,
    });
    // Notification clicks and missed batches go back to the owning extension.
    reminderHost?.setExtensionCallbacks({
      onActivation: (extensionId, activation) => extensionHost?.deliverReminderActivation(extensionId, activation),
      onMissed: (extensionId, event) => extensionHost?.deliverReminderMissed(extensionId, event),
    });
    extensionHost.onDidUninstall((extensionId) => void reminderHost?.forgetExtension(extensionId));
    // Enabling, disabling or changing permissions changes what may notify.
    extensionHost.onDidChangeAvailability(() => void reminderHost?.refresh());
    await extensionHost.loadAll();
    // The registry is now populated, so `isExtensionNotifyAllowed` can answer for real
    // (until now it allowed everything). Forget remembered sources of uninstalled
    // extensions, then re-check what may fire.
    extensionRegistryLoaded = true;
    {
      // After the scheduler has loaded its saved state, or that load would restore what we forget.
      await reminderHost?.start().catch(() => undefined);
      const installedIds = new Set(extensionHost.listEntries().map((e) => e.id));
      for (const id of reminderHost?.knownExtensionIds() ?? []) {
        if (!installedIds.has(id)) await reminderHost?.forgetExtension(id);
      }
    }
    void reminderHost?.refresh();

    // Declarative contributions (task 0024 round 3, P1.5). Registered BEFORE
    // any activation event fires, so a lazily-activated extension's declared
    // commands and panel types are already reachable - in the palette, the
    // Tools menu, the new-tab page - the moment the user first looks for
    // them, not just after the extension has happened to run once.
    declaredContributions = new DeclaredContributions({
      listEntries: () => extensionHost!.listEntries(),
      commandBridge,
      uiBridge,
      appBridge: uiBridge,
      log: (extensionId, level, message) =>
        extensionHost!.appendLog(extensionId, { ts: Date.now(), level, message }),
    });
    extensionHost.setDeclaredResync((extensionId) => declaredContributions!.syncDeclared(extensionId));
    declaredContributions.syncAll();
    declaredContributions.warnOnUnfiredEvents();

    // Wire the `ext-ui://` file handler now that the host can resolve
    // extension IDs to install paths.
    try {
      registerExtUiProtocol(extensionHost);
    } catch (err) {
      log.error('[Background] Failed to register ext-ui:// protocol handler:', err);
    }
    // Register the renderer-facing extensions IPC surface and fire the one
    // bare "activate at boot" event any extension that opted in via
    // `activationEvents: ['onStartupFinished']` gets. Lazy activation
    // (`onCommand:`/`onView:`) covers everything else - see
    // `DeclaredContributions.ts` and `extensionHandlers.ts`'s
    // `getPanelTypeUiEntry`. There is no `'*'` fire: `ActivationEvents.ts`'s
    // `isBuiltinOnlyEvent` is now enforced by the validator, so no installed
    // extension can legally declare it.
    registerExtensionHandlers(extensionHost, { uiBridge });
    registerMarketplaceHandlers({ host: extensionHost, catalogService, blocklist });
    // The blocklist's only fetch trigger: the manual "Check for Updates" flow.
    // Never a timer, never startup - see `updateHandlers.setBlocklistRefresher`.
    setBlocklistRefresher(() => blocklist.refresh());
    try {
      await extensionHost.fireActivationEvent(Extensions.ACT_ON_STARTUP_FINISHED);
    } catch (err) {
      log.warn('[Background] fireActivationEvent(onStartupFinished) failed:', err);
    }
    const installed = await extensionHost.listExtensions();
    log.info(`[Background] ExtensionHost ready (${installed.length} extension(s))`);
  } catch (error) {
    log.error('[Background] ExtensionHost failed to boot:', error);
  }
}

/**
 * Initialize user content databases in background after window is shown.
 * Notes and highlights can load after Bible text appears.
 */
async function initializeUserContentInBackground(): Promise<void> {
  log.info('[Background] Starting user content initialization...');
  const startTime = Date.now();

  try {
    // Initialize notes and highlights in parallel (session is already initialized)
    await Promise.all([
      initializeNotesDatabase().then(() => {
        log.info('[Background] Notes database initialized');
      }),
      initializeHighlightRepository().then(() => {
        log.info('[Background] Highlight repository initialized');
      })
    ]);

    const elapsed = Date.now() - startTime;
    log.info(`[Background] User content initialized in ${elapsed}ms`);

    // Notify renderer that user data is ready
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('user-data-ready');
    }
  } catch (error) {
    log.error('[Background] Error initializing user content:', error);
  }
}

// Register the `ext-ui://` custom scheme as privileged BEFORE app.whenReady().
// The actual file handler is wired further down once `extensionHost` exists.
registerExtUiSchemePrivileged([AUDIO_SCHEME_PRIVILEGE]);

// App lifecycle
app.whenReady().then(async () => {
  // A second instance quits at once; it must not open databases or schedulers.
  if (!gotSingleInstanceLock) return;
  logStartup(new DiagnosticsConfig().get().troubleshooting);

  // Read the locale catalogs before anything builds a window title, a menu
  // or a native dialog. Cheap: a handful of small JSON files, read once.
  loadMainCatalogs();
  log.info(`Log file location: ${log.transports.file.getFile().path}`);

  // Initialize main database schema before anything else
  // All handlers and module detector use this path for main.db
  const mainDbPath = resolveMainDbPath();
  const mainDbInit = initializeMainDatabase(mainDbPath, getBundledMainDbPath());
  // Before anything lists modules: fold duplicate registrations of one file
  // into a single row (moving the user's references with it) and normalize
  // stored paths. Opens the user database only when there is a duplicate.
  await repairModuleRegistry(mainDbInit, {
    readFileUuid: (databasePath) => readModuleFileUuid(resolveModulePath(databasePath)),
    getUserDb: () => getSharedUserDb(),
  });
  mainDbInit.close(); // Close init connection; handlers open their own
  log.info('Main database schema initialized at:', mainDbPath);

  // Keyword search over v0.2 modules reads the sidecar indexes
  // KeywordIndexService builds; point every repository at them before
  // anything can search. Touches no module file.
  configureDesktopKeywordSearch();

  // Register the menu:rebuild IPC handler. The renderer pushes a fresh
  // MenuSpec at boot and on locale/keybinding changes; the handler hands it
  // off to whichever MenuBuilder is currently active.
  registerMenuRebuildHandler(() => menuBuilder);

  reminderHost = createReminderHost();
  // The Notifications module's IPC (modules/notifications) reaches the engine through this.
  setActiveReminderHost(reminderHost);

  // Create window first so the user sees the UI shell immediately;
  // background tasks (module detection, notes DB) load after the window appears.
  await createWindow();

  // Start the notifications engine in the background (needs the user DB, not the window).
  // A `--hidden` launch must not end with neither a window nor a tray icon.
  const ensureReachable = (): void => {
    if (startedHidden && !reminderHost?.trayMode) {
      log.warn('[notifications] hidden launch without an active tray; showing the window');
      void showMainWindow();
    }
  };
  void reminderHost
    .start()
    .then(ensureReachable)
    .catch((error) => {
      log.error('[notifications] failed to start:', error);
      ensureReachable();
    });

  // Initialize user content in background (notes, highlights)
  // Session is already initialized in createWindow, but notes/highlights can load after
  initializeUserContentInBackground();

  // Boot the extension host in the background - it depends on the user DB
  // (initialized above) but is not on the critical path for showing the UI.
  initializeExtensionHostInBackground();

  // Detect and register modules in the background. The scan yields between
  // module files so the windows stay responsive while it runs; requests that
  // need to know what is installed wait for it (see services/moduleScan.ts).
  void runModuleScan(detectAndRegisterModulesAsync, (result) => {
    log.info(`Module detection result: ${result.detected} detected, ${result.registered} new, ${result.updated} updated`);
    if (result.errors.length > 0) {
      log.warn(`Module detection had ${result.errors.length} errors`);
    }
    if (result.registeredModules.length > 0) {
      // Forget any "not installed" a loader cached for these before the scan
      // reached them, and tell every window its installed list is stale.
      for (const { abbreviation } of result.registeredModules) ModuleLoader.evictEverywhere(abbreviation);
      const moduleTypes = [...new Set(result.registeredModules.map((m) => m.moduleType))];
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('module:library-changed', { moduleTypes });
      }
    }
  }).then(() => {
    // After detection, so newly registered modules are included. One module
    // at a time, yielding between them; search degrades to "no results" for a
    // module until its index exists.
    buildMissingKeywordIndexesInBackground();

    // Warm the study-overview cache in the background. Started only after
    // module detection, since the cache is keyed by the installed module set;
    // it then waits a further minute before computing anything, so it cannot
    // contribute to startup cost. Purely optional work - see StudyCacheSweeper.
    try {
      startStudyCacheSweep();
    } catch (error) {
      log.error('Failed to start the study cache sweep:', error);
    }
  });

  app.on('activate', async () => {
    // macOS: dock icon clicked. In tray mode the window is hidden rather than
    // closed, so show it whether or not a window exists.
    await showMainWindow();
  });
});

// Set once a quit is under way (Cmd+Q, the app menu's Quit, app.quit()).
// Electron quits by closing every window, and a window whose 'close' is
// prevented cancels the quit. The main window's 'close' handler prevents it to
// save the session first, so it calls app.quit() again once the window is
// gone. Elsewhere window-all-closed would quit anyway, but on macOS it does
// not, and without this Cmd+Q only closed the window.
let quitRequested = false;
app.on('second-instance', (_event, argv) => {
  // Before startup has built the host there is nothing to show yet; the window appears on its own.
  if (!app.isReady() || !reminderHost) return;
  // A login-item style `--hidden` launch must not pop the window of the running instance.
  if (argv.includes('--hidden')) return;
  void showMainWindow();
});
// SIGTERM/SIGINT (stop scripts, logout) would otherwise end the process without
// the window 'close' handler saving the session; route them through a normal quit (B-031).
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log.info(`[main] ${signal} received; quitting`);
    app.quit();
  });
}

app.on('before-quit', () => {
  quitRequested = true;
  // Persist pending last-used times of the asset registry (best effort; not awaited).
  void closeAssetService();
});

app.on('window-all-closed', () => {
  // macOS: Keep app running when windows closed. Tray mode: keep running too,
  // so reminders keep firing (unless a quit is under way).
  if (process.platform !== 'darwin' && (quitRequested || !reminderHost?.trayMode)) {
    app.quit();
  }
});

// Close every cached module DB connection before Electron tears the process
// down. `will-quit` fires after all windows are closed but before the native
// Electron shutdown begins, giving us a clean point to release sqlite handles.
// Individual handler `closeXxxDbs()` calls below still run on `quit` for
// belt-and-braces parity with pre-registry behavior; they're idempotent because
// the registry's `closeAll()` already closed the underlying providers.
app.on('will-quit', () => {
  if (!gotSingleInstanceLock) return;
  closeMainModules().catch((error) => log.error('[will-quit] Error closing feature modules:', error));
  try {
    log.info('[will-quit] Closing all module databases via registry...');
    getModuleDatabaseRegistry().closeAll();
  } catch (error) {
    log.error('[will-quit] Error closing module database registry:', error);
  }
});

// Clean up on quit
app.on('quit', () => {
  // The instance that lost the single-instance lock opened nothing; leave the winner's files alone.
  if (!gotSingleInstanceLock) return;
  log.info('Application shutting down...');

  // Stop the diagnostics uploader timer so it doesn't fire during teardown
  // and attempt to touch a torn-down `net` module.
  getDiagnosticsUploader()?.stop();

  // Stop the reminder timers and remove the tray icon.
  reminderHost?.stop();

  // Close all detached windows
  windowManager.closeAllDetachedWindows();

  // Clean up handler-level repositories (module DBs only)
  closeBibleDb();
  closeCommentaryDbs();
  closeDictionaryDbs();
  closeBookDbs();
  closeTopicalDbs();
  closeXrefDbs();
  stopStudyCacheSweep();
  closeStudyCache();
  closeTagGraphDb();
  closeSearchDb();
  closeSessionDb();
  closeNotesDatabase();
  closeCollectionService();
  closeHighlightRepository();
  resetNoteDirectionStore();
  closeModuleManager();
  closeFeaturePackHandlers();

  // Close shared DB connections (main.db + encrypted user DB)
  closeSharedUserDb();
  closeSharedMainDb();
  log.info('Database connections closed');
});

/**
 * UpdateInstallService - downloads and applies an update, on explicit request.
 *
 * The companion to `UpdateCheckService`, which only *reports* that a newer
 * version exists. This one is the second, separately-consented step: it fetches
 * the installer and hands it to the OS.
 *
 * ## Why this does not route through NetworkGateway
 *
 * `electron-updater` brings its own HTTP stack and offers no supported seam to
 * replace it (`AppUpdater#httpExecutor` is not public API; overriding it means
 * owning the breakage on every upgrade). Rather than reimplement Squirrel.Mac
 * and NSIS delta handling to preserve a single-socket rule, the rule this file
 * honors is the one that actually protects the user:
 *
 *     One SWITCH, not one socket.
 *
 * `isNetworkAllowed()` is checked before any electron-updater method that can
 * touch the network, so the master "Allow web requests" toggle governs this path
 * exactly as it governs the gateway.
 *
 * ## Which release is installed
 *
 * The one `UpdateCheckService` finds, by exact version ({@link pinRelease}).
 * electron-updater's own GitHub lookup is not used: on a pre-release channel it
 * takes the newest entry of the public `releases.atom` feed, and that feed also
 * lists a pushed tag whose release is still a draft. Every Beta install then
 * failed with a 404 for `latest.yml` from the tag push until the draft was
 * published (1.0.2, December 2026). The API the check uses hides drafts.
 *
 * ## No background behaviour
 *
 * `autoDownload` and `autoInstallOnAppQuit` are both disabled in `configure()`.
 * Nothing here runs on a timer, at startup, or on quit; every method is reached
 * only from an IPC handler that the user triggered. (The one startup network
 * touch in the app is the opt-in "Check for updates at startup" preference:
 * it only runs `UpdateCheckService.check()`, never this service, so it can
 * never download or install anything.) Do not
 * enable either flag - `autoInstallOnAppQuit` in particular would apply an
 * update the user never agreed to install.
 *
 * ## Platform reality
 *
 *   - **Windows (NSIS)** - works, including delta downloads via the blockmap.
 *     `perMachine: false` means no UAC prompt on update.
 *   - **macOS** - Squirrel.Mac requires the app to be signed AND notarized. An
 *     unsigned build can check for updates but cannot install one; this reports
 *     `unsupported` rather than failing deep inside the library.
 *   - **Linux** - AppImage only, and only when the running file is writable.
 *     A `.deb`/`.rpm` install is updated by the system package manager, so this
 *     reports `unsupported` there and the UI points at the download page.
 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import log from 'electron-log';
import type { AppUpdater, UpdateInfo, ProgressInfo } from 'electron-updater';
import { RELEASE_DOWNLOAD_BASE_URL } from '../config/constants';
import { UpdateCheckService, type UpdateCheckOutcome } from './UpdateCheckService';
import { loadAutoUpdater } from './updaterLoader';

import { isNetworkAllowed } from '../ipc/networkHandlers';

/** Why an update cannot be applied in-app on this install. */
export type UnsupportedReason =
  | 'linux-package-manager'
  | 'macos-unsigned'
  | 'not-packaged'
  | 'store-package';

export type UpdateDownloadOutcome =
  | { status: 'downloaded'; version: string }
  | { status: 'blocked' }
  | { status: 'unsupported'; reason: UnsupportedReason }
  | { status: 'error'; reason: UpdateErrorReason; message: string };

/**
 * What the UI tells the user about a failed download. `message` is technical
 * (it can hold response headers and a stack) and is for the log only.
 *
 * - `unavailable`: the release, or its files, are not there (yet).
 * - `network`: the server could not be reached or refused to answer.
 */
export type UpdateErrorReason = 'unavailable' | 'network' | 'other';

const UNAVAILABLE_CODES = new Set([
  'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
  'ERR_UPDATER_LATEST_VERSION_NOT_FOUND',
  'ERR_UPDATER_NO_PUBLISHED_VERSIONS',
  'HTTP_ERROR_404',
]);
const NETWORK_ERROR =
  /net::ERR_|\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|EPIPE)\b|timed? ?out|socket hang up/i;

/** Sort an electron-updater failure into an {@link UpdateErrorReason}. */
export function classifyUpdateError(error: unknown): UpdateErrorReason {
  const { code, statusCode, message } = (error ?? {}) as { code?: unknown; statusCode?: unknown; message?: unknown };
  if (UNAVAILABLE_CODES.has(String(code)) || statusCode === 404) return 'unavailable';
  if (typeof statusCode === 'number') return 'network';
  // First line only: the rest of an electron-updater message is headers and a stack.
  const firstLine = String(message ?? error).split('\n')[0];
  return NETWORK_ERROR.test(`${String(code)} ${firstLine}`) ? 'network' : 'other';
}

/** Progress pushed to the renderer while a download is in flight. */
export interface UpdateDownloadProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

/**
 * Test seam: a local "generic provider" feed for the Playwright e2e
 * (`e2e/tests/updater-download.spec.ts`), which drives the real
 * electron-updater against a fake server. Honoured ONLY in an unpackaged build,
 * so it cannot redirect a shipped app's updates; and never a default - nothing
 * sets it outside that test.
 */
function testFeedUrl(): string {
  if (app.isPackaged) return '';
  return (process.env.BIBLE_E2E_UPDATE_FEED_URL ?? '').trim();
}

function isInsideLinuxStorePackage(): boolean {
  const exe = process.execPath;
  if (process.env.FLATPAK_ID && exe.startsWith('/app/')) return true;
  const snap = process.env.SNAP;
  return Boolean(snap && exe.startsWith(`${snap}/`));
}

/**
 * Can this install apply an update in place?
 *
 * Returns the reason it cannot, or `null` when it can. Checked before any
 * network access, so an unsupported platform never makes a request it could not
 * have used the result of.
 */
export function resolveUnsupportedReason(): UnsupportedReason | null {
  if (!app.isPackaged) return testFeedUrl() ? null : 'not-packaged';

  // Microsoft Store (MSIX/appx), Flathub and the Snap Store own updates for
  // their installs; electron-updater must not try to replace the app there.
  // Electron sets `process.windowsStore` inside an appx package.
  if (process.windowsStore) return 'store-package';
  // FLATPAK_ID and SNAP are inherited by anything started from a Flatpak or
  // snap (e.g. an AppImage launched from a snap-packaged terminal), so the
  // executable must also live inside the sandbox: /app for a Flatpak, $SNAP for
  // a snap.
  if (process.platform === 'linux' && isInsideLinuxStorePackage()) return 'store-package';

  if (process.platform === 'linux') {
    // electron-updater sets/reads APPIMAGE; its absence means the app was
    // installed from a package, where dpkg/rpm owns the files and an in-app
    // replace would fight the package manager (and fail without root).
    if (!process.env.APPIMAGE) return 'linux-package-manager';
  }

  if (process.platform === 'darwin' && !app.isInApplicationsFolder?.()) {
    // Squirrel.Mac cannot swap a bundle it cannot write, and an unsigned bundle
    // fails signature validation on the downloaded update regardless.
    return 'macos-unsigned';
  }

  return null;
}

export class UpdateInstallService {
  private configured = false;
  private updater: AppUpdater | null = null;

  /**
   * @param load Resolves electron-updater's `autoUpdater` on first use (lazy:
   *   it is a heavy CommonJS tree). Injectable for tests; see `updaterLoader.ts`
   *   for why it is a `require` and not a dynamic `import()`.
   */
  constructor(
    private readonly load: () => AppUpdater = loadAutoUpdater,
    /** Finds the release to install, on the user's channel. Injectable for tests. */
    private readonly findRelease: () => Promise<UpdateCheckOutcome> = () => new UpdateCheckService().check(),
  ) {}

  /**
   * Point electron-updater at the files of one published release.
   *
   * The channel is always `latest`: that is the only metadata file a release
   * carries (`latest.yml`, `latest-linux.yml`), pre-releases included. Setting
   * `channel` also switches electron-updater's `allowDowngrade` on; it is
   * switched straight back off.
   */
  private pinRelease(autoUpdater: AppUpdater, version: string): void {
    autoUpdater.setFeedURL({
      provider: 'generic',
      url: `${RELEASE_DOWNLOAD_BASE_URL}/v${version}`,
      // GitHub's file storage does not support multi-range requests.
      useMultipleRangeRequest: false,
    });
    autoUpdater.channel = 'latest';
    autoUpdater.allowDowngrade = false;
  }

  private getAutoUpdater(): AppUpdater {
    this.updater ??= this.load();
    return this.updater;
  }

  private configure(): void {
    if (this.configured) return;
    const autoUpdater = this.getAutoUpdater();
    // No background download, and no install slipped in at quit time. Both must
    // stay false: the user consents to the check, then to the download, then to
    // the restart - three explicit acts.
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.logger = log;
    const feed = testFeedUrl();
    if (feed) {
      // electron-updater reads its feed from `dev-app-update.yml` in an unpackaged app; point it at a
      // temp one for the fake server rather than writing into the build folder.
      const dir = mkdtempSync(path.join(os.tmpdir(), 'bible-update-feed-'));
      const configPath = path.join(dir, 'dev-app-update.yml');
      writeFileSync(configPath, `provider: generic\nurl: ${JSON.stringify(feed)}\n`);
      autoUpdater.forceDevUpdateConfig = true;
      autoUpdater.updateConfigPath = configPath;
    }
    this.configured = true;
  }

  /**
   * Fetch the update payload.
   *
   * @param onProgress Called repeatedly while bytes are in flight.
   */
  async download(
    onProgress?: (progress: UpdateDownloadProgress) => void
  ): Promise<UpdateDownloadOutcome> {
    const unsupported = resolveUnsupportedReason();
    if (unsupported) return { status: 'unsupported', reason: unsupported };

    // The master switch, checked before electron-updater opens anything.
    if (!isNetworkAllowed()) {
      log.info('[UpdateInstall] refused: web requests are turned off');
      return { status: 'blocked' };
    }

    let autoUpdater: AppUpdater;
    try {
      this.configure();
      autoUpdater = this.getAutoUpdater();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error('[UpdateInstall] could not load electron-updater:', error);
      return { status: 'error', reason: 'other', message };
    }

    // The e2e feed is already a single fixed release.
    if (!testFeedUrl()) {
      const release = await this.findRelease();
      if (release.status === 'offline') return { status: 'blocked' };
      if (release.status !== 'update-available') {
        const message = release.status === 'error' ? release.message : `No release to install (${release.status}).`;
        log.error('[UpdateInstall] could not find the release:', message);
        return { status: 'error', reason: release.status === 'error' ? 'network' : 'unavailable', message };
      }
      this.pinRelease(autoUpdater, release.latestVersion);
    }

    const progressHandler = (info: ProgressInfo): void => {
      onProgress?.({
        percent: info.percent,
        transferred: info.transferred,
        total: info.total,
        bytesPerSecond: info.bytesPerSecond,
      });
    };

    autoUpdater.on('download-progress', progressHandler);
    try {
      // `checkForUpdates` must run first: `downloadUpdate` needs the resolved
      // update info, and with autoDownload disabled the check does not fetch
      // the payload itself.
      const result = await autoUpdater.checkForUpdates();
      if (!result?.updateInfo) {
        return { status: 'error', reason: 'other', message: 'No update information was returned.' };
      }

      await autoUpdater.downloadUpdate(result.cancellationToken);
      const version = (result.updateInfo as UpdateInfo).version;
      log.info(`[UpdateInstall] downloaded ${version}`);
      return { status: 'downloaded', version };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error('[UpdateInstall] download failed:', error);
      return { status: 'error', reason: classifyUpdateError(error), message };
    } finally {
      autoUpdater.off('download-progress', progressHandler);
    }
  }

  /**
   * Quit and apply the downloaded update.
   *
   * Does not return: on success the process exits. Call only after `download`
   * reported `downloaded`, and only from a user action.
   */
  install(): void {
    log.info('[UpdateInstall] quitting to install');
    // `isSilent: false` shows the installer UI, so the user can see what is
    // happening and cancel; `isForceRunAfter: true` relaunches when it is done.
    this.getAutoUpdater().quitAndInstall(false, true);
  }
}

/**
 * How this install gets a new version of the app itself (task 0250).
 *
 * The ONE place the Updates view decides what to do with the app row. Its
 * only input is the main process's `updates.canInstall()` answer, which makes
 * no network request:
 *
 *   - `in-app`        - electron-updater can download and apply it here
 *                       (Windows NSIS, a writable AppImage). The row can be
 *                       ticked and installs with "Update all".
 *   - `download-page` - this install cannot replace itself (a .deb/.rpm owned
 *                       by the package manager, an unsigned macOS bundle, a
 *                       development build). The row is listed, with a link to
 *                       the release page, but never installed in-app.
 *   - `store`         - a store (Microsoft Store, Flathub, Snap Store) owns
 *                       updates for this install. No app row at all, and the
 *                       app update host is not contacted: the store updates it.
 *
 * Store detection lives in main (`resolveUnsupportedReason`, which reports
 * `store-package` for store installs); this function only maps that answer.
 */

export type AppUpdateMode = 'in-app' | 'download-page' | 'store';

/** Reason string main reports for an install a store keeps up to date. */
export const STORE_PACKAGE_REASON = 'store-package';

export function resolveAppUpdateMode(
  canInstall: { supported: boolean; reason?: string } | null | undefined
): AppUpdateMode {
  if (!canInstall) return 'download-page';
  if (canInstall.supported) return 'in-app';
  if (canInstall.reason === STORE_PACKAGE_REASON) return 'store';
  return 'download-page';
}

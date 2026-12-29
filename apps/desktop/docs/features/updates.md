# Updates (app and modules)

One place for every update: the **Updates** view lists a new version of the app and every installed module
with a newer version in the catalogs, and installs them together (task 0250). Nothing is checked, downloaded
or installed without the user asking; "Allow web requests" governs every check.

## Where the user meets it

- **Header badge**: an Updates button with a count appears in the header (before the Module Manager) when
  anything is waiting. The count includes module updates known from the last catalog refresh, which is read
  locally at launch (no network).
- **Help > Check for Updates…**, the command palette (`app.checkForUpdates`), the Help panel and
  Preferences > Updates all open the Updates view (`command:app:checkForUpdates`).
- **Module Manager**: the per-module "Update available" badge, the Updates filter and the Update button work
  from the same detection; the footer of the Updates filter links to the Updates view.
- **Startup**: the opt-in "Check for updates at startup (app and modules)" preference (default off) runs the
  same combined check once per launch and raises the banner with the count. It never installs anything.
  A failed check is never reported as "up to date" and never hides the banner: it is tried again after
  30 s, 2 min and 10 min (the settings are re-read before each try, so turning web requests off stops it).
  There is no recurring timer: an app left open for days is not checked again by itself.
- **Opening the Updates view** with automatic checks and web requests both on re-checks (without the extension
  blocklist) when this session has no result yet, the last one failed, or it is over an hour old
  (`recheckWhenStale`). The view says "up to date" only after a check in which neither the app nor the
  catalogs reported an error, and shows the date of the last check when it was not today.

## Flow

1. The view shows what a check will contact (the app's update host and the module catalogs) before anything
   is contacted.
2. **Check for updates** refreshes every enabled catalog and checks the app in parallel. Each side fails on
   its own (an error banner) without hiding the other's results.
3. The list shows the app row (version change, release notes link) and one row per module (name, old → new
   version, download size), each with a checkbox, all ticked by default.
4. **Update all** / **Install selected (n)** installs module updates first, then downloads the app update,
   with one combined progress bar and a status per row (Updated, Failed: reason, Downloaded - restart to
   finish). A failed item never stops the others.
   The app download is always the release the app check finds (`UpdateInstallService.pinRelease`). If it fails,
   the row shows a plain sentence (not available yet, no connection, or could not download); the technical
   error goes to the log.
5. A downloaded app update waits for **Restart now**; the app restarts only then.

## Detection

`packages/core/src/Data/Core/ModuleUpdates.ts` (pure functions):

- An installed module matches a catalog entry by `module_uuid` when the entry publishes one (an entry with a
  different uuid never matches, even with the same abbreviation); otherwise by abbreviation,
  case-insensitively, within the same module type.
- Only a provably newer version is an update: `compareModuleVersions(catalog, installed) === 'newer'`.
  Same, older (no downgrades) and incomparable versions (dates, edition years) are not offered, nor is an
  entry whose `format_version` this build cannot read. With several catalogs, the highest version wins.

`ModuleController.syncUpdateMarks()` runs the detection over the cached catalogs and writes
`module_metadata.update_available` (`ModuleMetadataRepository.setUpdateAvailable`). It runs after every
`repository:refresh-all` / `repository:refresh-catalog`, and on `module:get-updates`. A freshly installed row
starts unmarked, and an update clears the mark on its row.

## Installing a module update safely

`ModuleController.updateModule` downloads the new version and passes `replaceModuleId` to
`InstallationService.installModule`. Nothing installed is touched until the new file has passed every check
(checksum, SQLite header, conformance, module uuid). Then `replaceInPlace` swaps the files in stages: the new
file is staged as `<dest>.new`, the old one renamed `<old>.old`, the new one moved into place, and the
registry row **updated in place**; the `.old` file is deleted only after that succeeded. Any error in between
removes the new file, renames the old one back and leaves the row as it was, so a failed update never costs
the user the version they had.

Because the row is updated rather than deleted and re-created, its `module_id` stays the same, and everything
in the user database keyed to it (highlights, pins, per-module display options, history) is untouched.

Update jobs run in the background install manager (`ModuleInstallManager.enqueueUpdate`, job `kind: 'update'`),
so they get the same stages, progress and concurrency limit as installs. After a run the renderer reloads the
installed list; `notifyLibraryChanged` then carries `updatedAbbreviations`, and open panes showing an updated
module reload their content.

## The app row and store installs

`src/ui/services/updates/appUpdateMode.ts` (`resolveAppUpdateMode`) is the one place that decides what to do
with the app, from `updates:can-install` (no network):

- `in-app`: electron-updater can apply it (Windows, a writable AppImage). The row installs with the rest.
- `download-page`: the install cannot replace itself (.deb/.rpm, unsigned macOS, development build). The row
  links to the release page and is not installed in-app.
- `store`: a store updates this install (`resolveUnsupportedReason` reports `store-package`). There is no app
  row and the app update host is not contacted.

## Files

| File | Purpose |
|---|---|
| `packages/core/src/Data/Core/ModuleUpdates.ts` | Matching and version rules for module updates |
| `packages/core/src/Controllers/ModuleController.ts` | `updateModule`, `checkForUpdate`, `getModuleUpdates`, `syncUpdateMarks` |
| `electron/services/InstallationService.ts` | `replaceModuleId` / `replaceInPlace`: verify, then swap the file and update the row in place, with rollback |
| `electron/services/ModuleInstallManager.ts` | Background update jobs with progress |
| `electron/ipc/moduleHandlers.ts` | `module:get-updates`, `module:update-start`; marks after catalog refreshes |
| `electron/services/UpdateCheckService.ts`, `UpdateInstallService.ts`, `electron/ipc/updateHandlers.ts` | App check, download and restart (task 0234) |
| `src/ui/stores/useUpdatesStore.ts` | The renderer model: check, selection, ordered install, per-item results |
| `src/ui/services/updates/appUpdateMode.ts` | How the app itself is updated on this install |
| `src/ui/components/updates/UpdatesDialog.tsx` | The Updates view |
| `src/ui/components/HeaderActions.tsx` | Header badge with the count |
| `src/ui/services/startupUpdateCheck.ts` | The opt-in startup check |

## Testing by hand

- **Module update**: serve a catalog with a bumped `version` (same `module_uuid`) of an installed module,
  add it as a repository, open Updates and check. Plain `http://127.0.0.1` works through the network gateway.
- **App update**: in an unpackaged build, `BIBLE_UPDATE_MANIFEST_URL` points the check at a fake GitHub-style
  release feed and `BIBLE_E2E_UPDATE_FEED_URL` points electron-updater at a generic feed
  (`e2e/tests/updater-download.spec.ts` shows both; set `APPIMAGE` on Linux).

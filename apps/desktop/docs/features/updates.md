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
  same combined check once per launch and shows a toast with the count. It never installs anything.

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
5. A downloaded app update waits for **Restart now**; the app restarts only then.

## Detection

`packages/core/src/Data/Core/ModuleUpdates.ts` (pure functions):

- An installed module matches a catalog entry by `module_uuid` when the entry publishes one (an entry with a
  different uuid never matches, even with the same abbreviation); otherwise by abbreviation,
  case-insensitively.
- Only a provably newer version is an update: `compareModuleVersions(catalog, installed) === 'newer'`.
  Same, older (no downgrades) and incomparable versions (dates, edition years) are not offered, nor is an
  entry whose `format_version` this build cannot read. With several catalogs, the highest version wins.

`ModuleController.syncUpdateMarks()` runs the detection over the cached catalogs and writes
`module_metadata.update_available` (`ModuleMetadataRepository.setUpdateAvailable`). It runs after every
`repository:refresh-all` / `repository:refresh-catalog`, and on `module:get-updates`. A freshly installed row
starts unmarked.

## Installing a module update safely

`ModuleController.updateModule` downloads the new version and passes `replaceModuleId` to
`InstallationService.installModule`. The old version is removed only after the new file has passed every
check (checksum, SQLite header, conformance, module uuid), right before it is moved into place, so a failed
download or a bad file leaves the installed module as it was. User data is kept: the old version is removed with
`removeUserData: false`, and `registerModule` re-links highlights to the new registry row
(`stabilizeModuleLinkage`), as for any reinstall.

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
| `electron/services/InstallationService.ts` | `replaceModuleId`: replace the old version only after verification |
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

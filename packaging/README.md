# Packaging and distribution channels

How the desktop app reaches each place people install it from: what the
repository automates, what a maintainer has to do by hand (accounts, ids,
secrets, submissions), and the exact commands. Nothing here submits or uploads
anything by itself.

All CI builds come from `.github/workflows/release.yml` (tag push = draft
release; Actions > Release > Run workflow = unsigned dry run) and
`apps/desktop/electron-builder.code-only.yml`, which extends
`electron-builder.branding.cjs`. Repository **variables** below are not secret
(Settings > Secrets and variables > Actions > Variables); **secrets** go on the
`release` environment.

| Channel | Package | Built by CI | Maintainer does |
|---|---|---|---|
| GitHub Releases | NSIS `.exe`, `.dmg`/`.zip`, `.AppImage`, `.deb`, `SHA256SUMS` | yes, uploaded to the draft | publish the draft |
| Microsoft Store | `.appx` (MSIX) | yes, artifact `store-appx` | Partner Center account, identity variables, submission |
| winget | manifests for the NSIS `.exe` | no (script) | run the script, PR to winget-pkgs |
| Flathub | Flatpak from the release `.deb` | no | confirm app id, screenshots, submission |
| Snap Store | `.snap` (core24, strict) | yes, artifact `store-snap` | register the name, upload, request auto-connections |
| Windows signing | SignPath (preferred) or Azure | yes, when configured | apply, add secrets/variables |
| macOS | Developer ID + notarisation | yes, when configured | Apple account, secrets |

---

## GitHub repository settings (trust files)

`SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, the issue forms and the
PR template are in the repository. Two settings make them work:

- Settings > Code security > **Private vulnerability reporting**: enable it;
  `SECURITY.md` sends reporters there first.
- Issues > Labels: create the labels the issue forms apply (see `labels:` in
  `.github/ISSUE_TEMPLATE/*.yml`); a missing label is silently dropped.

---

## Checksums (SHA256SUMS)

**Automated.** After the build jobs, the `checksums` job downloads every
installer from the draft (`*.exe *.dmg *.zip *.AppImage *.deb`), writes
`SHA256SUMS` and attaches it to the draft. A dry run keeps it as the
`SHA256SUMS` artifact instead. Store packages are not included (they never go
on the release).

If you re-run a failed build job, re-run `checksums` afterwards so the file
covers the new upload.

Users check a download with:

```sh
sha256sum -c SHA256SUMS --ignore-missing      # Linux; macOS: shasum -a 256 -c SHA256SUMS --ignore-missing
gh attestation verify <file> -R KeepThyHeart/bible
```

---

## Windows signing

Unsigned builds keep working: with no signing secrets the Windows job builds
exactly as before. The `Choose Windows signing` step picks **signpath** if its
token and organisation id are present, else **azure** if all four Azure
variables are present, else **none**. When a method is chosen, `Check Windows
signatures` fails the job if any `.exe` in `dist/` is not validly signed.

### SignPath Foundation (first choice, free for OSS)

What CI does (release.yml, steps named `SignPath: ...`):

1. Builds the app (`electron-builder --win nsis`) and uploads
   `win-unpacked/` as the artifact `signpath-unsigned-app`.
2. SignPath signs the app exe (plus DLLs and native `.node` modules) with the
   `app-files` artifact configuration.
3. Builds the NSIS installer from the signed tree (`--prepackaged`, so
   electron-builder does not touch the signed files) and uploads it as
   `signpath-unsigned-installer`.
4. SignPath signs the installer with the `installer` configuration.
5. `apps/desktop/scripts/refresh-update-metadata.mjs` recomputes `latest.yml`
   (sha512, size) and the `.blockmap` for the signed installer, and the job
   uploads the three files to the draft with `gh release upload --clobber`.

Round 1 builds the full nsis target (not just `--dir`) because only an nsis
build writes `resources/app-update.yml`, the feed electron-updater reads; its
unsigned installer is thrown away.

Known gap: the uninstaller inside the installer is not signed on this path
(electron-builder signs it only when it holds the signing credentials itself,
as with Azure).

You must:

1. Apply at <https://signpath.org> (OSI licence, public repo, builds from CI,
   MFA on the GitHub account). SignPath Foundation is shown as the publisher.
2. In SignPath: create the project, link the GitHub repository as a trusted
   build system, create a **release-signing** policy, and add two artifact
   configurations pasted from `packaging/signpath/app-files.xml` (slug
   `app-files`) and `packaging/signpath/installer.xml` (slug `installer`).
   If their policy does not let you sign Electron's DLLs or prebuilt native
   modules, delete those `<include>` lines.
3. Create a CI user / API token with submitter rights on that policy.
4. In GitHub: secret `SIGNPATH_API_TOKEN` (on `release`), variables
   `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`,
   `SIGNPATH_SIGNING_POLICY_SLUG`; optionally `SIGNPATH_APP_CONFIG_SLUG` and
   `SIGNPATH_INSTALLER_CONFIG_SLUG` if you used other slugs.
5. Push a test tag (e.g. a pre-release version) and approve the two signing
   requests in SignPath if the policy requires manual approval (each step
   waits up to an hour). Then install
   on a clean Windows machine with Smart App Control on.

### Azure Artifact Signing (fallback)

electron-builder signs the app exe, the uninstaller and the installer during
the normal build through `win.azureSignOptions`, which
`electron-builder.branding.cjs` switches on only when all four variables below
are set. (Individual identities are limited to the US and Canada.)

You must: create the Artifact Signing account and certificate profile, a
service principal with the "Artifact Signing Certificate Profile Signer" role,
then add secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`
and variables `AZURE_SIGNING_ENDPOINT` (e.g.
`https://eus.codesigning.azure.net`), `AZURE_SIGNING_ACCOUNT`,
`AZURE_SIGNING_PROFILE`, `AZURE_SIGNING_PUBLISHER` (the certificate's subject
CN, used by electron-updater to check updates). Leave the SignPath values unset,
or SignPath wins.

**Pick one service and stay with it.** With Azure, the publisher name goes into
`app-update.yml` and electron-updater checks the signer of every update
against it; a later switch to SignPath (signer "SignPath Foundation") would make
installed copies reject the next update until users reinstall by hand. Moving
from SignPath to Azure has the same problem in reverse only if a publisher name
was set. `packaging/signpath/app-files.xml` names the app exe
(`Keep Thy Heart Bible Reader.exe`); a build with a different
`BIBLE_PRODUCT_NAME` needs that line changed.

---

## macOS signing and notarisation

**Already wired** (`electron-builder.branding.cjs`, release.yml `mac` job):
when all of the secrets below exist, electron-builder signs with the Developer
ID certificate, turns on the hardened runtime, notarises and staples. Missing
any one of them gives the usual unsigned (ad-hoc signed) build. The hardened
runtime uses `apps/desktop/resources/entitlements.mac.plist`: electron-builder's
default entitlements plus `com.apple.security.device.audio-input`, without which
a notarised build could never use the microphone (recitation).

You must: join the Apple Developer Program ($99/yr), create a **Developer ID
Application** certificate, export it with its key as a `.p12`, then add secrets
on `release`:

| Secret | Value |
|---|---|
| `MAC_CSC_LINK` | the `.p12`, base64 (`base64 -i cert.p12 \| pbcopy`) |
| `MAC_CSC_KEY_PASSWORD` | the `.p12` password |
| `APPLE_ID` | the Apple account email |
| `APPLE_APP_SPECIFIC_PASSWORD` | from account.apple.com > Sign-In and Security |
| `APPLE_TEAM_ID` | the 10-character team id |

Check a notarised build: `spctl -a -vvv -t install "<app>.app"` and
`xcrun stapler validate <file>.dmg`, then test recitation (microphone prompt).

---

## Microsoft Store (MSIX)

**Automated.** The `appx` matrix entry builds
`pnpm --filter @bible/desktop run package:code-only:appx` on Windows, which
first renders the tile images (`scripts/generate-appx-assets.mjs`, from
`admin/brand/icon.svg` into the git-ignored `resources/appx/`), and keeps the
`.appx` as the workflow artifact `store-appx`. It is never attached to the
release and never signed by us: the Store signs MSIX packages, and they then
carry full reputation. In a Store install the in-app updater stands down
(`process.windowsStore`); the Store delivers updates.

Config: `appx` in `electron-builder.branding.cjs` (application id
`KeepThyHeartBibleReader`, `internetClient` + `microphone` capabilities,
listing language `en-US` only, because Partner Center asks for a listing per
declared language; add the others there when their listings exist). In a Store
install the app also skips the startup update check and does not offer the
GitHub download. The identity comes from repository variables; without them the
package carries `PLACEHOLDER` values the Store rejects.

You must:

1. Register in Partner Center (free for individuals) and reserve the app name.
2. From Product management > Product identity, copy into repository variables:
   `MSSTORE_IDENTITY_NAME` (Package/Identity/Name),
   `MSSTORE_PUBLISHER` (Package/Identity/Publisher, `CN=...`),
   `MSSTORE_PUBLISHER_DISPLAY_NAME` (Package/Properties/PublisherDisplayName).
3. Run the workflow (tag or dry run), download `store-appx`, and create a
   submission: upload the `.appx`, fill in the listing (description,
   screenshots, privacy policy URL: the README's Privacy section or a page on
   the site), age rating questionnaire, and pricing (free). The `runFullTrust`
   capability needs the restricted-capability justification: "desktop app
   packaged with Electron".
4. Before submitting, test the package locally on Windows: enable Developer
   Mode, then `Add-AppxPackage -Path <file>.appx -AllowUnsigned` (Windows 11),
   or sign it with a self-made test certificate whose subject equals
   `MSSTORE_PUBLISHER`.

Local build (Windows only; makeappx is not available on Linux):

```powershell
$env:MSSTORE_IDENTITY_NAME="..."; $env:MSSTORE_PUBLISHER="CN=..."; $env:MSSTORE_PUBLISHER_DISPLAY_NAME="..."
pnpm --filter @bible/desktop run package:code-only:appx
```

---

## winget

**Files:** `packaging/winget/templates/` (version, installer, defaultLocale
templates, schema 1.10.0) and generated manifests under
`packaging/winget/manifests/k/KeepThyHeart/BibleDesktop/<version>/`
(1.0.0 is already generated from the real release). Package identifier
`KeepThyHeart.BibleDesktop` is the decided package identifier (confirmed 2026-12-05).
The installer entry is the NSIS `.exe`: per-user, x64, silent switches
`/S /currentuser`, ProductCode `d159dead-52c2-56b9-8a81-6c170917f41d` (the
pinned NSIS uninstall key).

**Per release** (after the GitHub release is published):

```sh
pnpm run winget:manifests -- --version <version>
# or: node packaging/winget/update-manifests.mjs --version <version> [--installer <local.exe>] [--dry-run] [--keep-download <dir>]
```

It downloads `Keep-Thy-Heart-Bible-Reader-Setup-<version>.exe` from the
release, computes the SHA-256 and writes the manifest directory.

Test on Windows:

```powershell
winget validate --manifest packaging\winget\manifests\k\KeepThyHeart\BibleDesktop\<version>
winget settings --enable LocalManifestFiles      # admin, once
winget install --manifest packaging\winget\manifests\k\KeepThyHeart\BibleDesktop\<version>
winget uninstall KeepThyHeart.BibleDesktop
```

Submit (you, never automated), either:

- `wingetcreate token --store`, then `wingetcreate submit <manifest dir>`
  (first release), or later `wingetcreate update KeepThyHeart.BibleDesktop
  --version <version> --urls "<installer URL>" --submit`; or
- fork `microsoft/winget-pkgs`, copy the version directory to
  `manifests/k/KeepThyHeart/BibleDesktop/`, open a PR titled
  "New package: KeepThyHeart.BibleDesktop version <version>" (later: "New
  version: ...").

winget accepts unsigned installers, but its pipeline scans them and users see
SmartScreen warnings until the installer is signed. If a release asset is ever
replaced, regenerate (the hash changes) and resubmit.

---

## Flathub (Flatpak)

**Files:** `packaging/flatpak/`

- `com.keepthyheart.bible-desktop.yml`: the manifest for Flathub. It repackages
  the release `.deb` (url + sha256), runs the app through `zypak-wrapper` on
  `org.electronjs.Electron2.BaseApp` 26.08, and has `x-checker-data` so
  Flathub's bot proposes updates for new releases.
- `com.keepthyheart.bible-desktop-local.yml`: the same, but takes
  `packaging/flatpak/local/keep-thy-heart-bible-reader.deb` (git-ignored) for
  testing a local build. Never submit it.
- `com.keepthyheart.bible-desktop.metainfo.xml` (AppStream: description, OARS
  rating, releases, screenshots) and `com.keepthyheart.bible-desktop.desktop`.

Permissions (finish-args): Wayland with X11 fallback, GPU, PulseAudio
(playback and the optional microphone), network, and the Secret Service
(Electron's safeStorage key). No filesystem access: import and export go
through the file chooser portal. In a Flatpak the in-app updater stands down
(`FLATPAK_ID`).

You must:

1. Verify the domain. The app id `com.keepthyheart.bible-desktop` is decided
   (the dash in the last component and the lowercase domain part are allowed by
   the Flathub rules). Flathub wants the id's domain verified on the Flathub
   developer page by a token at
   `https://keepthyheart.com/.well-known/org.flathub.VerifiedApps.txt`
   (Peter is verifying keepthyheart.com). It must not end in `.desktop`. If it
   ever changes, rename the four files and replace the id inside them.
2. Replace the placeholder screenshot in the metainfo with real, stable
   screenshot URLs (the current one returns 404) and captions.
3. Confirm the OARS rating (empty = no ads, purchases or user-to-user
   content).
4. Per release: update the deb `url` and `sha256` (`curl -sL <url> | sha256sum`)
   and add a `<release>` to the metainfo (the bot does the first part once
   the app is on Flathub).
5. Submit: fork `flathub/flathub`, branch from `new-pr`, add the manifest,
   metainfo and desktop file, open a PR against `new-pr`, and answer the
   review. See <https://docs.flathub.org/docs/for-app-authors/submission>.

Build, lint and run locally (no root; needs about 4 GB free):

```sh
export FLATPAK_USER_DIR=$HOME/.local/share/flatpak     # or any scratch dir
flatpak --user remote-add --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak --user install -y flathub org.flatpak.Builder
cp apps/desktop/dist/*_amd64.deb packaging/flatpak/local/keep-thy-heart-bible-reader.deb
cd packaging/flatpak
flatpak run org.flatpak.Builder --user --install-deps-from=flathub --force-clean --install \
  --repo=/tmp/fp-repo --state-dir=/tmp/fp-state /tmp/fp-build com.keepthyheart.bible-desktop-local.yml
flatpak run --user com.keepthyheart.bible-desktop
flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest com.keepthyheart.bible-desktop.yml
flatpak run --command=flatpak-builder-lint org.flatpak.Builder repo /tmp/fp-repo
appstreamcli validate --pedantic com.keepthyheart.bible-desktop.metainfo.xml
desktop-file-validate com.keepthyheart.bible-desktop.desktop
```

---

## Snap Store

**Automated.** The `snap` matrix entry runs on ubuntu-24.04, installs
snapcraft and LXD, and builds `pnpm --filter @bible/desktop run
package:code-only:snap`; the `.snap` is kept as the workflow artifact
`store-snap` (never on the release, never published by electron-builder).

Config: `snapcraft` in `electron-builder.branding.cjs`: base core24, the gnome
extension, **strict** confinement, grade stable. Strict works because the app
needs nothing outside what interfaces grant:

| Interface | Why | Auto-connected |
|---|---|---|
| gnome extension (desktop, x11, wayland, opengl, gsettings) | display, theming | yes |
| `browser-support` (allow-sandbox) | Chromium's own sandbox | yes |
| `network` | module catalog and downloads, opt-in web requests | yes |
| `home` | import/export and backups in the home folder | yes (non-hidden files) |
| `audio-playback` | audio Bible playback | yes |
| `audio-record` | optional recitation | no: `snap connect keep-thy-heart-bible-reader:audio-record` |
| `password-manager-service` | Electron safeStorage key in the Secret Service | no: see below |

User data lives in `~/snap/keep-thy-heart-bible-reader/current/.config/`. In a
snap the in-app updater stands down (`SNAP`); the store refreshes it.

You must:

1. `snapcraft login`, then `snapcraft register keep-thy-heart-bible-reader`.
2. Download `store-snap` and `snapcraft upload --release=edge <file>.snap`;
   promote to stable after testing.
3. Test on Ubuntu: `sudo snap install --dangerous <file>.snap`, launch, add a
   module, export a backup to the home folder. Check whether the app starts
   without `password-manager-service` connected (Electron may fall back to its
   basic key store); if it does not, ask for auto-connection of
   `password-manager-service` (and `audio-record`, if wanted) on the Snapcraft
   forum, store-requests category.
4. Optional: store credentials in CI later (`snapcraft export-login`) if
   uploads should be automated; not set up here.

Local build (needs snapcraft and LXD, i.e. root on an Ubuntu host):
`pnpm --filter @bible/desktop run package:code-only:snap`.

Keep Thy Heart Bible Reader
===========================
_Note: For a pre-release download for Windows, Linux, and Mac, please see the Tags section.  Note that this is still a beta release, and so expect rough edges.  Feel free to file any problems you have in the "Issues" tab above, and you can also e-mail me at keepthyheart@outlook.com with feedback and suggestions!_

> For the word of God is quick, and powerful, and sharper than any twoedged sword, piercing even to the dividing asunder of soul and spirit, and of the joints and marrow, and is a discerner of the thoughts and intents of the heart.  (Hebrews 4:12)

Welcome to the Keep Thy Heart Bible app!  This project is an open-source set of Bible study applications (web, desktop) written in Node.JS.  The desktop app is based on Electron, to run in Windows, Mac, and Linux.  Modules (Bible translations, commentaries, etc.) are stored in SQLite .db files for compatibility.

A fresh clone is set up with one command (see [Quick Start](#quick-start)), which downloads a starter set of modules from the official signed module catalog. Modules use a new SQLite format; most were converted from SWORD modules, and the conversion scripts are to be released as a separate repository.

Screenshots and User Documentation
----------------------------------
**Desktop:**

[![Keep Thy Heart Bible Reader, desktop app](https://docs.bible.keepthyheart.com/assets/images/intro-overview-edf60c30c8a953c7212696737dc4cf6a.png)](https://docs.bible.keepthyheart.com/assets/images/intro-overview-edf60c30c8a953c7212696737dc4cf6a.png)

**Web:**

[![Keep Thy Heart Bible Reader, web app](https://docs.bible.keepthyheart.com/assets/images/intro-overview-1256097954b9d261401499f919087719.png)](https://docs.bible.keepthyheart.com/assets/images/intro-overview-1256097954b9d261401499f919087719.png)

**User Documentation:**

  - Home (will contain links to installers, etc., in future): [https://docs.bible.keepthyheart.com/](https://docs.bible.keepthyheart.com/)
  - Desktop: [https://docs.bible.keepthyheart.com/desktop/](https://docs.bible.keepthyheart.com/desktop/)
  - Web: [https://docs.bible.keepthyheart.com/web/](https://docs.bible.keepthyheart.com/web/)

Prerequisites
-------------
  - **Node.js 20.19 or newer.** 24 is recommended (CI uses it; 26 also passes the web, desktop and package test suites), and `.nvmrc` pins it, so `nvm install` / `nvm use` (nvm, fnm) pick it up. With nvm-windows, run `nvm install 24` and `nvm use 24`. The init script checks the version and says so if it is too old. macOS ships no Node at all; see [macOS](#macos) below.
  - **pnpm** 10 or newer (the exact version is pinned by `packageManager` in the root `package.json`; run `corepack enable` once, and it is picked up automatically; Corepack ships with Node.js 24 and older, but not with 25 or newer, where you first run `npm install -g corepack`, or install pnpm directly with `npm install -g pnpm`) and **git**.
  - **Network access on the first run.** Setup downloads modules from the official module catalog and the Electron binary from GitHub, the first `pnpm run dev` / `pnpm run dev:web` downloads the self-hosted fonts, and the first `pnpm run build:web` downloads the search embedding model (about 130 MB) from huggingface.co into `data/models/`.
  - **Native build tools.** The native dependencies (`better-sqlite3`, `better-sqlite3-multiple-ciphers` and others) normally install prebuilt binaries, including the Electron build of `better-sqlite3-multiple-ciphers` that `pnpm run setup` fetches. When no prebuilt binary matches your platform, Node or Electron version, the install compiles it with node-gyp, which needs Python 3 plus a C++ toolchain: Visual Studio Build Tools with the "Desktop development with C++" workload on Windows, the Xcode Command Line Tools on macOS, or `build-essential` on Linux. `keytar` is optional (it is only used to migrate an encryption key from older desktop installs), so a failure to build it, for example for want of `libsecret-1-dev` on Linux, does not stop `pnpm install`. If `pnpm install` sits compiling SQLite for several minutes, see [Troubleshooting](#troubleshooting): a slow DNS lookup of github.com, or broken IPv6 to it, makes every prebuilt download time out. At the time of writing `better-sqlite3-multiple-ciphers` publishes no Electron 44 (ABI 149) binaries for any platform, so `pnpm run rebuild-sqlite` always compiles it (about a minute) and the C++ toolchain is in practice required.

### macOS

A new Mac has neither Node nor a compiler, so install both first:

```bash
xcode-select --install          # git, clang and make; skip if `xcode-select -p` prints a path
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
exec zsh                        # or open a new terminal, so nvm is on PATH
cd bible && nvm install         # reads .nvmrc (24)
```

Homebrew works too (`brew install node@24`, then put `$(brew --prefix node@24)/bin` on `PATH`; it is keg-only). After that the Quick Start below runs as written. `admin/scripts/verify-macos.sh` loads nvm itself when `node` is not on `PATH`.

The commands below work from PowerShell, cmd or a POSIX shell (bash, or zsh, the macOS default).

Quick Start
-----------
```bash
git clone https://github.com/KeepThyHeart/bible.git
cd bible
pnpm install

pnpm run setup        # web and desktop; asks which apps, modules and catalog
# or
pnpm run setup:web    # web only: skips the desktop init and the Electron download and rebuild

pnpm run dev:web      # web app: open http://localhost:5173/
pnpm run dev          # desktop app
```

On a terminal, `pnpm run setup` asks three questions (which apps, which modules, which catalog); Enter takes the default each time (both apps, the `starter` modules, the official catalog). Every answer can be given as an option instead, and `--yes` asks nothing, which is what scripts and CI want:

```bash
pnpm run setup --yes                                  # the defaults, no questions
pnpm run setup --apps=web --select=tests --yes        # web only, every module the tests need
pnpm run setup --select=choose                        # pick modules from the catalog's list
pnpm run setup --select=none                          # no download: register what is in data/modules/
pnpm run setup --catalog=dev --select=KJV,Barnes      # particular modules from the development catalog
pnpm run setup --help                                 # every option, including --skip=STEP
```

`pnpm run setup` runs five steps, each of which is also a script of its own:

| Step | What it does |
|---|---|
| `pnpm run build:core` | Compiles `packages/core` (`@bible/core`) to `dist/`, which both apps import. |
| `pnpm run init:modules` | Downloads the `starter` module set (about 80 MB) from the official catalog into `data/modules/`, verifying the catalog's signature against the pinned official key, builds the module registry `data/main.db`, and writes `data/site-config.json` if there is none. |
| `pnpm run init:desktop` | Builds the desktop registry `apps/desktop/data/main.db` and links `apps/desktop/data/modules` to `data/modules`, so both apps share one set of module files. |
| `pnpm run init:electron` | Downloads the Electron binary for your platform (120 to 150 MB) from GitHub and checks it against the checksums the `electron` package ships. Since Electron 44, `pnpm install` no longer does this; without this step the first `pnpm run dev` would. It does nothing when the binary is already there. |
| `pnpm run rebuild-sqlite` | Fetches (or, failing that, compiles) the Electron build of the desktop's SQLite driver, since Electron has its own Node ABI. |

`pnpm run setup:web` is the first two. Re-running either is safe and quick: modules whose SHA-256 already matches are not downloaded again, an existing `site-config.json` is left alone, and an existing link is kept. When a step fails, setup stops there, says which step it was, and prints the command that retries just that step.

The init script prints "Catalog signature verified against the trusted key." for the catalog index and for each catalog it lists. If it refuses a catalog instead, do not work around it; report it, since everything under the official URL must be signed by a key pinned in `apps/desktop/electron/services/trustedCatalogKeys.ts`. The closing note listing test-only modules as not installed is expected: the starter set leaves them out on purpose, and they matter only for running the test suites (`--select=tests`, below).

Running the Apps
----------------
**Web:** `pnpm run dev:web` starts the Express API server (port 3100) and the Vite dev server (port 5173), which proxies `/api` to Express. Open http://localhost:5173/. The generated `data/site-config.json` has the password gate off, because no password is set; to turn it on, set `auth.enabled` to `true` and `auth.password` in that file (or supply the password through `SITE_PASSWORD`). See [apps/web/README.md](apps/web/README.md) for configuration.

**Desktop:** `pnpm run dev` starts the Electron app in development mode with hot reload. Its data lives in `apps/desktop/data/`. See [apps/desktop/README.md](apps/desktop/README.md) for building and packaging.

Both apps import `@bible/core` from its build output, so after changing anything under `packages/core/src/`, run `pnpm run build:core` and restart.

Modules
-------
A module is one SQLite `.db` file with a type prefix: `bible_kjv.db`, `commentary_barnes.db`, `dictionary_easton.db`, `topical_nave.db`, `xref_tsk.db`. Modules are content, not code, so they are not in the repository; `data/` is gitignored.

`pnpm run init:modules` installs a preset from the official catalog (`https://modules.bible.keepthyheart.com/`, whose signed `index.json` lists its catalogs). `pnpm run init:modules:dev` does the same from the unsigned development catalog (`https://modules-dev.bible.keepthyheart.com/modules/`), which prints an "UNSIGNED" warning:

| Preset | Download | Modules |
|---|---|---|
| `starter` (the default) | about 80 MB | KJV, ASV, Barnes, Easton, StrongsGreek, StrongsHebrew, NaveTopics, TSKxref, Scofield, Wesley |
| `tests` | about 170 MB | `starter` plus Clarke, Concord, AmTract and MHC: every module a test suite names |
| `essentials` | about 240 MB | The recommended set the desktop app offers at first run: KJV, WEBBE, Combined Summary (SYNTHESIS), MHC, Barnes, Gill, Wesley, TSK, Strong's Greek and Hebrew, Easton, Webster 1828, Nave's and Torrey's topical |

Any pack in `packages/core/src/Data/Core/starter-packs.json` can be named the same way (`pnpm run init:modules --select=essentials`).

The sizes are downloads; unpacked, the modules take several times as much disk space.

A preset module the catalog does not offer is skipped with a warning, and the rest of the preset still installs. Each app opens on KJV when it is installed and otherwise on the first installed Bible, and the generated `ui.defaultModule` follows the same rule. The commentary a fresh profile opens is the first of Gill, MHC and Wesley that is installed (Wesley, in a starter install), all of which cover both Testaments.

`tag_graph.db`, the entity graph behind the Topics pane's "Related" section, is not distributed and no feature needs it yet. Without it that section stays empty, and the test suites that exercise it skip themselves.

Where things go:

| Path | Contents |
|---|---|
| `data/modules/` | The module `.db` files, shared by both apps and the test suites |
| `data/main.db` | The module registry the web server and test suites read |
| `data/site-config.json` | Web configuration: which modules are visible, auth, search, UI defaults |
| `apps/desktop/data/main.db` | The desktop app's registry |
| `apps/desktop/data/modules` | A link to `data/modules` (a directory junction on Windows, a relative symlink elsewhere) |

To get more:

```bash
pnpm run init:modules --select=tests         # everything the test suites need
pnpm run init:modules --select=KJV,Clarke    # particular modules, by abbreviation
pnpm run init --catalog                      # choose from a list (official catalog)
```

If you already have module files, copy them into `data/modules/` and run `pnpm run init` to register them (and `pnpm run init:desktop` for the desktop). `pnpm run init --help` lists every option, including `--no-link` to keep a separate desktop copy.

The web app only shows modules listed in the `modules` section of `data/site-config.json` (a fail-safe for copyright), and that file is only generated when it is absent. So a module added later needs adding there, or delete the file and run `pnpm run init` to regenerate it from what is installed.

Repository Layout
-----------------
| Path | Contents |
|---|---|
| `apps/desktop/` | Electron desktop app (React, Zustand, Tailwind) |
| `apps/web/` | Web app: Preact client and Express API server |
| `packages/core/` | `@bible/core`: data access, services and models shared by both apps |
| `packages/ui/` | `@bible/ui`: shared UI components written against the React 18 API (desktop runs React, web runs Preact via `preact/compat`), the KTH CSS framework, and the extension UI kit |
| `packages/extension-ui/`, `packages/extension-testing/`, `packages/create-extension/`, `packages/word-count-example/` | Extension SDK, test harness, scaffolder and an example extension |
| `scripts/` | Repository tooling: `init/` (module registry and catalog), plus the docs, branding and translation checks |
| `admin/` | Branding (`admin/brand/branding.json`), coding standards, third-party notices, and `admin/scripts/`: the per-platform verify scripts and the installer test |
| `data/` | Generated and gitignored: the shared module store and web configuration |

Developing
----------
A few things worth knowing before your first change:

  - **Your desktop profile is shared.** In development the desktop keeps modules and `main.db` in the checkout (`apps/desktop/data/`), but your user database, its encryption key, approved catalog keys and diagnostics live in Electron's `userData` directory (`~/.config/@bible/desktop` on Linux, `%APPDATA%\@bible\desktop` on Windows, `~/Library/Application Support/@bible/desktop` on macOS). Every checkout on the machine uses that one profile. To keep a checkout's profile separate, point `ELECTRON_USER_DATA` at an absolute path, for example `ELECTRON_USER_DATA="$PWD/apps/desktop/data/profile" pnpm run dev` in a POSIX shell (`apps/*/data/` is gitignored).
  - **Run one test file or one test.** `pnpm exec vitest run path/to/file.test.ts` from inside the workspace (`packages/core`, `apps/web`, `apps/desktop`), adding `-t "name"` to filter by test name. `pnpm --filter @bible/core run test:watch` (and the other workspaces) re-runs on save.
  - **Get a fully green `pnpm test`.** Run `pnpm install --frozen-lockfile`, then `pnpm run init:modules --select=tests --yes` (the web server suites and some core suites need those modules in `data/modules/`; CI does the same). If the desktop's SQLite driver was last built for Electron (`pnpm run rebuild-sqlite`, `pnpm run dev`, or any electron-builder run), run `pnpm rebuild better-sqlite3-multiple-ciphers` first so the desktop database suites load it under Node.
  - **Some desktop tests skip by default.** Tests that open a real database need `better-sqlite3-multiple-ciphers` built for Node, but a checkout set up for `pnpm run dev` holds the Electron build, so those suites skip themselves rather than fail. To run them: `pnpm rebuild better-sqlite3-multiple-ciphers`, run the tests, then `pnpm --filter @bible/desktop run rebuild-native:force` before the next `pnpm run dev`.
  - **Lint** with `pnpm --filter @bible/web run lint` or `pnpm --filter @bible/desktop run lint`; type-check everything with `pnpm run typecheck`.
  - **Leave `PORT` unset for `pnpm run dev:web`.** The Vite proxy always targets 3100, so a `PORT` inherited from your shell or a launcher moves Express away from it and every `/api` call fails.
  - **Rebuild `@bible/core` after changing it.** Both apps import its `dist/`, so run `pnpm run build:core` (or `pnpm --filter @bible/core run watch` in a second terminal) after editing `packages/core/src/`.

Common Commands
---------------
Run from the repository root.

| Command | Description |
|---|---|
| `pnpm run setup` / `pnpm run setup:web` | One-step setup, as above |
| `pnpm run dev:web` | Web app in development mode |
| `pnpm run dev` | Desktop app in development mode |
| `pnpm run build:core` | Build `@bible/core` (needed after changing it) |
| `pnpm run build:web` / `pnpm run build:desktop` | Production build of one app, core included |
| `pnpm run init` | Register the module files already in `data/modules/`; `--help` for options |
| `pnpm run init:modules` | Download the `starter` modules from the official catalog, then register them (`init:modules:dev` for the development catalog) |
| `pnpm run init:desktop` | Build the desktop registry and link its modules directory |
| `pnpm run init:electron` | Download the Electron binary (skips it when already there) |
| `pnpm run rebuild-sqlite` | Build the desktop's SQLite driver for Electron (it loads the driver in Electron first and rebuilds only when that fails) |
| `pnpm --filter @bible/core run test` | Unit tests for one workspace (also `@bible/web`, `@bible/desktop`) |
| `pnpm test` | Build core, then run every workspace's unit tests (slow) |
| `pnpm run typecheck` | Type-check every workspace |
| `pnpm run check:docs` | Check that every file path in the feature docs still exists |
| `pnpm run branding:check` | Report branding values that are still undecided |
| `pnpm run clean` | Remove build output in every workspace |
| `pnpm run verify` | Set up, test, build and start both apps, and report what failed (see [Verifying a Commit](#verifying-a-commit)) |
| `pnpm run test:installer <file>` | Install a desktop installer somewhere harmless and check the app it installs (see [Testing an Installer](#testing-an-installer)) |

Verifying a Commit
------------------
Each platform has a script that takes a checkout from nothing to both apps running, and reports the result against the commit, so a commit can be signed off on Windows, macOS and Linux the same way:

```bash
admin/scripts/verify-linux.sh                     # Linux
admin/scripts/verify-macos.sh                     # macOS
admin\scripts\verify-windows.cmd                  # Windows (runs verify-windows.ps1)
```

Each checks that git, Node.js and pnpm are there, then runs `admin/scripts/verify.js`, which does the work: `pnpm install --frozen-lockfile`, `pnpm run setup` with the `tests` modules, the init self-checks, `pnpm run typecheck`, `pnpm test` (with the desktop's SQLite driver built for Node, so the database suites run rather than skip), production builds of both apps, and then it starts each app: the built web server must serve the page, the module list and John 3, and the built desktop app must open a window showing a Bible chapter. A step that fails does not stop the steps that do not depend on it, so one run reports every independent failure.

The console shows one line per step. A failed step also prints the end of its log, which normally names the error, and the path of its full log. At the end comes a summary, which is also written to `summary.txt` and `summary.json` in the log directory, starting with `PASSED` or `FAILED` and the commit.

By default the scripts verify the checkout they are in, in place (so they replace `node_modules` and download modules into `data/`, as setting up would). Options, the same on every platform:

| Option | Effect |
|---|---|
| `--fresh` | Clone this checkout's HEAD commit into a new directory and verify that, so uncommitted and untracked files cannot hide a problem |
| `--fresh=URL --ref=BRANCH` | Clone a repository (the GitHub one, say) and verify a branch, tag or commit of it |
| `--apps=web` / `--apps=desktop` | Only one app |
| `--e2e` | Also run the Playwright end-to-end suites (slow) |
| `--reuse-modules=DIR` | Copy module files from DIR first, to save the download; setup still checks each against the catalog |
| `--work-dir=DIR` | Where the logs and a `--fresh` clone go (default: a new directory in the system temp directory) |
| `--verbose` | Show every step's output as it runs |

On Linux without a desktop session, the desktop app is started under `xvfb-run` (package `xvfb`).

Testing an Installer
--------------------
`admin/scripts/test-installer.js` checks an installer the release build produced (or a downloaded copy) on the platform it is for:

```bash
pnpm run test:installer "apps/desktop/dist/Keep Thy Heart Bible Reader-1.0.0-rc.1.AppImage"
node admin/scripts/test-installer.js path/to/installer.exe
```

It installs or unpacks the file into a scratch directory (`.exe`: the NSIS installer run silently with `/S /D=`; `.AppImage`: extracted; `.deb`: unpacked with `dpkg-deb`, no root needed; `.dmg`: mounted and the app copied out; `.zip`: the macOS app unzipped; an unpacked `win-unpacked`/`linux-unpacked`/`.app` directory works too), checks that the files the app needs at run time are there (`app.asar`, the SQLite native binding, `data/main.db`, the locales, the licence), starts the installed app with a throwaway profile, and checks that its window renders, and shows a Bible chapter when the installer bundles a Bible. On Windows it then uninstalls it again. It reports the file's SHA-256, whether it is signed, and the Electron version inside it, and saves a screenshot. Output and logs work as for the verify scripts.

It uses Playwright from the checkout it runs in, so run `pnpm install` there first. On Windows the installer really installs for the current user (and replaces an existing install of the same app) until the uninstall step removes it, so it asks first; `--yes` skips the question, and a test VM is the best place to run it. `--keep` keeps the installed copy; `--help` lists every option.

Privacy
-------
This section describes the **desktop app**, as read from its source. It says what the app sends, not that nothing else could ever be observed on your network (your operating system, for example, makes its own connections).

**Off by default.** A fresh install makes no web requests. One master switch, **Allow web requests** (Preferences > Privacy, also in the Privacy menu), is off until you turn it on and confirm. While it is off the app refuses every outbound request before a socket is opened, and refuses to open web links in your browser (`mailto:` links still work). There is no analytics or telemetry library in the desktop app's dependencies, and the app does not report usage.

**What can be sent once you turn the switch on**

| What | When | Sent to | What is sent |
|---|---|---|---|
| Module catalog (a signed list of modules, with signature checks) | When you open the Module Manager, refresh catalogs, or choose online during first-run setup | `modules.bible.keepthyheart.com`, or a repository you add yourself | A plain request for the catalog files; no account, no identifiers beyond what any web request reveals (your IP address) |
| Module, feature-pack, and audio/speech-model downloads | Only when you choose to install or download something | The host named in the signed catalog | A plain download request |
| Check for updates | Only when you ask (Help menu or Preferences > Updates), or once per launch if you tick "Check for updates at startup" (off by default); it only checks and never downloads by itself | `api.github.com` (GitHub Releases) | A request for the latest release, with a User-Agent of `App/<version> (<platform> <arch>)` |
| Download and install an update | Only when you click to download it | GitHub Releases, through electron-updater | A download request; nothing installs without a further confirmation |
| Ideas search (search by meaning) | Only after you agree in a first-use dialog, and only if "online" is chosen in Preferences > Search | `search.bible.keepthyheart.com` | The text of your query, plus the app name and version in the User-Agent. Not your notes, history, or an account. Choose "offline" or "off" and nothing is sent |
| Feedback and issue reports | Only when you write one and press Send. Crash reports are sent only if you also turned on "Send diagnostic reports when errors occur" (off by default) and click Send Report on that crash | `bible.keepthyheart.com/api/desktop-report` | What you typed, the app version, and a random report id. Crash reports and reports where you tick "Include diagnostic information" also carry the OS name and release, the CPU architecture, and error details; you can preview it first. If you turned on "Record extra troubleshooting details" (off by default), a report with that box ticked also carries when the computer slept, woke, locked or unlocked, and counts of scroll movements |
| Extensions | Only if you install an extension, and only to hosts that extension's manifest lists | Those hosts | Whatever that extension sends; read an extension's permissions before installing it |

Opening a link (for example from Help) hands it to your browser, which contacts that site as any link would; this too is blocked while the switch is off. The semantic-search model is never fetched from the internet: it comes with the optional Semantic Search pack, and the app is set not to fetch models remotely. Notes, bookmarks, highlights, and reading history stay on your computer.

If a build sets a different catalog, report, search, or update address, requests go there instead; the app shows the host before it contacts it for updates.

**How to verify**

- The source is public. Every outbound request in the desktop app goes through one file, [`apps/desktop/electron/services/NetworkGateway.ts`](apps/desktop/electron/services/NetworkGateway.ts), which checks the switch first (stored by [`NetworkConfig.ts`](apps/desktop/electron/services/NetworkConfig.ts)). A lint rule forbids network calls anywhere else in `apps/desktop/electron`. The update installer (electron-updater) brings its own HTTP stack, but checks the same switch before it starts.
- To go offline, leave **Allow web requests** off.
- Release builds carry Sigstore build provenance. Check a download with `gh attestation verify <file> -R KeepThyHeart/bible`.
- Releases include a `SHA256SUMS` file. Check with `sha256sum -c SHA256SUMS --ignore-missing`.

Troubleshooting
---------------
**The desktop app fails with `NODE_MODULE_VERSION` ... was compiled against a different Node.js version.** A native module is built for system Node rather than Electron, typically after `pnpm install` or after `pnpm rebuild better-sqlite3-multiple-ciphers` (which the Node-run desktop unit tests need). `pnpm run rebuild-sqlite` notices this and rebuilds (it loads the driver in Electron to check, rather than trusting electron-rebuild's marker file, which survives a `pnpm install`); to rebuild regardless, force it. The same fix applies on a Mac when the driver fails to load with `incompatible architecture (have 'arm64', need 'x86_64')` or the reverse, or is missing altogether: packaging for mac rebuilds it in place for each arch it builds, and puts the host's build back afterwards, but a packaging run that fails or is interrupted part-way leaves the other arch (or nothing) behind.

```bash
pnpm --filter @bible/desktop run rebuild-native:force
```

**`pnpm install` or `pnpm run setup` spends minutes compiling SQLite.** Each native module first downloads a prebuilt binary from GitHub, and compiles only when the download fails. Anything that stalls the download past its 15-second timeout makes it compile instead. That is harmless, just slower. The Electron binary has no such fallback: a stall past its 10-second connect timeout fails the download (see the next entry). Two causes are common, and on Linux `time getent ahosts github.com` tells them apart:

  - **The lookup itself takes seconds** (compare `getent ahostsv4 github.com`, which returns at once). Your DNS server is not answering IPv6 (`AAAA`) queries for github.com, so every lookup waits for them to time out. Forcing IPv4 in Node does not help, because it only reorders the answers after the wait. Point your system at a DNS server that answers `AAAA` queries. Until then the native modules compile, and Electron cannot download at all.
  - **The lookup is quick but the download still stalls.** IPv6 to GitHub is broken on your network. Forcing IPv4 (for example `NODE_OPTIONS=--dns-result-order=ipv4first pnpm run rebuild-sqlite`) usually makes it a download again.

**`pnpm run init:electron` or `pnpm run dev` fails with `Electron failed to install correctly`.** The Electron binary did not download. `TypeError: fetch failed` just above it usually means the slow DNS lookup in the previous entry. Fix the network, then run `pnpm run init:electron` again. As a stopgap, download `electron-v<version>-<platform>-<arch>.zip` for the version in `node_modules/electron/package.json` from [Electron's releases](https://github.com/electron/electron/releases), unzip it anywhere, and set `ELECTRON_OVERRIDE_DIST_PATH` to that folder when you run `pnpm run dev`.

**`init: better-sqlite3-web's native binding is missing or was built for a different Node.js`.** The web copy of SQLite was installed under another Node version. Rebuild it for the current one with `pnpm rebuild better-sqlite3-web` (the same as `pnpm --filter @bible/web run rebuild-sqlite`). The web server hits the same error for the same reason.

**`init: This repository needs Node.js 20.19 or newer`.** Install Node 24, then re-run `pnpm install` so native modules are built for it.

**Font download fails on the first `pnpm run dev`.** The desktop fetches its fonts on `predev` and `prebuild`. Google Fonts is required: if it cannot be reached the script stops with instructions, so retry once you are online. Ezra SIL (the Hebrew font, from software.sil.org) is optional: a failure only warns, the app runs without it, and the download is retried after 24 hours. To retry now, run `pnpm --filter @bible/desktop run fonts -- --force` (which re-downloads every font). The web app fetches its fonts on `pnpm run dev:web` the same way; `pnpm --filter @bible/web run fetch:fonts -- --force` refetches them.

**`No catalog URL: none was given, BIBLE_MODULE_CATALOG_URL is not set ...`.** A bare `--catalog` defaults to `moduleRepositoryUrl` in `admin/brand/branding.json` (the official module site, whose signed `index.json` lists its catalogs), so this appears only when a `branding.local.json` clears that URL or lists it in `_undecided`. Use `pnpm run init:modules`, pass `--catalog=URL`, or set `BIBLE_MODULE_CATALOG_URL`. If the catalog itself is unreachable, copy module files into `data/modules/` and run `pnpm run init`.

**The web server exits with "password gate is enabled but no password is set".** Your `data/site-config.json` enables auth without a password. Set `auth.password`, set `SITE_PASSWORD`, or set `auth.enabled` to `false`.

**The web app shows no modules, or a module is missing.** Check that it is registered (`pnpm run init`) and listed with `active: true` in the `modules` section of `data/site-config.json`. If a fresh session shows "Failed to load chapter", `ui.defaultModule` names a Bible that is not installed; `pnpm run init` warns about this.

**A port is already in use.** Express uses 3100 (`PORT` overrides it) and Vite uses 5173. The Vite proxy always targets 3100, so in development free that port rather than changing `PORT`. If 5173 is taken, Vite moves to the next free port and prints the URL. The Playwright e2e suite starts two servers of its own on 3100 and 3101; set `E2E_PORT=3300` to move that pair (3300 and 3301), for example to run two checkouts at once or when an old run left a server behind (see [apps/web/e2e/README.md](apps/web/e2e/README.md)).

Resources:
  - For coding standards, see ./admin/coding-standards.
  - For third-party attributions and licence obligations, see ./admin/THIRD-PARTY-NOTICES.md.
  - Written using Claude Code

# @bible/web — Keep Thy Heart Bible Reader (Web)

A Bible study web application built with Preact and Express.  It provides a browser-based application for reading the Bible, reading commentaries, performing searches (keyword and semantic), viewing topics, books, and dictionaries, as well as seeing interlinear and Strong's data (for translations which have this data).

## Prerequisites

  - Node.js 20.19 or newer (24 recommended; `.nvmrc` at the repo root pins it)
  - pnpm (run `corepack enable`; the version is pinned in the root `package.json`)
  - Module `.db` files (Bible translations, commentaries, dictionaries); `pnpm run setup:web` downloads a starter set

## Quick Start

From the repo root:

```bash
pnpm install
pnpm run setup:web    # build @bible/core, download the starter modules into data/modules,
                     # build data/main.db, and write data/site-config.json if it is missing
pnpm run dev:web      # the same as `pnpm --filter @bible/web run dev`
```

Open **http://localhost:5173/** in your browser (Vite dev server proxies API to Express on port 3100). The [repository README](../../README.md) covers prerequisites, the module presets and troubleshooting.

> **Important:** If neither `site-config.json` nor a legacy `settings.json` defines any modules, no modules will be visible. This is a deliberate fail-safe for copyright protection. See [Module Visibility](#configuring-visibility-site-configjson) below.

## SQLite Native Module

The web package uses `better-sqlite3` via an npm alias (`better-sqlite3-web`) to keep its native binary separate from the Electron-compiled copy in the desktop package. This prevents `NODE_MODULE_VERSION` conflicts between Electron's Node.js and your system Node.js.

  - **Web server**: uses `better-sqlite3-web` in `apps/web/node_modules/` (compiled for system Node.js)
  - **Desktop app**: uses `better-sqlite3-multiple-ciphers` (compiled for Electron via `@electron/rebuild`)

After `pnpm install`, the `postinstall` script automatically rebuilds the web copy for your system Node.js. Rebuild it again after switching Node versions, when the init script or the server reports a binding built for a different Node.js:

```bash
# Rebuild just the web copy (system Node.js)
pnpm --filter @bible/web run rebuild-sqlite

# Rebuild the desktop's native modules (Electron); use rebuild-native:force after a NODE_MODULE_VERSION error
pnpm --filter @bible/desktop run rebuild-native
```

## Data Directory Layout

```
data/                              # Repo root, gitignored: the data directory ($BIBLE_DATA_DIR)
  main.db                          # Module registry and Bible book data (built by `pnpm run init`)
  modules/                         # Module .db files, shared with the desktop app and the test suites
  site-config.json                 # Unified config: modules, auth, features, search, UI (written by `pnpm run init` if missing)
  settings.json                    # Legacy module whitelist -- read only if site-config.json has no "modules" section
  server-config.json               # Legacy server auth and feature flags -- read only if site-config.json doesn't exist
  search-pipeline.json             # Semantic search config (optional)
  tag_graph.db                     # Entity knowledge graph (optional; not distributed, nothing needs it yet)
  semantic_*.db / *.bin            # Semantic search data (optional)
  models/                          # Self-hosted embedding model for browser search (optional)

apps/web/data/                     # Gitignored: what this server instance writes for itself
  logs/                            # server.log
  plugin-data/                     # Server-side plugin state
```

Module `.db` files are named with a type prefix: `bible_kjv.db`, `commentary_barnes.db`, `dictionary_easton.db`, `book_institutes.db`, `topical_nave.db`, `xref_tsk.db`.

### Registering Modules

After placing module files in `data/modules/`, run the init script to register them (all from the repo root):

```bash
pnpm run init                                # Register the .db files in data/modules
pnpm run init --force                     # Recreate main.db from scratch
pnpm run init --prune                     # Remove registry rows whose file is gone
pnpm run init:modules                        # Download the starter set from the official catalog, then register
pnpm run init:modules --select=KJV,ASV    # Download these modules (or a preset: starter, tests) instead
pnpm run init --catalog=URL               # Choose from a catalog's list interactively (add --yes for CI)
```

`--modules-dir=PATH` and `--data-dir=PATH` point the script at a modules directory or data directory other than the default, which for both is the repo-root `data/`. `pnpm run init --help` lists every option.

### Configuring Visibility (site-config.json)

The `modules` section of `site-config.json` controls which modules are visible and how they are grouped in the UI. If `site-config.json` has no `modules` section (or the file doesn't exist), the server falls back to a legacy standalone `settings.json` in the same data directory; if neither defines any modules, none are visible (fail-safe for copyright protection).

**Option A** — Let `pnpm run init` write it for you: first-time setup (see [Registering Modules](#registering-modules) above) creates `data/site-config.json`, with a `modules` section built from whatever it found registered, if the file doesn't already exist. The generated file turns the password gate off when no password is set (a password in the example, or `SITE_PASSWORD`, keeps it on), and sets `ui.defaultModule` to KJV when it is installed, otherwise to the first installed Bible. Because it is only written when absent, modules added later must be added to its `modules` section by hand (or delete the file and re-run `pnpm run init`).

**Option B** — Copy the example and customize (from the repo root):
```bash
cp apps/web/config/site-config.example.json data/site-config.json
```

The `modules` section controls:
  - **Which modules are visible** (`active: true/false`)
  - **Section grouping** (e.g., "Popular", "All Translations")
  - **Display overrides** (custom names, descriptions)
  - **About text** for the app

The `verseHover` block configures the verse-hover drop-in served at `/vh` (from `packages/verse-hover/dist`, skipped when not built; `/vh/data/<TR>/...` serves generated static Bible JSON from `<data dir>/vh-data`, or `verseHover.dataDir`). `verseHover.public: true` (default `false`) lets other sites load it without the password gate. Generate the data with `pnpm run build:vh-data` (opt-in, not part of `build`; open-licence modules only).

See `config/site-config.schema.json` for the full schema. Deployments that predate the unified config can keep using a standalone `settings.json` -- see `config/settings.sample.json` and `config/settings.schema.json`.

## Architecture

  - **Server** (`server/`): Express API wrapping `@bible/core` repositories. Runs on port 3100.
  - **Client** (`src/`): Preact SPA with SCSS styling. Vite dev server on port 5173 proxies `/api/*` to Express.
  - **No framework state library** — plain TypeScript store classes with a subscribe/notify pattern.

## Scripts

| Command | Description |
|---|---|
| `pnpm run dev` | Start both Express API server and Vite dev server (with HMR) |
| `pnpm run dev:server` | Start only the Express API server (port 3100) |
| `pnpm run dev:client` | Start only the Vite dev server (port 5173) |
| `pnpm run build` | Build both server and client for production |
| `pnpm run build:server` | Compile server TypeScript to `dist/server/` |
| `pnpm run build:client` | Bundle client with Vite to `dist/client/` |
| `FEATURE_PWA=1 pnpm run start` | Serve with the PWA on (also `features.pwa` in `site-config.json`). Every build contains the service worker; the server decides whether to serve it. **Off by default** — see [PWA & Offline](docs/features/pwa-offline.md) |
| `pnpm run start` | Run the production server (serve built client + API) |
| `pnpm test` | Run Vitest unit tests |
| `pnpm run test:watch` | Run Vitest in watch mode |
| `pnpm run test:e2e` | Run Playwright E2E tests against the API |
| `pnpm run clean` | Remove `dist/` and Vite cache |
| `pnpm run rebuild-sqlite` | Rebuild `better-sqlite3-web` for system Node.js |

## Configuration

### Site Config (optional)

`site-config.json` lives in the data directory (`$BIBLE_DATA_DIR`, by default the repo-root `data/`, which is gitignored in its entirety). `pnpm run init` writes one when there is none; to start from the example instead, copy it there from the repo root:

```bash
cp apps/web/config/site-config.example.json data/site-config.json
```

The example ships with an empty `auth.password`. Set one before starting the
server, or set `auth.enabled` to `false` -- an enabled password gate with no
password configured is a startup error, not a warning. The keys that matter for
a public deployment:

```json
{
  "auth": { "enabled": true, "password": "your-password" },
  "features": { "tagGraph": true },
  "repoUrl": "https://github.com/...",
  "docsUrl": "https://docs.bible.keepthyheart.com/web/"
}
```

`features.timeline` and `features.quiz` (both off by default) show the Timeline and Quiz tabs. The Quiz tab needs an installed `quiz` module; the web app keeps quiz progress in memory only and saves nothing in the browser.

**Reading plans** (`features.readingPlans`) are **on by default**; `false` switches them off. The desktop app's "Listen on phone" links open them at `#/@plans`. To *listen* to a plan the site also needs `features.audio: true`, with recordings, a speech engine or both (see [Audio Bible](docs/features/audio.md)); without audio a plan is for reading, and the page has no Listen button.

#### Release profile: which modules exist at all (`BIBLE_RELEASE_PROFILE`)

Like the desktop's `release-profiles.json`, the web has an allowlist of feature-module ids, in `server/releaseProfiles.ts`. A module not on the active profile, including any module added later, is off: the server does not load it, and `/api/config` sends the list as `modules.enabledOnly`, so the browser switches off every client module not on it. A listed module still needs its own feature flag, and `featureModules` (below) can still switch it off; neither can switch on a module the profile leaves out.

| Profile | Modules |
|---|---|
| `base` | what the web shipped in 1.0.1: `host-panes`, `host-ui`, `downloads`, `notifications`, `similar`, `present`, `games`, `word-study`, `xref-graph`, `measures`, `keyword-marks`, `genealogy`, `timeline`, `quiz`, `audio`, `usage-stats`; and since then `reading-plans`. Not yet: `annotations`, `memory`, `accounts`. |
| `full` | every module |

`BIBLE_RELEASE_PROFILE` picks one. Unset, it is `base` when `NODE_ENV=production` (every real deployment, see `deploy/systemd/kth-web.service`) and `full` otherwise (development, the end-to-end suites). An unknown name falls back to `base`. A test site that should show unreleased modules (accounts, for example) sets `BIBLE_RELEASE_PROFILE=full`. To ship a module on the web, add its id to `base`.

#### Turning feature modules off per site (`featureModules`)

Each site reads its own `data/site-config.json` at server start, so a public site and a QA site (separate checkouts or deploys) can differ. `featureModules` maps a module id to a boolean and works in every `NODE_ENV`, production included:

| Id | Feature |
|---|---|
| `word-study`, `keyword-marks`, `present`, `games`, `xref-graph`, `measures`, `similar`, `notifications`, `downloads`, `memory` | no flag of their own: on unless `false` here |
| `reading-plans` | also behind `features.readingPlans` (on by default) |
| `timeline`, `quiz`, `genealogy`, `audio` | also behind `features.<id>` (off by default); `genealogy` also needs `features.tagGraph` |

- Only `false` does anything. It switches the module off completely: its API routes are not mounted and its panes, header buttons, settings tabs and menu items do not appear (the server lists it in `/api/config` `modules.disabled`, which the browser obeys, including for client-only modules).
- `true` (or leaving an id out) keeps the module's normal behaviour. It never bypasses a module's feature flag or requirements: `"genealogy": true` with `tagGraph` off stays off. Turn flagged modules on with `features`.
- Non-boolean values are ignored with a logged warning; unknown ids log a warning.
- In development, the `BIBLE_MODULES` environment variable still wins over this key.
- If the browser cannot get `/api/config` (offline, slow or failing server), only the core modules (`CORE_MODULE_IDS` in `src/modules/moduleHost.ts`) and those it last saw enabled on this site are shown. If `site-config.json` exists but is not valid JSON, the server turns every module in the table above off and logs an error.

Public site, core only:

```json
{
  "features": { "timeline": false, "quiz": false, "genealogy": false, "audio": false },
  "featureModules": {
    "word-study": false, "keyword-marks": false, "present": false, "games": false,
    "xref-graph": false, "measures": false
  }
}
```

QA site, everything on (no `featureModules` needed; flagged modules need their flags and data):

```json
{
  "features": { "tagGraph": true, "genealogy": true, "timeline": true, "quiz": true, "audio": true },
  "banners": [{ "id": "qa", "message": "QA site: data may be reset." }]
}
```

`downloads` controls the downloads module, not the `features.offlineDownloads` flag. `ui.disabledPanes` is accepted but does nothing; use `featureModules` instead.

#### Site banners (`banners`)

An optional array of strips shown at the top of the app, e.g. a beta notice:

```json
"banners": [{
  "id": "beta-2026",
  "message": { "en": "Beta: things may change.", "es": "Beta: puede haber cambios." },
  "color": "#b45309",
  "dismissible": true,
  "link": { "url": "https://example.com/feedback", "label": { "en": "Send feedback" } }
}]
```

- `message` (and the link `label`) is a string or a language-code map; the UI language picks the entry, falling back to `en` and then the first one. Text is plain: HTML is shown literally, never rendered.
- `color` is the background (hex, `rgb()`, `hsl()` or a color name); the text is automatically black or white for hex and `rgb()` colors, so set `textColor` with a named or `hsl()` color. `textColor` always overrides. `dismissible` (default false) adds a close button; the dismissal is remembered in that browser by `id` (change the id to show it again). `link.url` must be http(s) or start with `/`.
- Entries without an `id` or `message` are skipped with a warning. Changes need a server restart.

`docsUrl` is the documentation website the Help dialog links to. It reaches the
browser through `/api/config`, so **the server picks up a change on restart, not
a rebuild** — there is no build-time equivalent of the desktop app's
`BIBLE_DOCS_URL`. Leave it empty (or omit it) and the Help dialog renders no
link at all rather than a dead one.

### Server Config (legacy)

Deployments that predate `site-config.json` still read `server-config.json` from the same data directory, and it is used only when no `site-config.json` exists:

```json
{
  "sitePassword": "your-password",
  "noAuth": false,
  "showTagGraph": true,
  "docsUrl": "https://docs.bible.keepthyheart.com/web/"
}
```

### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3100` | Express server port |
| `BIBLE_DATA_DIR` | `data` (repo root) | Data directory (main.db, site-config.json, semantic indexes, etc.) |
| `BIBLE_MODULES_DIR` | `data` (repo root) | Parent of `modules/` directory containing module .db files |
| `BIBLE_RELEASE_PROFILE` | `base` in production, else `full` | Feature-module allowlist (`server/releaseProfiles.ts`); see "Release profile" above |
| `NO_AUTH` | — | Set to `1` to disable password gate |
| `SITE_PASSWORD` | — | Override password (alternative to server-config.json) |

### Build options

Build-time values are read by `vite.config.ts` from environment variables and baked into the client, so changing one needs a rebuild.

| Variable | Default | Effect |
| --- | --- | --- |
| `BIBLE_TIMELINE_MIN_SPAN_YEARS` | `200` | Timeline explorer: the minimum span, in years, framed when a search result is chosen or the timeline follows the reading passage (centred on the event). Longer events still get 1.5x their length, coarse-dated items (century or millennium precision) may be framed wider, the view never exceeds the dataset. Empty, zero or non-numeric values fall back to 200. The desktop app takes the same variable (see its README, Build Configuration). |

```bash
BIBLE_TIMELINE_MIN_SPAN_YEARS=100 pnpm run build:client
```

### Branding

The product name, tagline and theme colour are not written in `index.html`. They live in `admin/brand/branding.json` at the repo root, and `brandingPlugin()` in `vite.config.ts` substitutes them into the HTML shell and the PWA manifest at build time. The tracked `index.html` keeps `%BRAND_*%` placeholders and is never rewritten on disk, so building produces nothing to commit.

To rebrand a fork, do not edit `branding.json` -- add `admin/brand/branding.local.json` next to it containing only the keys you want to change:

```json
{
  "productName": "My Bible Reader",
  "productNameShort": "My Reader",
  "themeColor": "#a3121b"
}
```

Keys you leave out fall through to `branding.json`. The overlay is already gitignored by the root `*.local.*` rule, so a rebranded fork never modifies a tracked file and never conflicts when merging from upstream. A placeholder with no matching key fails the build rather than shipping the raw `%BRAND_...%` token.

The app icon and the reading fonts are third-party assets with attribution obligations; `admin/THIRD-PARTY-NOTICES.md` records them, and both generators write the credit into the files they emit so it ships with the build.

These values are locale-invariant. Translatable copy belongs in `src/locales/<lng>/`; the shell strings above are the exception, because they must render before any JavaScript runs and so can only carry one language. Translating them would need the Express server to inject them per request from `Accept-Language`, which is not implemented.

## API Endpoints

### Core

| Endpoint | Description |
|---|---|
| `GET /api/health` | Health check — returns `{ status: 'ok' }` |
| `GET /api/version` | App version — returns `{ version }` from package.json |
| `GET /api/books` | List all 66 Bible books |
| `GET /api/modules` | List installed modules (optional `?type=bible\|commentary`) |
| `GET /api/modules/:name/info` | Get download info for a module (size, availability) |
| `GET /api/modules/:name/download` | Download a module `.db` file |

### Bible

| Endpoint | Description |
|---|---|
| `GET /api/bible/:module/:book/:chapter` | Get chapter verses with formatted HTML |
| `GET /api/bible/:module/verse/:verseId` | Get a single verse by ID |
| `GET /api/bible/topics/:book` | Get topical index entries for a book |
| `GET /api/bible/votd` | Get verse of the day |

### Commentary

| Endpoint | Description |
|---|---|
| `GET /api/commentary/:module/:book/:chapter` | Get commentary entries for a chapter |
| `GET /api/commentary/availability/:book/:chapter` | Check which modules have commentary for a chapter |
| `GET /api/commentary/home/:book/:chapter` | Get combined commentary from all available modules |
| `GET /api/commentary/:module/chapter-verses/:book/:chapter` | Get per-verse commentary entries for a chapter |

### Search

| Endpoint | Description |
|---|---|
| `GET /api/search/keyword?q=...` | Full-text keyword search (optional `&modules=KJV,ESV&pageSize=50`) |
| `GET /api/search/semantic?q=...` | Semantic vector search (optional `&maxResults=20&hybrid=true&modules=KJV`) |
| `POST /api/search/semantic/warmup` | Warm up the semantic search pipeline |
| `GET /api/search/strongs?number=G25` | Search by Strong's number (optional `&includeRelated=true&modules=KJV&scope=43`) |

### Reference Tools

| Endpoint | Description |
|---|---|
| `GET /api/strongs/:number` | Look up a Strong's dictionary entry (e.g. `G2316`) |
| `GET /api/interlinear/:book/:chapter` | Get interlinear word data with Strong's numbers |
| `GET /api/xref/:module/:verseId/groups` | Get cross-reference groups for a verse |
| `GET /api/xref/:module/:verseId/count` | Get cross-reference count for a verse |

### Dictionary

| Endpoint | Description |
|---|---|
| `GET /api/dictionary/available` | List available dictionary modules |
| `GET /api/dictionary/:module/search?q=...` | Search dictionary entries |
| `GET /api/dictionary/:module/entry/:key` | Look up a dictionary entry by key |

### Topical Index

| Endpoint | Description |
|---|---|
| `GET /api/topical/verse/:verseId` | Get topics associated with a verse |
| `GET /api/topical/:module/topic/:topicId` | Get a topic by ID |
| `GET /api/topical/:module/topic/:topicId/children` | Get child topics |
| `GET /api/topical/:module/topic/:topicId/verses` | Get verses for a topic |
| `GET /api/topical/search?q=...` | Search topics across modules |

### Tag Graph (Entity Knowledge Graph)

| Endpoint | Description |
|---|---|
| `GET /api/taggraph/verse/:verseId` | Get entities (people, places, themes) associated with a verse |
| `GET /api/taggraph/entity/:category/:entityId` | Get full details for an entity |
| `GET /api/taggraph/entity/:category/:entityId/associations` | Get associations for an entity |
| `GET /api/taggraph/entity/:category/:entityId/verses` | Get verses for an entity |
| `GET /api/taggraph/entity/:category/:entityId/facets` | Get facets for an entity |
| `GET /api/taggraph/search?q=...` | Search entities (optional `&categories=people,places`) |
| `GET /api/taggraph/topic-link/:sourceModule/:topicId` | Reverse lookup: topical index topic to tag graph entity |

## Testing

### Prerequisites

**API/integration tests** require actual module databases to run against. With neither `BIBLE_DATA_DIR` nor `BIBLE_MODULES_DIR` set, the suites use the repo-root `data/` -- the same directory the server reads -- so `pnpm run setup:web` covers most of them, and `pnpm run init:modules --select=tests` (from the repo root) installs every module a suite names. Point `BIBLE_DATA_DIR` at another data directory (and `BIBLE_MODULES_DIR` too, if `modules/` lives elsewhere) to use that instead. Either way that directory must contain:

- `main.db` — Module registry and Bible book data (built by `pnpm run init`)
- `modules/bible_kjv.db` — KJV Bible module (required for Bible, search, interlinear tests)
- `modules/commentary_barnes.db` — Barnes commentary (required for commentary tests)
- `modules/commentary_clarke.db` — Clarke commentary (`api.test.ts` pins Clarke entries by name)
- `modules/dictionary_strongsgreek.db` — Strong's Greek dictionary (required for Strong's tests)
- `modules/dictionary_strongshebrew.db` — Strong's Hebrew dictionary

If these files are missing, the corresponding API tests will fail or skip themselves; `pnpm run init` lists what is missing and what that costs. Client-side unit tests (stores, utils, providers) use mocks and do not require database files.

### Running Tests

```bash
# Unit tests (stores, providers, API routes via supertest)
pnpm test

# E2E tests (starts server automatically via Playwright)
pnpm run test:e2e

# Both
pnpm test && pnpm run test:e2e
```

### Test Structure

- **`src/__tests__/`** — Client-side unit tests (stores, providers, utilities). Run in happy-dom environment.
- **`server/__tests__/`** — Server-side unit and integration tests (API routes, utilities, settings). Run in Node environment using supertest.
- **`e2e/tests/`** — Playwright E2E tests targeting the running server across multiple browser/device profiles.

## Project Structure

```
apps/web/
├── server/                  # Express API server
│   ├── index.ts             # Entry point, route mounting
│   ├── DatabaseManager.ts   # SQLite connection manager
│   ├── core.ts              # CJS→ESM bridge for @bible/core
│   ├── routes/              # API route handlers
│   │   ├── bibleRoutes.ts
│   │   ├── commentaryRoutes.ts
│   │   ├── crossRefRoutes.ts
│   │   ├── dictionaryRoutes.ts
│   │   ├── interlinearRoutes.ts
│   │   ├── moduleRoutes.ts
│   │   ├── searchRoutes.ts
│   │   ├── strongsRoutes.ts
│   │   ├── tagGraphRoutes.ts
│   │   └── topicalRoutes.ts
│   ├── providers/
│   │   └── SqliteProvider.ts # Uses 'better-sqlite3-web' alias (see SQLite section)
│   ├── types/
│   │   └── better-sqlite3-web.d.ts
│   ├── utils/
│   │   └── formatVerseText.ts
│   └── __tests__/
│       ├── api.test.ts      # API integration tests (supertest)
│       ├── consolidateResults.test.ts
│       ├── validation.test.ts
│       ├── errorResponse.test.ts
│       └── siteSettings.test.ts
├── src/                     # Preact client app
│   ├── main.tsx             # Entry point, store initialization
│   ├── App.tsx              # Root component, layout
│   ├── types.ts             # Client-side type definitions
│   ├── constants.ts         # Book names, chapter counts
│   ├── components/
│   │   ├── Header.tsx
│   │   ├── ReferenceInput.tsx
│   │   ├── SearchInput.tsx
│   │   ├── BiblePane/       # Bible text display
│   │   ├── CommentaryPane/  # Commentary sidebar
│   │   ├── Search/          # Search results panel
│   │   ├── Dialogs/         # Settings, copy, Strong's popups
│   │   └── common/          # Shared UI components
│   ├── stores/              # State management (subscribe/notify)
│   │   ├── Store.ts         # Base store class
│   │   ├── bibleStore.ts    # Tabs, navigation, history
│   │   ├── commentaryStore.ts
│   │   ├── searchStore.ts
│   │   ├── settingsStore.ts # Theme, fonts, persistence
│   │   └── moduleStore.ts   # Available modules/books
│   ├── hooks/
│   │   └── useStore.ts      # Preact hook for store subscriptions
│   ├── providers/           # Data access abstraction
│   │   ├── interfaces.ts
│   │   └── ServerDataProvider.ts
│   ├── styles/
│   │   └── main.scss        # All styles, CSS custom properties, 3 themes
│   └── __tests__/
│       ├── stores.test.ts
│       ├── ServerDataProvider.test.ts
│       └── utils.test.ts
├── e2e/                     # Playwright E2E tests
│   ├── playwright.config.ts
│   └── tests/
│       └── api-e2e.spec.ts
├── index.html               # Vite HTML entry
├── vite.config.ts           # Vite + Vitest config
├── tsconfig.json            # Client TypeScript config
├── tsconfig.server.json     # Server TypeScript config
└── package.json
```

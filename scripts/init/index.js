#!/usr/bin/env node
/* eslint-disable no-console */

/**
 * scripts/init/index.js -- turn a directory of module `.db` files into a working install.
 *
 * ## What this exists to solve
 *
 * Module databases are content, not code, so `data/` is gitignored in its
 * entirety and a fresh clone has none.  But dropping `.db` files into
 * `data/modules/` is not by itself enough: every consumer -- both apps, every
 * server suite, the Playwright run -- reaches modules through the registry in
 * `main.db`, which records what exists and where its file is.  Without that
 * registry the files on disk are invisible, and the symptom is never "you have
 * no registry".  It is an empty module picker, ten core suites skipping
 * themselves, or five Playwright projects failing on selector timeouts.  This
 * script builds the registry, and says plainly when it cannot.
 *
 * ## What it produces
 *
 *   <data-dir>/main.db      the registry: schema, the canonical verse space,
 *                           and one `module_metadata` row per module found
 *   <data-dir>/site-config.json   (web target only, and only when absent)
 *   <data-dir>/keyword-index/     (web target) one sidecar keyword index per
 *                           module, which search reads -- v0.2 modules ship
 *                           no FTS5 table.  Needs `pnpm run build:core` first.
 *   apps/desktop/data/modules -> data/modules   (desktop target; see --no-link)
 *
 * Everything is derived from files already in the repository -- the schema
 * under `packages/core/sql/schemas/`, the canonical versification under
 * `apps/desktop/scripts/data/` -- so no seed `main.db` is needed and the whole
 * thing runs offline.  `--catalog` additionally fetches a module catalog and
 * downloads modules; see `catalog.js` beside this file.
 *
 * ## Why better-sqlite3-web
 *
 * The desktop app's `better-sqlite3` is compiled against Electron's ABI and
 * cannot be loaded by system Node.  `better-sqlite3-web` is the same library
 * under an npm alias, built for the Node that runs this script -- which is why
 * `apps/web` depends on it under that name.  For the same reason this script
 * cannot import `InstallationService` or `ModuleCatalogService`, which live in
 * `apps/desktop/electron` and bind the Electron build.
 *
 * ## Usage
 *
 *   node scripts/init/index.js [options]
 *
 *   --target=web|desktop   Which install to initialise (default: web).
 *   --data-dir=PATH        Where main.db (and, for web, site-config.json) is
 *                          written.  Overrides --target.
 *   --modules-dir=PATH     Parent of `modules/`.  Overrides --target.
 *   --force                Delete and rebuild main.db rather than updating it.
 *   --prune                Remove registry rows whose file is missing.
 *   --no-config            Skip writing site-config.json (web target).
 *   --no-link              Desktop target: leave apps/desktop/data/modules as a
 *                          directory of its own instead of linking it to the
 *                          shared data/modules.
 *   --no-modules           Write main.db with the schema and the canonical verse
 *                          space but no module rows, and do not look for module
 *                          files.  This is the template a packaged app ships;
 *                          run it against a fresh --data-dir (or a clean
 *                          checkout) so no earlier rows carry over.
 *   --catalog[=URL]        Fetch a catalog and choose modules to download.  With
 *                          no URL: $BIBLE_MODULE_CATALOG_URL, else branding's
 *                          moduleRepositoryUrl (unless that is still undecided).
 *                          An index.json beside that catalog, when there is one,
 *                          brings in every catalog it lists.
 *   --select=KJV,ASV      With --catalog, take these instead of prompting.  A
 *                          preset name (below) stands for its whole list.
 *   --yes                  Never prompt; accept defaults.  For CI.
 *   --quiet                Only warnings and errors.
 *   --help
 *
 *   pnpm run init:modules   The official catalog with --select=starter
 *                          (init:modules:dev for the development catalog).
 *   pnpm run setup          Core build, starter modules, web and desktop init,
 *                          the Electron download and native rebuild, in one go
 *                          (scripts/init/setup.js; `pnpm run setup --help`).
 *
 * Needs Node.js 20.19 or newer.
 *
 * Exit codes: 0 success, 1 nothing usable was produced, 2 usage error.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const SCHEMA_FILE = path.join(REPO_ROOT, 'packages/core/sql/schemas/initial/MainDatabase.sql');
const VERSIFICATION_FILE = path.join(REPO_ROOT, 'apps/desktop/scripts/data/kjv-versification.json');
const SITE_CONFIG_EXAMPLE = path.join(REPO_ROOT, 'apps/web/config/site-config.example.json');

/** Oldest Node.js the repository's toolchain runs on, as [major, minor]. */
const MIN_NODE_VERSION = [20, 19];

/** What a fresh session opens on when it is installed; otherwise the first Bible found. */
const PREFERRED_DEFAULT_BIBLE = 'KJV';

// ============================================================================
// Prerequisites
// ============================================================================

/**
 * Why this Node.js cannot run the repository, or null when it can.
 *
 * Checked before anything else so the answer is a sentence rather than a syntax
 * error or a native-module stack trace from somewhere deep in the toolchain.
 */
function nodeVersionProblem(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  const [minMajor, minMinor] = MIN_NODE_VERSION;
  if (major > minMajor || (major === minMajor && minor >= minMinor)) return null;
  return [
    `This repository needs Node.js ${minMajor}.${minMinor} or newer; this is ${version}.`,
    'Install a current release (24 is recommended; `nvm install` reads .nvmrc), then',
    're-run `pnpm install` so native modules are built for it.',
  ];
}

let sqliteDriver = null;

/**
 * `better-sqlite3-web`, required on first use rather than at load time.
 *
 * That keeps `--help`, the Node.js check and `checks.js` working on a machine
 * where the native module is missing or broken -- which is exactly the machine
 * that most needs them.
 */
function sqlite() {
  if (!sqliteDriver) {
    // Resolved from `apps/web`, which depends on it: pnpm installs it in that
    // workspace's own node_modules, not the root's.
    const driverPath = require.resolve('better-sqlite3-web', { paths: [path.join(REPO_ROOT, 'apps/web')] });
    sqliteDriver = require(driverPath);
  }
  return sqliteDriver;
}

/**
 * Why the SQLite driver cannot be used, or null when it can.
 *
 * `better-sqlite3` loads its native binding lazily, on the first `new
 * Database()`, so requiring the package proves nothing: an in-memory database
 * is opened to make the binding load here, where the failure can be explained.
 * The two failures worth explaining are the two a newcomer actually hits --
 * `pnpm install` not having been run, and a binding compiled for a different
 * Node.js (installed under one version, run under another).  Anything else is
 * rethrown untouched.
 */
function sqliteDriverProblem() {
  try {
    const Database = sqlite();
    new Database(':memory:').close();
    return null;
  } catch (cause) {
    if (cause.code === 'MODULE_NOT_FOUND' && cause.message.includes('better-sqlite3-web')) {
      return [
        'The better-sqlite3-web package is not installed.',
        'Run `pnpm install` at the repository root first.',
      ];
    }
    if (cause.code === 'ERR_DLOPEN_FAILED' || /NODE_MODULE_VERSION|Could not locate the bindings file/.test(cause.message)) {
      return [
        `better-sqlite3-web's native binding is missing or was built for a different Node.js (this is ${process.version}).`,
        'Rebuild it for this one:  pnpm rebuild better-sqlite3-web',
        `  (${cause.message.split('\n')[0]})`,
      ];
    }
    throw cause;
  }
}

/**
 * Where each target keeps its registry and its module files.
 *
 * The two are separable on purpose.  The web server resolves each module's
 * `database_path` against `BIBLE_MODULES_DIR` while reading its registry from
 * `BIBLE_DATA_DIR`, so the shared store at the repo root can serve several
 * installs.  The desktop is the exception: in development `getUserDataPath()`
 * resolves to `apps/desktop/data`, and it looks for `modules/` directly beneath
 * that -- it has no equivalent of `BIBLE_MODULES_DIR`.  So a desktop install
 * either keeps its own copy of the module files or has that directory pointed
 * at the shared one; `--modules-dir` reports the mismatch rather than guessing.
 */
const TARGETS = {
  web: {
    // One registry, in the shared store.  The web server, the core test
    // helpers and the server test helpers all resolve `main.db` here, and the
    // module files sit beside it -- which is what several suites require, since
    // they build a DatabaseManager with the data directory as the modules root
    // as well.  `apps/web/data` is not a second registry: it holds only what a
    // running instance writes for itself (logs, plugins), so two installs
    // sharing this store cannot overwrite each other's.
    dataDirs: [path.join(REPO_ROOT, 'data')],
    modulesDir: path.join(REPO_ROOT, 'data'),
    writesSiteConfig: true,
    // `<data-dir>/keyword-index`: v0.2 modules ship no FTS5 table, and the web
    // server and both test suites search the sidecar indexes built here.
    buildsKeywordIndexes: true,
  },
  desktop: {
    dataDirs: [path.join(REPO_ROOT, 'apps/desktop/data')],
    modulesDir: path.join(REPO_ROOT, 'apps/desktop/data'),
    writesSiteConfig: false,
    // The desktop keeps its indexes under its own user-data directory and
    // builds them itself (KeywordIndexService), so init leaves them alone.
    buildsKeywordIndexes: false,
  },
};

/** The shared module store, which the desktop's `modules/` is linked to. */
const SHARED_MODULES_DIR = path.join(TARGETS.web.modulesDir, 'modules');

/**
 * What the test suites and the apps actually need, keyed by module abbreviation.
 *
 * This is the difference between "you have 3 modules" and "the Playwright suite
 * will refuse to start because ASV and AmTract are missing".  A newcomer cannot
 * be expected to know that `api.test.ts` pins Clarke by name, so the script says
 * it.  Kept in step with the table in the repository README.
 *
 * `starter` marks the modules of the `starter` preset (see PRESETS).
 */
const EXPECTED_MODULES = [
  { abbr: 'KJV', file: 'bible_kjv.db', need: 'required', starter: true, why: 'core BibleRepository and search; the web bible, search, interlinear and Strong\'s routes' },
  { abbr: 'Barnes', file: 'commentary_barnes.db', need: 'required', starter: true, why: 'core CommentaryRepository and study overview; the web commentary routes' },
  { abbr: 'Clarke', file: 'commentary_clarke.db', need: 'required', why: 'the web api.test.ts, which pins Clarke\'s Exodus 31 and Psalm 47 entries by name' },
  { abbr: 'Easton', file: 'dictionary_easton.db', need: 'required', starter: true, why: 'core DictionaryRepository; the web dictionary routes' },
  { abbr: 'StrongsGreek', file: 'dictionary_strongsgreek.db', need: 'required', starter: true, why: 'the web Strong\'s routes' },
  { abbr: 'StrongsHebrew', file: 'dictionary_strongshebrew.db', need: 'required', starter: true, why: 'the web Strong\'s routes' },
  { abbr: 'NaveTopics', file: 'topical_nave.db', need: 'required', starter: true, why: 'core TopicalIndexRepository and topic aggregation; the web topical routes' },
  { abbr: 'TSKxref', file: 'xref_tsk.db', need: 'required', starter: true, why: 'core CrossReferenceRepository and cross-reference aggregation; the web routes' },
  { abbr: 'Concord', file: 'book_concord.db', need: 'required', why: 'core BookRepository' },
  { abbr: 'ASV', file: 'bible_asv.db', need: 'e2e', starter: true, why: 'the Playwright fixture names KJV, ASV, Barnes and AmTract' },
  { abbr: 'AmTract', file: 'dictionary_amtract.db', need: 'e2e', why: 'the Playwright fixture names KJV, ASV, Barnes and AmTract' },
  { abbr: 'Scofield', file: 'commentary_scofield.db', need: 'desktop-e2e', starter: true, why: "reference-links.spec.ts opens Scofield on John 3:16; without it the module picker never closes and all nine of its tests fail" },
  { abbr: 'MHC', file: 'commentary_mhc.db', need: 'desktop-e2e', why: "ai-disclaimer.spec.ts asserts that a human-authored commentary carries no AI notice, and names Matthew Henry" },
  { abbr: 'Wesley', file: 'commentary_wesley.db', need: 'optional', starter: true, why: "a whole-Bible commentary, so the default commentary has text in Genesis as well as John (Barnes covers only the New Testament)" },
  { abbr: 'TorreyTopics', file: 'topical_torrey.db', need: 'optional', why: 'a second topical source, so the topical routes meet more than one' },
  { abbr: 'SYNTHESIS', file: 'commentary_synthesis.db', need: 'optional', why: 'the AI-generated digest; ai-disclaimer.spec.ts exercises its provenance notice and skips those tests without it' },
];

/**
 * Named module sets, usable in `--select` and at the catalog prompt.
 *
 * The catalog marks nothing `recommended` yet, so `--yes` on its own installs
 * nothing, and choosing forty modules by number is not a first-run experience.
 * These give the two answers people actually want, by name:
 *
 *   starter  what a working dev install needs (roughly 80 MB): a Bible and a
 *            second translation, commentaries, a dictionary, Strong's in both
 *            languages, topics and cross-references -- enough for both apps to
 *            open onto real content.  ASV is in it partly so that a catalog
 *            without KJV still yields a Bible to open on, and Wesley so that the
 *            default commentary covers both Testaments.
 *   tests    `starter` plus every module a test suite names (roughly 170 MB).
 *
 * Derived from EXPECTED_MODULES rather than listed, so the two cannot drift.
 * A preset module the catalog does not offer is warned about and skipped (see
 * catalog.js), since not every catalog carries every module.
 */
/**
 * The recommended sets the desktop app offers at first run, by pack_id
 * (`essentials`, ...), so `--select=essentials` installs the same list the app
 * suggests.  They come from the one file that defines them for both.
 */
const STARTER_PACKS_FILE = path.join(REPO_ROOT, 'packages/core/src/Data/Core/starter-packs.json');

function readStarterPackPresets(file = STARTER_PACKS_FILE) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  const presets = {};
  for (const pack of parsed.packs ?? []) {
    if (pack && typeof pack.pack_id === 'string' && Array.isArray(pack.module_ids)) {
      presets[pack.pack_id] = pack.module_ids.filter((id) => typeof id === 'string');
    }
  }
  return presets;
}

const PRESETS = {
  ...readStarterPackPresets(),
  // Named sets for a dev install win over a pack that reuses their name.
  starter: EXPECTED_MODULES.filter((m) => m.starter).map((m) => m.abbr),
  tests: EXPECTED_MODULES.filter((m) => m.starter || m.need !== 'optional').map((m) => m.abbr),
};

/**
 * The module's own `module_info.metadata` JSON text (it holds
 * `display_versification`), or null. Copied to `module_metadata.metadata`, which
 * is what the apps' module lists read.
 */
function moduleInfoMetadata(info) {
  const raw = info && info.metadata;
  if (typeof raw !== 'string' || raw === '') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? raw : null;
  } catch {
    return null;
  }
}

/** `module_metadata.module_type` values, mirroring core's MODULE_TYPES. */
const MODULE_TYPES = new Set([
  'bible', 'commentary', 'dictionary', 'book', 'devotional',
  'lexicon', 'topical_index', 'cross_reference', 'tag_graph', 'timeline', 'quiz', 'explore',
]);

/** Which `site-config.json` section a module type is listed under, if any. */
const SITE_CONFIG_SECTION = {
  bible: 'bibles',
  commentary: 'commentaries',
  dictionary: 'dictionaries',
  lexicon: 'dictionaries',
};

// ============================================================================
// Schema loading
// ============================================================================

/**
 * A whole-line `-- @include <path>` directive.
 *
 * Ported from `packages/core/src/Data/Schema/loadSchemaSql.ts` rather than
 * imported: that module ships from core's `dist/`, and requiring a build step
 * before a machine can be initialised is exactly the friction this script is
 * meant to remove.  The two must stay in step -- if the directive syntax ever
 * changes, it changes in both places.
 */
const INCLUDE_DIRECTIVE = /^[ \t]*--[ \t]*@include[ \t]+(\S+)[ \t]*$/gmu;
const MAX_INCLUDE_DEPTH = 8;

function loadSchemaSql(schemaPath, depth = 0, stack = []) {
  const absolute = path.resolve(schemaPath);
  if (depth > MAX_INCLUDE_DEPTH) {
    throw new Error(`include depth exceeded at ${absolute} (chain: ${[...stack, absolute].join(' -> ')})`);
  }
  const source = fs.readFileSync(absolute, 'utf8');
  const directory = path.dirname(absolute);
  INCLUDE_DIRECTIVE.lastIndex = 0;
  return source.replace(INCLUDE_DIRECTIVE, (_m, target) =>
    loadSchemaSql(path.resolve(directory, target), depth + 1, [...stack, absolute]).replace(/\n+$/u, '')
  );
}

// ============================================================================
// The canonical verse space
// ============================================================================

/**
 * Fill `bible_book`, `chapter_info` and `bible_verse_ref` from the checked-in
 * versification.
 *
 * These three tables are the canonical reference space: 66 books, 1,189
 * chapters and 31,102 verses under standard English (KJV) numbering.  Nothing
 * at runtime ever writes them, and no module supplies them -- the desktop app
 * copies them from a bundled `main.db` it does not have in this checkout.
 * Generating them from `kjv-versification.json` is what lets a clone build a
 * registry with no seed database at all.
 *
 * `absolute_id` is the gapless 1-based ordinal (Genesis 1:1 = 1, Revelation
 * 22:21 = 31102).  `verse_id` is NOT gapless, so "next verse" and "verses
 * between X and Y" are arithmetic on the absolute id, which is why
 * `chapter_info` stores each chapter's first and last.
 */
function buildReferenceSpace(db, log) {
  const existing = db.prepare('SELECT COUNT(*) AS n FROM bible_verse_ref').get().n;
  if (existing > 0) {
    log.debug(`Reference space already present (${existing} verses); leaving it alone.`);
    return;
  }

  const versification = JSON.parse(fs.readFileSync(VERSIFICATION_FILE, 'utf8'));

  const insertBook = db.prepare(
    `INSERT INTO bible_book (book_number, book_name, book_abbreviation, testament, book_group, chapter_count, verse_count)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insertChapter = db.prepare(
    `INSERT INTO chapter_info (book_id, chapter, verse_count, first_absolute_id, last_absolute_id)
     VALUES (?, ?, ?, ?, ?)`
  );
  const insertVerse = db.prepare(
    `INSERT INTO bible_verse_ref (verse_id, absolute_id, book_id, chapter, verse, is_book_start, is_division_start)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  // Psalms chapters each count as a division start: every psalm is a standalone
  // work, and readers page and title by division.
  const PSALMS = 19;

  const build = db.transaction(() => {
    let absolute = 0;
    for (const book of versification.books) {
      const verseCount = book.verse_counts.reduce((sum, n) => sum + n, 0);
      const info = insertBook.run(
        book.book_number, book.name, book.abbreviation,
        book.testament, book.book_group, book.verse_counts.length, verseCount
      );
      const bookId = info.lastInsertRowid;

      book.verse_counts.forEach((versesInChapter, index) => {
        const chapter = index + 1;
        const first = absolute + 1;
        for (let verse = 1; verse <= versesInChapter; verse++) {
          absolute += 1;
          const verseId = book.book_number * 1000000 + chapter * 1000 + verse;
          const isBookStart = chapter === 1 && verse === 1 ? 1 : 0;
          const isDivisionStart =
            isBookStart || (book.book_number === PSALMS && verse === 1) ? 1 : 0;
          insertVerse.run(verseId, absolute, bookId, chapter, verse, isBookStart, isDivisionStart);
        }
        insertChapter.run(bookId, chapter, versesInChapter, first, absolute);
      });
    }
    return absolute;
  });

  const total = build();
  const expected = versification.totals.verses;
  if (total !== expected) {
    throw new Error(`Reference space built ${total} verses but the versification declares ${expected}`);
  }
  log.info(`Built the canonical verse space: ${versification.totals.books} books, ` +
    `${versification.totals.chapters} chapters, ${total} verses.`);
}

// ============================================================================
// Module discovery
// ============================================================================

/**
 * Read a module's self-description.
 *
 * Every module carries a singleton `module_info` row declaring its identity --
 * uuid, type, abbreviation, name, language, content version.  That is the
 * module format's contract, so registering a module is transcription rather
 * than guesswork: nothing here infers a type from a filename.
 *
 * Opened read-only.  This script never writes to a module file.
 */
function readModuleInfo(filePath) {
  const Database = sqlite();
  let db;
  try {
    db = new Database(filePath, { readonly: true, fileMustExist: true });
  } catch (cause) {
    return { ok: false, error: `cannot open: ${cause.message}` };
  }

  try {
    const hasTable = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'module_info'")
      .get();
    if (!hasTable) {
      return { ok: false, error: 'no module_info table -- not a module database, or an old format' };
    }

    const info = db.prepare('SELECT * FROM module_info WHERE info_id = 1').get();
    if (!info) return { ok: false, error: 'module_info has no info_id = 1 row' };

    const missing = ['module_uuid', 'module_type', 'abbreviation', 'full_name']
      .filter((field) => !info[field]);
    if (missing.length > 0) {
      return { ok: false, error: `module_info is missing ${missing.join(', ')}` };
    }
    if (!MODULE_TYPES.has(info.module_type)) {
      return { ok: false, error: `unrecognised module_type "${info.module_type}"` };
    }

    return { ok: true, info };
  } catch (cause) {
    return { ok: false, error: `unreadable: ${cause.message}` };
  } finally {
    if (db) db.close();
  }
}

/** Every `.db` directly under `<modulesDir>/modules`, with its module_info. */
function scanModules(modulesRoot, log) {
  const dir = path.join(modulesRoot, 'modules');
  if (!fs.existsSync(dir)) {
    return { dir, missing: true, found: [], rejected: [] };
  }

  const files = fs.readdirSync(dir)
    .filter((name) => name.endsWith('.db'))
    .sort();

  const found = [];
  const rejected = [];
  for (const name of files) {
    const filePath = path.join(dir, name);
    const result = readModuleInfo(filePath);
    if (result.ok) {
      found.push({ file: name, path: filePath, info: result.info, size: fs.statSync(filePath).size });
      log.debug(`  ${name}: ${result.info.abbreviation} (${result.info.module_type})`);
    } else {
      rejected.push({ file: name, error: result.error });
    }
  }
  return { dir, missing: false, found, rejected };
}

// ============================================================================
// The registry
// ============================================================================

/**
 * Write one module's registry row.
 *
 * One file is one module, so the row is found first by `database_path`, the
 * file it points at, whatever uuid it carries.  Matching on the uuid first used
 * to register a module file a second time whenever it was regenerated with a
 * fresh uuid: the uuid matched nothing, so a new row went in beside the old one
 * for the same file, and every picker listed the module twice.  The row takes
 * the file's current uuid.
 *
 * Failing a path match, the uuid finds a module whose file was renamed: an
 * abbreviation is a display string two publishers can collide on, whereas the
 * uuid is fixed for the life of the module.
 */
function upsertModule(db, module, log) {
  const { info, file, size } = module;
  const databasePath = path.posix.join('modules', file);
  const now = new Date().toISOString();

  // Rows written by older app builds on Windows can hold `modules\x.db`.
  const existing =
    db.prepare(
      `SELECT module_id, abbreviation, module_uuid FROM module_metadata
        WHERE REPLACE(database_path, '\\', '/') = ? ORDER BY module_id DESC`
    ).get(databasePath)
    ?? db.prepare('SELECT module_id, abbreviation, module_uuid FROM module_metadata WHERE module_uuid = ?')
      .get(info.module_uuid);

  if (existing) {
    // module_uuid is UNIQUE: if a different row already holds this uuid (a
    // duplicate left by an older run), keep this row's uuid and leave the merge
    // to the app's start-up registry repair, which also moves user references.
    const uuidHolder = db.prepare('SELECT module_id FROM module_metadata WHERE module_uuid = ?').get(info.module_uuid);
    const uuid = uuidHolder && uuidHolder.module_id !== existing.module_id ? existing.module_uuid : info.module_uuid;
    db.prepare(
      `UPDATE module_metadata
          SET module_type = ?, module_name = ?, abbreviation = ?, version = ?,
              language_code = ?, database_path = ?, size_bytes = ?, last_updated = ?,
              module_uuid = ?, metadata = COALESCE(?, metadata)
        WHERE module_id = ?`
    ).run(
      info.module_type, info.full_name, info.abbreviation, info.content_version ?? null,
      info.language_code ?? 'en', databasePath, size, now, uuid, moduleInfoMetadata(info), existing.module_id
    );
    if (existing.abbreviation !== info.abbreviation) {
      log.info(`  ${existing.abbreviation} -> ${info.abbreviation} (renamed)`);
    }
    if (!existing.module_uuid) return 'backfilled';
    return 'updated';
  }

  db.prepare(
    `INSERT INTO module_metadata
       (module_type, module_name, abbreviation, version, language_code,
        installed_date, last_updated, database_path, size_bytes, is_indexed,
        features, module_uuid, metadata)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', ?, ?)`
  ).run(
    info.module_type, info.full_name, info.abbreviation, info.content_version ?? null,
    info.language_code ?? 'en', now, now, databasePath, size, info.module_uuid, moduleInfoMetadata(info)
  );
  return 'inserted';
}

/**
 * Registry rows whose file is not on disk.
 *
 * This is the failure that looks least like itself.  A row pointing at an
 * absent file leaves the module listed in every picker and every API response
 * until something tries to read it, at which point the route 404s and the
 * fault reads as a bug in the route.  Worth reporting loudly even when we are
 * not pruning.
 */
function findOrphanedRows(db, modulesRoot) {
  return db
    .prepare('SELECT module_id, abbreviation, database_path FROM module_metadata')
    .all()
    .filter((row) => !row.database_path || !fs.existsSync(path.join(modulesRoot, row.database_path)));
}

// ============================================================================
// site-config.json
// ============================================================================

/**
 * Write a starting `site-config.json` listing the modules that were registered.
 *
 * Module visibility is fail-safe: with no config the server shows nothing at
 * all, which is correct for copyright but indistinguishable from a broken
 * install.  Generating one from what is actually present is the difference
 * between an app that opens onto a Bible and an app that opens onto an empty
 * picker.
 *
 * Only ever written when absent -- this is somebody's configuration, and
 * overwriting their choices to "help" is not a trade this script gets to make.
 * An existing one is only checked, for the one mistake that breaks first run.
 *
 * Two settings differ from the example, because the example is a production
 * template and this is a first run:
 *
 *   - `auth.enabled` is false when no password is set.  The server refuses to
 *     start with an enabled gate and no password, which is right for a
 *     deployment and a wall for somebody who just wants to see the app.
 *   - `ui.defaultModule` names a Bible that is actually installed, rather than
 *     the example's KJV, so a fresh session opens onto text.
 */
function writeSiteConfig(configPath, modules, log) {
  if (fs.existsSync(configPath)) {
    log.debug(`site-config.json already exists at ${configPath}; leaving it alone.`);
    checkDefaultModule(configPath, modules, log);
    return false;
  }

  const config = JSON.parse(fs.readFileSync(SITE_CONFIG_EXAMPLE, 'utf8'));
  const sections = { bibles: [], commentaries: [], dictionaries: [] };

  for (const key of Object.keys(sections)) {
    config.modules[key] = { modules: {}, sections: [] };
  }

  let order = 0;
  for (const module of modules) {
    const section = SITE_CONFIG_SECTION[module.info.module_type];
    if (!section) continue;
    order += 1;
    config.modules[section].modules[module.info.abbreviation] = { active: true, sortOrder: order };
    sections[section].push(module.info.abbreviation);
  }

  const TITLES = { bibles: 'Translations', commentaries: 'Commentaries', dictionaries: 'Dictionaries' };
  for (const [key, abbrs] of Object.entries(sections)) {
    if (abbrs.length > 0) {
      config.modules[key].sections = [{ title: TITLES[key], modules: abbrs }];
    }
  }

  const hasPassword = Boolean(config.auth?.password || config.auth?.passwordHash || process.env.SITE_PASSWORD);
  if (!hasPassword) config.auth = { ...config.auth, enabled: false };

  const defaultBible = chooseDefaultBible(modules);
  config.ui = config.ui ?? {};
  if (defaultBible) config.ui.defaultModule = defaultBible;
  else delete config.ui.defaultModule;

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  log.info(`Wrote ${configPath} with ${order} module(s) visible.`);
  log.info(`  Default Bible (ui.defaultModule): ${defaultBible ?? 'none -- no Bible is installed'}`);
  if (!hasPassword) {
    log.info('  No password is set, so the password gate is off (auth.enabled: false).  To put the');
    log.info('  site behind one, set auth.password and auth.enabled: true, or SITE_PASSWORD.');
  }
  return true;
}

/** The installed Bibles' abbreviations, in scan order. */
function installedBibles(modules) {
  return modules.filter((m) => m.info.module_type === 'bible').map((m) => m.info.abbreviation);
}

/**
 * The Bible a fresh session should open on: PREFERRED_DEFAULT_BIBLE when it is
 * installed, else the first installed Bible, else null.
 */
function chooseDefaultBible(modules) {
  const bibles = installedBibles(modules);
  const preferred = bibles.find((abbr) => abbr.toLowerCase() === PREFERRED_DEFAULT_BIBLE.toLowerCase());
  return preferred ?? bibles[0] ?? null;
}

/**
 * Warn when an existing `site-config.json` names a default Bible that is not
 * installed.
 *
 * A config written on one machine and copied to another, or kept after its
 * Bible was removed, opens every fresh session onto "Failed to load chapter".
 * Nothing about that message points back at the config, so it is said here.
 *
 * A config that does not parse is reported and left for the server to reject:
 * it is somebody's hand-edited file, and a registry build is no reason to fail.
 */
function checkDefaultModule(configPath, modules, log) {
  let config;
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (cause) {
    log.warn(`Could not read ${configPath} to check it: ${cause.message}`);
    return;
  }

  const configured = config?.ui?.defaultModule;
  if (!configured) return;
  const bibles = installedBibles(modules);
  if (bibles.some((abbr) => abbr.toLowerCase() === configured.toLowerCase())) return;

  log.warn('');
  log.warn(`${configPath} names "${configured}" as ui.defaultModule, but no such Bible is installed.`);
  log.warn(bibles.length > 0
    ? `  Fresh sessions will fail to load a chapter.  Set it to one of: ${bibles.join(', ')}.`
    : '  No Bible is installed at all; install one (pnpm run init:modules) and set it to that.');
}

// ============================================================================
// The desktop's modules link
// ============================================================================

/**
 * Make `linkPath` a link to the shared module store at `sharedDir`.
 *
 * The desktop reads `modules/` from directly beneath its own data directory and
 * has no equivalent of the web server's `BIBLE_MODULES_DIR`, so without this a
 * developer downloads every module twice -- once per app -- and the two copies
 * drift.  A link gives both apps one set of files.
 *
 * On Windows it is a directory junction: junctions need neither administrator
 * rights nor Developer Mode, where a symlink needs one or the other.  Windows
 * stores a junction's target as an absolute path.  Elsewhere it is a relative
 * symlink, so it survives the clone being moved or renamed.
 *
 * Never destroys anything that holds data.  A real directory with files in it
 * is left alone and reported (those are somebody's own copies); an empty one,
 * or a link whose target has gone, is replaced.  A link to somewhere else is
 * reported and kept, since pointing it there was presumably deliberate.
 *
 * Returns what happened: 'linked', 'already-linked', 'own-copy',
 * 'points-elsewhere' or 'blocked'.
 */
function linkSharedModules(linkPath, sharedDir, log) {
  fs.mkdirSync(sharedDir, { recursive: true });
  const existing = fs.lstatSync(linkPath, { throwIfNoEntry: false });

  if (existing?.isSymbolicLink()) {
    const dangling = !fs.existsSync(linkPath);
    if (!dangling && path.relative(fs.realpathSync(linkPath), fs.realpathSync(sharedDir)) === '') {
      log.debug(`${linkPath} already links to ${sharedDir}.`);
      return 'already-linked';
    }
    if (!dangling) {
      log.warn(`Note: ${linkPath} is a link to ${fs.realpathSync(linkPath)}, not to the shared`);
      log.warn(`      store at ${sharedDir}.  Leaving it as it is.`);
      return 'points-elsewhere';
    }
    fs.unlinkSync(linkPath);
  } else if (existing?.isDirectory()) {
    if (fs.readdirSync(linkPath).length > 0) {
      log.warn(`Note: ${linkPath} is a directory with its own module files, so it was not`);
      log.warn(`      linked to the shared store at ${sharedDir}.  To share one set of files,`);
      log.warn('      move them there, delete the directory and re-run; --no-link silences this.');
      return 'own-copy';
    }
    fs.rmdirSync(linkPath);
  } else if (existing) {
    log.warn(`Note: ${linkPath} exists and is not a directory, so it was not linked to ${sharedDir}.`);
    return 'blocked';
  }

  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  if (process.platform === 'win32') {
    fs.symlinkSync(sharedDir, linkPath, 'junction');
  } else {
    fs.symlinkSync(path.relative(path.dirname(linkPath), sharedDir), linkPath, 'dir');
  }
  log.info(`Linked ${linkPath} -> ${sharedDir}`);
  return 'linked';
}

// ============================================================================
// Reporting
// ============================================================================

/**
 * Say what is present, what is missing, and what that costs.
 *
 * The point of naming the consequence is that no newcomer can be expected to
 * connect "no ASV" to "the Playwright run stops before the first test".  A
 * count of modules does not tell them; a list of what will not work does.
 *
 * But the consequence has to be sized honestly.  A plain `pnpm run setup`
 * installs `starter`, which by design leaves out the modules only the test
 * suites name, so every normal install is "missing" those.  Reporting them in
 * capitals as NOT installed made a successful setup read as a failed one.  So
 * only a gap in `starter` itself is a warning -- the apps have less to show --
 * and test-only modules are a note saying they matter for `--select=tests`.
 */
function reportCoverage(installed, log) {
  const have = new Set(installed.map((m) => m.info.abbreviation.toLowerCase()));
  const missing = EXPECTED_MODULES.filter((m) => !have.has(m.abbr.toLowerCase()));

  if (missing.length === 0) {
    log.info('Every module the test suites name is installed.');
    return;
  }

  const starter = missing.filter((m) => m.starter);
  const testOnly = missing.filter((m) => !m.starter && m.need !== 'optional');
  const optional = missing.filter((m) => !m.starter && m.need === 'optional');
  const line = (m) => `  ${m.abbr.padEnd(14)} (${m.file}) -- ${m.why}`;

  if (starter.length > 0) {
    log.warn('');
    log.warn(`${starter.length} module(s) of the starter set are not installed:`);
    for (const m of starter) log.warn(line(m));
    log.warn('  Both apps still run, with less to show.  `pnpm run init:modules` fetches them.');
  }

  if (testOnly.length > 0) {
    log.info('');
    log.info('Not installed, and only needed to run the test suites (the starter set leaves');
    log.info('them out on purpose; `pnpm run init:modules --select=tests` fetches them):');
    for (const m of testOnly) log.info(line(m));
    const effects = [];
    if (testOnly.some((m) => m.need === 'required')) effects.push('the unit suites that name them skip');
    if (testOnly.some((m) => m.need === 'e2e')) effects.push('`pnpm --filter @bible/web run test:e2e` stops before its first test');
    if (testOnly.some((m) => m.need === 'desktop-e2e')) effects.push('the desktop Playwright specs that name them fail');
    log.info(`  Without them ${effects.join('; ')}.  Nothing else is affected.`);
  }

  if (optional.length > 0) {
    log.info('');
    log.info('Optional, absent, nothing fails without them:');
    for (const m of optional) log.info(line(m));
  }
}

// ============================================================================
// CLI
// ============================================================================

function parseArgs(argv) {
  const options = {
    target: 'web', dataDir: null, modulesDir: null,
    force: false, prune: false, config: true, link: true, modules: true,
    catalog: null, select: null, yes: false, quiet: false, help: false,
  };

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--force') options.force = true;
    else if (arg === '--prune') options.prune = true;
    else if (arg === '--no-config') options.config = false;
    else if (arg === '--no-link') options.link = false;
    else if (arg === '--no-modules') options.modules = false;
    else if (arg === '--yes' || arg === '-y') options.yes = true;
    else if (arg === '--quiet') options.quiet = true;
    else if (arg === '--catalog') options.catalog = true;
    else if (arg.startsWith('--catalog=')) options.catalog = arg.slice('--catalog='.length);
    else if (arg.startsWith('--select=')) options.select = arg.slice('--select='.length).split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg.startsWith('--target=')) options.target = arg.slice('--target='.length);
    else if (arg.startsWith('--data-dir=')) options.dataDir = path.resolve(arg.slice('--data-dir='.length));
    else if (arg.startsWith('--modules-dir=')) options.modulesDir = path.resolve(arg.slice('--modules-dir='.length));
    else return { error: `unknown option: ${arg}` };
  }

  if (!TARGETS[options.target]) {
    return { error: `unknown target "${options.target}" (expected web or desktop)` };
  }
  if (!options.modules && options.catalog) {
    return { error: '--no-modules and --catalog contradict each other' };
  }
  return options;
}

function makeLogger(quiet) {
  return {
    info: (msg) => { if (!quiet) console.log(msg); },
    debug: (msg) => { if (!quiet && process.env.INIT_VERBOSE) console.log(msg); },
    warn: (msg) => console.warn(msg),
    error: (msg) => console.error(msg),
  };
}

/**
 * The message a newcomer with no module files sees.
 *
 * Deliberately the longest thing this script prints.  It is the single most
 * likely first-run outcome, and every downstream symptom of it is unrecognisable
 * as its cause, so the one place to explain the whole situation is here.
 */
function reportNoModules(modulesDir, log) {
  log.error('');
  log.error('No module databases found.');
  log.error('');
  log.error(`  Looked in: ${modulesDir}`);
  log.error('');
  log.error('Module databases are content, not code: they are not in the repository and');
  log.error('a fresh clone has none.  Nothing that reads scripture can work until they');
  log.error('are supplied -- both apps, the web server test suites and the Playwright');
  log.error('run all reach modules through the registry this script builds.');
  log.error('');
  log.error('Two ways forward:');
  log.error('');
  log.error('  1. Download the starter set (about 80 MB) from the official catalog:');
  log.error('       pnpm run init:modules');
  log.error('     or every module the test suites name (about 170 MB):');
  log.error('       pnpm run init:modules --select=tests');
  log.error('');
  log.error('  2. If you already have module files, copy them into that directory and re-run:');
  log.error('       pnpm run init');
  log.error('');
}

/**
 * The usage text: the `## Usage` section of this file's header comment, plus
 * the presets as they are actually defined.
 *
 * Read from the header so the two cannot disagree.  The header is the first
 * `/**` block -- not the first comment, which is the eslint directive.
 */
function usageText() {
  const source = fs.readFileSync(__filename, 'utf8');
  const start = source.indexOf('/**');
  const header = source.slice(start + '/**'.length, source.indexOf('*/', start))
    .split('\n')
    .map((line) => line.replace(/^ \* ?| \*$/u, ''))
    .join('\n');
  const usage = header.slice(header.indexOf('## Usage') + '## Usage'.length).trim();

  const presets = Object.entries(PRESETS)
    .map(([name, abbrs]) => `  ${name.padEnd(9)} ${abbrs.join(', ')}`)
    .join('\n');
  return `${header.trim().split('\n')[0]}\n\n${usage}\n\nPresets for --select:\n${presets}\n`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.error) {
    console.error(`init: ${options.error}`);
    console.error('Try --help.');
    process.exit(2);
  }
  if (options.help) {
    console.log(usageText());
    process.exit(0);
  }

  const prerequisite = nodeVersionProblem() ?? sqliteDriverProblem();
  if (prerequisite) {
    console.error('');
    for (const line of prerequisite) console.error(`init: ${line}`);
    process.exit(1);
  }

  const log = makeLogger(options.quiet);
  const target = TARGETS[options.target];
  const dataDirs = options.dataDir ? [options.dataDir] : target.dataDirs;
  const modulesDir = options.modulesDir ?? target.modulesDir;

  log.info(`Target:   ${options.target}`);
  for (const dir of dataDirs) log.info(`Registry: ${path.join(dir, 'main.db')}`);
  log.info(`Modules:  ${path.join(modulesDir, 'modules')}`);
  log.info('');

  // The desktop reads `modules/` from directly beneath its own data directory,
  // so a split layout it cannot honour is worth saying out loud rather than
  // producing a registry whose every path fails to resolve.
  if (options.target === 'desktop' && modulesDir !== dataDirs[0]) {
    log.warn('Note: the desktop app resolves modules relative to its own data directory.');
    log.warn(`      Registry rows will point into ${modulesDir}, which the app will not follow.`);
    log.warn('      Either copy the module files under the desktop data directory, or make');
    log.warn('      that path a directory junction/symlink to the shared store.');
    log.warn('');
  }

  // Before any download, so a desktop `--catalog` run lands its files in the
  // shared store rather than in a directory the link is about to replace.
  if (options.target === 'desktop' && options.link && options.modules && !options.modulesDir) {
    linkSharedModules(path.join(modulesDir, 'modules'), SHARED_MODULES_DIR, log);
  }

  if (options.catalog) {
    const { runCatalogInstall } = require('./catalog');
    const outcome = await runCatalogInstall({
      source: typeof options.catalog === 'string' ? options.catalog : null,
      modulesDir: path.join(modulesDir, 'modules'),
      select: options.select,
      presets: PRESETS,
      assumeYes: options.yes,
      log,
    });
    if (outcome === 'aborted') process.exit(1);
  }

  // --no-modules: the packaged-app template. Scanning is skipped rather than
  // filtered, so nothing in a developer's modules/ can leak into it.
  const scan = options.modules
    ? scanModules(modulesDir, log)
    : { dir: path.join(modulesDir, 'modules'), missing: false, found: [], rejected: [] };
  if (options.modules && (scan.missing || scan.found.length === 0)) {
    reportNoModules(path.join(modulesDir, 'modules'), log);
    if (scan.rejected.length > 0) {
      log.error(`${scan.rejected.length} file(s) in that directory are not usable modules:`);
      for (const r of scan.rejected) log.error(`  ${r.file}: ${r.error}`);
      log.error('');
    }
    process.exit(1);
  }

  log.info(`Found ${scan.found.length} module(s).`);
  if (scan.rejected.length > 0) {
    log.warn(`Skipped ${scan.rejected.length} file(s) that are not usable modules:`);
    for (const r of scan.rejected) log.warn(`  ${r.file}: ${r.error}`);
    log.warn('  `pnpm run validate:module --all` explains a module format failure in full.');
  }

  for (const dataDir of dataDirs) {
    writeRegistry({ dataDir, modulesDir, scan, options, target, log });
  }

  if (options.modules && target.buildsKeywordIndexes) {
    for (const dataDir of dataDirs) {
      await buildKeywordIndexes({ dataDir, scan, log });
    }
  }

  if (options.modules) {
    log.info('');
    reportCoverage(scan.found, log);
  }
  log.info('');
  log.info('Done.');
}

/**
 * Build the sidecar keyword index of every registered module that lacks a
 * current one, into `<data-dir>/keyword-index`.
 *
 * Module schema v0.2 ships no FTS5 table: keyword search over a module reads
 * an index the app builds for that exact module revision. The web server
 * builds any missing ones before it listens, so skipping this loses nothing
 * but time -- but doing it here means the first start is not the one that
 * pays, and the test suites (which share this directory) find them ready.
 *
 * Uses the built `@bible/core` (`pnpm run build:core`, which `pnpm run setup`
 * and CI both run first). Without it this says so and carries on: the index
 * builder is TypeScript in core, and duplicating it here would be a second
 * copy of the tokenizer and document mapping to keep in step.
 */
async function buildKeywordIndexes({ dataDir, scan, log }) {
  let core;
  try {
    // Resolved from `apps/web`, which declares it: pnpm links workspace
    // packages only into the workspaces that depend on them, not the root.
    core = require(require.resolve('@bible/core', { paths: [path.join(REPO_ROOT, 'apps/web')] }));
  } catch {
    log.warn('');
    log.warn('Keyword indexes not built: @bible/core is not built yet (pnpm run build:core).');
    log.warn('The web server builds them when it starts; so will the next init run.');
    return;
  }

  const indexDir = path.join(dataDir, 'keyword-index');
  fs.mkdirSync(indexDir, { recursive: true });
  log.info('');
  log.info(`--- ${indexDir}`);

  const Database = sqlite();
  const open = (filePath, options) => wrapSqliteForCore(new Database(filePath, options), filePath);
  const provider = new core.SidecarFts5Provider({
    indexDir,
    openDatabase: (filePath, opts) => open(filePath, { readonly: opts.readonly, fileMustExist: !opts.create }),
  });
  const result = await core.ensureModuleKeywordIndexes({
    provider,
    modulePaths: scan.found.map((module) => module.path),
    openModule: (filePath) => open(filePath, { readonly: true, fileMustExist: true }),
    log: (message) => log.info(message),
    pruneOthers: true,
  });

  log.info(`Keyword indexes: ${result.current.length} current, ${result.built.length} built.`);
  for (const failure of result.failed) {
    log.warn(`  No keyword index for ${path.basename(failure.path)}: ${failure.reason}`);
  }
}

/**
 * The `ISql` (plus `exec`) surface `@bible/core` reads databases through, over
 * one open `better-sqlite3` connection. Core carries no SQLite driver of its
 * own; each app hands it one of these, and this is init's.
 */
function wrapSqliteForCore(db, filePath) {
  const bind = (params) => (params === undefined ? [] : Array.isArray(params) ? params : [params]);
  return {
    exec: (sql) => db.exec(sql),
    queryOne: (sql, params) => db.prepare(sql).get(...bind(params)),
    queryAll: (sql, params) => db.prepare(sql).all(...bind(params)),
    execute: (sql, params) => {
      const result = db.prepare(sql).run(...bind(params));
      return { changes: result.changes, lastInsertRowId: Number(result.lastInsertRowid) };
    },
    transaction: (fn) => db.transaction(fn)(),
    close: () => db.close(),
    isOpen: () => db.open,
    getDatabasePath: () => filePath,
  };
}

/**
 * Build or refresh one registry.
 *
 * Split out because the web target writes two of them (see TARGETS): the same
 * scan, transcribed twice, so the shared store and the server's own data
 * directory cannot disagree about what is installed.
 */
function writeRegistry({ dataDir, modulesDir, scan, options, target, log }) {
  const mainDbPath = path.join(dataDir, 'main.db');
  log.info(`--- ${mainDbPath}`);

  if (options.force && fs.existsSync(mainDbPath)) {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${mainDbPath}${suffix}`, { force: true });
    log.info('Removed the existing registry (--force).');
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const isNew = !fs.existsSync(mainDbPath);
  const Database = sqlite();
  const db = new Database(mainDbPath);

  try {
    db.pragma('foreign_keys = ON');
    if (isNew) {
      db.exec(loadSchemaSql(SCHEMA_FILE));
      log.info('Created the registry schema.');
    }
    buildReferenceSpace(db, log);

    const counts = { inserted: 0, updated: 0, backfilled: 0 };
    const register = db.transaction(() => {
      for (const module of scan.found) counts[upsertModule(db, module, log)] += 1;
    });
    register();
    log.info(`Registered ${counts.inserted} new module(s); refreshed ${counts.updated}.`);
    if (counts.backfilled > 0) {
      log.info(`Backfilled module_uuid on ${counts.backfilled} row(s) that predated the column.`);
    }

    const orphans = findOrphanedRows(db, modulesDir);
    if (orphans.length > 0) {
      if (options.prune) {
        const remove = db.prepare('DELETE FROM module_metadata WHERE module_id = ?');
        db.transaction(() => orphans.forEach((row) => remove.run(row.module_id)))();
        log.info(`Pruned ${orphans.length} registry row(s) whose file was missing.`);
      } else {
        log.warn('');
        log.warn(`${orphans.length} registered module(s) have no file on disk:`);
        for (const row of orphans) log.warn(`  ${row.abbreviation} -> ${row.database_path}`);
        log.warn('  These stay listed in every picker and 404 when opened.  Re-run with --prune to remove them.');
      }
    }

    if (target.writesSiteConfig && options.config) {
      writeSiteConfig(path.join(dataDir, 'site-config.json'), scan.found, log);
    }
  } finally {
    db.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('');
    console.error(`init failed: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  loadSchemaSql, buildReferenceSpace, readModuleInfo, linkSharedModules, nodeVersionProblem,
  chooseDefaultBible, upsertModule, moduleInfoMetadata, EXPECTED_MODULES, PRESETS, readStarterPackPresets,
};

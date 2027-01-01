import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { resolve } from 'path';
import { execSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { kthKitPlugin } from './scripts/kthKitPlugin.mjs';
import { ortWasmPlugin } from './scripts/ortWasmPlugin.mjs';

// Capture the current git commit SHA at build time so the About dialog and
// the diagnostics uploader can name the exact source revision a binary came
// from. A version string cannot do that job: every build of `0.1.0` carries
// the same one.
// Falls back to an empty string if git isn't available (e.g. a source zip
// build) - consumers treat an empty buildId as "unknown" and omit it.
function resolveBuildId(): string {
  const fromEnv = process.env.BIBLE_BUILD_ID;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  try {
    return execSync('git rev-parse --short HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return '';
  }
}

const BUILD_ID = resolveBuildId();

// -- Build-time branding / deployment configuration --------------------------
// Public-facing names and URLs are supplied at build time and baked into the
// bundles rather than hard-coded in source, so one codebase can produce the
// official build, a neutral-branding build and a fork's build with
// no source edits. `electron/config/appConfig.ts` reads these defines and
// applies the runtime fallbacks; see `README.md#build-configuration`.
//
// Precedence: environment variable -> `admin/brand/branding.json`, overlaid by
// `branding.local.json` (for the values that have one) -> a literal default here
// or in `appConfig.ts`.
function envOrEmpty(name: string): string {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : '';
}

const BRAND_DIR = resolve(__dirname, '..', '..', 'admin', 'brand');

/**
 * Read a settled value out of `admin/brand/branding.json`, overlaid by
 * `admin/brand/branding.local.json` when that exists.
 *
 * The overlay is how a fork rebrands without editing a tracked file; it is read
 * exactly as `brandingPlugin()` in `apps/web/vite.config.ts` reads it, so the
 * two apps cannot disagree about the brand.
 *
 * `branding.json` is the single source of truth for public-facing names and
 * URLs (see `scripts/check-branding.js`). Using it as the DEFAULT for a build
 * variable - rather than duplicating the literal into package scripts and the
 * release workflow - is what keeps the two from drifting: change the URL in one
 * place and every build follows.
 *
 * The environment still wins, which is what makes these build parameters: a
 * fork, a staging host, or the neutral-branding profile overrides without
 * editing tracked files.
 *
 * A value still listed in `_undecided` is treated as absent. That distinction
 * matters for the catalog URL specifically: `initMainDatabase.ts` seeds the
 * official repository row only when it is non-empty, precisely so a provisional
 * URL is never baked into a build where it would 404 and make the Module
 * Manager look broken.
 */
function brandingValue(key: string): string {
  const read = (name: string): Record<string, unknown> => {
    const path = resolve(BRAND_DIR, name);
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>) : {};
  };
  const branding = { ...read('branding.json'), ...read('branding.local.json') } as Record<string, unknown> & {
    _undecided?: string[];
  };
  if (branding._undecided?.includes(key)) return '';
  const value = branding[key];
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function resolveAppVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '';
  } catch {
    return '';
  }
}

const PRODUCT_NAME = envOrEmpty('BIBLE_PRODUCT_NAME') || 'Keep Thy Heart Bible Reader';
const ISSUE_REPORT_URL = envOrEmpty('BIBLE_ISSUE_REPORT_URL');
const MODULE_CATALOG_URL =
  envOrEmpty('BIBLE_MODULE_CATALOG_URL') || brandingValue('moduleRepositoryUrl');
// Audio Bible recordings host (task 0223): no default; a build may bake one in.
const AUDIO_RECORDINGS_BASE =
  envOrEmpty('BIBLE_AUDIO_RECORDINGS_BASE') || brandingValue('audioRecordingsBase');
const COPYRIGHT_YEAR = envOrEmpty('BIBLE_COPYRIGHT_YEAR') || String(new Date().getFullYear());
const APP_VERSION = envOrEmpty('BIBLE_APP_VERSION') || resolveAppVersion();
// Not defaulted from `branding.json`'s `siteUrl`: the docs site is served under
// a `desktop/` sub-path, which `appConfig.ts` encodes in DEFAULT_DOCS_URL. An
// env value (including the literal `none`, which opts a build out) still wins.
const DOCS_URL = envOrEmpty('BIBLE_DOCS_URL');
// The web app that links and QR codes open; empty means DEFAULT_WEB_APP_URL in `appConfig.ts`, `none` means no web app.
const WEB_APP_URL = envOrEmpty('BIBLE_WEB_APP_URL');
// Where user-submitted reports are POSTed, and the shared token that endpoint
// requires. An empty URL means the official default (DEFAULT_DIAGNOSTICS_URL in
// electron/config/constants.ts); `none` opts the build out. The token has no
// default: an endpoint that expects one rejects a build that has none.
const DIAGNOSTICS_URL = envOrEmpty('BIBLE_DIAGNOSTICS_URL');
const DIAGNOSTICS_TOKEN = envOrEmpty('BIBLE_DIAGNOSTICS_TOKEN');
const ABOUT_TEXT = envOrEmpty('BIBLE_ABOUT_TEXT');
// Timeline minimum framing span in years; empty means the built-in 200.
// Online meaning search (bibsearch). Empty URL = the hosted service
// (`DEFAULT_REMOTE_SEMANTIC_URL` in appConfig.ts); `none` = feature absent. These go into
// the MAIN bundle only (see `MAIN_ONLY_DEFINES`): the renderer and preload never
// receive them, so the URL and key cannot reach a web page.
const REMOTE_SEMANTIC_URL = envOrEmpty('BIBLE_REMOTE_SEMANTIC_URL');
const REMOTE_SEMANTIC_API_KEY = envOrEmpty('BIBLE_REMOTE_SEMANTIC_API_KEY');
const TIMELINE_MIN_SPAN_YEARS = envOrEmpty('BIBLE_TIMELINE_MIN_SPAN_YEARS');

// Release profile (see release-profiles.json): which optional features this build ships.
// No profile = 'full' = every module. An unknown name, or a profile without an allowlist,
// fails the build rather than silently shipping everything.
function resolveReleaseProfile(): { enabledModules: string; extensions: boolean } {
  const name = envOrEmpty('BIBLE_RELEASE_PROFILE');
  if (!name) return { enabledModules: '*', extensions: true };
  const profiles = JSON.parse(readFileSync(resolve(__dirname, 'release-profiles.json'), 'utf8')) as Record<
    string,
    { enabledModules?: '*' | string[]; extensions?: boolean }
  >;
  const profile = name.startsWith('_') ? undefined : profiles[name];
  if (!profile) throw new Error(`Unknown BIBLE_RELEASE_PROFILE "${name}" (see release-profiles.json)`);
  const allowed = profile.enabledModules;
  if (allowed !== '*' && !Array.isArray(allowed)) throw new Error(`Release profile "${name}" needs "enabledModules" (see release-profiles.json)`);
  return { enabledModules: allowed === '*' ? '*' : allowed.join(','), extensions: profile.extensions !== false };
}
const RELEASE_PROFILE = resolveReleaseProfile();

const APP_CONFIG_DEFINES: Record<string, string> = {
  __BIBLE_ENABLED_MODULES__: JSON.stringify(RELEASE_PROFILE.enabledModules),
  __BIBLE_EXTENSIONS__: JSON.stringify(RELEASE_PROFILE.extensions ? 'on' : 'off'),
  __BIBLE_PRODUCT_NAME__: JSON.stringify(PRODUCT_NAME),
  __BIBLE_ISSUE_REPORT_URL__: JSON.stringify(ISSUE_REPORT_URL),
  __BIBLE_MODULE_CATALOG_URL__: JSON.stringify(MODULE_CATALOG_URL),
  __BIBLE_AUDIO_RECORDINGS_BASE__: JSON.stringify(AUDIO_RECORDINGS_BASE),
  __BIBLE_COPYRIGHT_YEAR__: JSON.stringify(COPYRIGHT_YEAR),
  __BIBLE_APP_VERSION__: JSON.stringify(APP_VERSION),
  // In APP_CONFIG_DEFINES rather than the `main` block alone: `appConfig.ts`
  // resolves it into `AppConfig.buildId`, and that module is compiled into all
  // three bundles. Defining it for main only would leave the preload handing
  // the renderer a config whose buildId is silently ''.
  __BIBLE_BUILD_ID__: JSON.stringify(BUILD_ID),
  __BIBLE_DOCS_URL__: JSON.stringify(DOCS_URL),
  __BIBLE_WEB_APP_URL__: JSON.stringify(WEB_APP_URL),
  __BIBLE_DIAGNOSTICS_URL__: JSON.stringify(DIAGNOSTICS_URL),
  __BIBLE_DIAGNOSTICS_TOKEN__: JSON.stringify(DIAGNOSTICS_TOKEN),
  __BIBLE_ABOUT_TEXT__: JSON.stringify(ABOUT_TEXT),
  __BIBLE_TIMELINE_MIN_SPAN_YEARS__: JSON.stringify(TIMELINE_MIN_SPAN_YEARS),
  // Windows AppUserModelID for notifications; must match electron-builder's appId.
  __BIBLE_APP_ID__: JSON.stringify(envOrEmpty('BIBLE_APP_ID') || brandingValue('appId') || 'com.keepthyheart.bible.desktop'),
};

const MAIN_ONLY_DEFINES: Record<string, string> = {
  // Feature flags baked into a demo or test build (`VITE_KTH_FLAGS=localUserDb,accounts`, the same variable the
  // renderer reads), so a packaged build can have a flagged main module on too. Unset in release builds.
  __BIBLE_BUILD_FLAGS__: JSON.stringify(envOrEmpty('VITE_KTH_FLAGS')),
  __BIBLE_REMOTE_SEMANTIC_URL__: JSON.stringify(REMOTE_SEMANTIC_URL),
  __BIBLE_REMOTE_SEMANTIC_API_KEY__: JSON.stringify(REMOTE_SEMANTIC_API_KEY),
};

/**
 * Builds the QuickJS guest runtime bundle (`out/main/extension-runtime/guest.js`).
 *
 * This cannot ride along in the main rollup build: everything else in `main`
 * targets Electron's Node (CommonJS, Node built-ins available), whereas the
 * guest is evaluated inside a QuickJS realm that has no module system and no
 * Node at all. It therefore needs its own bundler pass with `platform:
 * 'neutral'` - which is also a useful tripwire, because any accidental import
 * of a Node built-in into guest code fails the build here rather than
 * exploding at activation time.
 */
function quickjsGuestBundlePlugin(): Plugin {
  return {
    name: 'bible-quickjs-guest-bundle',
    apply: 'build',
    async closeBundle(): Promise<void> {
      const esbuild = await import('esbuild');
      const outfile = resolve(__dirname, 'out/main/extension-runtime/guest.js');
      const result = await esbuild.build({
        entryPoints: [resolve(__dirname, 'extension-runtime/guest/index.ts')],
        outfile,
        bundle: true,
        format: 'iife',
        // No Node and no browser: the realm has neither. Anything that needs
        // `fs`, `process` or `window` is a bug and will fail to resolve.
        platform: 'neutral',
        target: 'es2020',
        // QuickJS ships no `globalThis` polyfill needs, but esbuild's default
        // `mainFields` for neutral is `main` only; source is what we want.
        mainFields: ['module', 'main'],
        conditions: ['import', 'default'],
        minify: true,
        sourcemap: false,
        legalComments: 'none',
        alias: { '@bible/core': resolve(__dirname, '../../packages/core/src') },
        metafile: true,
      });
      const bytes = result.metafile.outputs[
        Object.keys(result.metafile.outputs)[0] as string
      ]?.bytes;
      // eslint-disable-next-line no-console
      console.log(`[quickjs-guest] ${outfile} — ${bytes ?? '?'} bytes`);
    },
  };
}

// Accent colour for the boot splash in index.html, as the web app's splash uses.
const THEME_COLOR = envOrEmpty('BIBLE_THEME_COLOR') || brandingValue('themeColor') || '#2563eb';

/**
 * Replaces `%BIBLE_PRODUCT_NAME%` and `%BIBLE_THEME_COLOR%` in the entry HTML
 * files with the configured values. Runs `pre` so Vite's own `%ENV%` handling
 * never sees (and warns about) the placeholders.
 */
function brandingHtmlPlugin(): Plugin {
  return {
    name: 'bible-branding-html',
    enforce: 'pre',
    transformIndexHtml(html: string): string {
      return html
        .replace(/%BIBLE_PRODUCT_NAME%/g, PRODUCT_NAME)
        .replace(/%BIBLE_THEME_COLOR%/g, THEME_COLOR);
    },
  };
}

export default defineConfig({
  main: {
    // `@bible/core` must be BUNDLED into out/main/index.js, not externalized.
    // It is an npm-workspace dependency: `node_modules/@bible/core` is a symlink
    // to `packages/core`, whose real files live outside `apps/desktop`.
    // electron-builder's asar packager refuses to archive files resolved outside
    // the app directory, which is why asar had to be disabled. Bundling removes
    // the symlink entirely - the emitted bundle has no `require("@bible/core")`.
    //
    // This is safe because @bible/core has ZERO runtime dependencies (its
    // better-sqlite3 entry is a devDependency used only by tests) and imports no
    // native modules. Its only filesystem reads are `__dirname`-relative
    // (loadMigrations.findMigrationsDirectory, VerseOfTheDayService.defaultFilePath)
    // and neither is called from the desktop app - the desktop runs its schema
    // via inline SQL in electron/utils/initMainDatabase.ts. If a future desktop
    // code path starts calling either, it must pass an explicit path instead of
    // relying on __dirname, which now resolves to out/main.
    //
    // Genuinely native modules stay external AND unpacked from the asar (see
    // `asarUnpack` in electron-builder*.yml) - .node binaries cannot be dlopen'd
    // from inside an archive.
    //
    // Because it is bundled here, `@bible/core` is a BUILD-TIME dependency and is
    // listed in the desktop package's `devDependencies`. It must stay there:
    // electron-builder copies `dependencies` into the app by walking the real npm
    // tree, and `files:` filters cannot veto that. Since node_modules/@bible/core
    // is a workspace symlink, moving it back to `dependencies` breaks asar
    // packaging with "packages/core/LICENSE must be under apps/desktop/".
    //
    // `keytar` is in `optionalDependencies`, which `externalizeDeps` does not
    // read, so it is named here: it is native, and must stay a runtime `require`
    // that encryptionKeyManager can catch when the module is absent.
    // `kthKitPlugin` exposes `virtual:kth-kit` (the extension UI kit bundle served at `ext-ui://host/kit/1/`);
    // main only: the renderer and preload never see it. See hostKit.ts.
    plugins: [quickjsGuestBundlePlugin(), kthKitPlugin(resolve(__dirname, '../../packages/ui/scripts/build-kit.mjs'))],
    resolve: {
      alias: {
        // Resolve to core's TypeScript SOURCE, not its `dist`. `packages/core`
        // compiles to CommonJS, and its entry is a chain of tsc `__exportStar`
        // calls; rollup cannot statically determine named exports through those,
        // so bundling dist fails with `"X" is not exported by ../core/dist/index.js`.
        // The renderer config below already aliases to source for the same reason.
        // `pnpm run build:core` is still required - the desktop's typecheck and
        // the web package consume `packages/core/dist`.
        '@bible/core': resolve(__dirname, '../../packages/core/src')
      }
    },
    define: {
      ...APP_CONFIG_DEFINES,
      ...MAIN_ONLY_DEFINES,
    },
    build: {
      // `@bible/memory` (task 0114) is bundled for the same reason as `@bible/core`: a
      // workspace symlink, source-consumed, no runtime dependencies of its own.
      externalizeDeps: { exclude: ['@bible/core', '@bible/memory'], include: ['keytar'] },
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/main.ts'),
          // Bundled extension worker entry. Lives next to
          // `out/main/index.js` so it ships in the same Vite build pass and
          // ExtensionHost can resolve it via `__dirname/extension-runtime/index.js`.
          'extension-runtime/index': resolve(__dirname, 'extension-runtime/index.ts'),
          // Worker thread that runs Argon2id for backups, so the ~0.5 s key
          // derivation does not block the main process. Emitted next to
          // `out/main/index.js`, where `workerKdf.ts` looks for it.
          'backup-kdf-worker': resolve(__dirname, 'electron/services/backup/kdfWorker.ts'),
          // Worker thread that runs the module conformance gate during an install, so
          // scanning a large module cannot freeze the app. See `runValidationInWorker.ts`.
          'module-install-worker': resolve(__dirname, 'electron/services/moduleInstallWorker.ts'),
          // Worker thread that builds keyword indexes (seconds of FTS5 work for a large
          // module), so installs and the startup catch-up never freeze the app.
          // See `runKeywordIndexBuild.ts`.
          'keyword-index-worker': resolve(__dirname, 'electron/services/keywordIndexWorker.ts')
        },
        external: ['better-sqlite3-multiple-ciphers', '@huggingface/transformers', 'onnxruntime-common', 'onnxruntime-node']
      }
    }
  },
  preload: {
    // electron-log must be BUNDLED into the preload (not externalized): the
    // packaged main window runs sandbox: true (electron/main.ts), where a
    // preload's require() can only resolve `electron` + builtins, never an npm
    // module. Externalizing it emits require("electron-log/renderer"), which
    // throws "module not found" under sandbox and aborts the whole preload
    // (blank window). Excluding it inlines electron-log/renderer; require("electron")
    // stays external (provided by the runtime).
    // The preload hands the resolved app config across the context bridge, so
    // it needs the same defines the main bundle gets.
    define: {
      ...APP_CONFIG_DEFINES,
    },
    build: {
      externalizeDeps: { exclude: ['electron-log'] },
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/preload.ts')
        }
      }
    }
  },
  renderer: {
    root: '.',
    resolve: {
      // Force ONE copy of React into the renderer bundle. The React libraries
      // this app uses resolve their peer against the workspace root, where npm
      // hoists a 19.x copy that nothing declares, while the app itself pins
      // 18.3.1. Bundling both yields a renderer whose hooks throw on first
      // render. Kept in step with the same list in vitest.config.ts.
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': resolve(__dirname, 'src/ui'),
        '@data': resolve(__dirname, 'src/Data'),
        '@services': resolve(__dirname, 'src/Services'),
        '@controllers': resolve(__dirname, 'src/Controllers'),
        // Alias to source files to avoid better-sqlite3 dependency
        '@bible/core': resolve(__dirname, '../../packages/core/src'),
        // Shared UI kit (packages/ui), consumed as source. The css entry must
        // come first: the first matching string alias wins.
        '@bible/ui/css': resolve(__dirname, '../../packages/ui/css'),
        '@bible/ui': resolve(__dirname, '../../packages/ui/src/index.ts'),
        // Speech engine (task 0151), consumed as source; the Whisper worker is the `/worker` subpath.
        '@bible/speech/worker': resolve(__dirname, '../../packages/speech/src/engine/whisperWorker.ts'),
        '@bible/speech': resolve(__dirname, '../../packages/speech/src/index.ts')
      }
    },
    optimizeDeps: {
      exclude: ['better-sqlite3-multiple-ciphers']
    },
    // Renderer code normally reads the config off the preload bridge, but the
    // defines give it a correct build-time fallback when the bridge is absent
    // (detached windows during boot, unit tests, `vite preview`).
    define: {
      ...APP_CONFIG_DEFINES,
    },
    // ORT wasm for the speech engine: served in dev, emitted as ort/* in the build (see scripts/ortWasmPlugin.mjs).
    plugins: [brandingHtmlPlugin(), react(), ortWasmPlugin(__dirname)],
    // The Whisper engine is a module worker with dynamic imports (code-splitting); Vite's default
    // worker format (iife) cannot build that, so bundle workers as ES modules.
    worker: { format: 'es' },
    build: {
      rollupOptions: {
        // Renderer code imports the `@bible/core` barrel, which also re-exports
        // Node-only modules (contentDigest -> node:crypto, the codecs ->
        // node:zlib, ...). Vite stubs those builtins for the browser as empty
        // modules, so rollup would fail on their named imports ("createHash is
        // not exported by __vite-browser-external"). Nothing in the renderer
        // calls that code; it is tree-shaken, and if it were ever reached it
        // would hit `undefined` at the call site. Shim the missing exports
        // rather than splitting the barrel.
        shimMissingExports: true,
        input: {
          index: resolve(__dirname, 'index.html'),
          detached: resolve(__dirname, 'detached.html')
        },
        external: ['better-sqlite3-multiple-ciphers']
      }
    }
  }
});

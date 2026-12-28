/**
 * Unified configuration loader.
 *
 * Loads `site-config.json` when present; falls back to the legacy separate
 * config files (`server-config.json`, `settings.json`, `search-pipeline.json`)
 * for backward compatibility.
 */

import { resolve } from 'path';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { loadSiteSettings, type SiteSettings } from './siteSettings.js';
import { logger } from './utils/logger.js';
import { AudioBible, RemoteSemantic } from '@bible/core';
import type { SearchPipelineConfig, ScoringConfig } from '@bible/core';
import { parseUsageStatsConfig, type UsageStatsConfig } from './modules/usage-stats/config.js';
import { createFeatureFlags, parseFlagOverrides, type FeatureFlagName, type FeatureFlags } from './core.js';

// ─── Raw config shape (matches site-config.schema.json) ────────────────

interface AuthConfig {
  enabled?: boolean;
  passwordHash?: string;
  password?: string;
}

interface FeaturesConfig {
  tagGraph?: boolean;
  /** Enable the genealogy explorer. Default false; requires `tagGraph` to be true. */
  genealogy?: boolean;
  /** Show the Timeline explorer tab (with no timeline module installed it shows an install hint). Default false. */
  timeline?: boolean;
  /** Show the Quiz tab (questions on a passage; with no quiz module installed it shows a hint). Default false. */
  quiz?: boolean;
  /** Show Explore (guided tours that earn badges). Default false. */
  explore?: boolean;
  semanticSearch?: boolean;
  /**
   * Enable the PWA (manifest, install, service worker). Default false.
   * Off serves the kill-switch worker at /sw.js and hides the manifest.
   * The `FEATURE_PWA` environment variable (1/0) overrides this.
   */
  pwa?: boolean;
  /**
   * How a newer build reaches a page that stays open: `silent` reloads by
   * itself (default), `prompt` shows a banner and lets the user choose.
   */
  pwaUpdate?: 'silent' | 'prompt';
  /** Allow users to manually mark modules for offline use. Default false. */
  offlineDownloads?: boolean;
  /**
   * Automatically cache a lite copy of a translation in the browser the first
   * time it is read. Default true. Turning it off keeps every visitor from
   * pulling several MB per translation — worth it for a deployment on metered
   * bandwidth, and for tests, which would otherwise repeat the download and the
   * OPFS import in every fresh browser context.
   */
  offlineAutoDownload?: boolean;
  /**
   * Show the Audio Bible controls (Listen button, player, Audio settings).
   * Default false: the feature needs recordings under `<data dir>/audio/v1`
   * and/or a TTS engine whose runtime and voice files are hosted, so it is
   * for the operator to switch on once one of those exists.
   */
  audio?: boolean;
}

/**
 * The `audio` block. `dir` (default `audio`, relative to the data directory)
 * is where recordings (`v1/...`) and TTS engine files (`tts/...`) live and is
 * served at `/audio`. Everything else is the client-facing configuration, which
 * `AudioBible.parseAudioSiteConfig` validates; see its doc comment.
 */
interface AudioBlockConfig {
  dir?: string;
  base?: string;
  recorded?: boolean;
  tts?: { engines?: unknown[] };
}

/** The `assets` block. `dir` (default `assets`, relative to the data directory) is served at `/assets/v1`. */
interface AssetsBlockConfig {
  dir?: string;
}

interface OfflineConfig {
  staleDays?: number;
}

interface SearchConfig {
  pipelineConfigPath?: string;
  hybrid?: boolean;
  minScore?: number;
  /**
   * Where semantic ("Ideas") search runs:
   *  - 'server'  → server builds the embedding pipeline (uses significant RAM)
   *  - 'browser' → clients run search locally (Web Worker + downloaded model/index); server stays lean
   *  - 'off'     → semantic search disabled
   *  - 'remote'  → the hosted bibsearch service (see `remote`); no pipeline is built here
   * Defaults to 'browser'. The server pipeline is only built when mode === 'server'.
   */
  mode?: 'server' | 'browser' | 'off' | 'remote';
  /** Settings for mode 'remote'. A missing or invalid `url` turns semantic search off. */
  remote?: { url?: string; via?: 'browser' | 'server'; apiKey?: string };
}

/** Resolved `search.remote`: `url` has no trailing slash. `via` defaults to 'server'. */
export interface RemoteSearchSettings {
  url: string;
  via: 'browser' | 'server';
  apiKey?: string;
}

interface PrivacyConfig {
  /**
   * Privacy posture.
   *  - "strict" (default): session-only auth cookies, in-memory rate limiting,
   *    logger refuses to write IPs/user-agents/client-identifying data to disk.
   *  - "relaxed": persistent auth cookies, request-level details may be logged.
   *    Opt-in for operators who want convenience over minimizing data footprint.
   */
  mode?: 'strict' | 'relaxed';
}

interface UiConfig {
  defaultTheme?: string;
  visibleThemes?: string[];
  visibleFonts?: string[];
  /** Default Bible module abbreviation (e.g., "KJV"). */
  defaultModule?: string;
  /** Default display mode: 'standard', 'reading', or 'study'. */
  defaultDisplayMode?: string;
  /** Panes to disable (e.g., ['dictionary', 'interlinear']). */
  disabledPanes?: string[];
}

export interface VerseHoverConfig {
  /** Serve /vh without the password gate. Default false. */
  public?: boolean;
  /** Directory of generated static Bible JSON. Default `<dataDir>/vh-data`. */
  dataDir?: string;
}

/** The raw `accounts` block: settings only. Whether accounts are on is the `accounts` feature flag. */
interface AccountsBlockConfig {
  publicUrl?: string;
  signupOpen?: boolean;
  quotaMB?: number;
  /** Largest note (record content) that syncs, in KiB (default 1024). */
  maxRecordKB?: number;
  minAge?: number;
  termsUrl?: string;
  privacyUrl?: string;
  /** Extra origins allowed to make cookie-authenticated writes, besides the origin of `publicUrl`. */
  allowedOrigins?: string[];
  /** Key file for the master secret (alternative to the `KTH_ACCOUNTS_MASTER_KEY` environment variable); must be outside `apps/web/data`. */
  masterKeyFile?: string;
  /** Recoverable mode (default true): the server keeps an escrow wrap of each account key. */
  recoverable?: boolean;
  /** Allow sign-up with a username and no email (default true). */
  allowUsernameOnly?: boolean;
  /** Days of server-side version history (default 30; 0 = off). */
  historyDays?: number;
  /** Version-history budget per account in MB (default: the quota). */
  historyMB?: number;
  email?: {
    allowConsoleOnPublicHost?: boolean;
    kind?: string;
    host?: string;
    port?: number;
    secure?: boolean;
    user?: string;
    pass?: string;
    from?: string;
  };
}

/** The `server` block: settings for the HTTP server itself. */
interface ServerBlockConfig {
  /** Express `trust proxy` (boolean, hop count, or a subnet list). Unset: TRUST_PROXY, else 'loopback'. */
  trustProxy?: unknown;
}

/** Normalized `accounts` settings (secrets included: never send to a client, never log). */
export interface AccountsSettings {
  publicUrl: string;
  signupOpen: boolean;
  quotaBytes?: number;
  /** Largest note that syncs, in KiB; range-checked when the sync server is built. */
  maxRecordKB?: number;
  minAge?: number;
  termsUrl?: string;
  privacyUrl?: string;
  allowedOrigins: string[];
  /** Path of the master key file (not a secret itself; the key is). */
  masterKeyFile?: string;
  recoverable?: boolean;
  allowUsernameOnly?: boolean;
  historyDays?: number;
  historyMB?: number;
  email: {
    /** Console mail with a non-loopback `publicUrl` (test sites; logs a warning at start). */
    allowConsoleOnPublicHost?: boolean;
    kind: 'console' | 'smtp';
    host?: string;
    port?: number;
    secure?: boolean;
    user?: string;
    pass?: string;
    from?: string;
  };
}

/** Express's `trust proxy` setting. */
export type TrustProxySetting = boolean | number | string | string[];

/**
 * Validates a configured `trust proxy` value; undefined for anything else (so a typo never silently
 * widens trust). Accepts a boolean, a non-negative hop count, a subnet string ("loopback, 10.0.0.0/8")
 * or a non-empty list of such strings.
 */
export function parseTrustProxy(value: unknown): TrustProxySetting | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? value : undefined;
  if (typeof value === 'string') return value.trim() ? value.trim() : undefined;
  if (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string' && v.trim())) {
    return value.map((v: string) => v.trim());
  }
  return undefined;
}

interface RawSiteConfig {
  $schema?: string;
  server?: ServerBlockConfig;
  accounts?: AccountsBlockConfig;
  auth?: AuthConfig;
  features?: FeaturesConfig;
  audio?: AudioBlockConfig;
  /** The `usageStats` block (web usage stats). Parsed by `parseUsageStatsConfig`; never sent to clients. */
  usageStats?: unknown;
  assets?: AssetsBlockConfig;
  modules?: SiteSettings;
  commentaryPopularity?: Record<string, number>;
  offline?: OfflineConfig;
  search?: SearchConfig;
  ui?: UiConfig;
  /** Feature module id -> boolean. See `SiteConfig.featureModules`. */
  featureModules?: Record<string, unknown>;
  /** Site banners. See `SiteConfig.banners`. */
  banners?: unknown;
  privacy?: PrivacyConfig;
  verseHover?: VerseHoverConfig;
  desktopReports?: DesktopReportsConfig;
  /** The `explore` block. Server-side only: never part of `getClientConfig`. */
  explore?: ExploreBlockConfig;
  repoUrl?: string;
  docsUrl?: string;
}

export type PrivacyMode = 'strict' | 'relaxed';

/**
 * Settings for `/api/desktop-report`, where the desktop app's queued reports
 * land. There is no `enabled` flag: the route is always mounted, because the
 * desktop uploader has no way to discover that a deployment has turned it off
 * and would simply retry a 404 forever. Leaving `token` empty accepts reports
 * from any build; setting it accepts only builds compiled with the matching
 * `BIBLE_DIAGNOSTICS_TOKEN`.
 */
interface DesktopReportsConfig {
  token?: string;
}

/**
 * Settings for the Explore server module. `testingKey` turns on the testing switch (every wait and the daily limit
 * skipped) for a browser that presents it at `POST /api/explore/testing`. Empty or missing = off. It is a secret:
 * never logged, never sent to a client.
 */
interface ExploreBlockConfig {
  testingKey?: string;
}

/**
 * Every web feature module id a site config may switch (the manifest ids of
 * `apps/web/src/modules` and `apps/web/server/modules`). Used only to warn about typos.
 */
export const KNOWN_FEATURE_MODULE_IDS: readonly string[] = [
  'audio', 'downloads', 'explore', 'games', 'genealogy', 'keyword-marks', 'measures', 'memory',
  'notifications', 'present', 'quiz', 'similar', 'timeline', 'usage-stats', 'word-study', 'xref-graph',
];

/** Text that is one string or a language code -> string map. */
export type LocalizedText = string | Record<string, string>;

export interface SiteBanner {
  id: string;
  message: LocalizedText;
  /** CSS background color (hex, rgb[a], hsl[a] or a color name). */
  color?: string;
  /** CSS text color; the client picks black or white by contrast when absent. */
  textColor?: string;
  dismissible: boolean;
  link?: { url: string; label: LocalizedText };
}

function cleanText(v: unknown): LocalizedText | undefined {
  if (typeof v === 'string') return v.trim() ? v : undefined;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const out: Record<string, string> = {};
    for (const [k, t] of Object.entries(v)) if (typeof t === 'string' && t.trim()) out[k] = t;
    return Object.keys(out).length ? out : undefined;
  }
  return undefined;
}

const SAFE_COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([0-9.,%\s/deg-]+\)|[a-z]{3,30})$/i;
const cleanColor = (v: unknown): string | undefined => (typeof v === 'string' && SAFE_COLOR.test(v.trim()) ? v.trim() : undefined);

// ─── Defaults ───────────────────────────────────────────────────────────

const DEFAULT_STALE_DAYS = 15;
const DEFAULT_MIN_SCORE = 0.15;

// ─── SiteConfig ─────────────────────────────────────────────────────────

/** `1`/`true` or `0`/`false` from the environment; undefined when unset or unrecognised. */
function envFlag(name: string): boolean | undefined {
  const v = process.env[name]?.toLowerCase();
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return undefined;
}

export class SiteConfig {
  private readonly raw: RawSiteConfig;
  private readonly dataDir: string;
  private readonly appStateDir: string;
  private _flags: FeatureFlags | undefined;
  private _banners: SiteBanner[] | undefined;
  private _featureModules: Record<string, boolean> | undefined;
  private readonly configSource: 'unified' | 'legacy';
  private readonly configPath: string;
  private warnedBadRemote = false;

  /** `appStateDir` is where this instance writes its own state (default: the data directory). */
  constructor(dataDir: string, appStateDir: string = dataDir) {
    this.dataDir = dataDir;
    this.appStateDir = appStateDir;
    this.configPath = resolve(dataDir, 'site-config.json');

    if (existsSync(this.configPath)) {
      const parsed = this.loadJson(this.configPath);
      // Present but unreadable: what the operator switched off is unknown, so switch every
      // optional module off rather than showing features this site had hidden.
      this.raw = parsed ?? { featureModules: Object.fromEntries(KNOWN_FEATURE_MODULE_IDS.map((id) => [id, false])) };
      if (!parsed) logger.error('site-config.json could not be read; all optional feature modules are off until it is fixed.');
      this.configSource = 'unified';
      logger.info('Loaded unified site-config.json');
      // A partial unified config (e.g. one holding only `auth`) must not blank out
      // the whole module list. Fall back to legacy settings.json for the modules
      // section when the unified file doesn't define one.
      if (!this.raw.modules) {
        const legacyModules = loadSiteSettings(this.dataDir);
        if (legacyModules) {
          this.raw.modules = legacyModules;
          logger.info('site-config.json has no "modules" section; using settings.json for module visibility.');
        }
      }
    } else {
      this.raw = this.buildFromLegacy();
      this.configSource = 'legacy';
    }
  }

  // ── Typed getters ───────────────────────────────────────────────────

  get auth(): { enabled: boolean; passwordHash?: string; password?: string } {
    return {
      enabled: this.raw.auth?.enabled !== false,
      passwordHash: this.raw.auth?.passwordHash,
      password: this.raw.auth?.password,
    };
  }

  get features(): { tagGraph: boolean; semanticSearch: boolean; pwa: boolean; pwaUpdate: 'silent' | 'prompt'; offlineDownloads: boolean; offlineAutoDownload: boolean; audio: boolean } {
    return {
      tagGraph: this.raw.features?.tagGraph === true,
      semanticSearch: this.raw.features?.semanticSearch === true,
      // Default false: a service worker is opt-in per deployment.
      pwa: envFlag('FEATURE_PWA') ?? this.raw.features?.pwa === true,
      pwaUpdate: this.raw.features?.pwaUpdate === 'prompt' ? 'prompt' : 'silent',
      offlineDownloads: this.raw.features?.offlineDownloads === true, // default false
      offlineAutoDownload: this.raw.features?.offlineAutoDownload !== false, // default true
      // The shared flag resolver: site config, then BIBLE_FEATURE_FLAGS in development.
      audio: this.flags.isEnabled('audio'),
    };
  }

  /**
   * Audio Bible settings. `client` is the normalized block sent to browsers;
   * `dir` is the absolute directory served at `/audio`; `externalOrigins` are
   * the remote origins that must be added to the Content-Security-Policy (empty
   * unless the operator points recordings or engine files at another host).
   */
  get audio(): { enabled: boolean; dir: string; client: AudioBible.AudioSiteConfig; externalOrigins: string[] } {
    const block = this.raw.audio ?? {};
    const client = AudioBible.parseAudioSiteConfig(block);
    const enabled = this.isEnabled('audio');
    return {
      enabled,
      dir: resolve(this.dataDir, typeof block.dir === 'string' && block.dir ? block.dir : 'audio'),
      client,
      externalOrigins: enabled ? AudioBible.audioExternalOrigins(client) : [],
    };
  }

  /**
   * `server.trustProxy`: undefined when not configured or invalid (the host then uses TRUST_PROXY or
   * loopback, see `applyTrustProxy`).
   */
  get trustProxy(): TrustProxySetting | undefined {
    return parseTrustProxy(this.raw.server?.trustProxy);
  }

  /** `accounts` block, normalized. "Enabled" is the `accounts` feature flag, not a field here. */
  get accounts(): AccountsSettings {
    const a = this.raw.accounts ?? {};
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const e = a.email ?? {};
    return {
      publicUrl: str(a.publicUrl) ?? '',
      signupOpen: a.signupOpen !== false,
      quotaBytes: typeof a.quotaMB === 'number' && a.quotaMB > 0 ? Math.floor(a.quotaMB * 1024 * 1024) : undefined,
      maxRecordKB: typeof a.maxRecordKB === 'number' ? a.maxRecordKB : undefined,
      minAge: typeof a.minAge === 'number' && Number.isInteger(a.minAge) && a.minAge >= 0 ? a.minAge : undefined,
      termsUrl: str(a.termsUrl),
      privacyUrl: str(a.privacyUrl),
      allowedOrigins: Array.isArray(a.allowedOrigins)
        ? a.allowedOrigins.filter((o): o is string => typeof o === 'string' && !!o.trim()).map((o) => o.trim())
        : [],
      masterKeyFile: str(a.masterKeyFile),
      recoverable: a.recoverable !== false,
      allowUsernameOnly: a.allowUsernameOnly !== false,
      historyDays: typeof a.historyDays === 'number' ? a.historyDays : undefined,
      historyMB: typeof a.historyMB === 'number' ? a.historyMB : undefined,
      email: {
        allowConsoleOnPublicHost: e.allowConsoleOnPublicHost === true,
        kind: e.kind === 'smtp' ? 'smtp' : 'console',
        host: str(e.host),
        port: typeof e.port === 'number' ? e.port : undefined,
        secure: typeof e.secure === 'boolean' ? e.secure : undefined,
        user: str(e.user),
        pass: typeof e.pass === 'string' ? e.pass : undefined,
        from: str(e.from),
      },
    };
  }

  /**
   * Usage stats settings (the operator token and allow-list stay on the server: this is
   * never part of `getClientConfig`). Whether the module runs is `isEnabled('usageStats')`.
   */
  get usageStats(): { config: UsageStatsConfig; warnings: string[] } {
    return parseUsageStatsConfig(this.raw.usageStats, { dataDir: this.dataDir, appStateDir: this.appStateDir });
  }

  /** Asset store: `dir` is the absolute directory served at `/assets/v1` (always mounted; empty just 404s). */
  get assets(): { dir: string } {
    const block = this.raw.assets ?? {};
    return { dir: resolve(this.dataDir, typeof block.dir === 'string' && block.dir ? block.dir : 'assets') };
  }

  /**
   * Typed feature flags: site config `features` over each flag's declared default (see
   * `FEATURE_FLAGS` in `@bible/core/browser`). `BIBLE_FEATURE_FLAGS` ("audio,-pwa" or a
   * JSON object) overrides them for local development; it is ignored when
   * `NODE_ENV=production`.
   */
  get flags(): FeatureFlags {
    if (!this._flags) {
      this._flags = createFeatureFlags({
        // Recite needs Memory's personal data, which the web build lacks until accounts exist: off unless the site says otherwise.
        site: () => ({ recite: false, ...(this.raw.features as Record<string, unknown> | undefined) }),
        overrides: () =>
          process.env.NODE_ENV === 'production'
            ? undefined
            : parseFlagOverrides(process.env.BIBLE_FEATURE_FLAGS),
      });
    }
    return this._flags;
  }

  /** `isEnabled('audio')`: the one way server code asks about a feature. */
  isEnabled(name: FeatureFlagName): boolean {
    return this.flags.isEnabled(name);
  }

  /**
   * `featureModules`: module id -> boolean, read once. Non-boolean values are
   * dropped with a warning; unknown ids are kept (the module table is the judge)
   * but warned about. Only `false` switches a module off in production; `true`
   * never overrides a module's own flag or requirements (see `loadServerModules`).
   */
  get featureModules(): Record<string, boolean> {
    if (this._featureModules) return this._featureModules;
    const out: Record<string, boolean> = {};
    const raw = this.raw.featureModules;
    if (raw !== undefined && (typeof raw !== 'object' || raw === null || Array.isArray(raw))) {
      logger.warn('site-config.json "featureModules" must be an object of module id -> boolean; ignoring it.');
    } else if (raw) {
      for (const [id, value] of Object.entries(raw)) {
        if (typeof value !== 'boolean') {
          logger.warn(`site-config.json featureModules.${id} is not a boolean; ignoring it.`);
          continue;
        }
        if (!KNOWN_FEATURE_MODULE_IDS.includes(id)) {
          logger.warn(`site-config.json featureModules.${id}: unknown module id (known: ${KNOWN_FEATURE_MODULE_IDS.join(', ')}).`);
        }
        out[id] = value;
      }
    }
    this._featureModules = out;
    return out;
  }

  /**
   * `banners`: validated for the client. Entries without a string `id` or a usable
   * `message` are skipped with a warning; a bad color, or a link whose URL is not
   * http(s) or a site-relative path, is dropped. Text is shown as plain text only.
   */
  get banners(): SiteBanner[] {
    if (this._banners) return this._banners;
    return (this._banners = this.parseBanners());
  }

  private parseBanners(): SiteBanner[] {
    const raw = this.raw.banners;
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      logger.warn('site-config.json "banners" must be an array; ignoring it.');
      return [];
    }
    const out: SiteBanner[] = [];
    raw.forEach((b: unknown, i) => {
      const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
      const message = cleanText(o.message);
      if (typeof o.id !== 'string' || !o.id.trim() || !message) {
        logger.warn(`site-config.json banners[${i}] needs a string "id" and a non-empty "message"; skipping it.`);
        return;
      }
      const banner: SiteBanner = { id: o.id, message, dismissible: o.dismissible === true };
      const color = cleanColor(o.color);
      const textColor = cleanColor(o.textColor);
      if (color) banner.color = color;
      else if (o.color !== undefined) logger.warn(`site-config.json banners[${i}].color is not a plain CSS color; ignoring it.`);
      if (textColor) banner.textColor = textColor;
      else if (o.textColor !== undefined) logger.warn(`site-config.json banners[${i}].textColor is not a plain CSS color; ignoring it.`);
      const l = o.link as Record<string, unknown> | undefined;
      const label = cleanText(l?.label);
      if (l && typeof l.url === 'string' && label && /^(https?:\/\/|\/(?![\/\\]))/i.test(l.url.trim())) {
        banner.link = { url: l.url.trim(), label };
      } else if (l !== undefined) {
        logger.warn(`site-config.json banners[${i}].link needs an http(s) or site-relative "url" and a "label"; ignoring it.`);
      }
      out.push(banner);
    });
    return out;
  }

  get modules(): SiteSettings | null {
    return this.raw.modules ?? null;
  }

  get commentaryPopularity(): Record<string, number> | undefined {
    return this.raw.commentaryPopularity;
  }

  get offline(): { staleDays: number } {
    return {
      staleDays: typeof this.raw.offline?.staleDays === 'number'
        ? this.raw.offline.staleDays
        : DEFAULT_STALE_DAYS,
    };
  }

  /**
   * `search.remote` resolved, or null unless mode is 'remote' with a usable http(s) URL.
   * The URL and key stay on the server when `via` is 'server'.
   */
  get searchRemote(): RemoteSearchSettings | null {
    if (this.raw.search?.mode !== 'remote') return null;
    const r = this.raw.search.remote;
    const url = typeof r?.url === 'string' ? r.url.trim() : '';
    let parsed: URL | null = null;
    try { parsed = url ? new URL(url) : null; } catch { parsed = null; }
    if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
      if (!this.warnedBadRemote) {
        this.warnedBadRemote = true;
        logger.warn("search.mode is 'remote' but search.remote.url is missing or not an http(s) URL; semantic search is off.");
      }
      return null;
    }
    return {
      url: url.replace(/\/+$/, ''),
      via: r?.via === 'browser' ? 'browser' : 'server',
      apiKey: typeof r?.apiKey === 'string' && r.apiKey ? r.apiKey : undefined,
    };
  }

  /** The origin to allow in `connect-src`: only for remote search called from the browser. */
  get remoteSearchBrowserOrigin(): string | null {
    const r = this.searchRemote;
    return r && r.via === 'browser' ? new URL(r.url).origin : null;
  }

  get search(): { pipelineConfigPath: string; hybrid: boolean; minScore: number; mode: 'server' | 'browser' | 'off' | 'remote' } {
    const rawMode = this.raw.search?.mode;
    let mode: 'server' | 'browser' | 'off' | 'remote';
    if (rawMode === 'remote') mode = this.searchRemote ? 'remote' : 'off';
    else mode = rawMode === 'server' || rawMode === 'off' ? rawMode : 'browser';
    return {
      pipelineConfigPath: this.raw.search?.pipelineConfigPath ?? 'search-pipeline.json',
      hybrid: this.raw.search?.hybrid === true,
      minScore: typeof this.raw.search?.minScore === 'number'
        ? this.raw.search.minScore
        : DEFAULT_MIN_SCORE,
      // Default to browser-side search so the server stays lean unless explicitly opted into 'server'.
      mode,
    };
  }

  get ui(): UiConfig {
    return this.raw.ui ?? {};
  }

  get verseHover(): { public: boolean; dataDir?: string } {
    const vh = this.raw.verseHover;
    return {
      public: vh?.public === true,
      ...(typeof vh?.dataDir === 'string' && vh.dataDir ? { dataDir: vh.dataDir } : {}),
    };
  }

  get privacy(): { mode: PrivacyMode } {
    return {
      mode: this.raw.privacy?.mode === 'relaxed' ? 'relaxed' : 'strict',
    };
  }

  /**
   * Note there is deliberately no privacy switch here. Unlike `/api/feedback`,
   * the desktop report route never records a client address in either privacy
   * mode -- see the header of `server/routes/desktopReportRoutes.ts`.
   */
  get desktopReports(): { token: string } {
    return { token: this.raw.desktopReports?.token ?? '' };
  }

  /** `explore.testingKey`; empty means the testing switch is off. Trimmed; never sent to clients. */
  get explore(): { testingKey: string } {
    const k = this.raw.explore?.testingKey;
    return { testingKey: typeof k === 'string' ? k.trim() : '' };
  }

  get repoUrl(): string {
    return this.raw.repoUrl ?? '';
  }

  /**
   * URL of the external documentation website, surfaced from the Help dialog.
   * Empty means "no docs site configured" — the client renders nothing rather
   * than a dead link.
   */
  get docsUrl(): string {
    return this.raw.docsUrl ?? '';
  }

  // ── Client-safe config (no secrets) ─────────────────────────────────

  getClientConfig(): Record<string, unknown> {
    const cfg: Record<string, unknown> = {
      showTagGraph: this.features.tagGraph,
    };

    if (this.repoUrl) cfg.repoUrl = this.repoUrl;
    if (this.docsUrl) cfg.docsUrl = this.docsUrl;

    // Semantic search mode — tells the client whether to run Ideas Search locally
    // (browser Web Worker) or hit the server pipeline.
    // In 'remote' mode `remote.via` says who calls bibsearch; the URL and key go to the
    // browser only for via 'browser' (the server proxy keeps them private otherwise).
    const remote = this.searchRemote;
    if (remote) {
      cfg.search = {
        semantic: 'remote',
        remote: {
          via: remote.via,
          noticeVersion: RemoteSemantic.REMOTE_SEMANTIC_NOTICE_VERSION,
          ...(remote.via === 'browser'
            ? { url: remote.url, ...(remote.apiKey ? { apiKey: remote.apiKey } : {}) }
            : {}),
        },
      };
    } else {
      cfg.search = { semantic: this.search.mode };
    }

    // Every feature flag, resolved (site config over defaults). The dev override
    // (`BIBLE_FEATURE_FLAGS`) is included so a developer's flags reach their browser.
    // The keys above (showTagGraph, pwaEnabled, ...) stay for older clients.
    cfg.features = this.flags.all();

    // PWA feature flag. Always sent (true or false): the client must tell "off"
    // from "unknown" (an offline boot never receives this object at all).
    cfg.pwaEnabled = this.features.pwa;
    if (this.features.pwa && this.features.pwaUpdate === 'prompt') cfg.pwaUpdate = 'prompt';

    // Offline downloads feature flag
    if (this.features.offlineDownloads) cfg.offlineDownloads = true;

    // Only sent when off, so the default stays an absent key.
    if (!this.features.offlineAutoDownload) cfg.offlineAutoDownload = false;

    // Audio Bible: absent unless the operator turned it on, so a default install
    // sends the client nothing new.
    if (this.features.audio) cfg.audio = this.audio.client;

    const banners = this.banners;
    if (banners.length) cfg.banners = banners;

    const staleDays = this.offline.staleDays;
    if (staleDays !== DEFAULT_STALE_DAYS) cfg.staleDays = staleDays;

    if (this.raw.commentaryPopularity) {
      cfg.commentaryPopularity = this.raw.commentaryPopularity;
    }

    const ui = this.raw.ui;
    if (ui) {
      cfg.ui = {
        ...(ui.defaultTheme ? { defaultTheme: ui.defaultTheme } : {}),
        ...(ui.visibleThemes ? { visibleThemes: ui.visibleThemes } : {}),
        ...(ui.visibleFonts ? { visibleFonts: ui.visibleFonts } : {}),
        ...(ui.defaultModule ? { defaultModule: ui.defaultModule } : {}),
        ...(ui.defaultDisplayMode ? { defaultDisplayMode: ui.defaultDisplayMode } : {}),
        ...(ui.disabledPanes ? { disabledPanes: ui.disabledPanes } : {}),
      };
      // Only include ui key if there's actual content
      if (Object.keys(cfg.ui as object).length === 0) delete cfg.ui;
    }

    return cfg;
  }

  // ── Password hash write-back ────────────────────────────────────────

  persistAuth(hash: string): void {
    if (this.configSource === 'unified') {
      // Write back to site-config.json
      try {
        const current = this.loadJson(this.configPath) ?? {};
        current.auth = { ...current.auth, passwordHash: hash };
        delete current.auth.password;
        writeFileSync(this.configPath, JSON.stringify(current, null, 2), 'utf-8');
        // Update in-memory state
        this.raw.auth = current.auth;
        logger.info('Password hashed and saved to site-config.json');
      } catch {
        logger.warn('Could not persist password hash to site-config.json');
      }
    } else {
      // Write back to legacy server-config.json
      const legacyPath = resolve(this.dataDir, 'server-config.json');
      try {
        const current = this.loadJson(legacyPath) ?? {};
        delete current.sitePassword;
        current.sitePasswordHash = hash;
        writeFileSync(legacyPath, JSON.stringify(current, null, 2), 'utf-8');
        logger.info('Password hashed and saved to server-config.json');
      } catch {
        logger.warn('Could not persist password hash to server-config.json');
      }
    }
  }

  // ── Search pipeline loader ──────────────────────────────────────────

  getSearchPipelineConfig(): (SearchPipelineConfig & { hybrid?: boolean; minScore?: number; scoring?: ScoringConfig }) | null {
    // Only the 'server' mode builds the in-process embedding pipeline. In 'browser'/'off'
    // mode the server does no semantic heavy lifting (clients search locally), keeping RAM low.
    if (this.search.mode !== 'server') {
      logger.info(`Semantic search mode is '${this.search.mode}'; server-side pipeline not built.`);
      return null;
    }

    const configPath = process.env.SEARCH_CONFIG
      || resolve(this.dataDir, this.search.pipelineConfigPath);

    if (!existsSync(configPath)) {
      logger.info('No search pipeline config found; semantic search disabled.');
      return null;
    }

    try {
      const config = JSON.parse(readFileSync(configPath, 'utf-8'));
      return config;
    } catch (err: any) {
      logger.error(`Failed to load search config from ${configPath}:`, err.message);
      return null;
    }
  }

  // ── Legacy fallback ─────────────────────────────────────────────────

  private buildFromLegacy(): RawSiteConfig {
    const raw: RawSiteConfig = {};

    // server-config.json → auth, features, offline, repoUrl
    const serverConfigPath = resolve(this.dataDir, 'server-config.json');
    const sc = this.loadJson(serverConfigPath);
    if (sc) {
      raw.auth = {
        enabled: sc.noAuth !== true,
        passwordHash: sc.sitePasswordHash,
        password: sc.sitePassword,
      };
      raw.features = { tagGraph: sc.showTagGraph === true };
      raw.repoUrl = sc.repoUrl ?? '';
      raw.docsUrl = sc.docsUrl ?? '';
      if (typeof sc.staleDays === 'number') {
        raw.offline = { staleDays: sc.staleDays };
      }
      // Semantic search mode (server | browser | off) — lets legacy configs opt
      // back into server-side search; otherwise the getter defaults to 'browser'.
      if (sc.searchMode === 'server' || sc.searchMode === 'browser' || sc.searchMode === 'off') {
        raw.search = { mode: sc.searchMode };
      }
    }

    // settings.json → modules
    const siteSettings = loadSiteSettings(this.dataDir);
    if (siteSettings) {
      raw.modules = siteSettings;
    }

    // search-pipeline.json knobs are read on demand via getSearchPipelineConfig()
    // but extract hybrid/minScore if the pipeline config exists
    const searchConfigPath = process.env.SEARCH_CONFIG
      || resolve(this.dataDir, 'search-pipeline.json');
    if (existsSync(searchConfigPath)) {
      try {
        const pipelineCfg = JSON.parse(readFileSync(searchConfigPath, 'utf-8'));
        raw.search = raw.search ?? {};
        if (typeof pipelineCfg.hybrid === 'boolean') raw.search.hybrid = pipelineCfg.hybrid;
        if (typeof pipelineCfg.minScore === 'number') raw.search.minScore = pipelineCfg.minScore;
      } catch {
        // Non-fatal — search config may just be malformed
      }
    }

    return raw;
  }

  // ── Helpers ─────────────────────────────────────────────────────────

  private loadJson(filePath: string): any {
    if (!existsSync(filePath)) return null;
    try {
      return JSON.parse(readFileSync(filePath, 'utf-8'));
    } catch (err: any) {
      logger.error(`Failed to parse ${filePath}: ${err.message}`);
      return null;
    }
  }
}

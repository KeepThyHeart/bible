/**
 * Web module downloads on the asset store (task 0075).
 *
 * A SECOND `AssetManager` (separate from webAssets.ts's on purpose, so modules stay out of the
 * "Downloads & storage" list) over `OpfsModuleStore` and the same fetch transport. The catalog is
 * the server's `GET /api/offline/manifest` (an asset index; one `module.<safeabbr>` asset per module,
 * one `<abbr>.db.gz` file each). Committing gunzips to OPFS `modules/<abbr>.db`, which bibleWorker opens.
 *
 * The worker holds an OPFS handle on an open DB, so install (update) and remove ask the registered
 * closer (OfflineBibleProvider registers the BibleWorkerProxy) to close it first.
 */

import { AssetError, AssetManager, parseAssetIndex } from '@bible/core/browser';
import type { AssetManifest, AssetProgress } from '@bible/core/browser';
import { FetchTransport } from '../assets/FetchTransport';
import { offlineStore } from '../stores/offlineStore';
import { API_BASE } from '../utils/apiUrl';
import { OpfsModuleStore } from './OpfsModuleStore';
import { OpfsRegistryStore } from './OpfsRegistryStore';
import { PoolAssetStore, type LocalCall } from '../local/PoolAssetStore';
import { getPhoneModuleCall, storePhoneModuleCall } from '../phone/phoneBackend';

export const MODULE_ASSET_KIND = 'module';

let manager: AssetManager | null = null;
let ready: Promise<void> | null = null;
let transport: FetchTransport | null = null;
let catalog: readonly AssetManifest[] = [];
let closeDb: ((abbreviation: string) => void) | null = null;

/** Phone build: nothing larger than this (the download size) installs without an explicit `confirmLarge`. */
export const PHONE_AUTO_INSTALL_LIMIT_BYTES = 50 * 1024 * 1024;

/**
 * Phone only: route module installs through the on-device backend worker (`call` is `LocalBackendClient.call`).
 * Modules then land in the worker's sahpool (`PoolAssetStore`) and the catalog is the FULL variant. Never called on
 * the website, which keeps `OpfsModuleStore` + the lite catalog. `null` switches back (tests).
 */
export function setPhoneModuleBackend(call: LocalCall | null): void {
  storePhoneModuleCall(call);
  manager = null;
  ready = null;
  catalog = [];
}

export { getPhoneModuleCall };

/** Thrown on the phone when a module above the auto-install limit is asked for without `confirmLarge`. */
export class ModuleConfirmRequiredError extends Error {
  readonly code = 'confirm-required';
  constructor(readonly abbreviation: string, readonly sizeBytes: number, readonly storedBytes: number) {
    super(`${abbreviation} is ${Math.round(sizeBytes / 1024 / 1024)} MB; it needs an explicit confirmation to download`);
    this.name = 'ModuleConfirmRequiredError';
  }
}

export interface ModuleDownloadInfo {
  abbreviation: string;
  name: string;
  /** Bytes to download. */
  sizeBytes: number;
  /** Bytes on disk after install (0 when unknown). */
  storedBytes: number;
  /** True when the UI must show the size and get a confirmation (phone, above 50 MB). */
  needsConfirmation: boolean;
}

/** What the UI shows before a download: size and whether it needs confirmation. `undefined` if not in the catalog. */
export function moduleDownloadInfo(abbr: string): ModuleDownloadInfo | undefined {
  const manifest = findModuleManifest(abbr);
  if (!manifest) return undefined;
  const stored = manifest.meta?.storedSize;
  return {
    abbreviation: typeof manifest.meta?.abbreviation === 'string' && manifest.meta.abbreviation ? manifest.meta.abbreviation : abbr,
    name: typeof manifest.meta?.name === 'string' && manifest.meta.name ? manifest.meta.name : manifest.title,
    sizeBytes: manifest.size,
    storedBytes: typeof stored === 'number' ? stored : 0,
    needsConfirmation: getPhoneModuleCall() !== null && manifest.size > PHONE_AUTO_INSTALL_LIMIT_BYTES,
  };
}

const getTransport = (): FetchTransport => (transport ??= new FetchTransport());

/** Called once by OfflineBibleProvider so updates/removals can release the worker's file handle. */
export function setModuleDbCloser(fn: ((abbreviation: string) => void) | null): void {
  closeDb = fn;
}

function closeWorkerDb(abbr: string): void {
  try { closeDb?.(abbr); } catch { /* the worker may not exist yet */ }
}

/** Same rule as the server's `safeAbbr` (server/offline/offlineFiles.ts). */
export function moduleAssetId(abbr: string): string {
  return `${MODULE_ASSET_KIND}.${abbr.toLowerCase().replace(/[^a-z0-9._-]/g, '_')}`;
}

/**
 * The module asset manager (lazy singleton; `init()` runs once).
 * @throws AssetError('storage') when OPFS is unavailable.
 */
export function getModuleAssetManager(): AssetManager {
  if (!manager) {
    const phone = getPhoneModuleCall();
    const m = new AssetManager({
      transport: getTransport(),
      store: phone ? new PoolAssetStore(phone) : new OpfsModuleStore(),
      registry: new OpfsRegistryStore(),
    });
    m.setCatalog(catalog);
    manager = m;
    ready = m.init().catch(() => {});
  }
  return manager;
}

async function readyManager(): Promise<AssetManager> {
  const m = getModuleAssetManager();
  await ready;
  return m;
}

/** The phone installs FULL modules (`?variant=full`); the website's URL is unchanged. */
/** Resolves once the asset manager has loaded its registry (creating the manager when needed). */
export async function whenModuleAssetsReady(): Promise<void> {
  await readyManager();
}

export const moduleManifestUrl = (): string => `${API_BASE}/api/offline/manifest${getPhoneModuleCall() ? '?variant=full' : ''}`;

/**
 * Fetch the manifest and hand the module assets to the manager.
 * false on 404 (site flags off), an invalid index, offline or any failure; never throws.
 */
export async function refreshModuleCatalog(signal?: AbortSignal): Promise<boolean> {
  try {
    const url = moduleManifestUrl();
    const text = await getTransport().getText(url, signal ?? new AbortController().signal);
    if (text === null) return false;
    const parsed = parseAssetIndex(JSON.parse(text), url);
    if (parsed.rejected.some((r) => r.index === -1)) return false;
    catalog = parsed.assets.filter((a) => a.kind === MODULE_ASSET_KIND);
    if (manager) manager.setCatalog(catalog);
    return true;
  } catch {
    return false;
  }
}

/** The catalog as last refreshed (empty until a refresh succeeds). */
export function getModuleCatalog(): readonly AssetManifest[] {
  return catalog;
}

/**
 * The catalog manifest for a client-facing abbreviation. The server keys the asset id on the
 * DATABASE abbreviation while `meta.abbreviation` (and the file name) carry the client one
 * (`shortName || abbr`), so match `meta.abbreviation` first (case-insensitive), then the derived id.
 */
export function findModuleManifest(abbr: string): AssetManifest | undefined {
  const lower = abbr.toLowerCase();
  const byMeta = catalog.find((a) => {
    const m = a.meta?.abbreviation;
    return typeof m === 'string' && m.toLowerCase() === lower;
  });
  if (byMeta) return byMeta;
  const id = moduleAssetId(abbr);
  return catalog.find((a) => a.id === id);
}

export interface InstallModuleOptions {
  /** Explicit user install: never auto-evicted. Default false. */
  pinned?: boolean;
  /** Phone: the user saw the size and agreed to a download above 50 MB. */
  confirmLarge?: boolean;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
}

/**
 * Download, verify, decompress and register one module from the catalog, then record it in
 * `offlineStore`. Rejects with AssetError (`not-found` when the catalog lacks the module).
 */
export async function installModuleAsset(abbr: string, opts: InstallModuleOptions = {}): Promise<void> {
  const manifest = findModuleManifest(abbr);
  if (!manifest) throw new AssetError('not-found', `Module ${abbr} is not in the offline catalog`);
  // The canonical (client) abbreviation keys the file, the worker DB and the offlineStore entry,
  // whatever casing the caller used.
  const canonical = manifest.meta?.abbreviation;
  if (typeof canonical === 'string' && canonical) abbr = canonical;
  if (getPhoneModuleCall() && !opts.confirmLarge && manifest.size > PHONE_AUTO_INSTALL_LIMIT_BYTES) {
    const stored = manifest.meta?.storedSize;
    throw new ModuleConfirmRequiredError(abbr, manifest.size, typeof stored === 'number' ? stored : 0);
  }
  const m = await readyManager();
  const current = m.installed(manifest.id);
  // An update replaces the file the worker may hold open.
  if (current && current.version !== manifest.version) closeWorkerDb(abbr);
  let closedForCommit = false;
  const installed = await m.install(manifest, {
    pinned: opts.pinned,
    signal: opts.signal,
    onProgress: (p: AssetProgress) => {
      if (p.phase === 'committing' && !closedForCommit) {
        closedForCommit = true;
        closeWorkerDb(abbr);
      }
      opts.onProgress?.(p.loaded, p.total);
    },
  });
  const meta = (installed.meta ?? manifest.meta ?? {}) as Record<string, unknown>;
  const now = new Date().toISOString();
  const previous = offlineStore.downloadedModules.find((x) => x.abbreviation.toLowerCase() === abbr.toLowerCase());
  offlineStore.addDownloadedModule({
    abbreviation: abbr,
    name: typeof meta.name === 'string' && meta.name ? meta.name : manifest.title,
    type: typeof meta.moduleType === 'string' && meta.moduleType ? meta.moduleType : 'bible',
    sizeBytes: typeof meta.storedSize === 'number' ? meta.storedSize : installed.size,
    downloadedAt: now,
    lastUsedAt: now,
    // Pinned (explicit) installs are never auto-cleaned; a later unpinned refresh keeps that.
    autoDownloaded: opts.pinned ? false : (previous ? previous.autoDownloaded : true),
  });
}

/**
 * Keep an already-installed module on this device: pins its asset registry entry (no download when the
 * installed version is the offered one) and clears `autoDownloaded` so the 15-day cleanup skips it.
 * A legacy download (no registry entry) only gets the offlineStore flag; nothing is downloaded.
 */
export async function pinModuleAsset(abbr: string): Promise<void> {
  const manifest = findModuleManifest(abbr);
  if (manifest) {
    const m = await readyManager();
    const current = m.installed(manifest.id);
    if (current && current.version === manifest.version) {
      await installModuleAsset(abbr, { pinned: true });
      return;
    }
  }
  const lower = abbr.toLowerCase();
  const previous = offlineStore.downloadedModules.find((x) => x.abbreviation.toLowerCase() === lower);
  if (previous && previous.autoDownloaded) offlineStore.addDownloadedModule({ ...previous, autoDownloaded: false });
}

/** Close the worker DB, remove the asset (file, partials, registry entry) and the offlineStore entry. */
export async function removeModuleAsset(abbr: string): Promise<void> {
  const canonical = findModuleManifest(abbr)?.meta?.abbreviation;
  if (typeof canonical === 'string' && canonical) abbr = canonical;
  closeWorkerDb(abbr);
  try {
    const m = await readyManager();
    await m.remove(findModuleManifest(abbr)?.id ?? moduleAssetId(abbr));
  } finally {
    offlineStore.removeDownloadedModule(abbr);
  }
}

/** The worker's `local.status()` row, as far as registration needs it. */
export interface PoolModuleInfo {
  file: string;
  state?: string;
  abbreviation?: string;
  name?: string;
  type?: string;
  uuid?: string;
  language?: string;
  version?: string;
  sizeBytes: number;
}

/**
 * Phone: record a module that is already in the pool (imported from a file, or left by round 1) as installed:
 * an asset registry entry (pinned, unverified: no catalog hash exists) and the `offlineStore` entry. The registry
 * lives in OPFS, so the module is still listed after a reload. Returns false when the pool file cannot be read back.
 */
export async function adoptPoolModule(info: PoolModuleInfo): Promise<boolean> {
  const abbr = info.abbreviation || info.file.replace(/\.db$/i, '');
  const m = await readyManager();
  const manifest: AssetManifest = {
    id: moduleAssetId(abbr),
    kind: MODULE_ASSET_KIND,
    version: info.version ? `i${info.version}` : 'imported',
    title: info.name || abbr,
    license: 'unspecified',
    size: info.sizeBytes,
    allowUnverified: true,
    files: [{ path: info.file, url: `imported:${info.file}`, size: info.sizeBytes, sha256: '' }],
    meta: { moduleType: info.type ?? 'bible', abbreviation: abbr, name: info.name || abbr, languageCode: info.language, storedSize: info.sizeBytes, imported: true },
  } as AssetManifest;
  if (!(await m.adopt(manifest))) return false;
  const now = new Date().toISOString();
  offlineStore.addDownloadedModule({
    abbreviation: abbr,
    name: info.name || abbr,
    type: info.type ?? 'bible',
    sizeBytes: info.sizeBytes,
    downloadedAt: now,
    lastUsedAt: now,
    autoDownloaded: false,
  });
  return true;
}

/**
 * Phone, once per start: every usable module in the pool that the asset registry does not know (round 1's imports,
 * which were never registered) is adopted, so it is listed as installed. Never throws; returns the abbreviations added.
 */
export async function reconcilePoolModules(): Promise<string[]> {
  const call = getPhoneModuleCall();
  if (!call) return [];
  const added: string[] = [];
  try {
    const status = (await call('local', 'status', [])) as PoolModuleInfo[];
    const m = await readyManager();
    for (const info of status) {
      if (info.state !== 'ok' || !info.abbreviation) continue;
      if (m.installed(moduleAssetId(info.abbreviation))) continue;
      try {
        if (await adoptPoolModule(info)) added.push(info.abbreviation);
      } catch { /* one bad file must not stop the rest */ }
    }
  } catch { /* backend not up */ }
  return added;
}

/** Test seam. */
export function resetModuleAssetsForTests(): void {
  manager = null;
  ready = null;
  transport = null;
  catalog = [];
  closeDb = null;
  storePhoneModuleCall(null);
}

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import { sha256Hex, unwrap } from '@bible/core/browser';
import { createWasmSql } from '../userdb/createWasmSql';
import { startLocalBackend, createHashWasmSha256Factory } from '../local/localBackend.worker';
import { buildFixtures, createFakePool, initSqlite } from '../local/__tests__/fixtures';
import { createFakeOpfs, FakeFileHandle, type FakeDir } from '../testing/fakeOpfs';
import { offlineStore } from '../stores/offlineStore';
import { importModuleFromUrl } from '../phone/importModule';
import {
  PHONE_AUTO_INSTALL_LIMIT_BYTES,
  ModuleConfirmRequiredError,
  getModuleAssetManager,
  installModuleAsset,
  moduleAssetId,
  moduleDownloadInfo,
  moduleManifestUrl,
  reconcilePoolModules,
  refreshModuleCatalog,
  resetModuleAssetsForTests,
  setPhoneModuleBackend,
  whenModuleAssetsReady,
} from './moduleAssets';

let s: Awaited<ReturnType<typeof initSqlite>>;
let fixtures: Record<string, Uint8Array>;
beforeAll(async () => { s = await initSqlite(); fixtures = buildFixtures(s); }, 60_000);

// The shared fake OPFS file has no `stream()`, which PoolAssetStore uses to stream a partial into the worker.
const origGetFile = FakeFileHandle.prototype.getFile;
FakeFileHandle.prototype.getFile = async function (this: FakeFileHandle) {
  const f = await origGetFile.call(this);
  const bytes = new Uint8Array(await f.arrayBuffer());
  return Object.assign(f, { stream: () => new Blob([bytes as unknown as BlobPart]).stream() });
} as never;

let root: FakeDir;
const origStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');

beforeEach(() => {
  root = createFakeOpfs();
  Object.defineProperty(navigator, 'storage', { value: { getDirectory: async () => root }, configurable: true });
  resetModuleAssetsForTests();
  offlineStore.downloadedModules = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetModuleAssetsForTests();
  if (origStorage) Object.defineProperty(navigator, 'storage', origStorage);
  else delete (navigator as unknown as { storage?: unknown }).storage;
});

async function backend(files: Record<string, Uint8Array> = {}) {
  const pool = createFakePool(s, files);
  const b = await startLocalBackend({
    pool,
    createMainSql: () => createWasmSql(new s.oo1.DB(':memory:'), ':memory:') as never,
    sha256: () => createHashWasmSha256Factory(async () => ({ init() {}, update() {}, digest: () => new Uint8Array(32) })),
    legacyDir: async () => null,
  });
  let id = 0;
  const call = async (svc: string, op: string, args: unknown[]) => unwrap((await b.handle({ id: ++id, svc, op, args })) as never);
  return { pool, call };
}

const respond = (b: Uint8Array) => (async () => new Response(b as BodyInit)) as unknown as typeof fetch;

describe('phone import registers the module as installed', () => {
  it('lists an imported module as installed after a reload (fresh manager, same OPFS)', async () => {
    const { pool, call } = await backend();
    setPhoneModuleBackend(call);
    const r = await importModuleFromUrl('https://localhost/_picked/1', 'KJV.db', { fetch: respond(fixtures['KJV.db']) });
    expect(r.abbr).toBe('KJV');
    expect(pool.files.has('/KJV.db')).toBe(true);
    expect(getModuleAssetManager().installed(moduleAssetId('KJV'))).toMatchObject({ kind: 'module', pinned: true });
    expect(offlineStore.downloadedModules.map((m) => m.abbreviation)).toContain('KJV');

    // "Reload": every in-memory singleton is gone; the registry file in OPFS and the pool remain.
    resetModuleAssetsForTests();
    offlineStore.downloadedModules = [];
    setPhoneModuleBackend(call);
    getModuleAssetManager();
    await whenModuleAssetsReady();
    expect(getModuleAssetManager().installed(moduleAssetId('KJV'))).toBeDefined();
    expect(await reconcilePoolModules()).toEqual([]);
  });

  it('imports a gzip module and refuses a non-module without leaving anything in the pool', async () => {
    const { pool, call } = await backend();
    setPhoneModuleBackend(call);
    await importModuleFromUrl('u', 'MHC.db.gz', { fetch: respond(new Uint8Array(gzipSync(fixtures['MHC.db']))) });
    expect(pool.files.has('/MHC.db')).toBe(true);
    await expect(importModuleFromUrl('u', 'BAD.db', { fetch: respond(new TextEncoder().encode('hello, this is no database at all')) })).rejects.toMatchObject({ code: 'not_sqlite' });
    expect(pool.files.has('/BAD.db')).toBe(false);
    expect(getModuleAssetManager().installed(moduleAssetId('BAD'))).toBeUndefined();
  });

  it('reconcile adopts pool modules that round 1 left unregistered', async () => {
    const { call } = await backend({ 'KJV.db': fixtures['KJV.db'], 'MHC.db': fixtures['MHC.db'] });
    setPhoneModuleBackend(call);
    expect((await reconcilePoolModules()).sort()).toEqual(['KJV', 'MHC']);
    expect(getModuleAssetManager().installed(moduleAssetId('MHC'))).toBeDefined();
    expect(await reconcilePoolModules()).toEqual([]);
  });
});

describe('phone packs install full modules', () => {
  const index = (assets: unknown[]) => ({ schema: 'kth-asset-index/1', assets });
  const asset = (abbr: string, gz: Uint8Array, over: Record<string, unknown> = {}) => ({
    id: moduleAssetId(abbr), kind: 'module', version: 'f1', title: abbr, license: 'PD', size: gz.length,
    files: [{ path: `${abbr}.db.gz`, url: `files/${moduleAssetId(abbr)}/f1/${abbr}.db.gz?variant=full`, size: gz.length, sha256: sha256Hex(gz) }],
    meta: { moduleType: 'bible', abbreviation: abbr, name: abbr, storedSize: 1, encoding: 'gzip' }, ...over,
  });

  it('asks for ?variant=full, installs into the pool and lists the module', async () => {
    const { pool, call } = await backend();
    setPhoneModuleBackend(call);
    const gz = new Uint8Array(gzipSync(fixtures['KJV.db']));
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('/api/offline/manifest')) return new Response(JSON.stringify(index([asset('KJV', gz)])), { status: 200 });
      return new Response(gz as unknown as BodyInit, { status: 200, headers: { 'content-length': String(gz.length) } });
    }));
    expect(moduleManifestUrl()).toMatch(/\/api\/offline\/manifest\?variant=full$/);
    expect(await refreshModuleCatalog()).toBe(true);
    await installModuleAsset('KJV', { pinned: true });
    expect(urls[0]).toMatch(/manifest\?variant=full$/);
    expect(urls.some((u) => u.includes('variant=full') && u.includes('KJV.db.gz'))).toBe(true);
    expect(pool.files.has('/KJV.db')).toBe(true);
    expect(getModuleAssetManager().installed(moduleAssetId('KJV'))?.verified).toBe(true);
    expect(offlineStore.downloadedModules.map((m) => m.abbreviation)).toContain('KJV');
  });

  it('keeps the web manifest URL unchanged', () => {
    expect(moduleManifestUrl()).toMatch(/\/api\/offline\/manifest$/);
  });
});

describe('50 MB rule on the phone', () => {
  const big = (size: number) => ({
    schema: 'kth-asset-index/1',
    assets: [{
      id: 'module.bigcomm', kind: 'module', version: 'f1', title: 'Big', license: 'PD', size,
      files: [{ path: 'BIGCOMM.db.gz', url: 'files/module.bigcomm/f1/BIGCOMM.db.gz', size, sha256: 'a'.repeat(64) }],
      meta: { moduleType: 'commentary', abbreviation: 'BIGCOMM', name: 'Big Commentary', storedSize: size * 3 },
    }],
  });

  it('does not start a download above 50 MB, exposes the size, and goes ahead once confirmed', async () => {
    const { call } = await backend();
    setPhoneModuleBackend(call);
    const fetchFn = vi.fn(async (input: string) => {
      if (String(input).includes('/api/offline/manifest')) return new Response(JSON.stringify(big(PHONE_AUTO_INSTALL_LIMIT_BYTES + 1)), { status: 200 });
      return new Response('', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchFn);
    await refreshModuleCatalog();
    expect(moduleDownloadInfo('BIGCOMM')).toMatchObject({ sizeBytes: PHONE_AUTO_INSTALL_LIMIT_BYTES + 1, storedBytes: (PHONE_AUTO_INSTALL_LIMIT_BYTES + 1) * 3, needsConfirmation: true, name: 'Big Commentary' });
    const err = await installModuleAsset('BIGCOMM', { pinned: true }).catch((e) => e);
    expect(err).toBeInstanceOf(ModuleConfirmRequiredError);
    expect(err).toMatchObject({ code: 'confirm-required', sizeBytes: PHONE_AUTO_INSTALL_LIMIT_BYTES + 1 });
    // Only the manifest was requested: the module file was never touched.
    expect(fetchFn).toHaveBeenCalledTimes(1);
    // Confirmed: the download starts (it fails here because the stub has no file, which proves it was attempted).
    await expect(installModuleAsset('BIGCOMM', { pinned: true, confirmLarge: true })).rejects.not.toBeInstanceOf(ModuleConfirmRequiredError);
    expect(fetchFn.mock.calls.length).toBeGreaterThan(1);
  });

  it('exactly 50 MB is allowed, and the website never asks for confirmation', async () => {
    const { call } = await backend();
    setPhoneModuleBackend(call);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(big(PHONE_AUTO_INSTALL_LIMIT_BYTES)), { status: 200 })));
    await refreshModuleCatalog();
    expect(moduleDownloadInfo('BIGCOMM')?.needsConfirmation).toBe(false);
    setPhoneModuleBackend(null);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(big(PHONE_AUTO_INSTALL_LIMIT_BYTES * 2)), { status: 200 })));
    await refreshModuleCatalog();
    expect(moduleDownloadInfo('BIGCOMM')?.needsConfirmation).toBe(false);
  });
});

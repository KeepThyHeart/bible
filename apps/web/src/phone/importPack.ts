/**
 * Import a signed `.biblepack` (zip of `pack.json` + optional `pack.json.sig` + modules) picked on the phone.
 * Steps: verify the manifest signature (official keys; unsigned/untrusted ask "install anyway?", invalid is refused),
 * check every listed module's size and SHA-256 in a first pass that writes nothing, and only then stream each module
 * into the worker's import sessions (hashing again on the way). Any mismatch refuses the pack with the pool unchanged.
 */
import {
  MAX_PACK_MANIFEST_BYTES,
  MAX_PACK_SIGNATURE_BYTES,
  OFFICIAL_PUBLIC_KEYS,
  PACK_MANIFEST_FILENAME,
  PACK_SIGNATURE_FILENAME,
  parsePackManifest,
  verifyPackManifestSignatureAsync,
  type Ed25519,
  type PackManifest,
  type PackSignatureStatus,
} from '@bible/core/browser';
import { getPhoneModuleCall } from './phoneBackend';
import { withImportLock, type LocalCall } from '../local/PoolAssetStore';
import { ImportError, importPlainStreamViaWorker, moduleAbbrFromFileName, type ImportDeps } from './importModule';
import { openZipEntry, readZipEntries, readZipEntryBytes, ZipError, type ZipEntry } from './zipReader';

export class PackImportError extends Error {
  constructor(readonly code: 'invalid' | 'declined' | 'tampered' | 'zip' | 'import', message: string) {
    super(message);
    this.name = 'PackImportError';
  }
}

export interface Sha256Hasher {
  update(chunk: Uint8Array): void;
  digestHex(): string;
}

export interface PackImportDeps {
  call?: LocalCall | null;
  adopt?: ImportDeps['adopt'];
  trustedKeys?: readonly string[];
  ed?: Ed25519;
  /** One-shot SHA-256 of the manifest digest input. */
  sha256?: (b: Uint8Array) => Promise<Uint8Array>;
  /** A fresh streaming hasher. */
  createHasher?: () => Promise<Sha256Hasher>;
  /** Asked for an unsigned or untrusted pack. Resolve true to install anyway. Default: declines. */
  confirmUnverified?: (info: { status: 'unsigned' | 'untrusted'; message: string; packName?: string }) => Promise<boolean>;
}

export interface PackImportResult {
  packId: string;
  name: string;
  status: PackSignatureStatus;
  modules: string[];
}

const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

async function defaultHasher(): Promise<Sha256Hasher> {
  const { createSHA256 } = await import('hash-wasm');
  const h = await createSHA256();
  h.init();
  return { update: (c) => { h.update(c); }, digestHex: () => h.digest('hex') };
}

async function defaultSha256(b: Uint8Array): Promise<Uint8Array> {
  const h = await defaultHasher();
  h.update(b);
  const hex = h.digestHex();
  return Uint8Array.from(hex.match(/../g)!, (x) => parseInt(x, 16));
}

async function defaultEd(): Promise<Ed25519> {
  const ed = await import('@noble/ed25519');
  return { verify: (sig, msg, pub) => ed.verifyAsync(sig, msg, pub) };
}

/** Stream an entry through a hasher; returns the byte count and hex digest. Gives up early past `limit`. */
async function hashEntry(blob: Blob, entry: ZipEntry, hasher: Sha256Hasher): Promise<{ bytes: number; hex: string }> {
  const r = (await openZipEntry(blob, entry)).getReader();
  let bytes = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    bytes += value.length;
    hasher.update(value);
  }
  return { bytes, hex: hasher.digestHex() };
}

const MODULE_NAME_RE = /\.db(\.gz)?$/i;

export const UNVERIFIED_HINT = 'Install it only if you trust where it came from.';

export async function importPackFromBlob(blob: Blob, deps: PackImportDeps = {}): Promise<PackImportResult> {
  const call = deps.call === undefined ? getPhoneModuleCall() : deps.call;
  if (!call) throw new PackImportError('import', 'Packs need the on-device library, which is not available.');
  const createHasher = deps.createHasher ?? defaultHasher;

  let entries: ZipEntry[];
  try {
    entries = await readZipEntries(blob);
  } catch (e) {
    throw new PackImportError('zip', e instanceof Error ? e.message : String(e));
  }
  const byName = new Map(entries.filter((e) => !e.isDirectory).map((e) => [e.name, e]));
  const manifestEntry = byName.get(PACK_MANIFEST_FILENAME);
  const sigEntry = byName.get(PACK_SIGNATURE_FILENAME);
  if (!manifestEntry) throw new PackImportError('invalid', 'This is not a Bible pack: it has no pack.json.');

  let manifestBytes: Uint8Array;
  let sigBytes: Uint8Array | undefined;
  try {
    manifestBytes = await readZipEntryBytes(blob, manifestEntry, MAX_PACK_MANIFEST_BYTES);
    sigBytes = sigEntry ? await readZipEntryBytes(blob, sigEntry, MAX_PACK_SIGNATURE_BYTES) : undefined;
  } catch (e) {
    throw new PackImportError('zip', e instanceof Error ? e.message : String(e));
  }

  const verdict = await verifyPackManifestSignatureAsync(
    manifestBytes,
    sigBytes,
    deps.trustedKeys ?? OFFICIAL_PUBLIC_KEYS,
    deps.ed ?? (await defaultEd()),
    deps.sha256 ?? defaultSha256,
  );
  if (verdict.status === 'invalid') throw new PackImportError('invalid', verdict.message);

  // An unsigned pack's verdict carries no manifest: parse it here, with the same shape rules.
  let manifest: PackManifest | undefined = verdict.manifest;
  if (!manifest) {
    let parsed: unknown;
    try { parsed = JSON.parse(new TextDecoder().decode(manifestBytes)); } catch (e) { throw new PackImportError('invalid', `pack.json is not valid JSON: ${(e as Error).message}`); }
    const r = parsePackManifest(parsed);
    if (!r.ok) throw new PackImportError('invalid', `pack.json is malformed: ${r.error}`);
    manifest = r.manifest;
  }

  if (verdict.status === 'unsigned' || verdict.status === 'untrusted') {
    const ok = deps.confirmUnverified ? await deps.confirmUnverified({ status: verdict.status, message: verdict.message, packName: manifest.name }) : false;
    if (!ok) throw new PackImportError('declined', 'Installation cancelled.');
  }

  // Structure: every listed module present, nothing else but the manifest files.
  const listed = new Set(manifest.modules.map((m) => m.path));
  for (const e of byName.values()) {
    if (e.name === PACK_MANIFEST_FILENAME || e.name === PACK_SIGNATURE_FILENAME) continue;
    if (!listed.has(e.name)) throw new PackImportError('tampered', `The pack contains "${e.name}", which its manifest does not list.`);
  }
  const plan: { entry: ZipEntry; mod: PackManifest['modules'][number]; abbr: string }[] = [];
  for (const mod of manifest.modules) {
    const entry = byName.get(mod.path);
    if (!entry) throw new PackImportError('tampered', `The pack is missing "${mod.path}", which its manifest lists.`);
    if (!MODULE_NAME_RE.test(mod.path)) throw new PackImportError('invalid', `"${mod.path}" is not a module file.`);
    let abbr: string;
    try { abbr = moduleAbbrFromFileName(mod.path); } catch (e) { throw new PackImportError('invalid', (e as Error).message); }
    plan.push({ entry, mod, abbr });
  }

  // Pass 1: size + hash of every module, writing nothing.
  const mismatch = (path: string, why: string) => new PackImportError('tampered', `"${path}" ${why}: the pack is damaged or has been tampered with.`);
  try {
    for (const { entry, mod } of plan) {
      const { bytes, hex } = await hashEntry(blob, entry, await createHasher());
      if (bytes !== mod.size_bytes) throw mismatch(mod.path, 'has the wrong size');
      if (hex.toLowerCase() !== mod.sha256) throw mismatch(mod.path, 'does not match its checksum');
    }
  } catch (e) {
    if (e instanceof ZipError) throw new PackImportError('zip', e.message);
    throw e;
  }

  // Pass 2: install each module, re-hashing as it streams; a late mismatch rolls back what this pack added.
  const added: string[] = [];
  const installed: string[] = [];
  try {
    await withImportLock(async () => {
      for (const { entry, mod, abbr } of plan) {
        const file = `${abbr}.db`;
        const existed = await call('local', 'has', [file]).then((v) => !!v, () => true);
        const hasher = await createHasher();
        let bytes = 0;
        const counted = (await openZipEntry(blob, entry)).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, c) { bytes += chunk.length; hasher.update(chunk); c.enqueue(chunk); },
        }));
        const gz = /\.gz$/i.test(mod.path);
        if (gz && typeof DecompressionStream !== 'function') throw new ImportError('unsupported', 'this WebView cannot unpack .gz modules');
        const plain = gz ? counted.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>) : counted;
        if (!existed) added.push(file);
        const r = await importPlainStreamViaWorker(call, plain, abbr, gz ? 0 : mod.size_bytes, { adopt: deps.adopt }, () => {
          if (bytes !== mod.size_bytes || hasher.digestHex().toLowerCase() !== mod.sha256) throw mismatch(mod.path, 'changed while it was being installed');
        });
        installed.push(r.abbr);
      }
    });
  } catch (e) {
    for (const file of added) await call('local', 'remove', [file]).catch(() => undefined);
    if (e instanceof PackImportError) throw e;
    if (e instanceof ImportError) throw new PackImportError('import', e.message);
    throw e;
  }
  return { packId: manifest.pack_id, name: manifest.name, status: verdict.status, modules: installed };
}

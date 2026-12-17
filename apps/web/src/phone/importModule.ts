/**
 * Import a Bible module file the user received (Telegram, WhatsApp, SD card) into OPFS `modules/<abbr>.db`, where the
 * offline Bible worker reads it. The file comes from the native file picker (SAF) as a same-origin URL, so its bytes
 * stream straight from the content provider into OPFS without crossing the Capacitor bridge or sitting in memory.
 *
 * Accepts a plain SQLite module (`KJV.db`) or a gzip one (`KJV.db.gz`, as the server serves them). The file is
 * checked for the SQLite header before it replaces anything.
 */

import { getPhoneModuleCall } from './phoneBackend';
import type { PoolModuleInfo } from '../offline/moduleAssets';
import { withImportLock, type LocalCall } from '../local/PoolAssetStore';
import { QUOTA_TAG, UNSUPPORTED_TAG, hasTag, isQuotaError, stripTag } from '../local/errors';

const SQLITE_MAGIC = 'SQLite format 3\u0000';

export class ImportError extends Error {
  constructor(readonly code: 'name' | 'not_sqlite' | 'unsupported' | 'read' | 'quota' | 'too_large', message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

/** "KJV.db.gz" -> "KJV". Only letters, digits, `_` and `-` survive; anything else is refused. */
export function moduleAbbrFromFileName(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.(gz|db|sqlite|sqlite3)$/i, '').replace(/\.(db|sqlite|sqlite3)$/i, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(base)) throw new ImportError('name', `"${fileName}" is not a usable module file name`);
  return base;
}

export interface ImportDeps {
  fetch?: typeof fetch;
  getRoot?: () => Promise<FileSystemDirectoryHandle>;
  /** The on-device backend's call. Default: the one registered with `setPhoneModuleBackend`; with none, the round-1 OPFS path. */
  call?: LocalCall | null;
  /** Registers the imported pool file as installed. Default: `adoptPoolModule` (loaded on demand). */
  adopt?: (info: PoolModuleInfo) => Promise<boolean>;
}

export interface ImportResult {
  abbr: string;
  bytes: number;
}

const SLICE = 1024 * 1024;

/**
 * Phone path: stream the picked file (unpacked when gzip) through the worker's import calls, one acknowledged 1 MiB
 * chunk at a time, then register the module as installed. The worker checks the SQLite header and the module identity.
 */
function importViaWorker(call: LocalCall, url: string, abbr: string, deps: ImportDeps): Promise<ImportResult> {
  // One import at a time on the worker: queue behind catalogue installs and other picks.
  return withImportLock(() => importViaWorkerNow(call, url, abbr, deps));
}

/** The worker's refusal of a file, as the importer's own error. */
function mapWorkerError(e: unknown): unknown {
  if (e instanceof ImportError) return e;
  const message = e instanceof Error ? e.message : String(e);
  if (hasTag(e, UNSUPPORTED_TAG)) return new ImportError('unsupported', stripTag(message));
  if (isQuotaError(e)) return new ImportError('quota', stripTag(message).replace(QUOTA_TAG, '') || 'Storage is full');
  return e;
}

async function importViaWorkerNow(call: LocalCall, url: string, abbr: string, deps: ImportDeps): Promise<ImportResult> {
  const doFetch = deps.fetch ?? fetch;
  const res = await doFetch(url);
  if (!res.ok || !res.body) throw new ImportError('read', `cannot read the file (HTTP ${res.status})`);
  const reader = res.body.getReader();
  const first = await reader.read();
  if (first.done || !first.value || first.value.length < 2) throw new ImportError('not_sqlite', 'the file is empty');
  const gz = first.value[0] === 0x1f && first.value[1] === 0x8b;
  if (gz && typeof DecompressionStream !== 'function') throw new ImportError('unsupported', 'this WebView cannot unpack .gz files; send the plain .db file');
  const raw = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(first.value); },
    async pull(c) {
      const n = await reader.read();
      if (n.done) c.close(); else c.enqueue(n.value);
    },
    cancel() { return reader.cancel(); },
  });
  const plain: ReadableStream<Uint8Array> = gz ? raw.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>) : raw;
  const length = Number(res.headers?.get?.('content-length'));
  return importPlainStreamViaWorker(call, plain, abbr, !gz && length > 0 ? length : 0, deps);
}

/**
 * Shared by the file importer and the `.biblepack` importer: stream an already-unpacked module (SQLite bytes) through
 * the worker's import calls and register it. Caller holds `withImportLock`. `beforeEnd` runs after the last chunk is
 * sent and before the module is committed: throw there to abort (nothing is installed).
 */
export async function importPlainStreamViaWorker(
  call: LocalCall,
  plain: ReadableStream<Uint8Array>,
  abbr: string,
  sizeHint: number,
  deps: Pick<ImportDeps, 'adopt'>,
  beforeEnd?: () => void | Promise<void>,
): Promise<ImportResult> {
  const file = `${abbr}.db`;
  const { handle } = (await call('local', 'importBegin', sizeHint > 0 ? [file, sizeHint] : [file]).catch((e) => { throw mapWorkerError(e); })) as { handle: number };
  let bytes = 0;
  let info: PoolModuleInfo;
  try {
    const r = plain.getReader();
    let checked = false;
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      if (!checked) {
        checked = true;
        if (new TextDecoder('latin1').decode(value.subarray(0, SQLITE_MAGIC.length)) !== SQLITE_MAGIC) throw new ImportError('not_sqlite', 'this is not a Bible module (no SQLite header)');
      }
      for (let at = 0; at < value.length; at += SLICE) {
        const part = value.slice(at, at + SLICE);
        bytes += part.length;
        await call('local', 'importChunk', [handle, part]);
      }
    }
    if (!checked) throw new ImportError('not_sqlite', 'the file is empty');
    await beforeEnd?.();
    info = (await call('local', 'importEnd', [handle])) as PoolModuleInfo;
  } catch (e) {
    await call('local', 'importAbort', [handle]).catch(() => undefined);
    throw mapWorkerError(e);
  }
  // The pool holds the module now; this records it as installed (survives a reload) or says why it cannot be.
  const adopt = deps.adopt ?? (await import('../offline/moduleAssets')).adoptPoolModule;
  const ok = await adopt({ ...info, file: info.file ?? file, sizeBytes: info.sizeBytes ?? bytes });
  if (!ok) throw new ImportError('read', 'the module was stored but could not be registered');
  return { abbr: info.abbreviation || abbr, bytes };
}

export async function importModuleFromUrl(url: string, fileName: string, deps: ImportDeps = {}): Promise<ImportResult> {
  const abbr = moduleAbbrFromFileName(fileName);
  const call = deps.call === undefined ? getPhoneModuleCall() : deps.call;
  if (call) return importViaWorker(call, url, abbr, deps);
  const doFetch = deps.fetch ?? fetch;
  const root = await (deps.getRoot ?? (() => navigator.storage.getDirectory()))();
  const modules = await root.getDirectoryHandle('modules', { create: true });

  const res = await doFetch(url);
  if (!res.ok || !res.body) throw new ImportError('read', `cannot read the file (HTTP ${res.status})`);
  const reader = res.body.getReader();
  const first = await reader.read();
  if (first.done || !first.value || first.value.length < 2) throw new ImportError('not_sqlite', 'the file is empty');

  const gz = first.value[0] === 0x1f && first.value[1] === 0x8b;
  if (gz && typeof DecompressionStream !== 'function') throw new ImportError('unsupported', 'this WebView cannot unpack .gz files; send the plain .db file');

  const raw = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(first.value); },
    async pull(c) {
      const n = await reader.read();
      if (n.done) c.close(); else c.enqueue(n.value);
    },
    cancel() { return reader.cancel(); },
  });
  const plain: ReadableStream<Uint8Array> = gz ? raw.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>) : raw;

  const tmpName = `${abbr}.db.import`;
  const tmp = await modules.getFileHandle(tmpName, { create: true });
  const writable = await tmp.createWritable();
  let bytes = 0;
  let checked = false;
  try {
    const r = plain.getReader();
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      if (!checked) {
        checked = true;
        const head = new TextDecoder('latin1').decode(value.subarray(0, SQLITE_MAGIC.length));
        if (head !== SQLITE_MAGIC) throw new ImportError('not_sqlite', 'this is not a Bible module (no SQLite header)');
      }
      bytes += value.length;
      await writable.write(value as Uint8Array<ArrayBuffer>);
    }
    if (!checked) throw new ImportError('not_sqlite', 'the file is empty');
    await writable.close();
  } catch (e) {
    await writable.abort?.().catch(() => undefined);
    await modules.removeEntry(tmpName).catch(() => undefined);
    throw e;
  }

  // Replace the module: write the final file from the checked temp one (FileSystemFileHandle.move is not everywhere).
  const finalName = `${abbr}.db`;
  const move = (tmp as unknown as { move?: (name: string) => Promise<void> }).move;
  if (typeof move === 'function') {
    await modules.removeEntry(finalName).catch(() => undefined);
    await move.call(tmp, finalName);
  } else {
    const dest = await (await modules.getFileHandle(finalName, { create: true })).createWritable();
    await dest.write(await (await tmp.getFile()).arrayBuffer());
    await dest.close();
    await modules.removeEntry(tmpName).catch(() => undefined);
  }
  return { abbr, bytes };
}

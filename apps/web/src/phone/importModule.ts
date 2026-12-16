/**
 * Import a Bible module file the user received (Telegram, WhatsApp, SD card) into OPFS `modules/<abbr>.db`, where the
 * offline Bible worker reads it. The file comes from the native file picker (SAF) as a same-origin URL, so its bytes
 * stream straight from the content provider into OPFS without crossing the Capacitor bridge or sitting in memory.
 *
 * Accepts a plain SQLite module (`KJV.db`) or a gzip one (`KJV.db.gz`, as the server serves them). The file is
 * checked for the SQLite header before it replaces anything.
 */

const SQLITE_MAGIC = 'SQLite format 3\u0000';

export class ImportError extends Error {
  constructor(readonly code: 'name' | 'not_sqlite' | 'unsupported' | 'read', message: string) {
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
}

export interface ImportResult {
  abbr: string;
  bytes: number;
}

export async function importModuleFromUrl(url: string, fileName: string, deps: ImportDeps = {}): Promise<ImportResult> {
  const abbr = moduleAbbrFromFileName(fileName);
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

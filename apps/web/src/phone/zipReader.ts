/**
 * Minimal streaming zip reader for `.biblepack` files on the phone. Reads the central directory from a `Blob` (which
 * Chromium backs with disk, so a multi-hundred-MB pack is never held in memory) and streams entries by slicing it.
 * Supports stored (0) and deflate (8) entries. Refuses zip64, encrypted entries, `..`/absolute/backslash names and
 * duplicate names.
 */

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

export interface ZipEntry {
  name: string;
  /** 0 = stored, 8 = deflate. */
  method: number;
  compressedSize: number;
  size: number;
  /** Offset of the local file header. */
  offset: number;
  isDirectory: boolean;
}

const EOCD_SIG = 0x06054b50;
const CDIR_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const EOCD_MIN = 22;
const MAX_ENTRIES = 5000;

async function readBytes(blob: Blob, start: number, end: number): Promise<DataView> {
  const buf = await blob.slice(start, end).arrayBuffer();
  return new DataView(buf);
}

function checkName(name: string): void {
  if (!name || name.startsWith('/') || name.includes('\\') || /^[A-Za-z]:/.test(name) || name.includes('\0')) throw new ZipError(`unsafe entry name "${name}"`);
  if (name.split('/').some((s, i, a) => s === '..' || s === '.' || (s === '' && i !== a.length - 1))) throw new ZipError(`unsafe entry name "${name}"`);
}

export async function readZipEntries(blob: Blob): Promise<ZipEntry[]> {
  if (blob.size < EOCD_MIN) throw new ZipError('this is not a zip file');
  const tailLen = Math.min(blob.size, EOCD_MIN + 0xffff);
  const tail = await readBytes(blob, blob.size - tailLen, blob.size);
  let eocd = -1;
  for (let i = tailLen - EOCD_MIN; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('this is not a zip file');
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOffset = tail.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError('zip64 archives are not supported');
  if (count > MAX_ENTRIES) throw new ZipError('too many entries in the archive');
  if (cdOffset + cdSize > blob.size) throw new ZipError('the zip directory is damaged');
  const cd = await readBytes(blob, cdOffset, cdOffset + cdSize);
  const bytes = new Uint8Array(cd.buffer);
  const dec = new TextDecoder('utf-8');
  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== CDIR_SIG) throw new ZipError('the zip directory is damaged');
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    const compressedSize = cd.getUint32(p + 20, true);
    const size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    const offset = cd.getUint32(p + 42, true);
    if (p + 46 + nameLen > cd.byteLength) throw new ZipError('the zip directory is damaged');
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1 || flags & 0x40) throw new ZipError(`entry "${name}" is encrypted`);
    if (compressedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw new ZipError('zip64 archives are not supported');
    checkName(name);
    if (seen.has(name)) throw new ZipError(`duplicate entry "${name}"`);
    seen.add(name);
    const isDirectory = name.endsWith('/');
    if (!isDirectory && method !== 0 && method !== 8) throw new ZipError(`entry "${name}" uses an unsupported compression method`);
    entries.push({ name, method, compressedSize, size, offset, isDirectory });
  }
  return entries;
}

/** The entry's unpacked bytes as a stream (stored: a slice; deflate: via DecompressionStream). */
export async function openZipEntry(blob: Blob, entry: ZipEntry): Promise<ReadableStream<Uint8Array>> {
  if (entry.offset + 30 > blob.size) throw new ZipError(`entry "${entry.name}" is damaged`);
  const head = await readBytes(blob, entry.offset, entry.offset + 30);
  if (head.getUint32(0, true) !== LOCAL_SIG) throw new ZipError(`entry "${entry.name}" is damaged`);
  const start = entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const end = start + entry.compressedSize;
  if (end > blob.size) throw new ZipError(`entry "${entry.name}" is truncated`);
  const raw = blob.slice(start, end).stream() as ReadableStream<Uint8Array>;
  if (entry.method === 0) return raw;
  if (typeof DecompressionStream !== 'function') throw new ZipError('this WebView cannot unpack compressed archives');
  return raw.pipeThrough(new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
}

/** Read a whole (small) entry, refusing more than `max` unpacked bytes. */
export async function readZipEntryBytes(blob: Blob, entry: ZipEntry, max: number): Promise<Uint8Array> {
  if (entry.size > max) throw new ZipError(`"${entry.name}" is larger than ${max} bytes`);
  const r = (await openZipEntry(blob, entry)).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    total += value.length;
    if (total > max) { await r.cancel(); throw new ZipError(`"${entry.name}" is larger than ${max} bytes`); }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

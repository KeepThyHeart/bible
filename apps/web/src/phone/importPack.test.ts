// @vitest-environment node
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { deflateRawSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PACK_MANIFEST_SIGNATURE_DOMAIN } from '@bible/core/browser';
import { importPackFromBlob, PackImportError, type PackImportDeps, type Sha256Hasher } from './importPack';
import { readZipEntries } from './zipReader';

// ---- helpers ----
const crc32 = (() => {
  const t = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  return (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
})();

function buildZip(files: { name: string; data: Uint8Array; deflate?: boolean }[]): Buffer {
  const parts: Buffer[] = [];
  const cd: Buffer[] = [];
  let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name);
    const body = f.deflate ? deflateRawSync(f.data) : Buffer.from(f.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(f.deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc32(f.data), 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(f.data.length, 22); lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(f.deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc32(f.data), 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(f.data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    cd.push(ch, name);
    off += 30 + name.length + body.length;
  }
  const cdBuf = Buffer.concat(cd);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}

const sqlite = (tag: number, n = 3000) => Buffer.concat([Buffer.from('SQLite format 3\0', 'latin1'), Buffer.alloc(n, tag)]);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

const keys = generateKeyPairSync('ed25519');
const pubRaw = keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
const pubHex = pubRaw.toString('hex');
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');

const ed = {
  async verify(sig: Uint8Array, msg: Uint8Array, pub: Uint8Array) {
    const key = createPublicKey({ key: Buffer.concat([SPKI, pub]), format: 'der', type: 'spki' });
    return verify(null, msg, key, sig);
  },
};
const sha256 = async (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest());
const createHasher = async (): Promise<Sha256Hasher> => { const h = createHash('sha256'); return { update: (c) => { h.update(c); }, digestHex: () => h.copy().digest('hex') }; };

function signManifest(manifest: Uint8Array): Buffer {
  const digest = createHash('sha256').update(PACK_MANIFEST_SIGNATURE_DOMAIN).update(manifest).digest();
  return Buffer.from(JSON.stringify({ publicKey: pubHex, signature: sign(null, digest, keys.privateKey).toString('hex'), algorithm: 'ed25519-sha256' }));
}

interface Mod { path: string; data: Buffer; stored: Buffer }
function makeMods(): Mod[] {
  const a = sqlite(1); const b = sqlite(2);
  return [{ path: 'KJV.db', data: a, stored: a }, { path: 'WEB.db.gz', data: b, stored: gzipSync(b) }];
}
function manifestFor(mods: Mod[]) {
  return Buffer.from(JSON.stringify({
    format: 'keepthyheart.biblepack/1', pack_id: 'test-pack', name: 'Test pack', version: '1', languages: ['en'],
    modules: mods.map((m) => ({ path: m.path, sha256: sha(m.stored), size_bytes: m.stored.length })),
  }));
}
function makePack(opts: { signed?: boolean; flipModule?: boolean; flipManifest?: boolean; extra?: boolean; drop?: boolean } = {}) {
  const mods = makeMods();
  const manifest = manifestFor(mods);
  const sig = opts.signed === false ? undefined : signManifest(manifest);
  const files: { name: string; data: Uint8Array; deflate?: boolean }[] = [{ name: 'pack.json', data: opts.flipManifest ? Buffer.from(manifest).fill(0x20, 20, 21) : manifest }];
  if (sig) files.push({ name: 'pack.json.sig', data: sig });
  mods.forEach((m, i) => {
    if (opts.drop && i === 1) return;
    const data = Buffer.from(m.stored);
    if (opts.flipModule && i === 1) data[data.length - 20] ^= 0xff;
    files.push({ name: m.path, data, deflate: i === 0 });
  });
  if (opts.extra) files.push({ name: 'EVIL.db', data: sqlite(9) });
  return new Blob([buildZip(files) as BlobPart]);
}

/** In-memory stand-in for the worker's pool: committed files only appear on importEnd. */
function fakePool() {
  const committed = new Map<string, Uint8Array>();
  const sessions = new Map<number, { file: string; chunks: Uint8Array[] }>();
  let n = 0;
  const call = async (_s: string, op: string, args: unknown[]) => {
    if (op === 'importBegin') { sessions.set(++n, { file: args[0] as string, chunks: [] }); return { handle: n }; }
    if (op === 'importChunk') { sessions.get(args[0] as number)!.chunks.push(args[1] as Uint8Array); return {}; }
    if (op === 'importEnd') {
      const s = sessions.get(args[0] as number)!; sessions.delete(args[0] as number);
      committed.set(s.file, Buffer.concat(s.chunks)); return { file: s.file, abbreviation: s.file.replace('.db', '') };
    }
    if (op === 'importAbort') { sessions.delete(args[0] as number); return { aborted: true }; }
    if (op === 'has') return committed.has(args[0] as string);
    if (op === 'remove') { committed.delete(args[0] as string); return {}; }
    throw new Error(`unexpected ${op}`);
  };
  return { call, committed, sessions };
}

const base = (pool: ReturnType<typeof fakePool>, extra: Partial<PackImportDeps> = {}): PackImportDeps => ({
  call: pool.call, adopt: async () => true, trustedKeys: [pubHex], ed, sha256, createHasher, ...extra,
});

describe('zipReader', () => {
  it('lists stored and deflate entries and refuses unsafe names', async () => {
    const e = await readZipEntries(makePack());
    expect(e.map((x) => x.name)).toEqual(['pack.json', 'pack.json.sig', 'KJV.db', 'WEB.db.gz']);
    await expect(readZipEntries(new Blob([buildZip([{ name: '../x.db', data: Buffer.from('a') }]) as BlobPart]))).rejects.toThrow(/unsafe/);
    await expect(readZipEntries(new Blob([buildZip([{ name: 'a.db', data: Buffer.from('a') }, { name: 'a.db', data: Buffer.from('b') }]) as BlobPart]))).rejects.toThrow(/duplicate/);
    await expect(readZipEntries(new Blob([Buffer.from('not a zip at all, really, no')]))).rejects.toThrow(/not a zip/);
  });
});

describe('importPackFromBlob', () => {
  it('installs a verified pack (stored, deflate and .gz modules) without asking', async () => {
    const pool = fakePool();
    const r = await importPackFromBlob(makePack(), base(pool, { confirmUnverified: async () => { throw new Error('must not ask'); } }));
    expect(r).toMatchObject({ status: 'verified', packId: 'test-pack', modules: ['KJV', 'WEB'] });
    expect([...pool.committed.keys()].sort()).toEqual(['KJV.db', 'WEB.db']);
    expect(Buffer.from(pool.committed.get("WEB.db")!).equals(sqlite(2))).toBe(true);
  });

  it('refuses a flipped byte in a module with the pool unchanged', async () => {
    const pool = fakePool();
    pool.committed.set('OLD.db', Buffer.from('old'));
    await expect(importPackFromBlob(makePack({ flipModule: true }), base(pool))).rejects.toMatchObject({ code: 'tampered' });
    expect([...pool.committed.keys()]).toEqual(['OLD.db']);
    expect(pool.sessions.size).toBe(0);
  });

  it('refuses a tampered pack.json (signature no longer matches)', async () => {
    const pool = fakePool();
    await expect(importPackFromBlob(makePack({ flipManifest: true }), base(pool))).rejects.toMatchObject({ code: 'invalid' });
    expect(pool.committed.size).toBe(0);
  });

  it('refuses an unlisted entry and a missing listed entry', async () => {
    for (const o of [{ extra: true }, { drop: true }]) {
      const pool = fakePool();
      await expect(importPackFromBlob(makePack(o), base(pool))).rejects.toBeInstanceOf(PackImportError);
      expect(pool.committed.size).toBe(0);
    }
  });

  it('asks before installing an unsigned pack; declining installs nothing, accepting installs', async () => {
    const pool = fakePool();
    const asked: string[] = [];
    await expect(importPackFromBlob(makePack({ signed: false }), base(pool, { confirmUnverified: async (i) => { asked.push(i.status); return false; } }))).rejects.toMatchObject({ code: 'declined' });
    expect(asked).toEqual(['unsigned']);
    expect(pool.committed.size).toBe(0);
    const r = await importPackFromBlob(makePack({ signed: false }), base(pool, { confirmUnverified: async () => true }));
    expect(r.status).toBe('unsigned');
    expect(pool.committed.size).toBe(2);
  });

  it('asks for a pack signed by an untrusted key', async () => {
    const pool = fakePool();
    const asked: string[] = [];
    await importPackFromBlob(makePack(), base(pool, { trustedKeys: ['00'.repeat(32)], confirmUnverified: async (i) => { asked.push(i.status); return true; } }));
    expect(asked).toEqual(['untrusted']);
  });

  it('rolls back modules it added when a later one fails to install', async () => {
    const pool = fakePool();
    pool.committed.set('KEEP.db', Buffer.from('k'));
    const inner = pool.call;
    let ends = 0;
    const call = async (s: string, op: string, a: unknown[]) => { if (op === 'importEnd' && ++ends === 2) throw new Error('boom'); return inner(s, op, a); };
    await expect(importPackFromBlob(makePack(), base(pool, { call }))).rejects.toThrow('boom');
    expect([...pool.committed.keys()]).toEqual(['KEEP.db']);
  });
  it('never sends a size hint (no delete-first path) and un-registers what a failed pack added', async () => {
    const pool = fakePool();
    pool.committed.set('KJV.db', Buffer.from('old')); // an existing module the pack replaces
    const inner = pool.call;
    const begins: unknown[][] = [];
    let ends = 0;
    const call = async (s: string, op: string, a: unknown[]) => {
      if (op === 'importBegin') begins.push(a);
      if (op === 'importEnd' && ++ends === 2) throw new Error('boom');
      return inner(s, op, a);
    };
    const unadopted: string[] = [];
    const err = await importPackFromBlob(makePack(), base(pool, { call, unadopt: async (a) => { unadopted.push(a); } })).catch((e) => e);
    expect(String(err.message)).toMatch(/boom/);
    expect(String(err.message)).toMatch(/KJV had already been updated/);
    expect(begins.every((a) => a.length === 1)).toBe(true);
    expect(unadopted).toEqual(['WEB']); // only modules the pack added are un-adopted; KJV existed before
  });

  it('retries a rollback removal that is refused as in use, and un-adopts the module', async () => {
    const pool = fakePool();
    const inner = pool.call;
    let ends = 0;
    let removes = 0;
    const call = async (s: string, op: string, a: unknown[]) => {
      if (op === 'importEnd' && ++ends === 2) throw new Error('boom');
      if (op === 'remove' && ++removes < 3) throw new Error('KJV.db is in use');
      return inner(s, op, a);
    };
    const unadopted: string[] = [];
    await expect(importPackFromBlob(makePack(), base(pool, { call, sleep: async () => {}, unadopt: async (a) => { unadopted.push(a); } }))).rejects.toThrow('boom');
    expect(removes).toBe(4); // KJV: two refusals then success; WEB: one
    expect(pool.committed.size).toBe(0);
    expect(unadopted).toEqual(['KJV', 'WEB']);
  });

  it('stops hashing a module that is bigger than the manifest says', async () => {
    const mods = makeMods();
    const manifest = Buffer.from(JSON.stringify({
      format: 'keepthyheart.biblepack/1', pack_id: 'p', name: 'P', version: '1', languages: ['en'],
      modules: [{ path: 'KJV.db', sha256: sha(mods[0].stored), size_bytes: 100 }],
    }));
    const blob = new Blob([buildZip([{ name: 'pack.json', data: manifest }, { name: 'pack.json.sig', data: signManifest(manifest) }, { name: 'KJV.db', data: mods[0].stored, deflate: true }]) as BlobPart]);
    let fed = 0;
    const hasher = async (): Promise<Sha256Hasher> => ({ update: (c) => { fed += c.length; }, digestHex: () => '' });
    const pool = fakePool();
    await expect(importPackFromBlob(blob, base(pool, { createHasher: hasher }))).rejects.toMatchObject({ code: 'tampered' });
    expect(fed).toBeLessThanOrEqual(100);
    expect(pool.committed.size).toBe(0);
  });
});

describe('zipReader malformed offsets', () => {
  it('reports a local header offset past the end as a ZipError, not a RangeError', async () => {
    const buf = buildZip([{ name: 'a.db', data: Buffer.from('abc') }]);
    // central directory offset field of the first entry: point it past the end of the file
    const cdStart = buf.readUInt32LE(buf.length - 6);
    buf.writeUInt32LE(buf.length - 5, cdStart + 42);
    const blob = new Blob([buf as BlobPart]);
    const [entry] = await readZipEntries(blob);
    const { openZipEntry, ZipError } = await import('./zipReader');
    await expect(openZipEntry(blob, entry)).rejects.toBeInstanceOf(ZipError);
  });
});

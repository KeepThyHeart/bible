// @vitest-environment node
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { importModuleFromUrl, ImportError, moduleAbbrFromFileName } from './importModule';

/** A minimal in-memory FileSystemDirectoryHandle: enough for the importer. */
function fakeRoot() {
  const files = new Map<string, Uint8Array>();
  const dir = {
    async getDirectoryHandle() { return dir; },
    async getFileHandle(name: string) {
      return {
        async createWritable() {
          const chunks: Uint8Array[] = [];
          return {
            async write(d: Uint8Array | ArrayBuffer) { chunks.push(d instanceof Uint8Array ? d : new Uint8Array(d)); },
            async close() { files.set(name, Buffer.concat(chunks)); },
            async abort() {},
          };
        },
        async getFile() { const b = files.get(name)!; return { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; },
      };
    },
    async removeEntry(name: string) { files.delete(name); },
  };
  return { root: dir as unknown as FileSystemDirectoryHandle, files };
}

const sqliteFile = (n: number) => Buffer.concat([Buffer.from('SQLite format 3\0', 'latin1'), Buffer.alloc(n, 7)]);
const respond = (b: Uint8Array) => (async () => new Response(b as BodyInit)) as unknown as typeof fetch;

describe('importModuleFromUrl', () => {
  it('stores a plain module as modules/<abbr>.db', async () => {
    const f = fakeRoot();
    const r = await importModuleFromUrl('https://localhost/_picked/x', 'KJV.db', { fetch: respond(sqliteFile(1000)), getRoot: async () => f.root });
    expect(r).toEqual({ abbr: 'KJV', bytes: 1016 });
    expect(f.files.get('KJV.db')?.length).toBe(1016);
    expect(f.files.has('KJV.db.import')).toBe(false);
  });

  it('unpacks a gzip module', async () => {
    const f = fakeRoot();
    const r = await importModuleFromUrl('u', 'WEB.db.gz', { fetch: respond(gzipSync(sqliteFile(5000))), getRoot: async () => f.root });
    expect(r.abbr).toBe('WEB');
    expect(f.files.get('WEB.db')?.length).toBe(5016);
  });

  it('refuses a file that is not SQLite and leaves nothing behind', async () => {
    const f = fakeRoot();
    await expect(importModuleFromUrl('u', 'x.db', { fetch: respond(Buffer.from('hello world, not a database')), getRoot: async () => f.root })).rejects.toMatchObject({ code: 'not_sqlite' });
    expect([...f.files.keys()]).toEqual([]);
  });

  it('only accepts safe names', () => {
    expect(moduleAbbrFromFileName('/storage/emulated/0/Download/KJV.db.gz')).toBe('KJV');
    expect(() => moduleAbbrFromFileName('../../etc.db')).not.toThrow(); // path is stripped to "etc"
    expect(() => moduleAbbrFromFileName('bad name!.db')).toThrow(ImportError);
  });
});

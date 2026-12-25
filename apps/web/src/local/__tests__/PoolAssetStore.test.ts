// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';
import { unwrap } from '@bible/core/browser';
import { createWasmSql } from '../../userdb/createWasmSql';
import { startLocalBackend, createHashWasmSha256Factory } from '../localBackend.worker';
import { PoolAssetStore } from '../PoolAssetStore';
import { buildFixtures, createFakePool, initSqlite } from './fixtures';

function fakeDir(): FileSystemDirectoryHandle {
  const dirs = new Map<string, any>();
  const files = new Map<string, Uint8Array>();
  const nf = () => Object.assign(new Error('nf'), { name: 'NotFoundError' });
  const self: any = {
    kind: 'directory',
    async getDirectoryHandle(n: string, o?: { create?: boolean }) {
      if (!dirs.has(n)) { if (!o?.create) throw nf(); dirs.set(n, fakeDir()); }
      return dirs.get(n);
    },
    async getFileHandle(n: string, o?: { create?: boolean }) {
      if (!files.has(n)) { if (!o?.create) throw nf(); files.set(n, new Uint8Array()); }
      return {
        kind: 'file',
        getFile: async () => { const b = files.get(n)!; return { size: b.length, slice: (a: number, z: number) => ({ arrayBuffer: async () => b.slice(a, z).buffer }), text: async () => new TextDecoder().decode(b), stream: () => new Blob([b as unknown as BlobPart]).stream() }; },
        createWritable: async (opts?: { keepExistingData?: boolean }) => {
          let buf = opts?.keepExistingData ? files.get(n)!.slice() : new Uint8Array(); let pos = 0;
          return {
            seek: async (p: number) => { pos = p; },
            truncate: async (l: number) => { buf = buf.slice(0, l); },
            write: async (d: string | Uint8Array) => { const bytes = typeof d === 'string' ? new TextEncoder().encode(d) : d; const out = new Uint8Array(Math.max(buf.length, pos + bytes.length)); out.set(buf); out.set(bytes, pos); pos += bytes.length; buf = out; },
            close: async () => { files.set(n, buf); }, abort: async () => {},
          };
        },
      };
    },
    async removeEntry(n: string) { if (!files.delete(n) && !dirs.delete(n)) throw nf(); },
    async *entries() { for (const k of files.keys()) yield [k, { kind: 'file' }]; },
  };
  return self;
}

let s: Awaited<ReturnType<typeof initSqlite>>;
let fixtures: Record<string, Uint8Array>;
beforeAll(async () => { s = await initSqlite(); fixtures = buildFixtures(s); }, 60_000);

describe('PoolAssetStore', () => {
  it('commits a partial into the pool, reads it back, and deletes it', async () => {
    const pool = createFakePool(s, {});
    const backend = await startLocalBackend({
      pool,
      createMainSql: () => createWasmSql(new s.oo1.DB(':memory:'), ':memory:') as never,
      sha256: () => createHashWasmSha256Factory(async () => ({ init() {}, update() {}, digest: () => new Uint8Array(32) })),
      legacyDir: async () => null,
    });
    let id = 0;
    const call = async (svc: string, op: string, args: unknown[]) => unwrap((await backend.handle({ id: ++id, svc, op, args })) as never);
    const store = new PoolAssetStore(call, async () => fakeDir());
    const ref = { assetId: 'MHC', kind: 'module', version: '1', path: 'MHC.db', url: 'u', size: fixtures['MHC.db'].length } as never;

    expect(await store.exists(ref)).toBe(false);
    const partial = await store.openPartial(ref);
    for (let at = 0; at < fixtures['MHC.db'].length; at += 5000) await partial.append(fixtures['MHC.db'].slice(at, at + 5000));
    await partial.commit();
    expect(await store.exists(ref)).toBe(true);
    expect((await call('local', 'status', []) as Array<{ state: string }>)[0].state).toBe('ok');

    let total = 0;
    for await (const c of (await store.read(ref))!) total += c.length;
    expect(total).toBe(fixtures['MHC.db'].length);

    await store.delete([ref]);
    expect(await store.exists(ref)).toBe(false);
  });
});

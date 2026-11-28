/** A tiny in-memory OPFS root for the automatic-backup tests (just what `autoBackups.ts` uses). */
import type { BackupDirHandle, BackupFileHandle, BackupRoot } from '../autoBackups';

export interface FakeOpfs extends BackupRoot {
  /** The files of `kth-backups` (name -> bytes), empty when the directory does not exist. */
  files(): Map<string, Uint8Array>;
  hasDir(): boolean;
  /** Make the next writes fail (a full disk). */
  failWrites: boolean;
}

export function createFakeOpfs(): FakeOpfs {
  let dir: Map<string, Uint8Array> | null = null;
  const fake: FakeOpfs = {
    failWrites: false,
    files: () => dir ?? new Map(),
    hasDir: () => dir !== null,
    async getDirectoryHandle(name, o) {
      if (name !== 'kth-backups') throw new Error('unexpected directory');
      if (!dir) {
        if (!o?.create) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
        dir = new Map();
      }
      const d = dir;
      const handle: BackupDirHandle = {
        async getFileHandle(file, fo) {
          if (!d.has(file)) {
            if (!fo?.create) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
            d.set(file, new Uint8Array());
          }
          const h: BackupFileHandle = {
            getFile: async () => ({ size: d.get(file)?.length ?? 0, arrayBuffer: async () => (d.get(file) ?? new Uint8Array()).slice().buffer }),
            createWritable: async () => ({
              write: async (data) => {
                if (fake.failWrites) throw new Error('disk full');
                d.set(file, new Uint8Array(data));
              },
              close: async () => undefined,
            }),
          };
          return h;
        },
        async removeEntry(file) { d.delete(file); },
        async *keys() { for (const k of [...d.keys()]) yield k; },
      };
      return handle;
    },
    async removeEntry(name) {
      if (name === 'kth-backups') dir = null;
    },
  };
  return fake;
}

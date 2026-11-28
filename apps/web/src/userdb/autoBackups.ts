/**
 * Automatic backups in OPFS (0235 design sections 5-6): the plain export `backupExport.ts` builds, kept in the origin's
 * private file system under `kth-backups/` (the browser's own storage; nothing leaves the device). 7 daily and 5 event
 * backups are kept (`first-sync` and `large-change` are event backups); older ones are pruned after each write. The
 * directory is cleared on wipe, sign-out-and-delete and account delete.
 *
 * File names carry the time, never anything about the account: `kth-<daily|event>-<ms since epoch, 13 digits>.zip`.
 * Nothing here logs; a failure is thrown to the caller (the engine turns it into the `backup_failed` warning).
 */

export const BACKUP_DIR = 'kth-backups';
export const KEEP_DAILY = 7;
export const KEEP_EVENT = 5;
export const DAILY_AFTER_MS = 24 * 60 * 60 * 1000;

export type AutoBackupKind = 'daily' | 'event';
export interface AutoBackupEntry { name: string; kind: AutoBackupKind; at: number; size: number }

/** The slice of the OPFS handle API used here (so tests can pass a small fake). */
export interface BackupFileHandle {
  getFile(): Promise<{ size: number; arrayBuffer?(): Promise<ArrayBuffer> }>;
  createWritable?(): Promise<{ write(data: Uint8Array): Promise<void>; close(): Promise<void> }>;
  createSyncAccessHandle?(): Promise<{ write(data: Uint8Array, o?: { at: number }): number; truncate(n: number): void; flush(): void; close(): void }>;
}
export interface BackupDirHandle {
  getFileHandle(name: string, o?: { create?: boolean }): Promise<BackupFileHandle>;
  removeEntry(name: string, o?: { recursive?: boolean }): Promise<void>;
  entries?(): AsyncIterable<[string, { kind: string }]>;
  keys?(): AsyncIterable<string>;
}
export interface BackupRoot {
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<BackupDirHandle>;
  removeEntry(name: string, o?: { recursive?: boolean }): Promise<void>;
}

export interface AutoBackupStore {
  /** Writes one backup and prunes. Throws on failure (a partial file is removed). */
  write(kind: AutoBackupKind, bytes: Uint8Array): Promise<AutoBackupEntry>;
  list(): Promise<AutoBackupEntry[]>;
  /** The bytes of one automatic backup. `name` must be one this store wrote (checked against its own name pattern); throws otherwise. */
  read(name: string): Promise<Uint8Array>;
  /** The time of the newest daily backup, or null. */
  newestDailyAt(): Promise<number | null>;
  /** A daily backup when none is under 24 h old; `make` builds the bytes. Returns whether one was written. */
  maybeDaily(make: () => Promise<Uint8Array>): Promise<boolean>;
  /** Removes every automatic backup (never throws when the directory does not exist). */
  clear(): Promise<void>;
}

export interface AutoBackupOptions {
  root?: () => Promise<BackupRoot>;
  now?: () => number;
  keepDaily?: number;
  keepEvent?: number;
}

const NAME = /^kth-(daily|event)-(\d{13})\.zip$/;

export function backupFileName(kind: AutoBackupKind, at: number): string {
  return `kth-${kind}-${String(Math.max(0, Math.trunc(at))).padStart(13, '0')}.zip`;
}

export function parseBackupName(name: string): { kind: AutoBackupKind; at: number } | null {
  const m = NAME.exec(name);
  return m ? { kind: m[1] as AutoBackupKind, at: Number(m[2]) } : null;
}

async function opfsRoot(): Promise<BackupRoot> {
  const nav = globalThis.navigator as unknown as { storage?: { getDirectory?: () => Promise<BackupRoot> } } | undefined;
  if (!nav?.storage?.getDirectory) throw new Error('OPFS is not available');
  return nav.storage.getDirectory();
}

async function writeBytes(file: BackupFileHandle, bytes: Uint8Array): Promise<void> {
  if (file.createSyncAccessHandle) {
    const h = await file.createSyncAccessHandle();
    try {
      h.truncate(0);
      let at = 0;
      while (at < bytes.length) {
        const n = h.write(bytes.subarray(at), { at });
        if (n <= 0) throw new Error('short write');
        at += n;
      }
      h.flush();
    } finally {
      h.close();
    }
    return;
  }
  if (!file.createWritable) throw new Error('OPFS files are not writable here');
  const w = await file.createWritable();
  try {
    await w.write(bytes);
  } finally {
    await w.close();
  }
}

export function createAutoBackupStore(o: AutoBackupOptions = {}): AutoBackupStore {
  const root = o.root ?? opfsRoot;
  const now = o.now ?? Date.now;
  const keep: Record<AutoBackupKind, number> = { daily: o.keepDaily ?? KEEP_DAILY, event: o.keepEvent ?? KEEP_EVENT };

  async function dir(create: boolean): Promise<BackupDirHandle | null> {
    try {
      return await (await root()).getDirectoryHandle(BACKUP_DIR, { create });
    } catch (e) {
      if (!create) return null; // nothing was ever written
      throw e;
    }
  }

  async function names(d: BackupDirHandle): Promise<string[]> {
    const out: string[] = [];
    if (d.keys) for await (const k of d.keys()) out.push(k);
    else if (d.entries) for await (const [k] of d.entries()) out.push(k);
    return out;
  }

  async function listIn(d: BackupDirHandle | null): Promise<AutoBackupEntry[]> {
    if (!d) return [];
    const out: AutoBackupEntry[] = [];
    for (const name of await names(d)) {
      const p = parseBackupName(name);
      if (!p) continue;
      let size = 0;
      try { size = (await (await d.getFileHandle(name)).getFile()).size; } catch { continue; }
      out.push({ name, kind: p.kind, at: p.at, size });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  async function prune(d: BackupDirHandle): Promise<void> {
    const all = await listIn(d);
    for (const kind of ['daily', 'event'] as const) {
      for (const e of all.filter((x) => x.kind === kind).slice(keep[kind])) {
        try { await d.removeEntry(e.name); } catch { /* the next write prunes again */ }
      }
    }
  }

  const store: AutoBackupStore = {
    async write(kind, bytes) {
      const d = (await dir(true))!;
      let at = now();
      // Two backups in the same millisecond must not share a name.
      const existing = new Set(await names(d));
      while (existing.has(backupFileName(kind, at))) at++;
      const name = backupFileName(kind, at);
      try {
        await writeBytes(await d.getFileHandle(name, { create: true }), bytes);
      } catch (e) {
        try { await d.removeEntry(name); } catch { /* nothing was created */ }
        throw e;
      }
      await prune(d);
      return { name, kind, at, size: bytes.length };
    },
    list: async () => listIn(await dir(false)),
    async read(name) {
      // Only names this store produces: no path separators, nothing outside `kth-backups/`.
      if (typeof name !== 'string' || !NAME.test(name)) throw new Error('Unknown backup');
      const d = await dir(false);
      if (!d) throw new Error('Unknown backup');
      const f = await (await d.getFileHandle(name)).getFile();
      if (!f.arrayBuffer) throw new Error('OPFS files are not readable here');
      return new Uint8Array(await f.arrayBuffer());
    },
    async newestDailyAt() {
      const first = (await store.list()).find((e) => e.kind === 'daily');
      return first ? first.at : null;
    },
    async maybeDaily(make) {
      const newest = await store.newestDailyAt();
      if (newest !== null && now() - newest < DAILY_AFTER_MS) return false;
      await store.write('daily', await make());
      return true;
    },
    async clear() {
      try {
        await (await root()).removeEntry(BACKUP_DIR, { recursive: true });
      } catch { /* no directory (NotFoundError), or no OPFS */ }
    },
  };
  return store;
}

/**
 * Worker side, phone build: open the user database as a sqlite-wasm working copy loaded from the native SQLCipher
 * database, and replicate every committed change back (see `replicatedSql.ts`). Same `OpenedUserDb` contract as
 * `openUserDb.ts`, so the handler, repos, sync and backups run unchanged.
 */
import { createUserSchema } from '@bible/core/browser';
import { createWasmSql } from './createWasmSql';
import { base64ToBytes, encodeBatch } from './nativeHost';
import type { OpenedUserDb } from './openUserDb';
import { createReplicatedSql, type ReplicatedSql } from './replicatedSql';
import type { HostCall } from './handler';

export interface NativeOpenInfo {
  journalMode?: string;
  synchronous?: string;
  cipherVersion?: string;
}

export interface Sqlite3Like {
  oo1: { DB: new (filename: string, flags?: string) => unknown & { pointer?: unknown } };
  capi: {
    sqlite3_deserialize(db: unknown, schema: string, ptr: unknown, size: number, bufSize: number, flags: number): number;
    SQLITE_DESERIALIZE_FREEONCLOSE: number;
    SQLITE_DESERIALIZE_RESIZEABLE: number;
  };
  wasm: { allocFromTypedArray(bytes: Uint8Array): unknown };
}

async function loadSqlite3(): Promise<Sqlite3Like> {
  const { default: init } = await import('@sqlite.org/sqlite-wasm');
  return (await init()) as unknown as Sqlite3Like;
}

export interface OpenNativeOptions {
  sqlite3?: Sqlite3Like;
  onInfo?(info: NativeOpenInfo): void;
}

export type NativeUserDb = OpenedUserDb & { sql: ReplicatedSql };

export async function openNativeUserDb(hostCall: HostCall, options: OpenNativeOptions = {}): Promise<NativeUserDb> {
  const sqlite3 = options.sqlite3 ?? (await loadSqlite3());
  const opened = (await hostCall('native.userdb', 'open', [])) as { image: string | null } & NativeOpenInfo;
  options.onInfo?.(opened);

  const raw = new sqlite3.oo1.DB(':memory:', 'c') as { pointer?: unknown };
  if (opened.image) {
    const bytes = base64ToBytes(opened.image);
    const ptr = sqlite3.wasm.allocFromTypedArray(bytes);
    const rc = sqlite3.capi.sqlite3_deserialize(
      raw.pointer, 'main', ptr, bytes.length, bytes.length,
      sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
    );
    if (rc !== 0) throw new Error(`could not load the user database image (sqlite rc ${rc})`);
  }

  const wasm = createWasmSql(raw, ':memory:');
  wasm.execute('PRAGMA foreign_keys = ON');
  const sql = createReplicatedSql(wasm, {
    send: async (batch) => {
      await hostCall('native.userdb', 'apply', [encodeBatch(batch)]);
    },
  });
  createUserSchema(sql); // idempotent; changes (a fresh schema, a migration) are replicated
  await sql.flush();

  return {
    sql,
    async close() {
      await sql.flush().catch(() => undefined);
      sql.close();
    },
    async wipe() {
      sql.close();
      await hostCall('native.userdb', 'wipe', []);
    },
  } as NativeUserDb;
}

/**
 * `SidecarDatabaseOpener` over the module pool.
 *  - `.part` with `create`: a fresh in-memory sqlite-wasm database. `close()` first exports its bytes to the
 *    `PoolIndexFs`, so the part survives until `rename` imports it into the pool.
 *  - a final `.kwi`: opened read-only on the pool VFS (never creates a file: a missing one throws).
 */
import type { SidecarDatabaseOpener, SidecarSql } from '../../../../../packages/core/src/Data/Access/Fts5/SidecarFts5Provider';
import { createWasmSql, type Oo1DbLike } from '../../userdb/createWasmSql';
import type { SahPoolLike } from '../modulePool';
import type { PoolIndexFs } from './poolIndexFs';

/** The slice of the sqlite-wasm module namespace this file uses. */
export interface Sqlite3Like {
  oo1: { DB: new (filename: string, flags?: string) => Oo1DbLike & { pointer?: number } };
  capi: { sqlite3_js_db_export(db: number | object): Uint8Array };
}

function withExec(db: Oo1DbLike, path: string, onClose?: () => void): SidecarSql {
  const sql = createWasmSql(db, path);
  return {
    ...sql,
    exec: (text: string) => {
      db.exec(text);
    },
    close: () => {
      if (!sql.isOpen()) return;
      try {
        onClose?.();
      } finally {
        sql.close();
      }
    },
  } as SidecarSql;
}

export function createPoolSidecarOpener(pool: SahPoolLike, sqlite3: Sqlite3Like, fs: PoolIndexFs): SidecarDatabaseOpener {
  return (filePath, options) => {
    if (options.create && !options.readonly) {
      if (!filePath.endsWith('.part')) throw new Error(`Index files are only created as parts: ${filePath}`);
      const db = new sqlite3.oo1.DB(':memory:', 'c');
      fs.beginPart(filePath);
      return withExec(db, filePath, () => {
        try {
          fs.capturePart(filePath, sqlite3.capi.sqlite3_js_db_export(db.pointer!));
        } catch (e) {
          fs.endPart(filePath);
          throw e;
        }
      });
    }
    if (!fs.inPool(filePath)) throw new Error(`No such index file: ${filePath}`);
    const db = new pool.OpfsSAHPoolDb({ filename: filePath, flags: 'r' }) as Oo1DbLike;
    return withExec(db, filePath);
  };
}

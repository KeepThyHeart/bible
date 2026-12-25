// @vitest-environment node
/**
 * The phone user DB against a fake native side. The fake is a second sqlite-wasm database that plays the role of the
 * SQLCipher file: it applies each batch in a transaction and hands out its image on open, exactly the plugin contract.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { base64ToBytes, bytesToBase64, encodeBatch } from './nativeHost';
import { openNativeUserDb, type Sqlite3Like } from './openNativeUserDb';
import type { HostCall } from './handler';

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>;
beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});

/** The native side: `image` is its durable file; each `apply` runs in one transaction. */
function fakeNative(initial?: Uint8Array) {
  const db = new sqlite3.oo1.DB(':memory:');
  if (initial) {
    const ptr = sqlite3.wasm.allocFromTypedArray(initial);
    sqlite3.capi.sqlite3_deserialize(db.pointer!, 'main', ptr, initial.length, initial.length, sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE);
  }
  const applied: number[] = [];
  const hostCall: HostCall = async (_api, method, args) => {
    if (method === 'open') {
      const empty = db.selectValue("SELECT COUNT(*) FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'") === 0;
      return { image: empty ? null : bytesToBase64(sqlite3.capi.sqlite3_js_db_export(db.pointer!)) };
    }
    if (method === 'apply') {
      const batch = args[0] as Array<{ sql: string; params?: unknown[] }>;
      db.exec('BEGIN');
      try {
        for (const s of batch) {
          const bind = s.params?.map((p) => (p && typeof p === 'object' && 'b64' in p ? base64ToBytes((p as { b64: string }).b64) : p));
          db.exec({ sql: s.sql, bind: bind as never });
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      applied.push(batch.length);
      return { applied: batch.length };
    }
    if (method === 'wipe') return null;
    throw new Error(`unexpected ${method}`);
  };
  return { db, hostCall, applied, count: (table: string) => db.selectValue(`SELECT COUNT(*) FROM ${table}`) as number };
}

const NOTE = (id: number) => [id, 'John 3:16', 'note ' + id];

describe('openNativeUserDb', () => {
  it('replicates the schema and every committed write to the native side', async () => {
    const native = fakeNative();
    const opened = await openNativeUserDb(native.hostCall, { sqlite3: sqlite3 as unknown as Sqlite3Like });
    expect(native.db.selectValue("SELECT COUNT(*) FROM sqlite_master WHERE name = 'user_note'")).toBe(1);
    const cols = opened.sql.queryAll<{ name: string }>("PRAGMA table_info('user_note')").map((c) => c.name);
    expect(cols).toContain('note_id');
    opened.sql.transaction(() => {
      for (const id of [1, 2, 3]) opened.sql.execute("INSERT INTO user_note (note_id, title, content) VALUES (?, ?, ?)", NOTE(id) as never);
    });
    await opened.sql.flush();
    expect(native.count('user_note')).toBe(3);
    expect(native.count("user_note_fts WHERE user_note_fts MATCH 'note'")).toBe(3); // FTS triggers ran natively too
  });

  it('a rolled-back transaction never reaches the native side', async () => {
    const native = fakeNative();
    const opened = await openNativeUserDb(native.hostCall, { sqlite3: sqlite3 as unknown as Sqlite3Like });
    expect(() => opened.sql.transaction(() => {
      opened.sql.execute("INSERT INTO user_note (note_id, title, content) VALUES (?, ?, ?)", NOTE(9) as never);
      throw new Error('abort');
    })).toThrow('abort');
    await opened.sql.flush();
    expect(native.count('user_note')).toBe(0);
  });

  it('reopens from the native image with the data intact', async () => {
    const first = fakeNative();
    const a = await openNativeUserDb(first.hostCall, { sqlite3: sqlite3 as unknown as Sqlite3Like });
    a.sql.execute("INSERT INTO user_note (note_id, title, content) VALUES (?, ?, ?)", NOTE(5) as never);
    await a.sql.flush();
    const image = sqlite3.capi.sqlite3_js_db_export(first.db.pointer!);

    const second = fakeNative(image);
    const b = await openNativeUserDb(second.hostCall, { sqlite3: sqlite3 as unknown as Sqlite3Like });
    expect(b.sql.queryOne<{ content: string }>('SELECT content FROM user_note WHERE note_id = 5')?.content).toBe('note 5');
  });

  it('encodes blobs and refuses named parameters', () => {
    expect(encodeBatch([{ sql: 'x', params: [new Uint8Array([1, 2]), true, undefined, 'a'] as never }])).toEqual([{ sql: 'x', params: [{ b64: 'AQI=' }, 1, null, 'a'] }]);
    expect(() => encodeBatch([{ sql: 'x', params: { a: 1 } }])).toThrow(/named/);
  });
});

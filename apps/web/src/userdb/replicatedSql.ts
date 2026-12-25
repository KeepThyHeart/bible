/**
 * `ISql` decorator for the phone build: the working copy of the user database lives in sqlite-wasm memory, and every
 * committed change is shipped, in order, to the native SQLCipher database (the durable copy).
 *
 * - A top-level `transaction()` that commits becomes one `Batch` (one native SQLite transaction); an autocommit
 *   `execute()` outside any transaction becomes a batch of one. A rolled-back transaction, or a rolled-back savepoint
 *   inside one, is dropped from the log, so native never sees changes the working copy did not keep.
 * - Batches are sent one at a time. If a send fails the batch stays at the head and is retried; batches that pile up
 *   meanwhile are merged into one (still atomic: they were all committed in the working copy).
 * - Reads pass straight through. A `queryOne/queryAll` that is really a write (`INSERT ... RETURNING`) is logged too.
 * - Connection-local pragmas are not replicated; everything else is, including `user_version`.
 *
 * Known limit: statements are replayed, not copied. SQL-side clocks and `random()` can differ by milliseconds
 * between the two copies; at the next open the native copy is authoritative.
 */
import type { Sync } from '@bible/core/browser';

type ISql = Sync.ISql;
type SqlParameter = Sync.SqlParameter;

export interface LoggedStatement {
  sql: string;
  params?: SqlParameter[] | { [key: string]: SqlParameter };
}

export type Batch = LoggedStatement[];

export interface ReplicationSink {
  /** Resolves when the batch is durable on the native side. */
  send(batch: Batch): Promise<void>;
}

export interface ReplicatedSql extends ISql {
  /** Resolves when everything committed so far is durable natively; rejects with the last send error if it cannot be. */
  flush(): Promise<void>;
  /** Batches (or merged batches) not yet confirmed. */
  pendingBatches(): number;
  onError(listener: (error: unknown) => void): () => void;
}

const CONNECTION_LOCAL = /^\s*pragma\s+(foreign_keys|journal_mode|synchronous|busy_timeout|cache_size|temp_store|locking_mode|recursive_triggers)\b/i;
const WRITE_VERB = /^\s*(insert|update|delete|replace|create|drop|alter|reindex|vacuum|pragma)\b/i;

export function isReplicable(sql: string): boolean {
  return WRITE_VERB.test(sql) && !CONNECTION_LOCAL.test(sql);
}

export interface ReplicatedSqlOptions {
  retryDelayMs?: number;
  maxRetries?: number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
}

export function createReplicatedSql(inner: ISql, sink: ReplicationSink, options: ReplicatedSqlOptions = {}): ReplicatedSql {
  const retryDelay = options.retryDelayMs ?? 500;
  const maxRetries = options.maxRetries ?? 20;
  const later = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));

  let depth = 0;
  let log: Batch = [];
  const queue: Batch[] = [];
  let pumping = false;
  let lastError: unknown = null;
  let waiters: Array<{ resolve(): void; reject(e: unknown): void }> = [];
  const errorListeners = new Set<(error: unknown) => void>();

  const settle = (error: unknown) => {
    const ws = waiters;
    waiters = [];
    for (const w of ws) (error === undefined ? w.resolve() : w.reject(error));
  };

  async function pump(): Promise<void> {
    if (pumping) return;
    pumping = true;
    let failures = 0;
    try {
      while (queue.length > 0) {
        if (queue.length > 1) queue.splice(0, queue.length, queue.flat());
        const batch = queue[0]!;
        try {
          await sink.send(batch);
          queue.shift();
          failures = 0;
          lastError = null;
        } catch (e) {
          lastError = e;
          for (const l of [...errorListeners]) l(e);
          if (++failures > maxRetries) {
            settle(e);
            return; // stays queued; the next commit restarts the pump
          }
          await new Promise<void>((r) => later(r, retryDelay));
        }
      }
      settle(undefined);
    } finally {
      pumping = false;
    }
  }

  const commitLog = () => {
    if (log.length === 0) return;
    queue.push(log);
    log = [];
    void pump();
  };

  const record = (sql: string, params?: LoggedStatement['params']) => {
    if (!isReplicable(sql)) return;
    log.push(params === undefined ? { sql } : { sql, params });
    if (depth === 0) commitLog();
  };

  return {
    queryOne<T = Sync.SqlRow>(sql: string, params?: LoggedStatement['params']): T | undefined {
      const r = inner.queryOne<T>(sql, params);
      if (WRITE_VERB.test(sql)) record(sql, params);
      return r;
    },
    queryAll<T = Sync.SqlRow>(sql: string, params?: LoggedStatement['params']): T[] {
      const r = inner.queryAll<T>(sql, params);
      if (WRITE_VERB.test(sql)) record(sql, params);
      return r;
    },
    execute(sql, params) {
      const r = inner.execute(sql, params);
      record(sql, params);
      return r;
    },
    transaction<T>(callback: () => T): T {
      const mark = log.length;
      depth++;
      try {
        const result = inner.transaction(callback);
        depth--;
        if (depth === 0) commitLog();
        return result;
      } catch (e) {
        depth--;
        log.length = mark; // rolled back (the whole transaction, or just this savepoint)
        throw e;
      }
    },
    close() {
      inner.close();
    },
    isOpen() {
      return inner.isOpen();
    },
    getDatabasePath() {
      return inner.getDatabasePath();
    },
    flush() {
      if (queue.length === 0 && !pumping) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        waiters.push({ resolve, reject });
        void pump();
      });
    },
    pendingBatches() {
      return queue.length;
    },
    onError(listener) {
      errorListeners.add(listener);
      return () => errorListeners.delete(listener);
    },
  };
}

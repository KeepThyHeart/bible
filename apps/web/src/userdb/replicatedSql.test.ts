import { describe, expect, it } from 'vitest';
import type { Sync } from '@bible/core/browser';
import { createReplicatedSql, isReplicable, type Batch } from './replicatedSql';

/** A tiny recording ISql: `fail` makes the next statement containing it throw. */
function fakeSql() {
  const executed: string[] = [];
  let failOn: string | null = null;
  let txDepth = 0;
  const sql: Sync.ISql = {
    queryOne: () => undefined,
    queryAll: () => [],
    execute(s) {
      if (failOn && s.includes(failOn)) throw new Error('boom');
      executed.push(s);
      return { changes: 1 };
    },
    transaction<T>(cb: () => T): T {
      txDepth++;
      try {
        return cb();
      } finally {
        txDepth--;
      }
    },
    close() {},
    isOpen: () => true,
    getDatabasePath: () => ':memory:',
  };
  return { sql, executed, failOn: (s: string | null) => (failOn = s), depth: () => txDepth };
}

function sink(opts: { failTimes?: number } = {}) {
  const sent: Batch[] = [];
  let failures = opts.failTimes ?? 0;
  return {
    sent,
    sink: {
      async send(b: Batch) {
        if (failures > 0) { failures--; throw new Error('bridge down'); }
        sent.push(b);
      },
    },
  };
}

const fast = { retryDelayMs: 0, setTimeout: (fn: () => void) => { queueMicrotask(fn); return 0; } };

describe('replicatedSql', () => {
  it('ships a committed transaction as one batch, in order', async () => {
    const f = fakeSql(); const s = sink();
    const r = createReplicatedSql(f.sql, s.sink, fast);
    r.transaction(() => { r.execute('INSERT INTO a VALUES (?)', [1]); r.execute('UPDATE a SET x = 2'); });
    await r.flush();
    expect(s.sent).toEqual([[{ sql: 'INSERT INTO a VALUES (?)', params: [1] }, { sql: 'UPDATE a SET x = 2' }]]);
  });

  it('sends an autocommit statement as a batch of one', async () => {
    const f = fakeSql(); const s = sink();
    const r = createReplicatedSql(f.sql, s.sink, fast);
    r.execute('DELETE FROM a');
    await r.flush();
    expect(s.sent).toEqual([[{ sql: 'DELETE FROM a' }]]);
  });

  it('drops a rolled-back transaction and a rolled-back savepoint', async () => {
    const f = fakeSql(); const s = sink();
    const r = createReplicatedSql(f.sql, s.sink, fast);
    expect(() => r.transaction(() => { r.execute('INSERT INTO a VALUES (1)'); throw new Error('x'); })).toThrow();
    r.transaction(() => {
      r.execute('INSERT INTO a VALUES (2)');
      try { r.transaction(() => { r.execute('INSERT INTO a VALUES (3)'); throw new Error('inner'); }); } catch { /* kept going */ }
      r.execute('INSERT INTO a VALUES (4)');
    });
    await r.flush();
    expect(s.sent.flat().map((x) => x.sql)).toEqual(['INSERT INTO a VALUES (2)', 'INSERT INTO a VALUES (4)']);
  });

  it('does not replicate connection-local pragmas or reads, but does user_version and RETURNING writes', async () => {
    expect(isReplicable('PRAGMA foreign_keys = ON')).toBe(false);
    expect(isReplicable('PRAGMA user_version = 4')).toBe(true);
    expect(isReplicable('SELECT 1')).toBe(false);
    expect(isReplicable('  insert into a values (1) returning id')).toBe(true);
  });

  it('retries a failed send in order and merges what piled up', async () => {
    const f = fakeSql(); const s = sink({ failTimes: 2 });
    const r = createReplicatedSql(f.sql, s.sink, fast);
    r.execute('INSERT INTO a VALUES (1)');
    r.execute('INSERT INTO a VALUES (2)');
    await r.flush();
    expect(s.sent.flat().map((x) => x.sql)).toEqual(['INSERT INTO a VALUES (1)', 'INSERT INTO a VALUES (2)']);
    expect(r.pendingBatches()).toBe(0);
  });

  it('flush rejects when the bridge stays down, and keeps the batch queued', async () => {
    const f = fakeSql(); const s = sink({ failTimes: 1000 });
    const r = createReplicatedSql(f.sql, s.sink, { ...fast, maxRetries: 2 });
    r.execute('INSERT INTO a VALUES (1)');
    await expect(r.flush()).rejects.toThrow('bridge down');
    expect(r.pendingBatches()).toBe(1);
  });

  it('a failing statement is not logged', async () => {
    const f = fakeSql(); const s = sink();
    const r = createReplicatedSql(f.sql, s.sink, fast);
    f.failOn('bad');
    expect(() => r.execute('INSERT INTO bad VALUES (1)')).toThrow();
    await r.flush();
    expect(s.sent).toEqual([]);
  });
});

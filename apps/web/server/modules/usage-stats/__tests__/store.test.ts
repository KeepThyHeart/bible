import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStatsStore } from '../store.js';

const dirs: string[] = [];
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }); });

describe('store', () => {
  it('writes, replaces, loads and prunes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ustore-')); dirs.push(dir);
    const s = openStatsStore(path.join(dir, 'sub', 'stats.db'));
    const day = {
      geo: [{ country: 'US', region: '', city: '', metric: 'visitors' as const, count: 5 },
            { country: 'US', region: 'Texas', city: 'Austin', metric: 'visitors' as const, count: 5 }],
      counts: [{ scope: '', metric: 'visitors', key: '', count: 5 }],
      places: [{ country: 'US', region: 'Texas', city: 'Austin', lat: 30.3, lon: -97.7 }],
    };
    s.writeDay('2026-01-01', day);
    s.writeDay('2026-01-02', day);
    s.writeDay('2026-01-02', { ...day, geo: [day.geo[0]!], places: [] });
    expect(s.loadDay('2026-01-01')).toEqual(day);
    expect(s.loadDay('2026-01-02').geo).toHaveLength(1);
    s.prune('2026-01-02');
    expect(s.loadDay('2026-01-01').geo).toHaveLength(0);
    expect(s.loadDay('2026-01-02').geo).toHaveLength(1);
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM places').get()).toEqual({ n: 0 });
    s.close();
  });
});

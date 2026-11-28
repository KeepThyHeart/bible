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

  it('purges region/city geo rows, places and per-country counts of given countries only', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ustore-')); dirs.push(dir);
    const s = openStatsStore(path.join(dir, 'stats.db'));
    const g = (country: string, region: string, city: string) => ({ country, region, city, metric: 'visitors' as const, count: 20 });
    s.writeDay('2026-01-01', {
      geo: [g('RU', '', ''), g('RU', 'Moscow', ''), g('RU', 'Moscow', 'Moscow'), g('US', '', ''), g('US', 'Texas', '')],
      counts: [{ scope: '', metric: 'visitors', key: '', count: 40 }, { scope: 'RU', metric: 'chapter', key: '1.1', count: 3 },
               { scope: 'US', metric: 'chapter', key: '1.1', count: 3 }],
      places: [{ country: 'RU', region: 'Moscow', city: 'Moscow', lat: 55.8, lon: 37.6 }],
    });
    expect(s.purgeCountries([])).toBe(0);
    expect(s.purgeCountries(['RU'])).toBe(4);
    const d = s.loadDay('2026-01-01');
    expect(d.geo.map((x) => x.country + x.region)).toEqual(['RU', 'US', 'USTexas']);
    expect(d.counts.map((c) => c.scope)).toEqual(['', 'US']);
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM places').get()).toEqual({ n: 0 });
    s.close();
  });
});

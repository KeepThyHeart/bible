import { describe, it, expect, beforeEach } from 'vitest';
import BetterSqlite3 from 'better-sqlite3-web';
import { createStatsQueries, parseRange } from '../queries.js';

function makeDb(): BetterSqlite3.Database {
  const db = new BetterSqlite3(':memory:');
  db.exec(`CREATE TABLE geo (date TEXT, country TEXT, region TEXT, city TEXT, metric TEXT, count INTEGER,
      PRIMARY KEY (date, country, region, city, metric));
    CREATE TABLE counts(date TEXT, scope TEXT, metric TEXT, key TEXT, count INTEGER,
      PRIMARY KEY (date, scope, metric, key));
    CREATE TABLE places(country TEXT, region TEXT, city TEXT, lat REAL, lon REAL,
      PRIMARY KEY (country, region, city));
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);`);
  return db;
}

describe('parseRange', () => {
  it('defaults to the 30 days ending yesterday and never includes today', () => {
    expect(parseRange({}, '2026-11-28')).toEqual({ range: { from: '2026-10-29', to: '2026-11-27' } });
  });
  it('clamps a to on or after today to yesterday', () => {
    expect(parseRange({ from: '2026-11-20', to: '2026-11-28' }, '2026-11-28')).toEqual({ range: { from: '2026-11-20', to: '2026-11-27' } });
    expect(parseRange({ from: '2026-11-20', to: '2027-01-01' }, '2026-11-28')).toEqual({ range: { from: '2026-11-20', to: '2026-11-27' } });
    expect(parseRange({ to: '2026-11-28' }, '2026-11-28')).toEqual({ range: { from: '2026-10-29', to: '2026-11-27' } });
  });
  it('reports range-in-future when from is after yesterday', () => {
    expect(parseRange({ from: '2026-11-28' }, '2026-11-28')).toEqual({ error: 'range-in-future' });
    expect(parseRange({ from: '2026-11-28', to: '2026-11-30' }, '2026-11-28')).toEqual({ error: 'range-in-future' });
    expect(parseRange({ from: '2026-11-29', to: '2026-11-28' }, '2026-11-28')).toEqual({ error: 'from-after-to' });
  });
  it('computes the previous period', () => {
    expect(parseRange({ from: '2026-11-10', to: '2026-11-19', compare: '1' }, '2026-11-28')).toEqual({
      range: { from: '2026-11-10', to: '2026-11-19' },
      prev: { from: '2026-10-31', to: '2026-11-09' },
    });
  });
  it('rejects bad input', () => {
    expect(parseRange({ from: 'nope' }, '2026-11-28')).toHaveProperty('error');
    expect(parseRange({ to: '2026-02-30' }, '2026-11-28')).toHaveProperty('error');
    expect(parseRange({ from: '2026-11-20', to: '2026-11-10' }, '2026-11-28')).toHaveProperty('error');
    expect(parseRange({ from: '2025-01-01', to: '2026-11-10' }, '2026-11-28')).toHaveProperty('error');
    expect(parseRange({ from: ['2026-11-01'] }, '2026-11-28')).toHaveProperty('error');
  });
  it('allows exactly 400 days', () => {
    expect(parseRange({ from: '2025-10-25', to: '2026-11-27' }, '2026-11-28')).toHaveProperty('range');
  });
});

describe('stats queries', () => {
  let db: BetterSqlite3.Database;
  const insG = (d: string, c: string, r: string, ci: string, m: string, n: number) =>
    db.prepare('INSERT INTO geo VALUES (?,?,?,?,?,?)').run(d, c, r, ci, m, n);
  const insC = (d: string, s: string, m: string, key: string, n: number) =>
    db.prepare('INSERT INTO counts VALUES (?,?,?,?,?)').run(d, s, m, key, n);
  const q = () => createStatsQueries(db, { k: 10, restricted: new Set(['CN']) });
  const R = { from: '2026-11-01', to: '2026-11-03' };
  const P = { from: '2026-10-29', to: '2026-10-31' };

  beforeEach(() => {
    db = makeDb();
    for (const d of ['2026-11-01', '2026-11-03']) {
      insC(d, '', 'visitors', '', 100); insC(d, '', 'views', '', 300);
      insC(d, '', 'chapter', '43.3', 20); insC(d, '', 'chapter', '1.1', 5);
      insC(d, '', 'search', 'keyword', 7);
      insC(d, '', 'translation', 'KJV', 40);
      insC(d, '', 'device', 'phone', 60); insC(d, '', 'lang', 'en', 90); insC(d, '', 'referrer', 'google.com', 12);
      insC(d, 'US', 'chapter', '43.3', 15); insC(d, 'US', 'translation', 'KJV', 30);
      // US: 80 total, TX 30 (Austin 12), CA 25, unknown 12; 13 redacted (small regions)
      insG(d, 'US', '', '', 'visitors', 80); insG(d, 'US', '', '', 'views', 200);
      insG(d, 'US', 'TX', '', 'visitors', 30); insG(d, 'US', 'TX', '', 'views', 80);
      insG(d, 'US', 'TX', 'Austin', 'visitors', 12); insG(d, 'US', 'TX', 'Austin', 'views', 30);
      insG(d, 'US', 'CA', '', 'visitors', 25); insG(d, 'US', 'CA', '', 'views', 60);
      insG(d, 'US', '~unknown', '', 'visitors', 12); insG(d, 'US', '~unknown', '', 'views', 20);
      insG(d, 'CN', '', '', 'visitors', 5); insG(d, 'CN', '', '', 'views', 9);
      insG(d, 'ZZ', '', '', 'visitors', 15); insG(d, 'ZZ', '', '', 'views', 40);
    }
    insC('2026-10-30', '', 'visitors', '', 50); insC('2026-10-30', '', 'views', '', 70);
    insC('2026-10-30', '', 'chapter', '43.3', 8); insC('2026-10-30', '', 'search', 'keyword', 2);
    // a region small over the whole range (simulated defensive case)
    insG('2026-11-02', 'US', '', '', 'visitors', 4); insG('2026-11-02', 'US', '', '', 'views', 6);
    insG('2026-11-02', 'US', 'WY', '', 'visitors', 4); insG('2026-11-02', 'US', 'WY', '', 'views', 6);
    db.prepare('INSERT INTO places VALUES (?,?,?,?,?)').run('US', 'TX', 'Austin', 30.3, -97.7);
  });

  it('summary: kpis, zero-filled series, compare', () => {
    const s = q().summary(R, P);
    expect(s.kpis).toEqual({ visitors: 200, views: 600, chapters: 50, searches: 14 });
    expect(s.series).toEqual([
      { date: '2026-11-01', visitors: 100, views: 300 },
      { date: '2026-11-02', visitors: 0, views: 0 },
      { date: '2026-11-03', visitors: 100, views: 300 },
    ]);
    expect(s.prevKpis).toEqual({ visitors: 50, views: 70, chapters: 8, searches: 2 });
    expect(s.prevSeries!.map((p) => p.visitors)).toEqual([0, 50, 0]);
    expect(q().summary(R).prevKpis).toBeUndefined();
  });

  it('geo world: names, tags, ordering, restricted', () => {
    const g = q().geo(R, {});
    expect(g.level).toBe('world');
    expect(g.rows.map((r) => r.code)).toEqual(['US', 'ZZ', 'CN']);
    const us = g.rows[0];
    expect(us).toMatchObject({ name: 'United States', visitors: 164, views: 406, drill: true });
    expect(g.rows[2]).toMatchObject({ tag: 'not-recorded', drill: false });
    expect(g.rows[1]).toMatchObject({ name: 'Unknown', tag: 'unknown', drill: false });
  });

  it('geo country: derived Redacted, unknown, range-k', () => {
    const g = q().geo(R, { country: 'US' });
    expect(g.level).toBe('country');
    expect(g.rows.map((r) => r.name)).toEqual(['TX', 'CA', 'Redacted', 'Unknown']);
    // total 164; shown TX 60 + CA 50 + unknown 24 => Redacted 30 (incl WY 4 moved there)
    const red = g.rows[2];
    expect(red).toMatchObject({ tag: 'redacted', visitors: 30, views: 406 - 160 - 120 - 40 });
    expect(g.rows[0]).toMatchObject({ drill: true, visitors: 60 });
    expect(g.rows.find((r) => r.name === 'WY')).toBeUndefined();
  });

  it('geo country: restricted is not recorded', () => {
    const g = q().geo(R, { country: 'CN' });
    expect(g).toMatchObject({ restricted: true });
    expect(g.rows).toEqual([{ name: 'Not recorded', visitors: 10, views: 18, tag: 'not-recorded', drill: false }]);
  });

  it('geo region: cities, redacted, markers', () => {
    const g = q().geo(R, { country: 'US', region: 'TX' });
    expect(g.level).toBe('region');
    expect(g.rows.map((r) => [r.name, r.visitors])).toEqual([['Austin', 24], ['Redacted', 36]]);
    expect(g.markers).toEqual([{ name: 'Austin', lat: 30.3, lon: -97.7, visitors: 24 }]);
  });

  it('geo region below k over the range is only Redacted', () => {
    const g = q().geo(R, { country: 'US', region: 'WY' });
    expect(g.rows).toEqual([{ name: 'Redacted', visitors: 4, views: 6, tag: 'redacted', drill: false }]);
  });

  it('breakdown site-wide with prev', () => {
    const b = q().breakdown(R, P, {}) as Exclude<ReturnType<ReturnType<typeof q>['breakdown']>, { error: string }>;
    expect(b.scope).toBe('');
    expect(b.chapters.top).toEqual([
      { book: 43, chapter: 3, reads: 40, prev: 8 },
      { book: 1, chapter: 1, reads: 10, prev: 0 },
    ]);
    expect(b.chapters.byBook).toHaveLength(66);
    expect(b.chapters.byBook[42]).toBe(40);
    expect(b.translations).toEqual([{ key: 'KJV', count: 80, prev: 0 }]);
    expect(b.device).toEqual([{ key: 'phone', count: 120, prev: 0 }]);
    expect(b.referrer[0].key).toBe('google.com');
  });

  it('breakdown by country: scoped metrics only, no prev when absent', () => {
    const b = q().breakdown(R, undefined, { country: 'US' }) as any;
    expect(b.scope).toBe('US');
    expect(b.chapters.top).toEqual([{ book: 43, chapter: 3, reads: 30 }]);
    expect(b.translations).toEqual([{ key: 'KJV', count: 60 }]);
    expect(b.device).toEqual([]);
    expect(b.lang).toEqual([]);
    expect(b.referrer).toEqual([]);
  });

  it('breakdown errors', () => {
    expect(q().breakdown(R, undefined, { country: 'CN' })).toEqual({ error: 'restricted' });
    expect(q().breakdown(R, undefined, { country: 'usa' })).toEqual({ error: 'bad-country' });
    expect(q().breakdown(R, undefined, { country: "US' OR 1=1" })).toEqual({ error: 'bad-country' });
  });
});

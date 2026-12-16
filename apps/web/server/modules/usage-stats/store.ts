import fs from 'node:fs';
import path from 'node:path';
import BetterSqlite3 from 'better-sqlite3-web';
import type { FoldedDay, GeoRow, CountRow, PlaceRow } from './types.js';

const SCHEMA_VERSION = '1';

export interface StatsStore {
  readonly db: BetterSqlite3.Database;
  writeDay(day: string, folded: FoldedDay): void;
  loadDay(day: string): FoldedDay;
  prune(beforeDay: string): void;
  /** Deletes region/city geo rows, places and per-country counts of these countries; returns rows removed. */
  purgeCountries(codes: readonly string[]): number;
  close(): void;
}

export function openStatsStore(file: string): StatsStore {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new BetterSqlite3(file);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS geo (date TEXT, country TEXT, region TEXT, city TEXT, metric TEXT, count INTEGER,
      PRIMARY KEY (date, country, region, city, metric));
    CREATE TABLE IF NOT EXISTS counts (date TEXT, scope TEXT, metric TEXT, key TEXT, count INTEGER,
      PRIMARY KEY (date, scope, metric, key));
    CREATE TABLE IF NOT EXISTS places (country TEXT, region TEXT, city TEXT, lat REAL, lon REAL,
      PRIMARY KEY (country, region, city));
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  `);
  db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('schema', SCHEMA_VERSION);

  const delGeo = db.prepare('DELETE FROM geo WHERE date = ?');
  const delCounts = db.prepare('DELETE FROM counts WHERE date = ?');
  const insGeo = db.prepare('INSERT INTO geo (date, country, region, city, metric, count) VALUES (?, ?, ?, ?, ?, ?)');
  const insCount = db.prepare('INSERT INTO counts (date, scope, metric, key, count) VALUES (?, ?, ?, ?, ?)');
  const upPlace = db.prepare(`INSERT INTO places (country, region, city, lat, lon) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (country, region, city) DO UPDATE SET lat = excluded.lat, lon = excluded.lon`);
  const write = db.transaction((day: string, f: FoldedDay) => {
    delGeo.run(day);
    delCounts.run(day);
    for (const g of f.geo) insGeo.run(day, g.country, g.region, g.city, g.metric, g.count);
    for (const c of f.counts) insCount.run(day, c.scope, c.metric, c.key, c.count);
    for (const p of f.places) upPlace.run(p.country, p.region, p.city, p.lat, p.lon);
  });

  return {
    db,
    writeDay: (day, folded) => { write(day, folded); },
    loadDay(day) {
      const geo = db.prepare('SELECT country, region, city, metric, count FROM geo WHERE date = ?').all(day) as GeoRow[];
      const counts = db.prepare('SELECT scope, metric, key, count FROM counts WHERE date = ?').all(day) as CountRow[];
      const places = db.prepare(`SELECT DISTINCT p.country, p.region, p.city, p.lat, p.lon FROM places p
        JOIN geo g ON g.country = p.country AND g.region = p.region AND g.city = p.city
        WHERE g.date = ? AND g.metric = 'visitors'`).all(day) as PlaceRow[];
      return { geo, counts, places };
    },
    prune(beforeDay) {
      db.prepare('DELETE FROM geo WHERE date < ?').run(beforeDay);
      db.prepare('DELETE FROM counts WHERE date < ?').run(beforeDay);
      db.prepare(`DELETE FROM places WHERE NOT EXISTS (SELECT 1 FROM geo g
        WHERE g.country = places.country AND g.region = places.region AND g.city = places.city)`).run();
    },
    purgeCountries(codes) {
      if (codes.length === 0) return 0;
      const ph = codes.map(() => '?').join(',');
      let n = 0;
      n += db.prepare(`DELETE FROM geo WHERE country IN (${ph}) AND (region <> '' OR city <> '')`).run(...codes).changes;
      n += db.prepare(`DELETE FROM places WHERE country IN (${ph})`).run(...codes).changes;
      n += db.prepare(`DELETE FROM counts WHERE scope IN (${ph})`).run(...codes).changes;
      return n;
    },
    close() { db.close(); },
  };
}

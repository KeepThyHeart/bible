/**
 * Read side of the usage stats store. Only aggregated, already-folded rows are
 * read; nothing here sees or logs an IP, user agent, query text or id.
 * The range threshold is applied again: a region/city whose range-summed
 * visitors are below k is shown only inside the Redacted row.
 */
import type BetterSqlite3 from 'better-sqlite3-web';

export interface StatsQueryOptions { k: number; restricted: ReadonlySet<string> }
export interface DateRange { from: string; to: string }

export interface Kpis { visitors: number; views: number; chapters: number; searches: number }
export interface SeriesPoint { date: string; visitors: number; views: number }
export interface SummaryResponse {
  range: DateRange; prevRange?: DateRange;
  kpis: Kpis; prevKpis?: Kpis;
  series: SeriesPoint[]; prevSeries?: SeriesPoint[];
}
export interface GeoRowOut {
  code?: string; name: string; visitors: number; views: number;
  tag?: 'redacted' | 'unknown' | 'not-recorded'; drill: boolean;
}
export interface GeoResponse {
  level: 'world' | 'country' | 'region';
  country?: { code: string; name: string };
  region?: string;
  restricted?: true;
  rows: GeoRowOut[];
  markers?: Array<{ name: string; lat: number; lon: number; visitors: number }>;
}
export interface KeyCount { key: string; count: number; prev?: number }
export interface BreakdownResponse {
  scope: string;
  chapters: { top: Array<{ book: number; chapter: number; reads: number; prev?: number }>; byBook: number[] };
  translations: KeyCount[]; searches: KeyCount[]; features: KeyCount[];
  device: KeyCount[]; lang: KeyCount[]; referrer: KeyCount[];
}

const DAY_MS = 86_400_000;
const MAX_DAYS = 400;
const UNKNOWN = '~unknown';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const COUNTRY_RE = /^[A-Z]{2}$/;

function toMs(d: string): number | null {
  if (!DATE_RE.test(d)) return null;
  const ms = Date.parse(`${d}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10) === d ? ms : null;
}
const fmt = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Parses the dashboard range. Today is never included: the latest day shown is yesterday
 * (UTC), so two reads within a day cannot be differenced to isolate one visitor. A `to`
 * on or after today is clamped to yesterday; a `from` after yesterday is `range-in-future`.
 */
export function parseRange(
  q: { from?: unknown; to?: unknown; compare?: unknown },
  today: string,
): { range: DateRange; prev?: DateRange } | { error: string } {
  const todayMs = toMs(today);
  if (todayMs === null) return { error: 'bad-today' };
  const latestM = todayMs - DAY_MS;
  const given = (v: unknown): string | undefined =>
    v === undefined || v === null || v === '' ? undefined : (typeof v === 'string' ? v : '\0');
  const f = given(q.from);
  const t = given(q.to);
  let askedToM = latestM;
  if (t !== undefined) {
    const m = toMs(t);
    if (m === null) return { error: 'bad-to' };
    askedToM = m;
  }
  const toM = Math.min(askedToM, latestM);
  let fromM = toM - 29 * DAY_MS;
  if (f !== undefined) {
    const m = toMs(f);
    if (m === null) return { error: 'bad-from' };
    fromM = m;
    if (t !== undefined && fromM > askedToM) return { error: 'from-after-to' };
    if (fromM > toM) return { error: 'range-in-future' };
  }
  const days = Math.round((toM - fromM) / DAY_MS) + 1;
  if (days > MAX_DAYS) return { error: 'range-too-long' };
  const range = { from: fmt(fromM), to: fmt(toM) };
  const c = q.compare;
  const compare = c === true || c === '1' || c === 'true' || c === 1;
  if (!compare) return { range };
  return { range, prev: { from: fmt(fromM - days * DAY_MS), to: fmt(fromM - DAY_MS) } };
}

let regionNames: Intl.DisplayNames | null = null;
function countryName(code: string): string {
  if (code === 'ZZ') return 'Unknown';
  try {
    regionNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(code) ?? code;
  } catch { return code; }
}

type Tot = { visitors: number; views: number };
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);

export function createStatsQueries(db: BetterSqlite3.Database, opts: StatsQueryOptions) {
  const k = opts.k;

  const stCountsDaily = db.prepare(
    `SELECT date, SUM(count) AS n FROM counts WHERE scope = '' AND metric = ? AND key = '' AND date BETWEEN ? AND ? GROUP BY date`);
  const stCountsSum = db.prepare(
    `SELECT SUM(count) AS n FROM counts WHERE scope = '' AND metric = ? AND date BETWEEN ? AND ?`);
  const stCountsByKey = db.prepare(
    `SELECT key, SUM(count) AS n FROM counts WHERE scope = ? AND metric = ? AND date BETWEEN ? AND ? GROUP BY key`);
  const stGeoCountries = db.prepare(
    `SELECT country, metric, SUM(count) AS n FROM geo WHERE region = '' AND city = '' AND date BETWEEN ? AND ? GROUP BY country, metric`);
  const stGeoRegions = db.prepare(
    `SELECT region, metric, SUM(count) AS n FROM geo WHERE country = ? AND region <> '' AND city = '' AND date BETWEEN ? AND ? GROUP BY region, metric`);
  const stGeoCities = db.prepare(
    `SELECT city, metric, SUM(count) AS n FROM geo WHERE country = ? AND region = ? AND city <> '' AND date BETWEEN ? AND ? GROUP BY city, metric`);
  const stGeoRegionTotal = db.prepare(
    `SELECT metric, SUM(count) AS n FROM geo WHERE country = ? AND region = ? AND city = '' AND date BETWEEN ? AND ? GROUP BY metric`);
  const stPlace = db.prepare(`SELECT lat, lon FROM places WHERE country = ? AND region = ? AND city = ?`);

  function sumMetric(metric: string, r: DateRange): number {
    const row = stCountsSum.get(metric, r.from, r.to) as { n: number | null } | undefined;
    return num(row?.n);
  }
  function kpis(r: DateRange): Kpis {
    return {
      visitors: sumMetric('visitors', r), views: sumMetric('views', r),
      chapters: sumMetric('chapter', r), searches: sumMetric('search', r),
    };
  }
  function series(r: DateRange): SeriesPoint[] {
    const v = new Map<string, number>();
    const w = new Map<string, number>();
    for (const x of stCountsDaily.all('visitors', r.from, r.to) as Array<{ date: string; n: number }>) v.set(x.date, x.n);
    for (const x of stCountsDaily.all('views', r.from, r.to) as Array<{ date: string; n: number }>) w.set(x.date, x.n);
    const out: SeriesPoint[] = [];
    const end = Date.parse(`${r.to}T00:00:00Z`);
    for (let ms = Date.parse(`${r.from}T00:00:00Z`); ms <= end; ms += DAY_MS) {
      const d = fmt(ms);
      out.push({ date: d, visitors: v.get(d) ?? 0, views: w.get(d) ?? 0 });
    }
    return out;
  }

  function summary(range: DateRange, prev?: DateRange): SummaryResponse {
    const res: SummaryResponse = { range, kpis: kpis(range), series: series(range) };
    if (prev) { res.prevRange = prev; res.prevKpis = kpis(prev); res.prevSeries = series(prev); }
    return res;
  }

  function toMap(rows: Array<Record<string, unknown>>, nameCol: string): Map<string, Tot> {
    const m = new Map<string, Tot>();
    for (const r of rows) {
      const name = String(r[nameCol]);
      const t = m.get(name) ?? { visitors: 0, views: 0 };
      if (r.metric === 'visitors') t.visitors += num(r.n);
      else if (r.metric === 'views') t.views += num(r.n);
      m.set(name, t);
    }
    return m;
  }
  const byVisitors = (a: GeoRowOut, b: GeoRowOut) => b.visitors - a.visitors || a.name.localeCompare(b.name);
  const tagOrder = (r: GeoRowOut) => (r.tag ? 1 : 0);
  const sortRows = (rows: GeoRowOut[]) =>
    rows.sort((a, b) => tagOrder(a) - tagOrder(b) || byVisitors(a, b));

  /** Shared rule for one level below `total`: apply range k, derive Redacted. */
  function levelRows(total: Tot, children: Map<string, Tot>, mk: (name: string, t: Tot) => GeoRowOut) {
    const rows: GeoRowOut[] = [];
    const shown: Tot = { visitors: 0, views: 0 };
    const kept: string[] = [];
    let unknown: Tot | null = null;
    for (const [name, t] of children) {
      if (t.visitors < k) continue; // falls into Redacted
      shown.visitors += t.visitors; shown.views += t.views;
      if (name === UNKNOWN) { unknown = t; continue; }
      kept.push(name);
      rows.push(mk(name, t));
    }
    if (unknown) rows.push({ name: 'Unknown', visitors: unknown.visitors, views: unknown.views, tag: 'unknown', drill: false });
    const rv = Math.max(0, total.visitors - shown.visitors);
    const rw = Math.max(0, total.views - shown.views);
    if (rv > 0 || rw > 0) rows.push({ name: 'Redacted', visitors: rv, views: rw, tag: 'redacted', drill: false });
    return { rows: sortRows(rows), kept };
  }

  function geo(range: DateRange, sel: { country?: string; region?: string }): GeoResponse {
    const cc = sel.country;
    if (cc === undefined || cc === '') {
      const m = toMap(stGeoCountries.all(range.from, range.to) as Array<Record<string, unknown>>, 'country');
      const rows: GeoRowOut[] = [];
      for (const [code, t] of m) {
        const row: GeoRowOut = { code, name: countryName(code), visitors: t.visitors, views: t.views, drill: true };
        if (code === 'ZZ') { row.tag = 'unknown'; row.drill = false; }
        else if (opts.restricted.has(code)) { row.tag = 'not-recorded'; row.drill = false; }
        rows.push(row);
      }
      return { level: 'world', rows: sortRows(rows) };
    }
    if (!COUNTRY_RE.test(cc)) return { level: 'world', rows: [] };
    const country = { code: cc, name: countryName(cc) };
    const total = sumRegionTotal(cc, '', range);

    if (opts.restricted.has(cc)) {
      return {
        level: 'country', country, restricted: true,
        rows: [{ name: 'Not recorded', visitors: total.visitors, views: total.views, tag: 'not-recorded', drill: false }],
      };
    }
    const region = sel.region;
    if (region === undefined || region === '') {
      const children = toMap(stGeoRegions.all(cc, range.from, range.to) as Array<Record<string, unknown>>, 'region');
      const { rows } = levelRows(total, children, (name, t) => ({ name, visitors: t.visitors, views: t.views, drill: true }));
      return { level: 'country', country, rows };
    }
    if (region.length > 100) return { level: 'region', country, region: region.slice(0, 100), rows: [] };
    const rt = sumRegionTotal(cc, region, range);
    if (region !== UNKNOWN && rt.visitors < k) {
      const rows: GeoRowOut[] = rt.visitors > 0 || rt.views > 0
        ? [{ name: 'Redacted', visitors: rt.visitors, views: rt.views, tag: 'redacted', drill: false }] : [];
      return { level: 'region', country, region, rows, markers: [] };
    }
    const cities = toMap(stGeoCities.all(cc, region, range.from, range.to) as Array<Record<string, unknown>>, 'city');
    const { rows, kept } = levelRows(rt, cities, (name, t) => ({ name, visitors: t.visitors, views: t.views, drill: false }));
    const markers: Array<{ name: string; lat: number; lon: number; visitors: number }> = [];
    for (const name of kept) {
      const p = stPlace.get(cc, region, name) as { lat: number; lon: number } | undefined;
      if (p) markers.push({ name, lat: p.lat, lon: p.lon, visitors: cities.get(name)!.visitors });
    }
    return { level: 'region', country, region, rows, markers };
  }

  function sumRegionTotal(cc: string, region: string, r: DateRange): Tot {
    const t: Tot = { visitors: 0, views: 0 };
    for (const x of stGeoRegionTotal.all(cc, region, r.from, r.to) as Array<{ metric: string; n: number }>) {
      if (x.metric === 'visitors') t.visitors += num(x.n);
      else if (x.metric === 'views') t.views += num(x.n);
    }
    return t;
  }

  function keyCounts(scope: string, metric: string, r: DateRange, p: DateRange | undefined, limit?: number): KeyCount[] {
    const cur = new Map<string, number>();
    for (const x of stCountsByKey.all(scope, metric, r.from, r.to) as Array<{ key: string; n: number }>) cur.set(x.key, num(x.n));
    const prev = new Map<string, number>();
    if (p) for (const x of stCountsByKey.all(scope, metric, p.from, p.to) as Array<{ key: string; n: number }>) prev.set(x.key, num(x.n));
    const out: KeyCount[] = [...cur].map(([key, count]) => (p ? { key, count, prev: prev.get(key) ?? 0 } : { key, count }));
    out.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    return limit ? out.slice(0, limit) : out;
  }

  function breakdown(range: DateRange, prev: DateRange | undefined, sel: { country?: string }): BreakdownResponse | { error: string } {
    const cc = sel.country === undefined || sel.country === '' ? '' : sel.country;
    if (cc !== '') {
      if (!COUNTRY_RE.test(cc)) return { error: 'bad-country' };
      if (opts.restricted.has(cc)) return { error: 'restricted' };
    }
    const all = keyCounts(cc, 'chapter', range, prev);
    const byBook = new Array<number>(66).fill(0);
    const top: Array<{ book: number; chapter: number; reads: number; prev?: number }> = [];
    for (const e of all) {
      const [b, c] = e.key.split('.').map(Number);
      if (!Number.isInteger(b) || !Number.isInteger(c) || b < 1 || b > 66) continue;
      byBook[b - 1] += e.count;
      if (top.length < 20) top.push(e.prev === undefined ? { book: b, chapter: c, reads: e.count } : { book: b, chapter: c, reads: e.count, prev: e.prev });
    }
    const site = cc === '';
    return {
      scope: cc,
      chapters: { top, byBook },
      translations: keyCounts(cc, 'translation', range, prev),
      searches: keyCounts(cc, 'search', range, prev),
      features: keyCounts(cc, 'feature', range, prev),
      device: site ? keyCounts('', 'device', range, prev) : [],
      lang: site ? keyCounts('', 'lang', range, prev) : [],
      referrer: site ? keyCounts('', 'referrer', range, prev) : [],
    };
  }

  return { summary, geo, breakdown };
}

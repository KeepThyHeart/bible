import type {
  BreakdownResponse, GeoResponse, GeoRow, KeyCount, RangeQuery, SeriesPoint, StatsApi, SummaryResponse,
} from './types';

/** Canned sample data for `?mock=1` (screenshots, tests). Not real figures. */

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export const MOCK_TODAY = '2026-11-28';
/** Yesterday: the last closed day; the real server clamps every range to it. */
export const MOCK_LATEST = '2026-11-27';

function series(from: string, to: string, phase: number, scale: number): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  for (let t = ms(from), i = 0; t <= ms(to); t += DAY, i++) {
    const v = Math.max(5, Math.round(scale * (70 + 28 * Math.sin((i + phase) / 3.2) + (i % 7 === 0 ? -20 : 0) + i * 0.9)));
    out.push({ date: iso(t), visitors: v, views: Math.round(v * 7.9) });
  }
  return out;
}

function days(q: RangeQuery): number {
  return Math.round((ms(q.to) - ms(q.from)) / DAY) + 1;
}

const sumOf = (s: SeriesPoint[], k: 'visitors' | 'views') => s.reduce((a, p) => a + p[k], 0);

export function mockSummary(q0: RangeQuery): SummaryResponse {
  const q = { ...q0, to: q0.to > MOCK_LATEST ? MOCK_LATEST : q0.to };
  const n = days(q);
  const cur = series(q.from, q.to, 0, 1);
  const kp = (s: SeriesPoint[], f: number) => ({
    visitors: sumOf(s, 'visitors'), views: sumOf(s, 'views'),
    chapters: Math.round(sumOf(s, 'views') * 0.53 * f), searches: Math.round(sumOf(s, 'visitors') * 1.33 * f),
  });
  const res: SummaryResponse = { range: { from: q.from, to: q.to }, kpis: kp(cur, 1), series: cur };
  if (q.compare) {
    const pTo = iso(ms(q.from) - DAY);
    const pFrom = iso(ms(q.from) - n * DAY);
    const prev = series(pFrom, pTo, 2, 0.89);
    res.prevRange = { from: pFrom, to: pTo };
    res.prevSeries = prev;
    res.prevKpis = kp(prev, 1.12);
  }
  return res;
}

const row = (code: string | undefined, name: string, visitors: number, extra: Partial<GeoRow> = {}): GeoRow => ({
  ...(code ? { code } : {}), name, visitors, views: Math.round(visitors * 7.8), drill: true, ...extra,
});

const WORLD: GeoRow[] = [
  row('US', 'United States', 1240), row('GB', 'United Kingdom', 310), row('CA', 'Canada', 220),
  row('PH', 'Philippines', 190), row('NG', 'Nigeria', 160, { tag: 'not-recorded', drill: false }),
  row('AU', 'Australia', 95), row('IN', 'India', 88, { tag: 'not-recorded', drill: false }),
  row('DE', 'Germany', 64), row('BR', 'Brazil', 41), row('ZA', 'South Africa', 30),
  row('ZZ', 'Unknown', 22, { tag: 'unknown', drill: false }),
];
const US_REGIONS: GeoRow[] = [
  row(undefined, 'Texas', 210), row(undefined, 'California', 180), row(undefined, 'Florida', 150),
  row(undefined, 'Ohio', 95), row(undefined, 'Georgia', 88), row(undefined, 'Tennessee', 71),
  row(undefined, 'North Carolina', 64),
  row(undefined, 'Unknown', 40, { tag: 'unknown', drill: false }),
  row(undefined, 'Redacted', 342, { tag: 'redacted', drill: false }),
];
const TX_CITIES: GeoRow[] = [
  row(undefined, 'Houston', 48, { drill: false }), row(undefined, 'Dallas', 41, { drill: false }),
  row(undefined, 'Austin', 30, { drill: false }), row(undefined, 'San Antonio', 26, { drill: false }),
  row(undefined, 'Fort Worth', 14, { drill: false }),
  row(undefined, 'Redacted', 51, { tag: 'redacted', drill: false }),
];
const TX_MARKERS = [
  { name: 'Houston', lat: 29.8, lon: -95.4, visitors: 48 }, { name: 'Dallas', lat: 32.8, lon: -96.8, visitors: 41 },
  { name: 'Austin', lat: 30.3, lon: -97.7, visitors: 30 }, { name: 'San Antonio', lat: 29.4, lon: -98.5, visitors: 26 },
  { name: 'Fort Worth', lat: 32.8, lon: -97.3, visitors: 14 },
];
const GB_REGIONS: GeoRow[] = [
  row(undefined, 'England', 250), row(undefined, 'Scotland', 28),
  row(undefined, 'Redacted', 32, { tag: 'redacted', drill: false }),
];

const RESTRICTED = new Set(['NG', 'IN']);
const NAMES: Record<string, string> = Object.fromEntries(WORLD.filter((r) => r.code).map((r) => [r.code!, r.name]));

export function mockGeo(q: { country?: string; region?: string }): GeoResponse {
  const cc = q.country;
  if (!cc) return { level: 'world', rows: WORLD };
  const country = { code: cc, name: NAMES[cc] ?? cc };
  if (RESTRICTED.has(cc)) {
    const w = WORLD.find((r) => r.code === cc)!;
    return { level: 'country', country, restricted: true, rows: [{ name: 'Not recorded', visitors: w.visitors, views: w.views, tag: 'not-recorded', drill: false }] };
  }
  if (!q.region) {
    return { level: 'country', country, rows: cc === 'US' ? US_REGIONS : cc === 'GB' ? GB_REGIONS : [] };
  }
  if (q.region === 'Texas') return { level: 'region', country, region: 'Texas', rows: TX_CITIES, markers: TX_MARKERS };
  return { level: 'region', country, region: q.region, rows: [], markers: [] };
}

const kc = (items: Array<[string, number, number?]>, compare: boolean): KeyCount[] =>
  items.map(([key, count, prev]) => (compare ? { key, count, prev: prev ?? Math.round(count * 0.9) } : { key, count }));

export function mockBreakdown(q: RangeQuery & { country?: string }): BreakdownResponse {
  const c = q.compare;
  const f = q.country ? 0.4 : 1;
  const heat: Record<number, number> = { 1: 4, 19: 4, 20: 3, 23: 3, 40: 4, 41: 3, 42: 3, 43: 4, 44: 3, 45: 4, 49: 3, 58: 3, 66: 3, 2: 2, 24: 2, 46: 2, 50: 2, 59: 2, 48: 2, 27: 2 };
  const byBook = Array.from({ length: 66 }, (_, i) => Math.round(([0, 14, 60, 140, 330][heat[i + 1] ?? (i % 2)]) * f));
  const top = [[43, 3, 612], [19, 23, 540], [45, 8, 431], [1, 1, 402], [40, 5, 356], [20, 3, 301], [23, 53, 288], [46, 13, 260], [49, 2, 241], [58, 11, 230]]
    .map(([book, chapter, reads], i) => ({ book, chapter, reads: Math.round(reads * f), ...(c ? { prev: Math.round(reads * f * [0.92, 0.96, 0.85, 1.02, 0.94, 0.99, 0.82, 1.05, 0.97, 0.93][i]) } : {}) }));
  const sc = (items: Array<[string, number]>) => kc(items.map(([k, n]) => [k, Math.round(n * f)]), c);
  const site = !q.country;
  return {
    scope: q.country ?? '',
    chapters: { top, byBook },
    translations: sc([['KJV', 7120], ['ASV', 1204], ['WEB', 980], ['BSB', 312], ['other', 170]]),
    searches: sc([['keyword', 1640], ['reference', 812], ['semantic', 498], ['strongs', 170]]),
    features: sc([['study', 9200], ['plans', 1430], ['memory', 960], ['quiz', 610], ['presenter', 88]]),
    device: site ? kc([['phone', 1357], ['computer', 842], ['tablet', 140]], c) : [],
    lang: site ? kc([['en', 1918], ['es', 164], ['pt', 94], ['other', 163]], c) : [],
    referrer: site ? kc([['direct', 1427], ['google.com', 515], ['duckduckgo.com', 140], ['other', 257]], c) : [],
  };
}

export function createMockApi(delayMs = 0): StatsApi {
  const wait = <T,>(v: T): Promise<T> => (delayMs ? new Promise((r) => setTimeout(() => r(v), delayMs)) : Promise.resolve(v));
  let signedIn = true;
  return {
    session: () => wait(signedIn ? { ok: true as const, site: 'bible.example.org', k: 10, today: MOCK_TODAY, latest: MOCK_LATEST } : null),
    login: async () => { signedIn = true; return 'ok'; },
    logout: async () => { signedIn = false; },
    summary: (q) => wait(mockSummary(q)),
    geo: (q) => wait(mockGeo(q)),
    breakdown: (q) => wait(mockBreakdown(q)),
  };
}

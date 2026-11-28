import type { CountEvent, CountRow, Device, FoldedDay, GeoRow, Place, PlaceRow } from './types.js';

const UNKNOWN = '~unknown';
const UNKNOWN_COUNTRY = 'ZZ';
const OTHER = 'other';
const PER_COUNTRY_METRICS = ['chapter', 'translation', 'search', 'feature'] as const;
const CAP: Record<string, number> = { chapter: 1189, translation: 64, search: 64, feature: 64, device: 64, lang: 64, referrer: 64 };

function inc(m: Map<string, number>, key: string, by = 1): void {
  m.set(key, (m.get(key) ?? 0) + by);
}
function getSet(m: Map<string, Set<string>>, key: string): Set<string> {
  let s = m.get(key);
  if (!s) { s = new Set(); m.set(key, s); }
  return s;
}
const SEP = '\u0000';

/** One UTC day of aggregation, all in memory. Folding (k-anonymity) happens in foldDay. */
export class DayAggregator {
  readonly siteVisitors = new Set<string>();
  views = 0;
  /** Visitor sets by place level; keys: CC | CC\0R | CC\0R\0C. */
  readonly visitorSets = new Map<string, Set<string>>();
  readonly viewCounts = new Map<string, number>();
  readonly restrictedCountries = new Set<string>();
  /** metric -> key -> count (site-wide). */
  readonly site = new Map<string, Map<string, number>>();
  /** country -> metric -> key -> count (only for non-restricted known countries). */
  readonly perCountry = new Map<string, Map<string, Map<string, number>>>();
  /** Distinct visitors per referrer domain (a visitor counts once per domain per day). */
  readonly referrerVisitors = new Map<string, Set<string>>();
  /** Distinct visitors per translation key, site-wide and per non-restricted known country. */
  readonly translationVisitors = new Map<string, Set<string>>();
  readonly perCountryTranslationVisitors = new Map<string, Map<string, Set<string>>>();
  readonly cityCoords = new Map<string, { lat: number; lon: number }>();
  private readonly keySets = new Map<string, Set<string>>();

  private capKey(metric: string, key: string): string {
    let s = this.keySets.get(metric);
    if (!s) { s = new Set(); this.keySets.set(metric, s); }
    if (s.has(key)) return key;
    if (s.size >= (CAP[metric] ?? 64)) return OTHER;
    s.add(key);
    return key;
  }

  private addSite(metric: string, key: string, by = 1): string {
    const k = this.capKey(metric, key);
    let m = this.site.get(metric);
    if (!m) { m = new Map(); this.site.set(metric, m); }
    inc(m, k, by);
    return k;
  }

  record(visitorKey: string, place: Place, restricted: boolean, device: Device, views: number,
         events: CountEvent[], lang?: string, referrer?: string): void {
    const country = place.country ? place.country.toUpperCase() : UNKNOWN_COUNTRY;
    const isRestricted = restricted && country !== UNKNOWN_COUNTRY;
    const flat = isRestricted || country === UNKNOWN_COUNTRY;
    if (isRestricted) this.restrictedCountries.add(country);
    const isNew = !this.siteVisitors.has(visitorKey);
    this.siteVisitors.add(visitorKey);
    views = Math.max(0, Math.floor(views));
    this.views += views;

    const region = flat ? '' : (place.region || UNKNOWN);
    const city = flat ? '' : (place.city || UNKNOWN);
    const keys = flat ? [country] : [country, country + SEP + region, country + SEP + region + SEP + city];
    for (const k of keys) {
      getSet(this.visitorSets, k).add(visitorKey);
      inc(this.viewCounts, k, views);
    }
    if (!flat && place.city && typeof place.lat === 'number' && typeof place.lon === 'number') {
      const ck = keys[2]!;
      if (!this.cityCoords.has(ck)) {
        this.cityCoords.set(ck, { lat: Math.round(place.lat * 10) / 10, lon: Math.round(place.lon * 10) / 10 });
      }
    }

    if (isNew) {
      this.addSite('device', device);
      if (lang) this.addSite('lang', lang);
    }
    if (referrer) getSet(this.referrerVisitors, this.capKey('referrer', referrer)).add(visitorKey);

    const perCountryOk = !isRestricted && country !== UNKNOWN_COUNTRY;
    for (const ev of events) {
      if (ev.metric === 'translation') {
        const tk = this.capKey('translation', ev.key);
        getSet(this.translationVisitors, tk).add(visitorKey);
        if (perCountryOk) {
          let tm = this.perCountryTranslationVisitors.get(country);
          if (!tm) { tm = new Map(); this.perCountryTranslationVisitors.set(country, tm); }
          getSet(tm, tk).add(visitorKey);
        }
        continue;
      }
      const k = this.addSite(ev.metric, ev.key);
      if (perCountryOk) {
        let cm = this.perCountry.get(country);
        if (!cm) { cm = new Map(); this.perCountry.set(country, cm); }
        let mm = cm.get(ev.metric);
        if (!mm) { mm = new Map(); cm.set(ev.metric, mm); }
        inc(mm, k);
      }
    }
  }
}

const geoKey = (g: { country: string; region: string; city: string }) => g.country + SEP + g.region + SEP + g.city;

/** Fold the whole day (live + base) into the rows that are safe to store. */
export function foldDay(
  agg: DayAggregator,
  opts: { k: number; base?: FoldedDay; restricted?: ReadonlySet<string> },
): FoldedDay {
  const { k, base } = opts;
  // level key -> {visitors, views}
  const levels = new Map<string, { country: string; region: string; city: string; visitors: number; views: number }>();
  const put = (country: string, region: string, city: string, metric: 'visitors' | 'views', n: number) => {
    const key = geoKey({ country, region, city });
    let e = levels.get(key);
    if (!e) { e = { country, region, city, visitors: 0, views: 0 }; levels.set(key, e); }
    e[metric] += n;
  };
  const restricted = new Set([...agg.restrictedCountries, ...(opts.restricted ?? [])]);
  for (const [k2, set] of agg.visitorSets) {
    const [c, r = '', ci = ''] = k2.split(SEP);
    put(c!, r, ci, 'visitors', set.size);
    put(c!, r, ci, 'views', agg.viewCounts.get(k2) ?? 0);
  }
  for (const g of base?.geo ?? []) put(g.country, g.region, g.city, g.metric, g.count);

  const geo: GeoRow[] = [];
  const places: PlaceRow[] = [];
  const basePlaces = new Map<string, PlaceRow>();
  for (const p of base?.places ?? []) basePlaces.set(geoKey(p), p);
  const keptRegions = new Set<string>();
  const countryVisitors = new Map<string, number>();
  const entries = [...levels.values()];
  const level = (e: { region: string; city: string }) => (e.region === '' ? 0 : e.city === '' ? 1 : 2);
  entries.sort((a, b) => level(a) - level(b));
  for (const e of entries) {
    const lv = level(e);
    if (lv === 0) {
      countryVisitors.set(e.country, e.visitors);
    } else if (restricted.has(e.country) || e.country === UNKNOWN_COUNTRY) {
      continue;
    } else if (e.visitors < k) {
      continue;
    } else if (lv === 1) {
      keptRegions.add(e.country + SEP + e.region);
    } else if (!keptRegions.has(e.country + SEP + e.region)) {
      continue;
    }
    geo.push({ country: e.country, region: e.region, city: e.city, metric: 'visitors', count: e.visitors });
    geo.push({ country: e.country, region: e.region, city: e.city, metric: 'views', count: e.views });
    if (lv === 2 && e.city !== UNKNOWN) {
      const live = agg.cityCoords.get(geoKey(e));
      const old = basePlaces.get(geoKey(e));
      const lat = live?.lat ?? old?.lat;
      const lon = live?.lon ?? old?.lon;
      if (lat !== undefined && lon !== undefined) {
        places.push({ country: e.country, region: e.region, city: e.city, lat, lon });
      }
    }
  }

  // counts
  const site = new Map<string, Map<string, number>>();
  const addTo = (m: Map<string, Map<string, number>>, metric: string, key: string, n: number) => {
    let mm = m.get(metric);
    if (!mm) { mm = new Map(); m.set(metric, mm); }
    inc(mm, key, n);
  };
  for (const [metric, mm] of agg.site) for (const [key, n] of mm) addTo(site, metric, key, n);
  for (const [domain, set] of agg.referrerVisitors) addTo(site, 'referrer', domain, set.size);
  for (const [key, set] of agg.translationVisitors) addTo(site, 'translation', key, set.size);
  const perCountry = new Map<string, Map<string, Map<string, number>>>();
  for (const [c, tm] of agg.perCountryTranslationVisitors) {
    let m = perCountry.get(c);
    if (!m) { m = new Map(); perCountry.set(c, m); }
    for (const [key, set] of tm) addTo(m, 'translation', key, set.size);
  }
  for (const [c, cm] of agg.perCountry) {
    let m = perCountry.get(c);
    if (!m) { m = new Map(); perCountry.set(c, m); }
    for (const [metric, mm] of cm) for (const [key, n] of mm) addTo(m, metric, key, n);
  }
  let visitors = agg.siteVisitors.size;
  let views = agg.views;
  for (const r of base?.counts ?? []) {
    if (r.scope === '') {
      if (r.metric === 'visitors') visitors += r.count;
      else if (r.metric === 'views') views += r.count;
      else addTo(site, r.metric, r.key, r.count);
    } else {
      let m = perCountry.get(r.scope);
      if (!m) { m = new Map(); perCountry.set(r.scope, m); }
      addTo(m, r.metric, r.key, r.count);
    }
  }
  // referrer, lang and translation keys below k collapse into 'other' (visitor counts, so k applies)
  const foldSmall = (mm: Map<string, number> | undefined) => {
    if (!mm) return;
    let other = 0;
    for (const [key, n] of [...mm]) {
      if (key !== OTHER && n < k) { other += n; mm.delete(key); }
    }
    if (other > 0) inc(mm, OTHER, other);
  };
  for (const metric of ['referrer', 'lang', 'translation']) foldSmall(site.get(metric));
  for (const m of perCountry.values()) foldSmall(m.get('translation'));

  const counts: CountRow[] = [
    { scope: '', metric: 'visitors', key: '', count: visitors },
    { scope: '', metric: 'views', key: '', count: views },
  ];
  // A small day keeps only the totals (and the geo country rows above): nothing else could be safe.
  if (visitors < k) return { geo, counts, places };
  for (const [metric, mm] of site) for (const [key, count] of mm) counts.push({ scope: '', metric, key, count });
  // Complementary suppression: the site-wide rows minus the per-country rows must not reveal what the
  // hidden (restricted, unknown, below-k) visitors did. While the hidden remainder is 0 < R < k, drop the
  // smallest emitted country.
  // Every published country counts, whether or not it has per-country rows: the operator knows which
  // countries had none. After a restart, a country that was >= k with no stored rows was suppressed when
  // last written and stays suppressed for the rest of the day.
  const baseCountryVisitors = new Map<string, number>();
  for (const g of base?.geo ?? []) {
    if (g.region === '' && g.city === '' && g.metric === 'visitors') baseCountryVisitors.set(g.country, g.count);
  }
  const baseScopes = new Set((base?.counts ?? []).filter((r) => r.scope !== '').map((r) => r.scope));
  const emitted = new Set<string>();
  for (const [c, v] of countryVisitors) {
    if (restricted.has(c) || c === UNKNOWN_COUNTRY || v < k) continue;
    if ((baseCountryVisitors.get(c) ?? 0) >= k && !baseScopes.has(c)) continue;
    emitted.add(c);
  }
  const hidden = (): number => {
    let r = visitors;
    for (const c of emitted) r -= countryVisitors.get(c) ?? 0;
    return r;
  };
  for (let r = hidden(); r > 0 && r < k && emitted.size > 0; r = hidden()) {
    let smallest = '';
    let min = Infinity;
    for (const c of [...emitted].sort()) {
      const v = countryVisitors.get(c) ?? 0;
      if (v < min) { min = v; smallest = c; }
    }
    emitted.delete(smallest);
  }
  for (const [c, m] of perCountry) {
    if (!emitted.has(c)) continue;
    for (const metric of PER_COUNTRY_METRICS) {
      for (const [key, count] of m.get(metric) ?? []) counts.push({ scope: c, metric, key, count });
    }
  }
  return { geo, counts, places };
}

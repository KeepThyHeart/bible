/** Response shapes of /stats/api (see the usage-stats design, "Query API"). */

export interface DateRange { from: string; to: string }
export interface Kpis { visitors: number; views: number; chapters: number; searches: number }
export interface SeriesPoint { date: string; visitors: number; views: number }

/** `latest` is the last closed day (yesterday); ranges end there. */
export interface Session { ok: true; site: string; k: number; today: string; latest?: string }

export interface SummaryResponse {
  range: DateRange;
  prevRange?: DateRange;
  kpis: Kpis;
  prevKpis?: Kpis;
  series: SeriesPoint[];
  prevSeries?: SeriesPoint[];
}

export type GeoTag = 'redacted' | 'unknown' | 'not-recorded';
export interface GeoRow {
  code?: string;
  name: string;
  visitors: number;
  views: number;
  tag?: GeoTag;
  drill: boolean;
}
export interface GeoMarker { name: string; lat: number; lon: number; visitors: number }
export interface GeoResponse {
  level: 'world' | 'country' | 'region';
  country?: { code: string; name: string };
  region?: string;
  restricted?: true;
  rows: GeoRow[];
  markers?: GeoMarker[];
}

export interface KeyCount { key: string; count: number; prev?: number }
export interface TopChapter { book: number; chapter: number; reads: number; prev?: number }
export interface BreakdownResponse {
  scope: string;
  chapters: { top: TopChapter[]; byBook: number[] };
  translations: KeyCount[];
  searches: KeyCount[];
  features: KeyCount[];
  device: KeyCount[];
  lang: KeyCount[];
  referrer: KeyCount[];
}

export interface RangeQuery { from: string; to: string; compare: boolean }

export type LoginResult = 'ok' | 'failed' | 'limited' | 'error';

/** The dashboard's view of the server; `mockApi` implements the same interface. */
export interface StatsApi {
  /** null = not signed in (401). */
  session(): Promise<Session | null>;
  login(token: string): Promise<LoginResult>;
  logout(): Promise<void>;
  summary(q: RangeQuery): Promise<SummaryResponse>;
  geo(q: RangeQuery & { country?: string; region?: string }): Promise<GeoResponse>;
  breakdown(q: RangeQuery & { country?: string }): Promise<BreakdownResponse>;
}

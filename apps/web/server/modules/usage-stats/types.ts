export type Device = 'phone' | 'tablet' | 'computer';
export type CountMetric = 'chapter' | 'translation' | 'search' | 'feature';
export interface CountEvent { metric: CountMetric; key: string }
/** Location already reduced by the caller: restricted country => region/city null. country null => unknown (stored 'ZZ'). */
export interface Place { country: string | null; region: string | null; city: string | null; lat?: number; lon?: number }
export interface GeoRow { country: string; region: string; city: string; metric: 'visitors' | 'views'; count: number }
export interface CountRow { scope: string; metric: string; key: string; count: number }
export interface PlaceRow { country: string; region: string; city: string; lat: number; lon: number }
export interface FoldedDay { geo: GeoRow[]; counts: CountRow[]; places: PlaceRow[] }
export interface RecordInput {
  ip: string; ua: string; place: Place; restricted: boolean; device: Device;
  views: number; events: CountEvent[]; lang?: string; referrer?: string;
}

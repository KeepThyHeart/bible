import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { Reader, type CityResponse } from 'mmdb-lib';

export interface GeoResult {
  country: string | null;
  region: string | null;
  city: string | null;
  lat?: number;
  lon?: number;
}
export interface GeoLookup {
  readonly loaded: boolean;
  lookup(ip: string): GeoResult;
}

const NONE: GeoResult = { country: null, region: null, city: null };


/** Never logs or stores an address; warnings carry no IP. */
export function openGeoLookup(file: string, onWarn?: (msg: string) => void): GeoLookup {
  let reader: Reader<CityResponse>;
  try {
    reader = new Reader<CityResponse>(readFileSync(file));
  } catch {
    onWarn?.('usage-stats: GeoIP database missing or unreadable; locations will be recorded as unknown');
    return { loaded: false, lookup: () => ({ ...NONE }) };
  }
  return {
    loaded: true,
    lookup(ip: string): GeoResult {
      const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
      const addr = mapped ? mapped[1] : ip;
      if (!isIP(addr)) return { ...NONE };
      let rec: CityResponse | null = null;
      try {
        rec = reader.get(addr);
      } catch {
        return { ...NONE };
      }
      if (!rec) return { ...NONE };
      const res: GeoResult = {
        country: rec.country?.iso_code ?? null,
        region: rec.subdivisions?.[0]?.names?.en ?? null,
        city: rec.city?.names?.en ?? null,
      };
      const { latitude, longitude } = rec.location ?? {};
      if (typeof latitude === 'number' && typeof longitude === 'number') {
        res.lat = latitude;
        res.lon = longitude;
      }
      return res;
    },
  };
}

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { openGeoLookup } from '../geo.js';
import { writeMmdb } from './fixtures/writeMmdb.js';

const dir = mkdtempSync(path.join(tmpdir(), 'geo-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const file = path.join(dir, 'test.mmdb');
writeFileSync(
  file,
  writeMmdb([
    {
      cidr: '203.0.113.0/24',
      data: {
        country: { iso_code: 'US' },
        subdivisions: [{ names: { en: 'Texas' } }],
        city: { names: { en: 'Austin' } },
        location: { latitude: 30.27, longitude: -97.74 },
      },
    },
    { cidr: '198.51.100.0/24', data: { country: { iso_code: 'DE' } } },
  ]),
);

describe('openGeoLookup', () => {
  it('resolves country, region, city and coordinates', () => {
    const g = openGeoLookup(file);
    expect(g.loaded).toBe(true);
    expect(g.lookup('203.0.113.9')).toEqual({ country: 'US', region: 'Texas', city: 'Austin', lat: 30.27, lon: -97.74 });
    expect(g.lookup('::ffff:203.0.113.9').country).toBe('US');
  });
  it('returns country only when the record has no more', () => {
    expect(openGeoLookup(file).lookup('198.51.100.7')).toEqual({ country: 'DE', region: null, city: null });
  });
  it('returns nulls for unknown, invalid and IPv6 addresses', () => {
    const g = openGeoLookup(file);
    const none = { country: null, region: null, city: null };
    expect(g.lookup('8.8.8.8')).toEqual(none);
    expect(g.lookup('not-an-ip')).toEqual(none);
    expect(g.lookup('2001:db8::1')).toEqual(none);
  });
  it('degrades to a null lookup with one IP-free warning when the file is missing', () => {
    const warns: string[] = [];
    const g = openGeoLookup(path.join(dir, 'nope.mmdb'), (m) => warns.push(m));
    expect(g.loaded).toBe(false);
    expect(g.lookup('203.0.113.9').country).toBeNull();
    expect(warns).toHaveLength(1);
    expect(warns[0]).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
  });
  it('treats a corrupt file as missing', () => {
    const bad = path.join(dir, 'bad.mmdb');
    writeFileSync(bad, 'garbage');
    expect(openGeoLookup(bad, () => {}).loaded).toBe(false);
  });
});

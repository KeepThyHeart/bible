import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseUsageStatsConfig } from '../config.js';

const dirs = { dataDir: '/data', appStateDir: '/state' };
const TOKEN = 'x'.repeat(24);

describe('parseUsageStatsConfig', () => {
  it('gives defaults for nothing', () => {
    const { config, warnings } = parseUsageStatsConfig(undefined, dirs);
    expect(warnings).toEqual([]);
    expect(config).toMatchObject({ operatorToken: '', allowIps: [], k: 10, retentionDays: null, flushSeconds: 60, site: 'web' });
    expect(config.geoipFile).toBe(path.join('/data', 'geoip', 'dbip-city-lite.mmdb'));
    expect(config.dbFile).toBe(path.join('/state', 'usage-stats', 'stats.db'));
    expect(config.restrictedCountries.has('KP')).toBe(true);
  });
  it('accepts valid values and resolves relative paths', () => {
    const { config, warnings } = parseUsageStatsConfig(
      { operatorToken: TOKEN, allowIps: ['10.0.0.0/8', '2001:db8::/32', '1.2.3.4'], k: 5, geoipFile: 'g/x.mmdb', retentionDays: 90, flushSeconds: 30, site: 'main' },
      dirs,
    );
    expect(warnings).toEqual([]);
    expect(config.allowIps).toHaveLength(3);
    expect(config.geoipFile).toBe('/data/g/x.mmdb');
    expect(config).toMatchObject({ operatorToken: TOKEN, k: 5, retentionDays: 90, flushSeconds: 30, site: 'main' });
  });
  it('replaces and extends the restricted list', () => {
    expect([...parseUsageStatsConfig({ restrictedCountries: ['xx', 'yy'] }, dirs).config.restrictedCountries].sort()).toEqual(['XX', 'YY']);
    const c = parseUsageStatsConfig({ extraRestrictedCountries: ['zz'] }, dirs).config;
    expect(c.restrictedCountries.has('ZZ') && c.restrictedCountries.has('IR')).toBe(true);
  });
  it('falls back with warnings and never echoes the token', () => {
    const { config, warnings } = parseUsageStatsConfig(
      { operatorToken: 'short-secret', allowIps: ['nope', '1.2.3.4/99'], k: 1, flushSeconds: 5, retentionDays: -1, site: '!!' },
      dirs,
    );
    expect(config).toMatchObject({ operatorToken: '', allowIps: [], k: 10, flushSeconds: 60, retentionDays: null, site: 'web' });
    expect(warnings.length).toBeGreaterThanOrEqual(6);
    expect(warnings.join('\n')).not.toContain('short-secret');
  });
  it('warns on a non-object block', () => {
    expect(parseUsageStatsConfig('x', dirs).warnings).toHaveLength(1);
  });
});

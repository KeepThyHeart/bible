import { isIP } from 'node:net';
import path from 'node:path';
import { DEFAULT_RESTRICTED_COUNTRIES } from './restrictedCountries.js';

export interface UsageStatsConfig {
  operatorToken: string;
  allowIps: string[];
  k: number;
  restrictedCountries: ReadonlySet<string>;
  geoipFile: string;
  dbFile: string;
  retentionDays: number | null;
  flushSeconds: number;
  site: string;
}

const MIN_TOKEN = 24;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isCidrOrIp(s: string): boolean {
  const [addr, bits, extra] = s.split('/');
  if (extra !== undefined) return false;
  const v = isIP(addr);
  if (!v) return false;
  if (bits === undefined) return true;
  if (!/^\d{1,3}$/.test(bits)) return false;
  return Number(bits) <= (v === 4 ? 32 : 128);
}

function countryList(raw: unknown, name: string, warnings: string[]): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    warnings.push(`usageStats.${name} must be an array of 2-letter country codes; ignored`);
    return undefined;
  }
  const out: string[] = [];
  for (const c of raw) {
    if (typeof c === 'string' && /^[A-Za-z]{2}$/.test(c)) out.push(c.toUpperCase());
    else warnings.push(`usageStats.${name} contains an invalid country code; skipped`);
  }
  return out;
}

export function parseUsageStatsConfig(
  raw: unknown,
  dirs: { dataDir: string; appStateDir: string },
): { config: UsageStatsConfig; warnings: string[] } {
  const warnings: string[] = [];
  const r = isObj(raw) ? raw : {};
  if (raw !== undefined && !isObj(raw)) warnings.push('usageStats must be an object; using defaults');

  let operatorToken = '';
  if (typeof r.operatorToken === 'string' && r.operatorToken.length >= MIN_TOKEN) {
    operatorToken = r.operatorToken;
  } else if (r.operatorToken !== undefined) {
    warnings.push(`usageStats.operatorToken must be a string of at least ${MIN_TOKEN} characters; the dashboard is disabled`);
  }

  const allowIps: string[] = [];
  if (r.allowIps !== undefined) {
    if (!Array.isArray(r.allowIps)) {
      warnings.push('usageStats.allowIps must be an array of IPs or CIDR ranges; ignored');
    } else {
      for (const e of r.allowIps) {
        if (typeof e === 'string' && isCidrOrIp(e.trim())) allowIps.push(e.trim());
        else warnings.push('usageStats.allowIps contains an invalid entry; skipped');
      }
    }
  }

  let k = 10;
  if (r.k !== undefined) {
    if (Number.isInteger(r.k) && (r.k as number) >= 2) k = r.k as number;
    else warnings.push('usageStats.k must be an integer >= 2; using 10');
  }

  const restricted = new Set<string>(
    countryList(r.restrictedCountries, 'restrictedCountries', warnings) ?? DEFAULT_RESTRICTED_COUNTRIES,
  );
  for (const c of countryList(r.extraRestrictedCountries, 'extraRestrictedCountries', warnings) ?? []) restricted.add(c);

  let geoipFile = path.join(dirs.dataDir, 'geoip', 'dbip-city-lite.mmdb');
  if (r.geoipFile !== undefined) {
    if (typeof r.geoipFile === 'string' && r.geoipFile.trim()) {
      geoipFile = path.resolve(dirs.dataDir, r.geoipFile.trim());
    } else warnings.push('usageStats.geoipFile must be a non-empty string; using the default');
  }

  let dbFile = path.join(dirs.appStateDir, 'usage-stats', 'stats.db');
  if (r.dbFile !== undefined) {
    if (typeof r.dbFile === 'string' && r.dbFile.trim()) dbFile = path.resolve(dirs.appStateDir, r.dbFile.trim());
    else warnings.push('usageStats.dbFile must be a non-empty string; using the default');
  }

  let retentionDays: number | null = null;
  if (r.retentionDays !== undefined && r.retentionDays !== null) {
    if (Number.isInteger(r.retentionDays) && (r.retentionDays as number) >= 1) retentionDays = r.retentionDays as number;
    else warnings.push('usageStats.retentionDays must be a positive integer or null; keeping everything');
  }

  let flushSeconds = 60;
  if (r.flushSeconds !== undefined) {
    const f = r.flushSeconds;
    if (Number.isInteger(f) && (f as number) >= 10 && (f as number) <= 3600) flushSeconds = f as number;
    else warnings.push('usageStats.flushSeconds must be an integer from 10 to 3600; using 60');
  }

  let site = 'web';
  if (r.site !== undefined) {
    if (typeof r.site === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(r.site)) site = r.site;
    else warnings.push('usageStats.site is invalid; using "web"');
  }

  return {
    config: { operatorToken, allowIps, k, restrictedCountries: restricted, geoipFile, dbFile, retentionDays, flushSeconds, site },
    warnings,
  };
}

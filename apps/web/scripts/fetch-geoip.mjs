#!/usr/bin/env node
/**
 * Download the DB-IP "IP to City Lite" database used by the usage stats module
 * (apps/web/server/modules/usage-stats) to turn a visitor's address into country,
 * region and city. The address itself is never stored.
 *
 * - Fetches https://download.db-ip.com/free/dbip-city-lite-YYYY-MM.mmdb.gz for the
 *   current month, falling back to the previous month if it is not published yet.
 * - Gunzips as a stream, writes a temp file next to the target, validates it with
 *   mmdb-lib (database type must contain "City"), then renames it into place.
 * - On any failure the existing file is left untouched.
 *
 * Usage:
 *   node scripts/fetch-geoip.mjs [--out <file>] [--dry-run] [--help]
 *
 * Default output: <BIBLE_DATA_DIR, or the repo's data/>/geoip/dbip-city-lite.mmdb
 * (the same default the server uses for `usageStats.geoipFile`).
 *
 * The database is licensed CC BY 4.0: the site must show the attribution
 * "IP Geolocation by DB-IP" with a link to https://db-ip.com (the in-app privacy
 * settings do). No telemetry; the script prints no addresses.
 */
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import { Reader } from 'mmdb-lib';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(scriptDir, '..');

const HELP = `Usage: node scripts/fetch-geoip.mjs [--out <file>] [--dry-run] [--help]

Downloads the DB-IP "IP to City Lite" MMDB (CC BY 4.0) for the current month
(previous month if not yet published) and installs it atomically.

  --out <file>   destination (default: <BIBLE_DATA_DIR or repo data>/geoip/dbip-city-lite.mmdb)
  --dry-run      print what would be done; download nothing, write nothing
  --help         this text

Attribution required: "IP Geolocation by DB-IP" (https://db-ip.com), CC BY 4.0.`;

function parseArgs(argv) {
  const opts = { out: undefined, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--out') {
      opts.out = argv[++i];
      if (!opts.out) throw new Error('--out needs a file path');
    } else if (a.startsWith('--out=')) opts.out = a.slice(6);
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

function defaultOut() {
  const dataDir = process.env.BIBLE_DATA_DIR || resolve(packageRoot, '../../data');
  return join(dataDir, 'geoip', 'dbip-city-lite.mmdb');
}

function monthUrls(now = new Date()) {
  const fmt = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const cur = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return [fmt(cur), fmt(prev)].map((m) => ({ month: m, url: `https://download.db-ip.com/free/dbip-city-lite-${m}.mmdb.gz` }));
}

function validate(file) {
  const reader = new Reader(readFileSync(file));
  const type = reader.metadata?.databaseType ?? '';
  if (!/city/i.test(type)) throw new Error(`not a City database (type "${type}")`);
  return type;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { console.log(HELP); return; }
  const out = resolve(opts.out ?? defaultOut());
  const candidates = monthUrls();

  if (opts.dryRun) {
    console.log('Dry run: nothing is downloaded or written.');
    console.log(`Would try: ${candidates.map((c) => c.url).join('  then  ')}`);
    console.log(`Would write: ${out} (via ${out}.tmp-<pid>, atomic rename, validated first)`);
    console.log(existsSync(out) ? 'An existing file would be replaced only if the new one validates.' : 'No file exists there yet.');
    return;
  }

  mkdirSync(dirname(out), { recursive: true });
  const tmp = `${out}.tmp-${process.pid}`;
  let lastErr = 'no candidate tried';
  for (const { month, url } of candidates) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (res.status === 404 || res.status === 403) { lastErr = `${month}: not published (HTTP ${res.status})`; console.log(lastErr); continue; }
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      console.log(`Downloading ${url}`);
      await pipeline(Readable.fromWeb(res.body), createGunzip(), createWriteStream(tmp));
      const type = validate(tmp);
      renameSync(tmp, out);
      console.log(`Installed ${out} (${type}, ${(statSync(out).size / 1048576).toFixed(1)} MB, DB-IP ${month}).`);
      console.log('Restart the server so it loads the new database.');
      console.log('Attribution required (CC BY 4.0): "IP Geolocation by DB-IP" with a link to https://db-ip.com');
      return;
    } catch (err) {
      lastErr = `${month}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`Failed ${lastErr}`);
      rmSync(tmp, { force: true });
    }
  }
  rmSync(tmp, { force: true });
  console.error(`GeoIP update failed (${lastErr}). ${existsSync(out) ? 'The existing file was kept.' : 'No file was written.'}`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

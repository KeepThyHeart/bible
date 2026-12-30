/**
 * A small synthetic Explore module for the e2e data directory: one badge over John 1-4 (the chapters the
 * committed Bible fixture holds), built by the real builder (`scripts/explore/build-explore.mjs`) from the stepped
 * content of `fixtures/explore/content.ts` (steps with recipes, a list per section, blanks, topics, slips and a match set for two sections, an empty catalog), with flat
 * generated pictures (the real pictures are not in the repository). The Bible fixture's KJV and ASV give the builder
 * its verse text; the make check is left out (`--skip-make-check`) because the tiny content is not meant to pass it.
 * The module file is written next to the fixture Bibles and registered with the same scanner `pnpm run init`
 * uses, so the server finds it like any installed module.
 */
import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { deflateSync } from 'zlib';
import { exploreFixtureContent } from './fixtures/explore/content';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');

function crc32(buf: Buffer): number {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A flat-colour square PNG, `size` pixels wide. */
export function flatPng(size: number, rgb: [number, number, number]): Buffer {
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x++) { row[1 + x * 3] = rgb[0]; row[2 + x * 3] = rgb[1]; row[3 + x * 3] = rgb[2]; }
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Builds `explore_e2e.db` into `<dataDir>/modules` and registers it in `<dataDir>/main.db`. */
export function addExploreFixture(dataDir: string): void {
  const work = mkdtempSync(join(tmpdir(), 'explore-e2e-'));
  try {
    const art = join(work, 'art');
    mkdirSync(art);
    for (const size of [720, 160]) writeFileSync(join(art, `e2e-${size}.png`), flatPng(size, [96, 112, 160]));
    mkdirSync(join(dataDir, 'modules'), { recursive: true });
    const content = join(work, 'content');
    mkdirSync(join(content, 'sections'), { recursive: true });
    mkdirSync(join(content, 'catalogs'));
    const fx = exploreFixtureContent();
    const put = (file: string, data: unknown) => writeFileSync(join(content, file), `${JSON.stringify(data, null, 2)}\n`);
    put('badges.json', fx.badges);
    put('catalogs/e2e.json', fx.catalog);
    for (const s of fx.sections) put(`sections/${s.file}`, s.data);
    mkdirSync(join(content, 'blanks'));
    for (const b of fx.blanks) writeFileSync(join(content, 'blanks', b.file), b.text);
    execFileSync(process.execPath, [
      join(repoRoot, 'scripts', 'explore', 'build-explore.mjs'),
      '--content', content,
      '--art', art,
      '--out', join(dataDir, 'modules', 'explore_e2e.db'),
      '--bibles', join(dataDir, 'modules'),
      '--skip-make-check',
      '--abbreviation', 'EXPLOREE2E',
      '--license', 'CC0-1.0',
    ], { stdio: 'pipe' });
    execFileSync(process.execPath, [
      join(repoRoot, 'scripts', 'init', 'index.js'),
      `--data-dir=${dataDir}`, `--modules-dir=${dataDir}`, '--no-config', '--quiet',
    ], { stdio: 'pipe' });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

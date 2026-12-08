#!/usr/bin/env node
/**
 * Refresh electron-updater metadata after installers were signed outside
 * electron-builder (the SignPath path in .github/workflows/release.yml).
 *
 * electron-builder writes `latest.yml` (sha512 + size of each installer) and a
 * `.blockmap` per installer at build time. Signing changes the bytes, so both
 * go stale and electron-updater would reject the signed download. This script
 * recomputes them from the files as they now are.
 *
 *   node scripts/refresh-update-metadata.mjs [--dir dist] [--file latest.yml]
 *
 * For every `files[].url` in the yml it finds the file in --dir, rebuilds its
 * blockmap (same format electron-builder uses), and rewrites sha512 and size
 * (and the top-level `sha512` that older updaters read). Exits non-zero when a
 * listed file is missing. Writes nothing else.
 */
import { createRequire } from 'node:module';
import { readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
// Both are dependencies of app-builder-lib (electron-builder's engine, a
// devDependency here); resolve them through it rather than relying on hoisting.
const builderRequire = createRequire(require.resolve('electron-builder'));
const libRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'));
const yaml = libRequire('js-yaml');
const { buildBlockMap } = libRequire('./out/targets/blockmap/blockmap');

function parseArgs(argv) {
  const out = { dir: 'dist', file: 'latest.yml' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [flag, inline] = a.includes('=') ? a.split(/=(.*)/s) : [a, undefined];
    const value = () => (inline !== undefined ? inline : argv[++i]);
    if (flag === '--dir') out.dir = value();
    else if (flag === '--file') out.file = value();
    else if (flag === '--help' || flag === '-h') out.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/refresh-update-metadata.mjs [--dir dist] [--file latest.yml]');
    return;
  }
  const ymlPath = path.resolve(args.dir, args.file);
  const info = yaml.load(await readFile(ymlPath, 'utf8'));
  if (!info || !Array.isArray(info.files) || info.files.length === 0) {
    throw new Error(`${ymlPath} lists no files`);
  }

  for (const entry of info.files) {
    const file = path.resolve(args.dir, entry.url);
    try {
      await access(file);
    } catch {
      throw new Error(`${entry.url} is listed in ${args.file} but not found in ${args.dir}`);
    }
    // gzip blockmap beside the file, as electron-builder's createBlockmap does.
    const { sha512, size } = await buildBlockMap(file, 'gzip', `${file}.blockmap`);
    console.log(`${entry.url}: ${size} bytes, sha512 ${sha512.slice(0, 16)}...`);
    entry.sha512 = sha512;
    entry.size = size;
    if (info.path === entry.url) info.sha512 = sha512;
  }

  await writeFile(ymlPath, yaml.dump(info, { lineWidth: -1 }));
  console.log(`Updated ${ymlPath}`);
}

main().catch((err) => {
  console.error(`refresh-update-metadata: ${err.message}`);
  process.exit(1);
});

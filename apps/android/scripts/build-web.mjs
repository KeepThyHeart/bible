// Builds the web client for the phone (Vite mode `android`) into apps/android/www. Never touches apps/web/dist.
import { spawnSync } from 'node:child_process';

// A fixed build id makes the web bundle byte-for-byte reproducible (F-Droid). Default: the commit; the build timestamp otherwise changes every hash.
const sha = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout?.trim();
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../../web');
const out = resolve(here, '../www');
const r = spawnSync('pnpm', ['exec', 'vite', 'build', '--mode', 'android', '--outDir', out, '--emptyOutDir'], {
  cwd: web,
  stdio: 'inherit',
  env: { ...process.env, BUILD_ID: process.env.BUILD_ID ?? sha ?? 'dev', VITE_SERVER_URL: process.env.VITE_SERVER_URL ?? '' },
});
process.exit(r.status ?? 1);

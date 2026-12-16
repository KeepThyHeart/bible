// Builds the web client for the phone (Vite mode `android`) into apps/android/www. Never touches apps/web/dist.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../../web');
const out = resolve(here, '../www');
const r = spawnSync('pnpm', ['exec', 'vite', 'build', '--mode', 'android', '--outDir', out, '--emptyOutDir'], {
  cwd: web,
  stdio: 'inherit',
  env: { ...process.env, VITE_SERVER_URL: process.env.VITE_SERVER_URL ?? '' },
});
process.exit(r.status ?? 1);

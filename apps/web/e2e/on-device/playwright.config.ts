/**
 * The `on-device` Playwright project (task 0279 round 2, L3): the phone build (`vite build --mode android`) served by
 * `vite preview` with NO API server and no VITE_SERVER_URL, in Chromium at the Pixel 5 profile.
 *
 * Why its own config file rather than a project in `../playwright.config.ts`: that config's `webServer` entries (three
 * API servers and their data prep) start for every project, which is exactly what this project must not have. Run:
 *
 *   pnpm --filter @bible/web exec playwright test --config=e2e/on-device/playwright.config.ts
 *
 * Every request to `/api` fails the test (see `fixture.ts`); the build goes to `e2e/.data/on-device-dist` (git-ignored).
 */
import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'path';

const packageRoot = resolve(import.meta.dirname, '..', '..');
const PORT = Number.parseInt(process.env.ON_DEVICE_PORT ?? '', 10) || 4180;
export const DIST = resolve(packageRoot, 'e2e', '.data', 'on-device-dist');

export default defineConfig({
  testDir: './',
  testMatch: /.*\.spec\.ts/,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: 0,
  globalSetup: './globalSetup.ts',
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
    ...devices['Pixel 5'],
    // Chromium only: the Pixel 5 profile is a Chromium one and no other browser is downloaded for this project.
    browserName: 'chromium',
  },
  projects: [{ name: 'on-device' }],
  webServer: {
    // `ON_DEVICE_SKIP_BUILD=1` reuses an existing build while iterating on specs.
    command:
      (process.env.ON_DEVICE_SKIP_BUILD === '1' ? '' : `node node_modules/vite/bin/vite.js build --mode android --outDir ${JSON.stringify(DIST)} --emptyOutDir && `) +
      `node node_modules/vite/bin/vite.js preview --mode android --outDir ${JSON.stringify(DIST)} --port ${PORT} --strictPort`,
    cwd: packageRoot,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: process.env.PW_REUSE_SERVER === '1',
    timeout: 600_000,
    stdout: 'pipe',
    stderr: 'pipe',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});

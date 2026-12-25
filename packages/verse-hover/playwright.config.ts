import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  timeout: 30_000,
  use: { baseURL: 'http://127.0.0.1:4173', trace: 'off' },
  webServer: {
    // mini.db is not committed: cut it from the repo fixture (fixtures/bible-data) into e2e/.fixtures first (php.spec.ts reads it too).
    command: 'node test/fixtures/make-mini-db.mjs ../../fixtures/bible-data/modules/bible_kjv.db e2e/.fixtures && node build.mjs && node scripts/build-static.mjs --db=e2e/.fixtures/mini.db --out=e2e/.data --gzip && node e2e/server.mjs',
    url: 'http://127.0.0.1:4173/demo/article.html',
    reuseExistingServer: true,
    timeout: 60_000,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } }, grepInvert: /@phone/ },
    { name: 'phone', use: { ...devices['Pixel 5'] }, grep: /@phone/ },
  ],
});

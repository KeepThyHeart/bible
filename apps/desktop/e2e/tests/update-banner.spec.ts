/**
 * Update banner e2e (task 0254): the opt-in startup check, finding an app update on a
 * local fake release feed, shows the banner across the top (not a toast); "View updates"
 * opens the Updates dialog; the close button hides it. Two launches share one profile:
 * the first ticks "Check for updates at startup", the second shows the banner.
 * Linux only (same fake feed as updater-download.spec.ts).
 */

import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { dismissFirstRunDialog } from '../fixtures/electron.fixture';
import { dataEnv } from '../fixtures/dataDir';
import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test';

const MAIN_JS_PATH = process.env.E2E_MAIN_JS ?? path.resolve(__dirname, '../../out/main/index.js');
// Above any real version: an unpackaged launch reports Electron's own version (44.x), not package.json's.
const NEW_VERSION = '99.0.0';
const PAYLOAD = crypto.randomBytes(512 * 1024);
const APPIMAGE_NAME = `Bible-${NEW_VERSION}.AppImage`;

interface Feed { url: string; requests: string[]; failReleases: boolean; close(): Promise<void> }

async function startFeed(): Promise<Feed> {
  const requests: string[] = [];
  const state = { failReleases: false };
  const sha512 = crypto.createHash('sha512').update(PAYLOAD).digest('base64');
  const server = http.createServer((req, res) => {
    const url = (req.url ?? '').split('?')[0];
    requests.push(url);
    if (url.startsWith('/releases') && state.failReleases) {
      res.writeHead(503).end('unavailable');
    } else if (url.startsWith('/releases')) {
      const body = [{ tag_name: `v${NEW_VERSION}`, name: NEW_VERSION, body: 'Fake release for the updater e2e.', html_url: `http://127.0.0.1/releases/v${NEW_VERSION}`, prerelease: false, draft: false }];
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    } else if (url === '/latest-linux.yml') {
      const yml = `version: ${NEW_VERSION}\nfiles:\n  - url: ${APPIMAGE_NAME}\n    sha512: ${sha512}\n    size: ${PAYLOAD.length}\npath: ${APPIMAGE_NAME}\nsha512: ${sha512}\nreleaseDate: '2026-11-27T00:00:00.000Z'\n`;
      res.writeHead(200, { 'content-type': 'text/yaml' }).end(yml);
    } else if (url === `/${APPIMAGE_NAME}`) {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': PAYLOAD.length }).end(PAYLOAD);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, requests, get failReleases() { return state.failReleases; }, set failReleases(v: boolean) { state.failReleases = v; }, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test.skip(process.platform !== 'linux', 'fake feed is the Linux AppImage one');

test('startup check shows the top update banner; View updates opens the dialog; close hides it', async ({}, testInfo) => {
  const feed = await startFeed();
  const root = path.join(os.tmpdir(), 'bible-e2e', `update-banner-${testInfo.workerIndex}`);
  fs.rmSync(root, { recursive: true, force: true });
  const userDataDir = path.join(root, 'user');
  fs.mkdirSync(path.join(userDataDir, 'network'), { recursive: true });
  fs.writeFileSync(path.join(userDataDir, 'network', 'config.json'), JSON.stringify({ allowNetwork: true }));
  const data = dataEnv(path.join(root, 'data'));

  const launch = () => electron.launch({
    args: ['--password-store=basic', '--no-sandbox', '--disable-dev-shm-usage', MAIN_JS_PATH],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      ELECTRON_USER_DATA: userDataDir,
      ...data.env,
      BIBLE_REMOTE_SEMANTIC_URL: 'none',
      BIBLE_UPDATE_MANIFEST_URL: `${feed.url}/releases/latest`,
      BIBLE_E2E_UPDATE_FEED_URL: feed.url,
      APPIMAGE: path.join(root, 'Bible.AppImage'),
    },
  });

  let app: ElectronApplication | undefined;
  try {
    // Launch 1: the check is off by default, so no banner; tick the preference.
    app = await launch();
    let window: Page = await app.firstWindow();
    await window.waitForSelector('[data-testid="app-loaded"]', { timeout: 30000 });
    await dismissFirstRunDialog(window);
    await window.waitForTimeout(1500);
    await expect(window.getByTestId('update-banner')).toHaveCount(0);
    await window.evaluate(() => globalThis.dispatchEvent(new CustomEvent('command:app:openPreferences', { detail: { section: 'updates' } })));
    const box = window.getByTestId('updates-check-at-startup');
    if (!(await box.isVisible().catch(() => false))) {
      await window.getByText(/^Updates$/).first().click();
    }
    await box.check();
    await window.keyboard.press('Escape');
    await app.close();

    // Launch 2: the startup check finds the update and shows the banner.
    app = await launch();
    window = await app.firstWindow();
    await window.waitForSelector('[data-testid="app-loaded"]', { timeout: 30000 });
    await dismissFirstRunDialog(window);
    const banner = window.getByTestId('update-banner');
    await expect(banner).toBeVisible({ timeout: 20000 });
    await expect(banner).toHaveAttribute('role', 'region');
    await expect(window.getByTestId('update-banner-message')).toContainText('Updates are available');
    // Across the top of the window: above the header.
    const bannerBox = await banner.boundingBox();
    expect(bannerBox?.y).toBeLessThan(5);
    await window.screenshot({ path: path.join(testInfo.outputDir, 'update-banner.png') });

    // Close hides it for the session; the header badge still shows the update.
    await window.getByTestId('update-banner-dismiss').click();
    await expect(banner).toHaveCount(0);
    await expect(window.getByTestId('header-updates')).toBeVisible();

    // Opening the Updates view from the badge works too.
    await window.getByTestId('header-updates').click();
    await expect(window.getByTestId('updates-dialog')).toBeVisible();
  } finally {
    await app?.close().catch(() => undefined);
    await feed.close();
    data.cleanup();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('opening the Updates view after a failed startup check re-checks and never says up to date', async ({}, testInfo) => {
  const feed = await startFeed();
  const root = path.join(os.tmpdir(), 'bible-e2e', `update-recheck-${testInfo.workerIndex}`);
  fs.rmSync(root, { recursive: true, force: true });
  const userDataDir = path.join(root, 'user');
  fs.mkdirSync(path.join(userDataDir, 'network'), { recursive: true });
  fs.writeFileSync(path.join(userDataDir, 'network', 'config.json'), JSON.stringify({ allowNetwork: true }));
  const data = dataEnv(path.join(root, 'data'));
  const launch = () => electron.launch({
    args: ['--password-store=basic', '--no-sandbox', '--disable-dev-shm-usage', MAIN_JS_PATH],
    env: {
      ...process.env, NODE_ENV: 'test', ELECTRON_USER_DATA: userDataDir, ...data.env,
      BIBLE_REMOTE_SEMANTIC_URL: 'none', BIBLE_UPDATE_MANIFEST_URL: `${feed.url}/releases/latest`,
      BIBLE_E2E_UPDATE_FEED_URL: feed.url, APPIMAGE: path.join(root, 'Bible.AppImage'),
    },
  });
  let app: ElectronApplication | undefined;
  try {
    app = await launch();
    let window: Page = await app.firstWindow();
    await window.waitForSelector('[data-testid="app-loaded"]', { timeout: 30000 });
    await dismissFirstRunDialog(window);
    await window.evaluate(() => globalThis.dispatchEvent(new CustomEvent('command:app:openPreferences', { detail: { section: 'updates' } })));
    const box = window.getByTestId('updates-check-at-startup');
    if (!(await box.isVisible().catch(() => false))) await window.getByText(/^Updates$/).first().click();
    await box.check();
    await window.keyboard.press('Escape');
    await app.close();

    // Launch 2: the feed is down, so the startup check fails and finds nothing.
    feed.failReleases = true;
    app = await launch();
    window = await app.firstWindow();
    await window.waitForSelector('[data-testid="app-loaded"]', { timeout: 30000 });
    await dismissFirstRunDialog(window);
    await expect.poll(() => feed.requests.filter((r) => r.startsWith('/releases')).length, { timeout: 20000 }).toBeGreaterThan(0);
    await window.waitForTimeout(1500);

    // The feed comes back; opening the Updates view looks again instead of trusting the failed result.
    feed.failReleases = false;
    const before = feed.requests.filter((r) => r.startsWith('/releases')).length;
    await window.getByRole('button', { name: 'Help' }).click();
    await window.getByRole('menuitem', { name: /Check for updates/ }).click();
    const dialog = window.getByTestId('updates-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toContainText(/up to date/i);
    await expect(dialog).toContainText(NEW_VERSION, { timeout: 20000 });
    expect(feed.requests.filter((r) => r.startsWith('/releases')).length).toBeGreaterThan(before);
    await expect(dialog).not.toContainText(/up to date/i);
  } finally {
    await app?.close().catch(() => undefined);
    await feed.close();
    data.cleanup();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

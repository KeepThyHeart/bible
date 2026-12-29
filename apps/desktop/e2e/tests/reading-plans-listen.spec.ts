/**
 * Listen to today's reading, the confirmation, and the phone QR pop-up, in the real built app (build it with
 * `VITE_KTH_FLAGS=audio`; the main process flag is `KTH_FLAGS=audio`). Recordings are the WAV fixture.
 * Screenshots go to E2E_SHOT_DIR when it is set. The QR code is read back out of a screenshot of the pop-up.
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { dismissFirstRunDialog } from '../fixtures/electron.fixture';
import { dataEnv } from '../fixtures/dataDir';
import { writeAudioFixture } from '../fixtures/audioFixture';
import { decodeQrFromScreenshot } from '../fixtures/qrFromPng';

const MAIN_JS = process.env.E2E_MAIN_JS ?? path.resolve(__dirname, '../../out/main/index.js');
const SHOTS = process.env.E2E_SHOT_DIR;

function startServer(root: string): Promise<{ server: http.Server; base: string }> {
  const server = http.createServer((req, res) => {
    const file = path.join(root, decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
    const size = fs.statSync(file).size;
    const type = file.endsWith('.json') ? 'application/json' : 'audio/wav';
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (!m) { res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' }); fs.createReadStream(file).pipe(res); return; }
    const start = m[1] === '' ? size - Number(m[2]) : Number(m[1]);
    const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes' });
    fs.createReadStream(file, { start, end }).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })));
}

test.describe.serial('Listen to today\'s reading (desktop)', () => {
  test.setTimeout(240_000);
  let scratch = '';
  let server: http.Server | undefined;
  let app: ElectronApplication;
  let window: Page;
  let cleanupData: () => void = () => undefined;
  const shot = async (name: string) => { if (SHOTS) await window.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

  test.beforeAll(async () => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bible-plans-listen-'));
    const userDataDir = path.join(scratch, 'profile');
    const recordings = path.join(scratch, 'recordings');
    writeAudioFixture(recordings);
    const started = await startServer(recordings);
    server = started.server;
    fs.mkdirSync(path.join(userDataDir, 'network'), { recursive: true });
    fs.writeFileSync(path.join(userDataDir, 'network', 'config.json'), JSON.stringify({ allowNetwork: true }));
    const data = dataEnv(path.join(scratch, 'data'));
    cleanupData = data.cleanup;
    app = await electron.launch({
      args: ['--password-store=basic', '--no-sandbox', '--disable-dev-shm-usage', '--window-size=1280,800', MAIN_JS],
      env: { ...process.env, NODE_ENV: 'test', ELECTRON_USER_DATA: userDataDir, ...data.env, BIBLE_REMOTE_SEMANTIC_URL: 'none', KTH_FLAGS: 'audio', BIBLE_AUDIO_RECORDINGS_BASE: `${started.base}/audio` },
    });
    window = await app.firstWindow();
    await window.waitForSelector('[data-testid="app-loaded"]', { timeout: 30_000 });
    await dismissFirstRunDialog(window);
  });

  test.afterAll(async () => {
    await app?.close().catch(() => undefined);
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    cleanupData();
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  test('start a plan, listen to the day, answer the question', async () => {
    await window.evaluate(() => (globalThis as unknown as { __services: { registry: { execute(id: string): unknown } } }).__services.registry.execute('readingPlans.open'));
    await shot('0-plans-opened');
    await window.getByRole('button', { name: /^\+|Add a reading plan|Add plan/i }).first().click().catch(() => undefined);
    await window.locator('xpath=//*[normalize-space(text())="Psalms and Proverbs in a month"]/ancestor::*[.//button[normalize-space()="Start"]][1]').getByRole('button', { name: 'Start' }).first().click();
    await shot('2-start');
    await window.getByRole('button', { name: /^Start Reading Plan|^Start reading plan|^Start plan/i }).last().click();
    await expect(window.getByTestId('agenda-listen')).toBeVisible({ timeout: 20_000 });
    await shot('3-today');

    // The phone QR pop-up: with no sync address the pop-up asks for the web app's address, then shows the code.
    await window.getByRole('button', { name: /Listen on your phone/i }).first().click();
    const dialog = window.getByTestId('listen-qr-dialog');
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog.getByRole('textbox').fill('https://bible.example.org/app/');
    await dialog.getByRole('button', { name: 'Save' }).click();
    const img = window.getByTestId('listen-qr-image');
    await expect(img).toBeVisible({ timeout: 10_000 });
    await shot('4-phone-qr');
    const link = (await window.getByTestId('listen-qr-link').textContent())!;
    expect(link.startsWith('https://bible.example.org/app/#/@listen/1/KJV/')).toBe(true);
    const box = (await img.boundingBox())!;
    const decoded = decodeQrFromScreenshot(await window.screenshot(), box);
    expect(decoded).toBe(link);
    await window.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(dialog).toHaveCount(0);

    // Listen to today's reading.
    await window.getByRole('button', { name: /Listen to today/i }).click();
    await expect(window.getByTestId('audio-popup')).toBeVisible({ timeout: 20_000 });
    await shot('5-listening');
    await expect(window.getByTestId('audio-up-next')).toBeVisible({ timeout: 60_000 }); // between the two readings
    await shot('6-up-next');
    const confirm = window.getByTestId('listen-confirm');
    await expect(confirm).toBeVisible({ timeout: 150_000 });
    await shot('7-confirm');
    // Nothing was ticked by listening.
    for (const box of await window.getByTestId('agenda-reading').getByRole('checkbox').all()) await expect(box).not.toBeChecked();
    await confirm.getByRole('button', { name: /Mark/i }).first().click();
    await expect(confirm).toHaveCount(0, { timeout: 10_000 });
    await shot('8-after-confirm');
    await expect(window.getByText('Days read: 1 of 31')).toBeVisible(); // day 1 is done, and only because the question was answered
  });
});

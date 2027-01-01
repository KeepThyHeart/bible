/**
 * Extra troubleshooting details: nothing is recorded until the setting is on; then a wake records scroll
 * counts, an issue report carries them, and turning the setting off deletes them. Also: the app's log
 * (which it writes to stdout too) never has what was searched for.
 */
import fs from 'fs';
import path from 'path';
import { test, expect, type Page } from '../fixtures/electron.fixture';
import type { ElectronApplication } from '@playwright/test';
import { waitForKeywordIndexes } from '../fixtures/test-utils';

const wake = (app: ElectronApplication) =>
  app.evaluate(({ powerMonitor }) => { powerMonitor.emit('suspend'); powerMonitor.emit('resume'); });
const snapshotLines = (window: Page): Promise<string[] | undefined> =>
  window.evaluate(async () => (await (globalThis as any).electron.diagnostics.getStateSnapshot()).value.troubleshooting);

test('records scroll counts after a wake only when turned on', async ({ window, electronApp }, testInfo) => {
  const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'));
  const file = path.join(userData, 'diagnostics', 'troubleshooting.log');
  const read = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
  const bible = window.locator('.pane-content-bible').first();
  await expect(window.getByTestId('verse-16')).toBeVisible({ timeout: 30000 });

  await wake(electronApp);
  expect(await snapshotLines(window)).toBeUndefined();
  expect(fs.existsSync(file)).toBe(false);

  await window.evaluate(() => globalThis.dispatchEvent(new CustomEvent('command:app:openPreferences')));
  await window.locator('#preferences-tab-diagnostics').click();
  const box = window.getByTestId('diagnostics-troubleshooting');
  await expect(box).not.toBeChecked();
  await box.click();
  await expect(box).toBeChecked();
  await window.locator('#diagnostics-troubleshooting-hint').scrollIntoViewIfNeeded();
  await window.screenshot({ path: testInfo.outputPath('setting.png') });
  await window.keyboard.press('Escape');
  await expect(box).toBeHidden();

  await window.clock.install(); // a window counts for two minutes
  await wake(electronApp);
  await expect.poll(read).toMatch(/computer: resume\n.*scroll window \d+: watching after wake/);
  const b = (await bible.boundingBox())!;
  await window.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  // Ctrl first: Chromium lets a page cancel a scroll only from its first event.
  await window.keyboard.down('Control');
  await window.mouse.wheel(0, 100);
  await window.keyboard.up('Control');
  await window.mouse.wheel(0, 100);
  await window.clock.fastForward('02:05');
  const counts = /electron-wheel=[1-9]\d* page: seconds=\d+ wheel=2 ctrl=1 blocked=1 clicks=0 scrollbar=0/;
  await expect.poll(read).toMatch(counts);
  expect((await snapshotLines(window))!.join('\n')).toMatch(counts);

  await window.evaluate(() => (globalThis as any).electron.diagnostics.setConfig({ troubleshooting: false }));
  expect(fs.existsSync(file)).toBe(false);
  expect(await snapshotLines(window)).toBeUndefined();
});

test('keeps the counts when the app is closed before the two minutes are up', async ({ window, electronApp }) => {
  const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'));
  await expect(window.getByTestId('verse-16')).toBeVisible({ timeout: 30000 });
  await window.evaluate(() => (globalThis as any).electron.diagnostics.setConfig({ troubleshooting: true }));
  await wake(electronApp);
  const b = (await window.locator('.pane-content-bible').first().boundingBox())!;
  await window.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await window.mouse.wheel(0, 100);
  await window.waitForTimeout(6_000); // counts are passed on every five seconds
  await electronApp.close();
  const file = path.join(userData, 'diagnostics', 'troubleshooting.log');
  expect(fs.readFileSync(file, 'utf8')).toMatch(/electron-wheel=[1-9]\d* page: seconds=\d+ wheel=1 /);
});

test('the log has no search text', async ({ window, electronApp }) => {
  let output = '';
  electronApp.process().stdout?.on('data', (chunk) => { output += String(chunk); });
  await expect(window.getByTestId('verse-16')).toBeVisible({ timeout: 30000 });
  await waitForKeywordIndexes(window);
  await window.evaluate(() => (globalThis as any).electron.search.performSearch('Nicodemus', {}));
  await expect.poll(() => output).toMatch(/Performing search \(scope: /);
  expect(output).not.toContain('Nicodemus');
});

test('the log file keeps routine activity only when turned on', async ({ window, electronApp }) => {
  const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'));
  const file = path.join(userData, 'logs', 'main.log');
  const read = () => fs.readFileSync(file, 'utf8');
  await expect(window.getByTestId('verse-16')).toBeVisible({ timeout: 30000 });
  await waitForKeywordIndexes(window);
  const search = () => window.evaluate(() => (globalThis as any).electron.search.performSearch('Nicodemus', {}));
  const turn = (on: boolean) => window.evaluate((troubleshooting) => (globalThis as any).electron.diagnostics.setConfig({ troubleshooting }), on);

  await search();
  expect(read()).toMatch(/\[info\]\s+Started version \d/);
  expect(read().match(/\[info\]/g)).toHaveLength(1);

  await turn(true);
  await search();
  expect(read()).toMatch(/\[info\].*Performing search/);

  await turn(false);
  const before = read().match(/\[info\]/g)!.length;
  await search();
  expect(read().match(/\[info\]/g)).toHaveLength(before);
});

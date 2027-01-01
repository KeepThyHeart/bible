/**
 * The local log after the computer wakes: it has the scroll counts, and never what was searched for.
 * The app also writes its log to stdout, which is what this reads.
 */
import { test, expect } from '../fixtures/electron.fixture';
import { waitForKeywordIndexes } from '../fixtures/test-utils';

test('logs scroll counts after a wake, and no search text', async ({ window, electronApp }) => {
  let output = '';
  electronApp.process().stdout?.on('data', (chunk) => { output += String(chunk); });
  const bible = window.locator('.pane-content-bible').first();
  await expect(window.getByTestId('verse-16')).toBeVisible({ timeout: 30000 });
  await waitForKeywordIndexes(window);

  await window.clock.install(); // the window counts for two minutes
  await electronApp.evaluate(({ powerMonitor }) => { powerMonitor.emit('suspend'); powerMonitor.emit('resume'); });
  await expect.poll(() => output).toMatch(/\[scroll-diag\] computer: resume/);
  await expect.poll(() => output).toMatch(/\[scroll-diag\] window \d+: watching after wake/);

  const box = (await bible.boundingBox())!;
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Ctrl first: Chromium lets a page cancel a scroll only from its first event.
  await window.keyboard.down('Control');
  await window.mouse.wheel(0, 100);
  await window.keyboard.up('Control');
  await window.mouse.wheel(0, 100);
  await window.clock.fastForward('02:05');
  await expect.poll(() => output).toMatch(/electron-wheel=[1-9]\d* page: seconds=\d+ wheel=2 ctrl=1 blocked=1 clicks=0 scrollbar=0/);

  await window.evaluate(() => (globalThis as any).electron.search.performSearch('Nicodemus', {}));
  await expect.poll(() => output).toMatch(/Performing search \(scope: /);
  expect(output).not.toContain('Nicodemus');
});

/**
 * Reading panes scroll with the mouse wheel, by touch, and with the keyboard after a click on the text.
 *
 * jsdom has no layout, so only a real window can show this. The regression: a click on a verse put
 * focus on dockview's wrapper, outside the scroll area, and the scroll keys stopped working.
 */
import { test, expect, type Page } from '../fixtures/electron.fixture';
import type { Locator } from '@playwright/test';

const scrollTop = (el: Locator) => el.evaluate((e) => Math.round(e.scrollTop));
const setTop = (el: Locator, top: number) => el.evaluate((e, t) => { e.scrollTop = t; }, top);

async function expectWheelScrolls(window: Page, scroller: Locator): Promise<void> {
  await setTop(scroller, 0);
  const box = (await scroller.boundingBox())!;
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await window.mouse.wheel(0, 300);
  await expect.poll(() => scrollTop(scroller)).toBeGreaterThan(20);
}

/** Every scroll key moves `scroller` after a click on `text`. */
async function expectKeysScroll(window: Page, scroller: Locator, text: Locator): Promise<void> {
  await setTop(scroller, 0);
  await text.click();
  for (const key of ['PageDown', 'Space', 'End', 'ArrowDown']) {
    await setTop(scroller, 0);
    await window.keyboard.press(key);
    await expect.poll(() => scrollTop(scroller), { message: `${key} scrolls` }).toBeGreaterThan(10);
  }
  await window.keyboard.press('Home');
  await expect.poll(() => scrollTop(scroller), { message: 'Home scrolls' }).toBe(0);
}

test.describe('Scrolling', () => {
  test.beforeEach(async ({ window }) => {
    await expect(window.getByTestId('verse-16')).toBeVisible({ timeout: 30000 });
  });

  for (const mode of ['standard', 'reading', 'study']) {
    test(`the Bible pane scrolls by wheel and keyboard in ${mode} view`, async ({ window }) => {
      test.slow();
      await window.getByTestId('display-mode-select').selectOption(mode, { force: true });
      const bible = window.locator('.pane-content-bible').first();
      const word = window.locator('[data-testid="verse-2"] .word').first();
      await expect(word).toBeVisible({ timeout: 30000 });
      await expectWheelScrolls(window, bible);
      await expectKeysScroll(window, bible, word);
    });
  }

  test('the commentary pane scrolls by wheel and keyboard', async ({ window, electronApp }) => {
    test.slow();
    // The fixture's entry is short: a low window makes it overflow.
    await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1200, 420));
    await window.locator('.dockview-tab-content', { hasText: 'Commentary' }).first().click();
    const commentary = window.locator('.pane-content-commentary').first();
    await expect(commentary).toContainText(/\w{4}/, { timeout: 15000 });
    await expect.poll(() => commentary.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(30);
    await expectWheelScrolls(window, commentary);
    await expectKeysScroll(window, commentary, commentary.locator('p, span').filter({ hasText: /\w{4}/ }).first());
  });

  test('the Bible pane scrolls by touch, also after a pinch', async ({ window }) => {
    const bible = window.locator('.pane-content-bible').first();
    const box = (await bible.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const cdp = await window.context().newCDPSession(window);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ys: number[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: ys.map((py, id) => ({ x, y: py, id })) });
    const swipeUp = async () => {
      await setTop(bible, 0);
      await touch('touchStart', [y]);
      for (let i = 1; i <= 10; i++) await touch('touchMove', [y - i * 20]);
      await touch('touchEnd', []);
      await expect.poll(() => scrollTop(bible)).toBeGreaterThan(50);
    };

    await swipeUp();
    await touch('touchStart', [y - 50, y + 50]);
    for (let i = 1; i <= 5; i++) await touch('touchMove', [y - 50 - i * 12, y + 50 + i * 12]);
    await touch('touchEnd', []);
    await swipeUp();
  });
});

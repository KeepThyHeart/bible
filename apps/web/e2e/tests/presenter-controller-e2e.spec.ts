import { test, expect, tolerateSlowPreloadWarning } from '../fixtures';
import type { Page, BrowserContext } from '../fixtures';
import { desktopOnly, waitForVerses } from '../helpers';

/**
 * The Presenter workspace (`#/@present`): the reading app driving a screen.
 *
 * What has to be proved is the seam between the two halves -- that a session
 * started from the Presenter reaches a viewer opened somewhere else, whichever
 * way the item was sent (command box, transport, notes ▶, the item dialog), and
 * that screens can be linked either way round (task 0237): controller first
 * (join code), screen first (a one-time pairing code), or in the same browser.
 * Both halves run in real browser pages, because the whole point is that they
 * are two devices.
 *
 * The first visit asks what the device is; these tests answer "Controller" up
 * front (or click it, in the role test). There is no Go live step: opening the
 * Displays tab starts the session. Below 760px the Presenter is a different
 * layout, covered by the phone tests.
 */

const ROLE_KEY = 'present-device-role';

/** Open the Presenter from the app rail. */
async function openPresenter(page: Page): Promise<void> {
  await page.locator('.kth-app-rail [data-app-id="present"]').click();
  await expect(page).toHaveURL(/#\/@present$/);
  await expect(page.locator('.presenter-app')).toBeVisible({ timeout: 30000 });
}

/** Open the Displays tab (it starts the session) and return the join code. */
async function startSession(page: Page): Promise<string> {
  await page.getByRole('tab', { name: 'Displays' }).click();
  const code = page.locator('.pz-tabbody .present-panel__code');
  await expect(code).toBeVisible({ timeout: 10000 });
  return (await code.textContent())!.replace(/\s/g, '');
}

async function openWall(context: BrowserContext, joinCode: string): Promise<Page> {
  const wall = await context.newPage();
  await wall.goto(`/present/v/${joinCode}`);
  return wall;
}

/** Type into the Control tab's command box and press Enter. */
async function command(page: Page, text: string): Promise<void> {
  await page.getByRole('tab', { name: 'Control' }).click();
  const input = page.locator('.pz-control .present-cmd__input');
  await input.fill(text);
  await input.press('Enter');
}

test.describe('The Presenter workspace', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    // The Presenter is a lazy route entered cold: see tolerateSlowPreloadWarning.
    tolerateSlowPreloadWarning('WebKit reports lazy presenter chunks as unused when the machine is slow; the page itself works', testInfo);
    // Desktop layout; the phone layout has its own test below.
    desktopOnly(testInfo);
    await page.goto('/');
    await waitForVerses(page);
  });

  test.describe('as a controller', () => {
    test.beforeEach(async ({ page }) => {
      await page.evaluate((key) => localStorage.setItem(key, 'controller'), ROLE_KEY);
    });

    test('opens on Plan, with Control / Displays / Settings tabs over the preview', async ({ page }) => {
      await openPresenter(page);
      await expect(page.locator('.pz-notes')).toBeVisible();
      await expect(page.getByRole('radio', { name: 'Plan' })).toBeChecked();
      await expect(page.getByRole('radio', { name: 'Raw notes' })).toBeVisible();
      for (const name of ['Control', 'Displays', 'Settings']) await expect(page.getByRole('tab', { name })).toBeVisible();
      await expect(page.locator('.pz-preview')).toBeVisible();
      await expect(page.getByRole('button', { name: /Help/ })).toBeVisible();
    });

    test('the Displays tab yields a join code, and a joined viewer is counted', async ({ page, context }) => {
      await openPresenter(page);
      const joinCode = await startSession(page);
      expect(joinCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);

      const wall = await openWall(context, joinCode);
      await expect(wall.locator('.pv-lobby-code')).toBeVisible();
      await expect(page.locator('.pz-tabbody .pz-screens-chip')).toContainText('1', { timeout: 10000 });
      await wall.close();
    });

    test('New code replaces the join code; a linked screen stays linked, the old code stops working', async ({ page, context, request }) => {
      await openPresenter(page);
      const oldCode = await startSession(page);
      const wall = await openWall(context, oldCode);
      await expect(page.locator('.pz-tabbody .pz-screens-chip')).toContainText('1', { timeout: 10000 });

      const oldFormatted = (await page.locator('.pz-tabbody .present-panel__code').textContent())!;
      await page.getByTestId('new-code').click();
      await expect(page.locator('.pz-tabbody .present-panel__code')).not.toHaveText(oldFormatted, { timeout: 10000 });
      const newCode = (await page.locator('.pz-tabbody .present-panel__code').textContent())!.replace(/\s/g, '');
      expect(newCode).not.toBe(oldCode);

      expect((await request.get(`/api/present/j/${oldCode}/state`)).status()).toBe(404);
      expect((await request.get(`/api/present/j/${newCode}/state`)).status()).toBe(200);

      // The screen that was already linked still follows the presenter.
      await command(page, 'John 3:16');
      await expect(wall.locator('.pv-heading')).toHaveText('John 3', { timeout: 10000 });
      await wall.close();
    });

    test('the command box shows a reference on the wall at once, and "." blanks it', async ({ page, context }) => {
      await openPresenter(page);
      const wall = await openWall(context, await startSession(page));

      await command(page, 'John 3:16');
      await expect(wall.locator('.pv-heading')).toHaveText('John 3', { timeout: 10000 });
      await expect(wall.locator('.pv-verse--anchor')).toBeVisible();
      await expect(page.locator('.pz-control__showing')).toContainText('John 3');

      await command(page, '.');
      await expect(wall.locator('.pv-curtain')).toHaveCSS('opacity', '1', { timeout: 10000 });
      await expect(wall.locator('.pv-verse--anchor')).toHaveCount(1);

      await command(page, '.');
      await expect(wall.locator('.pv-curtain')).toHaveCSS('opacity', '0', { timeout: 10000 });
      await wall.close();
    });

    test('the transport blanks, unblanks, and steps both ways from a single verse', async ({ page, context }) => {
      await openPresenter(page);
      const wall = await openWall(context, await startSession(page));
      await command(page, 'John 3:16');
      await expect(wall.locator('.pv-verse--anchor')).toBeVisible({ timeout: 10000 });

      await page.locator('.pz-transport__btn--blank').click();
      await expect(wall.locator('.pv-curtain')).toHaveCSS('opacity', '1', { timeout: 10000 });
      await page.locator('.pz-transport__btn--blank').click();
      await expect(wall.locator('.pv-curtain')).toHaveCSS('opacity', '0', { timeout: 10000 });

      const anchor = () => wall.locator('.pv-verse--anchor').textContent();
      const start = await anchor();
      await page.locator('.pz-transport__btn .fa-chevron-right').click();
      await expect.poll(anchor, { timeout: 10000 }).not.toBe(start);
      await page.locator('.pz-transport__btn .fa-chevron-left').click();
      await expect.poll(anchor, { timeout: 10000 }).toBe(start);
      await page.locator('.pz-transport__btn .fa-chevron-left').click();
      await expect.poll(anchor, { timeout: 10000 }).not.toBe(start);
      await wall.close();
    });

    test('a ▶ beside a reference in Raw notes sends it to the wall', async ({ page, context }) => {
      await openPresenter(page);
      const wall = await openWall(context, await startSession(page));

      await page.getByRole('radio', { name: 'Raw notes' }).click();
      const editor = page.locator('.pz-notes .ProseMirror');
      await expect(editor).toBeVisible({ timeout: 10000 });
      await editor.click();
      await page.keyboard.type('Romans 8:1 and then more words typed after it');
      // Typing stays where it is (0237 bug 1): the text reads in order.
      await expect(editor).toContainText('Romans 8:1 and then more words typed after it');

      const play = page.locator('.pz-notes .pn-play').first();
      await expect(play).toBeVisible({ timeout: 10000 });
      await play.click();

      await expect(wall.locator('.pv-heading')).toHaveText('Romans 8', { timeout: 10000 });
      await wall.close();
    });

    test('+ Add puts a hymn with chosen verses in the plan; + Display shows one at once', async ({ page, context }) => {
      await openPresenter(page);
      const wall = await openWall(context, await startSession(page));

      await page.locator('.pz-notes .pz-split__caret').click();
      await page.getByRole('menuitem', { name: 'Hymn' }).click();
      const dialog = page.locator('.pz-item-dialog');
      await dialog.locator('.pz-item-dialog__hymn-search input').fill('460');
      await dialog.locator('.pz-item-dialog__hymn-row', { hasText: 'Amazing Grace' }).first().click();
      await expect(dialog.locator('.pz-item-dialog__verse').first()).toBeVisible({ timeout: 10000 });
      await dialog.locator('.pz-item-dialog__verse input[type="checkbox"]').nth(1).uncheck();
      await dialog.getByRole('button', { name: 'Add to plan' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('.pn-plan__card', { hasText: 'Amazing Grace' })).toBeVisible({ timeout: 10000 });

      await page.getByRole('tab', { name: 'Control' }).click();
      await page.locator('.pz-control .pz-split__caret').click();
      await page.getByRole('menuitem', { name: 'Hymn' }).click();
      await dialog.locator('.pz-item-dialog__hymn-search input').fill('460');
      await dialog.locator('.pz-item-dialog__hymn-row', { hasText: 'Amazing Grace' }).first().click();
      await expect(dialog.locator('.pz-item-dialog__verse').first()).toBeVisible({ timeout: 10000 });
      await dialog.getByRole('button', { name: 'Display now' }).click();

      await expect(wall.locator('.pv-hymn-line').first())
        .toHaveText('Amazing grace! how sweet the sound', { timeout: 10000 });
      await expect(wall.locator('.pv-hymn-credit')).toContainText('John Newton');
      await expect(page.locator('.pz-history')).toContainText('Amazing Grace');
      await wall.close();
    });

    test('ending the presentation tells the wall and offers a new one', async ({ page, context }) => {
      await openPresenter(page);
      const wall = await openWall(context, await startSession(page));

      await page.getByRole('button', { name: 'End presentation' }).click();
      await page.locator('.pz-tabbody .pz-btn--danger').click();

      await expect(wall.locator('.pv-lobby-hint')).toContainText(/ended/i, { timeout: 10000 });
      await expect(page.getByRole('button', { name: 'Start a new presentation' })).toBeVisible();
      await wall.close();
    });

    test('a screen opened first links with its pairing code', async ({ page, browser }) => {
      // Another device: its own browser context, so no same-browser shortcut.
      const other = await browser.newContext();
      const screen = await other.newPage();
      await screen.goto('/present/screen');
      const code = screen.locator('.pv-setup-code');
      await expect(code).toBeVisible({ timeout: 15000 });
      const pairCode = (await code.textContent())!.replace(/\s/g, '');
      expect(pairCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);

      await openPresenter(page);
      await startSession(page);
      await page.locator('.pz-link-input').fill(pairCode);
      await page.getByRole('button', { name: /^Link$/ }).click();
      await expect(screen.locator('.pv-setup')).toHaveCount(0, { timeout: 15000 });

      await command(page, 'John 3:16');
      await expect(screen.locator('.pv-heading')).toHaveText('John 3', { timeout: 10000 });
      await other.close();
    });

    test('a screen in the same browser links by itself', async ({ page, context }) => {
      await openPresenter(page);
      await startSession(page);
      const screen = await context.newPage();
      await screen.goto('/present/screen');
      await expect(screen.locator('.pv-notice')).toContainText(/Linked/i, { timeout: 15000 });

      await command(page, 'John 3:16');
      await expect(screen.locator('.pv-heading')).toHaveText('John 3', { timeout: 10000 });
      await screen.close();
    });
  });

  test('the first visit asks what the device is', async ({ page }) => {
    await page.evaluate((key) => localStorage.removeItem(key), ROLE_KEY);
    await openPresenter(page);
    await expect(page.locator('.pz-role')).toBeVisible();
    await page.locator('[data-role="controller"]').click();
    await expect(page.getByRole('tab', { name: 'Control' })).toBeVisible();
  });

  test('the back button returns to the reader', async ({ page }) => {
    await page.evaluate((key) => localStorage.setItem(key, 'controller'), ROLE_KEY);
    await openPresenter(page);
    await page.locator('.pz-appbar__back').click();
    // Kept mounted (hidden) for a grace period after leaving, so assert it is not shown.
    await expect(page.locator('.presenter-app')).toBeHidden();
    await waitForVerses(page);
  });
});

test.describe('The Presenter on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('present-device-role', 'controller');
      // Past the first-visit Displays sheet, which covers the controls.
      localStorage.setItem('present-howto-seen', '1');
    });
  });

  test('shows the controls, Verse/Hymn/Quote row, plan list and command bar', async ({ page }) => {
    await page.goto('/#/@present');
    await expect(page.locator('.pz-phone')).toBeVisible({ timeout: 10000 });

    // Not the desktop panes, and no rich-text editor at all.
    await expect(page.locator('.pz-notes')).toHaveCount(0);
    await expect(page.locator('.ProseMirror')).toHaveCount(0);

    await expect(page.locator('.pzp-controls .pz-transport')).toBeVisible();
    await expect(page.locator('.pzp-add')).toHaveCount(3);
    await expect(page.locator('.pzp-list')).toBeVisible();
    await expect(page.locator('.pzp-bottom .present-cmd--bar .present-cmd__input')).toBeVisible();
    // The "On screen" card is part of the frozen top.
    await expect(page.locator('.pzp-onscreen')).toBeVisible();
  });

  test('showing a verse from the item dialog adds it to the plan list', async ({ page }) => {
    await page.goto('/#/@present');
    await expect(page.locator('.pz-phone')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.pzp-row__text')).toHaveCount(0);

    // The same dialog as + Add / + Display on a wide screen.
    await page.locator('.pzp-add', { hasText: 'Verse' }).click();
    const dialog = page.locator('.pz-item-dialog');
    await dialog.getByRole('textbox', { name: 'Reference' }).fill('John 3:16');
    await dialog.getByRole('button', { name: 'Display now' }).click();

    // Anything shown is appended to the plan automatically.
    await expect(page.locator('.pzp-row__text').first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.pzp-onscreen')).toBeVisible();
  });
});

test.describe('The simple viewer (/present/solo)', () => {
  test('"/" opens the command prompt and a reference shows on the screen', async ({ page }, testInfo) => {
    desktopOnly(testInfo);
    await page.goto('/present/solo');

    // The always-visible launcher is there before anything is asked of it.
    await expect(page.locator('.pv-solo-launch')).toBeVisible({ timeout: 10000 });

    await page.keyboard.press('/');
    const input = page.locator('.pv-solo-cmd .present-cmd__input');
    await expect(input).toBeVisible();
    await input.fill('John 3:16');
    await input.press('Enter');

    await expect(page.locator('.pv-heading')).toHaveText('John 3', { timeout: 10000 });
    await expect(page.locator('.pv-verse--anchor')).toBeVisible();
  });
});

/**
 * The Audio Bible, end to end: the real server serving the fixture recording of
 * John 3 (KJV) under /audio, and the built client playing it.
 *
 * Only that one chapter has a recording, and no speech engine is configured, which
 * is the state the app ships in: the specs cover the recorded channel, and the
 * "nothing can play this translation" case with ASV. On-device speech is covered by
 * the unit tests with a fake engine; a real voice is a 60 MB download.
 *
 * The fixture plays half a second per verse, so the highlight is seen moving.
 */
import { test, expect, expectConsoleProblems } from '../fixtures';
import type { Page } from '../fixtures';
import { FIXTURE_VERSES } from '../audioFixture';
import { desktopOnly, mobileOnly, waitForVerses } from '../helpers';

const NO_AUDIO = 'No recording or speech voice is available for this translation yet.';

async function open(page: Page, hash: string) {
  // A fresh browser context per test: no stored session to restore.
  await page.goto(`/${hash}`);
  await waitForVerses(page);
  // The boot shows a default chapter for a moment before the hash's one: play only once it is John 3.
  await expect(page.locator('.verse').first()).toHaveAttribute('data-verse-id', /^43003\d{3}$/, { timeout: 15000 });
  // At tablet width (<= 1024px) the right pane is a fixed overlay on top of the reader's right
  // edge, and it covers the toolbar's Listen button. Collapse it, as a reader would, before using the toolbar.
  const rightPane = page.locator('.main-layout__right-pane');
  if (await rightPane.count() > 0 && (await rightPane.evaluate(el => getComputedStyle(el).position)) === 'fixed') {
    await page.locator('.right-pane-tabs__collapse').click();
    await expect(rightPane).toHaveCount(0);
  }
}

/** Listen opens the simple player (the bar, the default); its pop-out button opens the full player (the pop-up). */
async function popOut(page: Page) {
  const bar = page.getByTestId('audio-transport');
  await expect(bar).toBeVisible({ timeout: 10000 });
  await bar.getByTestId('audio-popout').click();
  await expect(page.getByTestId('audio-popup')).toBeVisible();
}

const playingVerse = (page: Page) => page.locator('.verse--playing').first();
const verseIdOf = async (page: Page, sel: string) => Number(await page.locator(sel).first().getAttribute('data-verse-id'));

test.describe('Audio Bible: desktop', () => {
  test.beforeEach(async ({}, testInfo) => { desktopOnly(testInfo); });

  test('plays the recording from the selected verse; the highlight follows but the selection does not move', async ({ page }) => {
    await open(page, '#/KJV/43/3/16');
    await expect(page.locator('.verse--study')).toHaveAttribute('data-verse-id', '43003016');
    await expect(page.getByTestId('audio-popup')).toHaveCount(0);
    const historyBefore = await page.evaluate(() => history.length);

    const listen = page.getByTestId('audio-listen');
    await expect(listen).toBeEnabled({ timeout: 15000 });
    await listen.click();

    // The bar (the desktop default) appears; popped out, the full player opens in the corner and says what is playing.
    await popOut(page);
    const popup = page.getByTestId('audio-popup');
    await expect(popup).toContainText('Recorded · KJV');
    await expect(listen).toHaveAttribute('aria-pressed', 'true');

    // The highlight starts at verse 16 and moves on; the selected verse stays 16.
    await expect(playingVerse(page)).toHaveAttribute('data-verse-id', '43003016', { timeout: 10000 });
    await expect.poll(async () => verseIdOf(page, '.verse--playing'), { timeout: 10000 }).toBeGreaterThan(43003016);
    await expect(page.locator('.verse--study')).toHaveAttribute('data-verse-id', '43003016');
    // One selected verse. The address names the player's place (with the audio marker), without adding history.
    await expect(page.locator('.verse--study')).toHaveCount(1);
    await expect(page).toHaveURL(/#\/KJV\/43\/3\/(1[7-9]|[23]\d)\/listen$/);
    expect(await page.evaluate(() => history.length)).toBe(historyBefore);
  });

  test('pause, resume and close from the pop-up', async ({ page }) => {
    await open(page, '#/KJV/43/3/1');
    const listen = page.getByTestId('audio-listen');
    await expect(listen).toBeEnabled({ timeout: 15000 });
    await listen.click();
    await popOut(page);
    await expect(playingVerse(page)).toBeVisible({ timeout: 10000 });

    await page.getByTestId('audio-play-pause').click();
    await expect(page.getByTestId('audio-play-pause')).toHaveAttribute('aria-label', 'Play');
    const pausedAt = await verseIdOf(page, '.verse--playing');
    await page.waitForTimeout(1200); // deliberate: proving that nothing moves while paused
    expect(await verseIdOf(page, '.verse--playing')).toBe(pausedAt);

    await page.getByTestId('audio-play-pause').click();
    await expect.poll(async () => verseIdOf(page, '.verse--playing'), { timeout: 10000 }).toBeGreaterThan(pausedAt);

    await page.getByTestId('audio-close').click();
    await expect(page.getByTestId('audio-popup')).toHaveCount(0);
    await expect(page.locator('.verse--playing')).toHaveCount(0);
  });

  test('the progress slider covers the chapter’s verses and jumps when released', async ({ page }) => {
    await open(page, '#/KJV/43/3/1');
    await expect(page.getByTestId('audio-listen')).toBeEnabled({ timeout: 15000 });
    await page.getByTestId('audio-listen').click();
    const slider = page.getByTestId('audio-progress');
    await expect(slider).toBeVisible({ timeout: 10000 });
    await expect(slider).toHaveAttribute('max', String(FIXTURE_VERSES - 1));
    await slider.focus();
    await page.keyboard.press('End');
    await expect.poll(async () => verseIdOf(page, '.verse--playing'), { timeout: 10000 }).toBeGreaterThanOrEqual(43003030);
  });

  test('clicking a verse of the chapter being read moves the reading there', async ({ page }) => {
    await open(page, '#/KJV/43/3/1');
    await expect(page.getByTestId('audio-listen')).toBeEnabled({ timeout: 15000 });
    await page.getByTestId('audio-listen').click();
    await expect(playingVerse(page)).toBeVisible({ timeout: 10000 });
    await page.getByTestId('audio-play-pause').click(); // hold still while clicking
    await expect(page.getByTestId('audio-play-pause')).toHaveAttribute('aria-label', 'Play');
    await page.locator('.bible-content .verse[data-verse-id="43003020"]').click();
    await expect(page.locator('.bible-content .verse--playing')).toHaveAttribute('data-verse-id', '43003020', { timeout: 10000 });
    await expect(page.locator('.verse--playing')).toHaveCount(1);
    // The clicked verse is also the selected one: one verse, one highlight.
    await expect(page.locator('.verse--study')).toHaveCount(1);
    await expect(page.locator('.verse--study')).toHaveAttribute('data-verse-id', '43003020');
  });

  test('the player is a bar, can be popped out, and docked again', async ({ page }) => {
    await open(page, '#/KJV/43/3/1');
    await expect(page.getByTestId('audio-listen')).toBeEnabled({ timeout: 15000 });
    await page.getByTestId('audio-listen').click();
    const bar = page.getByTestId('audio-transport');
    await expect(bar).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('audio-popup')).toHaveCount(0);
    // The settings are behind the gear; speed, Repeat, Continue and Playlist are in the full player.
    await expect(bar.getByTestId('audio-speed')).toHaveCount(0);
    await bar.getByTestId('audio-gear').click();
    await expect(page.getByTestId('audio-quick-settings')).toBeVisible();
    await page.keyboard.press('Escape');
    await bar.getByTestId('audio-popout').click();
    const popup = page.getByTestId('audio-popup');
    await expect(popup).toBeVisible();
    await expect(bar).toHaveCount(0);
    await expect(popup.getByTestId('audio-speed')).toBeVisible();
    await popup.getByTestId('audio-dock').click();
    await expect(popup).toHaveCount(0);
    await expect(bar).toBeVisible();
  });

  test('Alt+P toggles playback', async ({ page }) => {
    await open(page, '#/KJV/43/3/1');
    await expect(page.getByTestId('audio-listen')).toBeEnabled({ timeout: 15000 });
    await page.keyboard.press('Alt+p');
    await expect(page.getByTestId('audio-transport')).toBeVisible({ timeout: 10000 });
    await page.keyboard.press('Alt+p');
    await expect(page.getByTestId('audio-play-pause')).toHaveAttribute('aria-label', 'Play');
  });

  test('a translation with no recording and no speech engine: Listen is disabled and says why', async ({ page }) => {
    // Asking the server for a recording that does not exist is a 404, which the browser logs.
    expectConsoleProblems('probes for a recording that does not exist (404)');
    await open(page, '#/ASV/43/3');
    const listen = page.getByTestId('audio-listen');
    await expect(listen).toBeDisabled({ timeout: 15000 });
    await expect(listen).toHaveAttribute('title', NO_AUDIO);
  });

  test('downloading John for offline listening: it plays and seeks with the network off', async ({ page, context }, testInfo) => {
    // This test site publishes no offline module catalog (404), so the text step finds nothing to add.
    expectConsoleProblems('the offline module catalog is not published on the e2e site (404)');
    await open(page, '#/KJV/43/3/1');
    // Downloads are reached from the player's gear: start it, hold it still, and open them there.
    const listen = page.getByTestId('audio-listen');
    await expect(listen).toBeEnabled({ timeout: 15000 });
    await listen.click();
    await expect(playingVerse(page)).toBeVisible({ timeout: 10000 });
    await page.getByTestId('audio-play-pause').click();
    await page.getByTestId('audio-gear').click();
    await page.getByTestId('audio-quick-downloads').click();

    const dialog = page.getByTestId('audio-downloads-dialog');
    await expect(dialog).toBeVisible();
    // John is the one recorded book, and only chapter 3 of it is recorded.
    // The book being read is listed first and selected already; the same row is also under its testament.
    const current = dialog.getByTestId('audio-dl-current');
    const john = current.getByRole('checkbox', { name: 'John' });
    await expect(john).toBeVisible({ timeout: 15000 });
    await expect(current.getByTestId('audio-dl-book-43')).toContainText('1 of 21 chapters');
    await john.check();
    await expect(dialog.getByTestId('audio-dl-summary')).toContainText('1 book selected');
    await dialog.getByTestId('audio-dl-start').click();
    await expect(dialog.getByTestId('audio-dl-status')).toHaveText('The download finished.', { timeout: 60000 });
    await expect(current.getByTestId('audio-dl-book-43')).toContainText('Downloaded');
    await dialog.getByTestId('audio-dl-close').click();
    await expect(dialog).toHaveCount(0);

    // Network off: the downloaded chapter still plays, and seeking works (it plays from a blob).
    await page.keyboard.press('Escape'); // close the player settings, if still open
    await expect(page.getByTestId('audio-quick-settings')).toHaveCount(0);
    await page.getByTestId('audio-close').click(); // stop, so Listen starts afresh
    await expect(page.getByTestId('audio-transport')).toHaveCount(0);
    // Playwright's WebKit makes every load fail while the context is offline, blob: media URLs included
    // ("WebKit encountered an internal error": measured; the same blob plays when online), so there the
    // chapter is still played from the device copy (the player prefers it) but the network stays on.
    const offlineEmulation = !testInfo.project.name.includes('safari');
    if (offlineEmulation) await context.setOffline(true);
    await expect(listen).toBeEnabled({ timeout: 15000 });
    await listen.click();
    await expect(page.getByTestId('audio-transport')).toBeVisible({ timeout: 10000 });
    await expect(playingVerse(page)).toBeVisible({ timeout: 10000 });
    const slider = page.getByTestId('audio-progress');
    await expect(slider).toBeVisible();
    await slider.evaluate((el: HTMLInputElement) => {
      el.value = '18';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect.poll(async () => verseIdOf(page, '.verse--playing'), { timeout: 10000 }).toBeGreaterThanOrEqual(43003018);
    // Still playing after the jump (the position keeps moving).
    const first = await verseIdOf(page, '.verse--playing');
    await expect.poll(async () => verseIdOf(page, '.verse--playing'), { timeout: 10000 }).toBeGreaterThan(first);
    if (offlineEmulation) await context.setOffline(false);
  });

  test('the settings are in the player gear (no Audio tab in Settings); a switch is remembered', async ({ page }) => {
    await open(page, '#/KJV/43/3/1');
    const openGear = async () => {
      await expect(page.getByTestId('audio-listen')).toBeEnabled({ timeout: 15000 });
      await page.getByTestId('audio-listen').click();
      await page.getByTestId('audio-gear').click();
      await expect(page.getByTestId('audio-quick-settings')).toBeVisible();
    };
    await openGear();
    const follow = page.locator('#audio-quick-desktop-followAlong');
    await expect(follow).toBeChecked();
    await follow.uncheck();
    await expect(follow).not.toBeChecked();
    // A recording plays here, so nothing about a generated voice shows.
    await expect(page.getByTestId('audio-quick-voice-state')).toHaveCount(0);
    // The choice is remembered across a reload.
    await page.reload();
    await waitForVerses(page);
    await openGear();
    await expect(page.locator('#audio-quick-desktop-followAlong')).not.toBeChecked();
    // And Settings has no Audio tab.
    await page.keyboard.press('Escape');
    await page.locator('.header__action-btn[title="Settings"]').click();
    await expect(page.locator('.settings-panel__tab', { hasText: 'Audio' })).toHaveCount(0);
  });
});

test.describe('Audio Bible: phone', () => {
  test.beforeEach(async ({}, testInfo) => { mobileOnly(testInfo); });

  test('Listen opens the full-screen player; closing it leaves a mini-player, and playback continues', async ({ page }) => {
    await open(page, '#/KJV/43/3/1');
    const listen = page.getByTestId('audio-listen');
    await expect(listen).toBeEnabled({ timeout: 15000 });
    await listen.click();

    const player = page.getByTestId('audio-player-screen');
    await expect(player).toBeVisible({ timeout: 10000 });
    await expect(player).toHaveAttribute('role', 'dialog');
    await expect(player).toContainText('John 3');
    await expect(page.getByTestId('audio-mini')).toHaveCount(0);

    await page.getByTestId('audio-player-close').click();
    await expect(player).toHaveCount(0);
    const mini = page.getByTestId('audio-mini');
    await expect(mini).toBeVisible();
    await expect(mini).toContainText('John 3');
    // The text keeps following the reading behind the mini-player.
    await expect.poll(async () => verseIdOf(page, '.verse--playing'), { timeout: 10000 }).toBeGreaterThan(43003001);

    // Tapping the mini-player text reopens the player. The player has no Stop: minimise, then the mini-player's close stops.
    await mini.getByRole('button', { name: /open/i }).click();
    await expect(player).toBeVisible();
    await expect(page.getByTestId('audio-player-stop')).toHaveCount(0);
    await page.getByTestId('audio-player-close').click();
    await mini.getByRole('button', { name: /stop/i }).click();
    await expect(player).toHaveCount(0);
    await expect(mini).toHaveCount(0);
  });

  test('tapping a verse in the player moves the reading; the gear opens the settings sheet, and Back closes the sheet first', async ({ page }) => {
    await open(page, '#/KJV/43/3/1');
    await expect(page.getByTestId('audio-listen')).toBeEnabled({ timeout: 15000 });
    await page.getByTestId('audio-listen').click();
    const player = page.getByTestId('audio-player-screen');
    await expect(player).toBeVisible({ timeout: 10000 });
    await page.getByTestId('audio-play-pause').click(); // hold still
    const target = player.locator('.verse[data-verse-id="43003012"]');
    await target.scrollIntoViewIfNeeded();
    await target.click();
    await expect(player.locator('.verse--playing')).toHaveAttribute('data-verse-id', '43003012', { timeout: 10000 });

    await page.getByTestId('audio-player-gear').click();
    await expect(page.getByTestId('audio-quick-settings')).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('audio-quick-settings')).toHaveCount(0);
    await expect(player).toBeVisible();
  });

  test('the Android Back button closes the player and leaves playback going', async ({ page }) => {
    await open(page, '#/KJV/43/3/1');
    await expect(page.getByTestId('audio-listen')).toBeEnabled({ timeout: 15000 });
    await page.getByTestId('audio-listen').click();
    await expect(page.getByTestId('audio-player-screen')).toBeVisible({ timeout: 10000 });
    await page.goBack();
    await expect(page.getByTestId('audio-player-screen')).toHaveCount(0);
    await expect(page.getByTestId('audio-mini')).toBeVisible();
  });

  test('the mini-player is there in the other views too', async ({ page }) => {
    await open(page, '#/KJV/43/3/1');
    await expect(page.getByTestId('audio-listen')).toBeEnabled({ timeout: 15000 });
    await page.getByTestId('audio-listen').click();
    await expect(page.getByTestId('audio-player-screen')).toBeVisible({ timeout: 10000 });
    await page.getByTestId('audio-player-close').click();
    await page.locator('.mobile-nav__btn', { hasText: 'Search' }).click();
    await expect(page.getByTestId('audio-mini')).toBeVisible();
  });
});

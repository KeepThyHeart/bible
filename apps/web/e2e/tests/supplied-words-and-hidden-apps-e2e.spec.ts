import { test, expect, expectConsoleProblems } from '../fixtures';
import { desktopOnly, navigateTo, waitForVerses } from '../helpers';

/** Two regressions reported against 1.0.2-beta.1, checked in a real browser against the real server. */

test('KJV supplied words are italic and their neighbours are not', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  await page.goto('/');
  await waitForVerses(page);
  await navigateTo(page, 'Genesis 1:2');
  // "and darkness *was* upon the face of the deep"
  const supplied = page.locator('.verse .supplied', { hasText: /^was$/ }).first();
  await expect(supplied).toBeVisible();
  await expect(supplied).toHaveCSS('font-style', 'italic');
  await expect(page.locator('.verse').first()).toHaveCSS('font-style', 'normal');
});

test('words of Christ are red, and a supplied word among them is red and italic', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  await page.goto('/');
  await waitForVerses(page);
  await navigateTo(page, 'Matthew 10:5');
  // "These twelve Jesus sent forth ... saying, [Go not ... into *any* city of the Samaritans enter ye not:]"
  const verse = page.locator('.verse', { hasText: 'These twelve Jesus sent forth' }).first();
  const red = verse.locator('.christ-words').first();
  await expect(red).toBeVisible();
  const colors = await red.evaluate((el) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--christ-words)';
    el.parentElement!.appendChild(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return { actual: getComputedStyle(el).color, expected, around: getComputedStyle(el.parentElement!).color };
  });
  expect(colors.actual).toBe(colors.expected);
  expect(colors.actual).not.toBe(colors.around);

  const supplied = verse.locator('.supplied');
  await expect(supplied).toHaveText('any');
  await expect(supplied).toHaveCSS('font-style', 'italic');
  await expect(supplied).toHaveCSS('color', colors.actual);
});

test('the supplied-words setting removes the italics and leaves the red', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  const open = async (suppliedWords: string) => {
    await page.evaluate((v) => localStorage.setItem('bible-reader-settings', JSON.stringify({ theme: 'light', suppliedWords: v })), suppliedWords);
    await page.reload();
    await waitForVerses(page);
    await navigateTo(page, 'Matthew 10:5');
    const word = page.locator('.verse', { hasText: 'These twelve Jesus sent forth' }).first().locator('.supplied');
    return word.evaluate((el) => {
      const css = getComputedStyle(el);
      return { style: css.fontStyle, color: css.color };
    });
  };
  await page.goto('/');
  const italic = await open('italic');
  expect(italic).toMatchObject({ style: 'italic' });
  expect(await open('plain')).toMatchObject({ style: 'normal', color: italic.color });
});

test('apps stay hidden when the site config cannot be fetched', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  expectConsoleProblems('the config request is aborted on purpose; without it the client also probes offline downloads (404)');
  await page.route('**/api/config', (route) => route.abort());
  await page.goto('/#/@present');
  await waitForVerses(page); // the reader, not the Presenter
  await expect(page.locator('.presenter-app')).toHaveCount(0);
  await expect(page).not.toHaveURL(/@present/);
});

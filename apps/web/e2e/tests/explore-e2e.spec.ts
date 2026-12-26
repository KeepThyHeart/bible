import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { finishSection as finish, johnVerses, playQuestion } from '../exploreHelpers';

const finishSection = (page: Page, vs: Parameters<typeof finish>[1], key: string) => finish(page, vs, key);

/**
 * Explore, end to end on the real server and the real built bundle: signed out, at phone width, earn the
 * patch of the synthetic "John tour (test)" badge (built by e2e/exploreFixture.ts over John 1-4 of the Bible
 * fixture): work on it, finish the required section and one section from each group, pass the final review,
 * see the award, reload and still have it, then Stop and Undo. Questions are solved from the Bible text the
 * server holds, so no answer key is baked in.
 */
test.use({ viewport: { width: 360, height: 740 } });
test.setTimeout(90_000);

test('earn the patch signed out at phone width, keep it over a reload, Stop and Undo', async ({ page, request }) => {
  const vs = await johnVerses(request);
  await page.goto('/#/@explore');
  await expect(page.getByRole('heading', { name: 'Explore', level: 1 })).toBeVisible({ timeout: 30_000 });

  // Work on it: the card moves to "Working on".
  await page.getByRole('button', { name: 'Work on John tour (test)' }).click();
  await expect(page.getByRole('button', { name: 'Stop working on John tour (test)' })).toBeVisible();

  // The required section and one elective from each group.
  await finishSection(page, vs, 'overview');
  await finishSection(page, vs, 'word');
  await finishSection(page, vs, 'born-again');

  // The badge page offers the final review once the patch is within reach.
  await page.goto('/#/@explore/b/kth.e2e');
  await page.getByRole('button', { name: /Start final review/ }).click();
  await expect(page.getByText(/Question 1 of 4/)).toBeVisible();
  for (let q = 0; q < 4; q++) {
    await expect(page.getByText(`Question ${q + 1} of 4`)).toBeVisible();
    await playQuestion(page, vs);
  }
  await expect(page.getByRole('heading', { name: 'Patch earned' })).toBeVisible();
  // Signed out with no sign-in available here: nothing nags.
  await expect(page.getByText('Sign in to keep this badge')).toHaveCount(0);

  // It is kept in this browser.
  await page.goto('/#/@explore');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Earned' })).toBeVisible({ timeout: 30_000 });
  const earned = page.locator('section', { has: page.getByRole('heading', { name: 'Earned' }) });
  await expect(earned.getByText('John tour (test)')).toBeVisible({ timeout: 30_000 });

  // Work on it again for the silver star, then Stop and Undo.
  await earned.getByRole('button', { name: 'Work on John tour (test)' }).click();
  await page.getByRole('button', { name: 'Stop working on John tour (test)' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Stopped working on' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Stop working on John tour (test)' })).toBeVisible();
});

const activeKey = (page: Page) => page.evaluate(() => document.activeElement?.closest('[data-fk]')?.getAttribute('data-fk') ?? `(${document.activeElement?.tagName}.${document.activeElement?.className})`);
const enter = async (page: Page, sel: string) => { await page.locator(sel).focus(); await page.keyboard.press('Enter'); };

test.describe('wide screens', () => {
  test.use({ viewport: { width: 1000, height: 800 } });

  test('the Bible version picker shares the breadcrumb row on the badge and section pages', async ({ page }) => {
    for (const route of ['/#/@explore/b/kth.e2e', '/#/@explore/b/kth.e2e/s/word']) {
      await page.goto(route);
      const crumbs = page.locator('.explore-top .kth-crumbs');
      const picker = page.locator('.explore-top .explore-version');
      await expect(picker).toBeVisible({ timeout: 30_000 });
      const [c, p] = [await crumbs.boundingBox(), await picker.boundingBox()];
      expect(c && p, route).toBeTruthy();
      // They overlap vertically (one row), the picker is to the side, and it is not stretched across the page.
      expect(p!.y < c!.y + c!.height && c!.y < p!.y + p!.height, `${route}: one row`).toBe(true);
      expect(p!.width, `${route}: picker width`).toBeLessThan(500);
    }
  });
});

test.describe('focus comes back to the card that opened a page', () => {
  test.use({ viewport: { width: 900, height: 800 } });

  test('home -> badge -> home, by breadcrumb and by browser Back (keyboard)', async ({ page }) => {
    await page.goto('/#/@explore');
    await expect(page.getByRole('heading', { name: 'Explore', level: 1 })).toBeVisible({ timeout: 30_000 });
    await enter(page, '[data-fk="b:kth.e2e"]');
    await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
    await page.locator('.kth-crumbs__link', { hasText: 'Explore' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Explore', level: 1 })).toBeVisible();
    await expect.poll(() => activeKey(page)).toBe('b:kth.e2e');

    await enter(page, '[data-fk="b:kth.e2e"]');
    await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Explore', level: 1 })).toBeVisible();
    await expect.poll(() => activeKey(page)).toBe('b:kth.e2e');
  });

  test('badge -> section -> badge, by breadcrumb and by browser Back (keyboard)', async ({ page }) => {
    await page.goto('/#/@explore/b/kth.e2e');
    await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible({ timeout: 30_000 });
    await enter(page, '[data-fk="s:word"]');
    await expect(page.getByRole('heading', { name: 'The Word', level: 1 })).toBeVisible();
    await page.locator('.kth-crumbs__link', { hasText: 'John tour (test)' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
    await expect.poll(() => activeKey(page)).toBe('s:word');

    await enter(page, '[data-fk="s:born-again"]');
    await expect(page.locator('.explore-player, .explore-section').first()).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
    await expect.poll(() => activeKey(page)).toBe('s:born-again');
  });
});

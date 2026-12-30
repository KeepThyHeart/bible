import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { armExplore, finishSection, playAll, playReviews, STEPS } from '../exploreHelpers';

/**
 * Explore, end to end on the real server and the real built bundle: signed out, at phone width, earn the
 * patch of the synthetic "John tour (test)" badge (built by e2e/exploreFixture.ts over John 1-4 of the Bible
 * fixture, in the stepped format): work on it, play every step of the required section and one section from each
 * group, pass the badge review parts, see the award, reload and still have it, then Stop and Undo; and Clear a
 * badge's progress. The engine makes the questions from the Bible text, so the specs read each question from the
 * app's test probe (see exploreHelpers.ts) instead of keeping an answer key.
 */
test.use({ viewport: { width: 360, height: 740 } });
// Each right answer now waits for the page to move on by itself (about 1.2 s or more), so a full run takes minutes.
test.setTimeout(900_000);
test.beforeEach(async ({ page }) => { await armExplore(page); });

test('earn the patch signed out at phone width, keep it over a reload, Stop and Undo', async ({ page }) => {
  await page.goto('/#/@explore');
  await expect(page.getByRole('heading', { name: 'Explore', level: 1 })).toBeVisible({ timeout: 30_000 });

  // Work on it: the badge page opens (to look through the sections first), and Home lists it under "Working on".
  await page.getByRole('button', { name: 'Work on John tour (test)' }).click();
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Stop working on John tour (test)' })).toBeVisible();

  // The required section and one elective from each group.
  await finishSection(page, 'overview');
  await finishSection(page, 'word');
  await finishSection(page, 'born-again');

  // The badge page offers the final review once the patch is within reach.
  await playReviews(page);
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
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
  await page.goBack();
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

test('Clear removes the progress of one badge after a confirmation, and Keep changes nothing', async ({ page }) => {
  await page.goto('/#/@explore/b/kth.e2e');
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible({ timeout: 30_000 });
  // Nothing to clear yet.
  await expect(page.getByText('Clear progress and start again')).toHaveCount(0);

  await finishSection(page, 'word');
  await page.goto('/#/@explore/b/kth.e2e');
  const open = page.getByText('Clear progress and start again');
  await expect(open).toBeVisible({ timeout: 30_000 });

  // Keep: the dialog closes and the progress stays.
  await open.click();
  const dlg = page.getByRole('alertdialog');
  await expect(dlg.getByText('Clear your progress in John tour (test)?')).toBeVisible();
  await expect(dlg.getByText('In this browser. It cannot be undone.')).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'Keep my progress' })).toBeFocused();
  await dlg.getByRole('button', { name: 'Keep my progress' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(open).toBeVisible();

  // Clear: the rows go, the link goes, and a reload still shows nothing finished.
  await open.click();
  await dlg.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByText('Clear progress and start again')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Clear progress and start again')).toHaveCount(0);
  await page.goto('/#/@explore/b/kth.e2e/s/word');
  await expect(page.getByText(/ is done\./)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Continue: |^Start/ }).first()).toBeVisible({ timeout: 30_000 });
});

/** The widest thing on the page (visible elements only), against the window. */
const overflow = (page: Page) => page.evaluate(() => {
  const w = document.documentElement.clientWidth;
  const bad: string[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('.explore-app *'))) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && (r.right > w + 1 || r.left < -1)) bad.push(`${el.tagName}.${el.className}`);
  }
  return { sideways: document.documentElement.scrollWidth > w + 1, bad: bad.slice(0, 5) };
});

test('nothing is wider than the phone screen, even with a very long Continue title', async ({ page }) => {
  await page.goto('/#/@explore/b/kth.e2e/s/overview');
  const bar = page.locator('.explore-bar__main');
  await expect(bar).toBeVisible({ timeout: 30_000 });
  // The longest step title the content has, and then some.
  await bar.evaluate((el) => { el.textContent = 'Continue: Evil on the earth, and Noah’s favor in the eyes of the Lord, and the long walk'; });
  expect(await overflow(page)).toEqual({ sideways: false, bad: [] });
  await page.goto(`/#/@explore/b/kth.e2e/s/overview/${STEPS.overview[0]}`);
  await expect(page.locator('.kth-explore-q')).toBeVisible({ timeout: 30_000 });
  expect(await overflow(page)).toEqual({ sideways: false, bad: [] });
});

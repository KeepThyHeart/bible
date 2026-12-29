import { test, expect } from '../fixtures';
import { armExplore } from '../exploreHelpers';

/**
 * Explore round 3, on the real server and bundle with the synthetic "John tour (test)" badge (e2e/exploreFixture.ts):
 * starting a badge lands on its page with the sections listed, any section can be looked through without a step
 * starting, and each step names its own reading (in the section's list and on a card before the first question)
 * with an Open in Bible button.
 */
test.setTimeout(120_000);
test.beforeEach(async ({ page }) => { await armExplore(page); });

const hash = (url: string) => decodeURIComponent(new URL(url).hash);

test('browse before start: Work on this lands on the badge page; a section opens without a step starting', async ({ page }) => {
  await page.goto('/#/@explore');
  await expect(page.getByRole('heading', { name: 'Explore', level: 1 })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Work on John tour (test)' }).click();

  // The badge page, with its sections listed; no question anywhere.
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
  expect(hash(page.url())).toMatch(/@explore\/b\/kth\.e2e$/);
  for (const s of ['overview', 'word', 'disciples', 'born-again', 'well']) await expect(page.locator(`[data-fk="s:${s}"]`)).toHaveCount(1);
  await expect(page.locator('.kth-explore-q')).toHaveCount(0);

  // The main button opens the first section's page, not its first step.
  await page.getByRole('button', { name: 'Start with Overview of John' }).click();
  await expect(page.getByRole('heading', { name: 'Overview of John', level: 1 })).toBeVisible();
  expect(hash(page.url())).toMatch(/\/s\/overview$/);
  await expect(page.locator('.explore-steprow')).toHaveCount(7);
  await expect(page.locator('.kth-explore-q')).toHaveCount(0);

  // Back to the badge, and look through another section: still nothing starts.
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
  await page.locator('[data-fk="s:born-again"]').click();
  await expect(page.getByRole('heading', { name: 'Born again', level: 1 })).toBeVisible();
  await expect(page.locator('.explore-steprow')).toHaveCount(5);
  await expect(page.locator('.kth-explore-q')).toHaveCount(0);

  // Home's Start (the badge is in Working on now) also opens the badge page.
  await page.goto('/#/@explore');
  await page.getByRole('button', { name: 'Start John tour (test)' }).click();
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
});

test('the step shows its own reading with an Open in Bible link', async ({ page }) => {
  await page.goto('/#/@explore/b/kth.e2e/s/word');
  await expect(page.getByRole('heading', { name: 'The Word', level: 1 })).toBeVisible({ timeout: 30_000 });

  // In the list: each step's own verses, the whole section for the check, the key verses for the verses step.
  const ref = (step: string) => page.locator(`[data-step="${step}"] .explore-steprow__ref`);
  await expect(ref('a')).toHaveText('John 1:1-9');
  await expect(ref('b')).toHaveText('John 1:10-18');
  await expect(ref('order')).toHaveText('Whole section');
  await expect(ref('check')).toHaveCount(0); // the check waits for the other steps: its row is not a button
  await expect(ref('keys')).toHaveText('Key verses: John 1:1; 1:12; 1:14');

  // The step itself: the card before the first question, with the question under it.
  await page.locator('[data-step="b"]').click();
  const card = page.locator('[data-fk="step-reading"]');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText('Read John 1:10-18');
  await expect(page.locator('.kth-explore-q')).toBeVisible();
  const stepHash = hash(page.url());
  expect(stepHash).toMatch(/\/s\/word\/b$/);

  // Open in Bible leaves Explore for the Bible at that passage, as the section's own button does.
  await card.getByRole('button', { name: 'Open in Bible' }).click();
  await expect.poll(() => hash(page.url()).includes('@explore')).toBe(false);
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });

  // Back in Explore at the step, the reading is still there before the first answer.
  await page.goto(`/${stepHash}`);
  await expect(page.locator('[data-fk="step-reading"]')).toContainText('Read John 1:10-18', { timeout: 30_000 });
});

// Open in Bible and back: the browser's Back lands on the same step or section, and the reader shows a way back.
async function openFromStep(page: import('@playwright/test').Page) {
  await page.goto('/#/@explore/b/kth.e2e/s/word');
  await expect(page.getByRole('heading', { name: 'The Word', level: 1 })).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-step="b"]').click();
  const card = page.locator('[data-fk="step-reading"]');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole('button', { name: 'Open in Bible' }).click();
  await expect.poll(() => hash(page.url()).includes('@explore')).toBe(false);
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  // At the step's own passage, also when Explore was the first thing loaded (the reader boots after the first move).
  await expect.poll(() => hash(page.url())).toMatch(/\/43\/1(\/|$)/);
}
async function openFromSection(page: import('@playwright/test').Page) {
  await page.goto('/#/@explore/b/kth.e2e/s/word');
  await expect(page.getByRole('heading', { name: 'The Word', level: 1 })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Open in Bible' }).first().click();
  await expect.poll(() => hash(page.url()).includes('@explore')).toBe(false);
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => hash(page.url())).toMatch(/\/43\/1(\/|$)/);
}
const backBar = (page: import('@playwright/test').Page) => page.getByTestId('return-bar-back');

test('step -> Bible -> browser Back lands on the same step, with its place', async ({ page }) => {
  await openFromStep(page);
  await expect(backBar(page)).toContainText('Back to Explore');
  await page.goBack();
  await expect(page.locator('[data-fk="step-reading"], .kth-explore-q').first()).toBeVisible({ timeout: 30_000 });
  expect(hash(page.url())).toMatch(/@explore\/b\/kth\.e2e\/s\/word\/b$/);
  await expect(page.getByTestId('return-bar-back')).toHaveCount(0);
});

test('step -> Bible -> the return button, also after another chapter and a reload', async ({ page }) => {
  await openFromStep(page);
  await expect(backBar(page)).toBeVisible();
  // Another chapter, by the reader's own next-chapter button (phone or desktop).
  await page.locator('.bible-content__nav-btn, .bible-toolbar__chapter-nav button').last().click();
  await expect.poll(() => hash(page.url())).toMatch(/KJV\/43\/2/);
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  await expect(backBar(page)).toBeVisible();
  await page.reload();
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  await expect(backBar(page)).toBeVisible();
  await backBar(page).click();
  await expect.poll(() => hash(page.url())).toMatch(/@explore\/b\/kth\.e2e\/s\/word\/b$/);
  await expect(page.locator('.kth-explore-q').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('return-bar-back')).toHaveCount(0);
});

test('the return bar can be dismissed, and a fresh visit to the Bible has none', async ({ page }) => {
  await openFromStep(page);
  await page.getByTestId('return-bar-dismiss').click();
  await expect(backBar(page)).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  await expect(backBar(page)).toHaveCount(0);
  await page.goto('/#/KJV/3/16');
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  await expect(backBar(page)).toHaveCount(0);
});

test('section -> Bible -> browser Back, and the return button', async ({ page }) => {
  await openFromSection(page);
  await expect(backBar(page)).toContainText('Back to Explore');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'The Word', level: 1 })).toBeVisible({ timeout: 30_000 });
  expect(hash(page.url())).toMatch(/@explore\/b\/kth\.e2e\/s\/word$/);

  await openFromSection(page);
  await backBar(page).click();
  await expect(page.getByRole('heading', { name: 'The Word', level: 1 })).toBeVisible({ timeout: 30_000 });
  expect(hash(page.url())).toMatch(/@explore\/b\/kth\.e2e\/s\/word$/);
  await expect(page.getByTestId('return-bar-back')).toHaveCount(0);
});

test('the step header at phone width is two compact lines with 44 px targets', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/#/@explore/b/kth.e2e/s/word/b');
  await expect(page.locator('.kth-explore-q').first()).toBeVisible({ timeout: 30_000 });
  const crumbs = await page.locator('.explore-step__crumbs').boundingBox();
  const bar = await page.locator('.explore-step__steps').boundingBox();
  const q = await page.locator('.explore-player').boundingBox();
  expect(crumbs && bar && q).toBeTruthy();
  expect(bar!.y + bar!.height - crumbs!.y).toBeLessThan(120); // two 44 px lines and a gap
  for (const sel of ['[data-fk="step-badge"]', '[data-fk="step-section"]', '[data-fk="prev-step"], [data-fk="next-step"]']) {
    const box = await page.locator(sel).first().boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(43.5);
    expect(box!.width).toBeGreaterThanOrEqual(43.5);
  }
  expect(q!.y).toBeGreaterThan(bar!.y);
});

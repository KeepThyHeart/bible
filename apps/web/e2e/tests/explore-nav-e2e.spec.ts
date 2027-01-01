import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { answerAndNext, armExplore, hashOf, openStep, playStepToEnd, questionForm, startStep, stepCounter, stepRoute } from '../exploreHelpers';

/**
 * Explore navigation and a step's place, on the real server and bundle with the synthetic "John tour (test)" badge
 * (see exploreFixture.ts): going up a breadcrumb never leaves Explore, also after a trip to the Bible and back (each
 * project runs it at its own screen size, phone and desktop); a step's total is fixed from the first question and its bar
 * never goes back; a step left part-way keeps its place, shows as partly done in its section, and resumes there.
 */
test.setTimeout(240_000);
test.beforeEach(async ({ page }) => { await armExplore(page); });

const badgeTitle = (page: Page) => page.getByRole('heading', { name: 'John tour (test)', level: 1 });
const crumb = (page: Page, name: string) => page.locator('.explore-crumbs__link', { hasText: name });
const backBar = (page: Page) => page.getByTestId('return-bar-back');
const inExplore = (page: Page) => hashOf(page.url()).includes('@explore');

/** A crumb was tapped: Explore shows the wanted page, stays there after the history settles, and the reader is not on screen. */
async function expectStays(page: Page, route: RegExp, shown: () => ReturnType<Page['locator']>) {
  await expect(shown()).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => hashOf(page.url())).toMatch(route);
  // Explore checks the history a moment after it goes up: wait it out and look again.
  await page.waitForTimeout(900);
  expect(hashOf(page.url())).toMatch(route);
  await expect(shown()).toBeVisible();
  await expect(page.locator('.verse:visible')).toHaveCount(0);
}

async function leaveForBible(page: Page, from: 'section' | 'step') {
  if (from === 'section') {
    await page.goto('/#/@explore/b/kth.e2e/s/word');
    await expect(page.locator('.explore-section--steps')).toBeVisible({ timeout: 30_000 });
    await page.locator('[data-fk="open-bible"]').click();
  } else {
    await page.goto(stepRoute('word', 'a'));
    const card = page.locator('[data-fk="step-card"]');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.locator('[data-fk="open-bible"]').click();
  }
  await expect.poll(() => inExplore(page)).toBe(false);
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  // The reader boots after the first move and may land elsewhere once: wait until it stands at the passage.
  await expect.poll(() => hashOf(page.url())).toMatch(/\/43\/1(\/|$)/);
}

for (const via of ['browser Back', 'the return bar'] as const) {
  test(`section -> Open in Bible -> ${via} -> the badge crumb stays in Explore on the badge page`, async ({ page }) => {
    await leaveForBible(page, 'section');
    if (via === 'browser Back') await page.goBack(); else await backBar(page).click();
    await expect(page.locator('.explore-section--steps')).toBeVisible({ timeout: 30_000 });
    await crumb(page, 'John tour (test)').click();
    await expectStays(page, /@explore\/b\/kth\.e2e$/, () => badgeTitle(page));
    // And one more level up.
    await crumb(page, 'Explore').click();
    await expectStays(page, /@explore$/, () => page.getByRole('heading', { name: 'Explore', level: 1 }));
  });

  test(`step -> Open in Bible -> ${via} -> the section crumb, then the badge crumb, stay in Explore`, async ({ page }) => {
    await leaveForBible(page, 'step');
    if (via === 'browser Back') await page.goBack(); else await backBar(page).click();
    await expect(page.locator('[data-fk="step-card"]')).toBeVisible({ timeout: 30_000 });
    await crumb(page, 'The Word').click();
    await expectStays(page, /@explore\/b\/kth\.e2e\/s\/word$/, () => page.getByRole('heading', { name: 'The Word', level: 1 }));

    // From the step again, straight to the badge (skipping the section).
    await leaveForBible(page, 'step');
    if (via === 'browser Back') await page.goBack(); else await backBar(page).click();
    await expect(page.locator('[data-fk="step-card"]')).toBeVisible({ timeout: 30_000 });
    await crumb(page, 'John tour (test)').click();
    await expectStays(page, /@explore\/b\/kth\.e2e$/, () => badgeTitle(page));
  });
}

for (const via of ['browser Back', 'the return bar'] as const) {
  test(`after Open in Bible and ${via}, the browser's Back goes up in Explore and not through the Bible`, async ({ page }) => {
    await page.goto('/#/@explore');
    await page.locator('[data-fk="b:kth.e2e"]').click();
    await page.locator('[data-fk="s:word"]').click();
    await expect(page.locator('.explore-section--steps')).toBeVisible({ timeout: 30_000 });
    // Twice: the reader boots on the first trip and is there on the second.
    for (let trip = 0; trip < 2; trip++) {
      await page.locator('[data-fk="open-bible"]').click();
      await expect.poll(() => hashOf(page.url()), { timeout: 30_000 }).toMatch(/\/43\/1(\/|$)/);
      await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(900);
      if (via === 'browser Back') await page.goBack(); else await backBar(page).click();
      await expect(page.locator('.explore-section--steps')).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(600);
    }
    await page.goBack();
    await expectStays(page, /@explore\/b\/kth\.e2e$/, () => badgeTitle(page));
    await page.goBack();
    await expectStays(page, /@explore$/, () => page.getByRole('heading', { name: 'Explore', level: 1 }));
  });
}

test('a finished step: its message stands on top of the section page, Back does not lead to its questions, a reload drops it', async ({ page }) => {
  await page.goto('/#/@explore/b/kth.e2e');
  await page.locator('[data-fk="s:word"]').click();
  await page.locator('.explore-steprow__btn[data-step="a"]').click();
  await startStep(page);
  await playStepToEnd(page);
  await expect(page).toHaveURL(/\/s\/word$/);
  const message = page.locator('[data-step-end]');
  await expect(message).toBeInViewport();
  await expect(page.locator('.explore-steprow')).toHaveCount(5);
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('explore-end-title');
  await expect(page.locator('[data-fk="continue"]')).toHaveCount(0);
  await expect(message.locator('[data-fk="next-step"]')).toBeVisible();
  await page.goBack();
  await expectStays(page, /@explore\/b\/kth\.e2e$/, () => badgeTitle(page));
  await page.locator('[data-fk="s:word"]').click();
  await expect(page.locator('.explore-section--steps')).toBeVisible();
  await expect(message).toHaveCount(0);
  await page.locator('.explore-steprow__btn[data-step="a"]').click();
  await page.locator('[data-fk="play-again"]').click();
  await playStepToEnd(page);
  await expect(page.getByRole('heading', { name: 'Played again' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.explore-section--steps')).toBeVisible({ timeout: 30_000 });
  await expect(message).toHaveCount(0);
});

test('going up a level by the crumb after an ordinary walk goes back one entry: no new history', async ({ page }) => {
  await page.goto('/#/@explore');
  await expect(page.getByRole('heading', { name: 'Explore', level: 1 })).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-fk="b:kth.e2e"]').click();
  await page.locator('[data-fk="s:word"]').click();
  await expect(page.getByRole('heading', { name: 'The Word', level: 1 })).toBeVisible();
  await crumb(page, 'John tour (test)').click();
  await expectStays(page, /@explore\/b\/kth\.e2e$/, () => badgeTitle(page));
  // The entry of the section was left by Back, not stacked on: one more Back is Home.
  await page.goBack();
  await expectStays(page, /@explore$/, () => page.getByRole('heading', { name: 'Explore', level: 1 }));
});

test('the total never changes across a step, even after misses, and the bar never goes back', async ({ page }) => {
  await openStep(page, 'overview', 'a');
  const first = await stepCounter(page);
  expect(first.n).toBe(1);
  let lastBar = -1;
  let lastN = 0;
  for (let i = 0; i < 60 && (await questionForm(page)); i++) {
    const c = await stepCounter(page);
    expect(c.total).toBe(first.total);
    expect(c.bar).toBeGreaterThanOrEqual(lastBar);
    expect(c.n).toBeGreaterThanOrEqual(lastN);
    lastBar = c.bar; lastN = c.n;
    await answerAndNext(page, i % 3 !== 0);
  }
  await expect(page.getByRole('heading', { name: 'Step done' })).toBeVisible({ timeout: 30_000 });
});

test('leave a step part-way, go to another step, reload, and resume', async ({ page }) => {
  await page.goto('/#/@explore/b/kth.e2e/s/overview');
  await expect(page.locator('.explore-steprow').first()).toBeVisible({ timeout: 30_000 });
  await page.locator('.explore-steprow__btn[data-step="order"]').click();
  await startStep(page);
  for (let i = 0; i < 2; i++) await answerAndNext(page);
  const left = await stepCounter(page);
  expect(left.n).toBe(3);

  // Up to the section by the crumb, and into another step: each keeps its own place.
  await crumb(page, 'Overview of John').click();
  await expect(page.locator('.explore-section--steps')).toBeVisible({ timeout: 30_000 });
  await page.locator('.explore-steprow__btn[data-step="a"]').click();
  await startStep(page);
  for (let i = 0; i < 2; i++) await answerAndNext(page);

  // Browser Back from a step goes to the section that opened it.
  await page.goBack();
  await expect(page).toHaveURL(/\/s\/overview$/);
  await page.reload();
  const order = page.locator('.explore-steprow--inProgress', { has: page.locator('[data-step="order"]') });
  await expect(order.locator('.explore-steprow__part')).toHaveAttribute('data-part', new RegExp(`^\\d+/${left.total}$`), { timeout: 30_000 });
  await expect(page.locator('.explore-steprow--inProgress [data-step="a"]')).toBeVisible();
  // The section says how far along it is: none of its steps is done, and it is not marked done.
  await expect(page.locator('.explore-section__needline')).toContainText('0 of 5 done');
  await expect(page.locator('.explore-section--steps .explore-mark[data-mark="done"]')).toHaveCount(0);

  // The badge page shows the section in progress.
  await page.goto('/#/@explore/b/kth.e2e');
  await expect(badgeTitle(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.explore-sec--inProgress').first()).toBeVisible();

  // Back in the first step: the same place, with a way to start over.
  await page.goto(stepRoute('overview', 'order'));
  await expect(page.getByText('Picked up where you left off.')).toBeVisible({ timeout: 30_000 });
  expect((await stepCounter(page)).total).toBe(left.total);
  // One tap to the section's steps and to the badge's sections, by the crumbs.
  await crumb(page, 'Overview of John').click();
  await expect(page).toHaveURL(/\/s\/overview$/);
  await page.goto(stepRoute('overview', 'order'));
  await expect(page.getByText('Picked up where you left off.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.locator('.explore-stepprogress__count')).toHaveText(/^1 of \d+$/, { timeout: 30_000 });
  await crumb(page, 'John tour (test)').click();
  await expect(badgeTitle(page)).toBeVisible({ timeout: 30_000 });
});

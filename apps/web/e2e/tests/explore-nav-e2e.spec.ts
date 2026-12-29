import { test, expect } from '../fixtures';
import { answerAndNext, armExplore, playAll, questionForm, stepCounter } from '../exploreHelpers';

/**
 * Explore round 3: a step's total is fixed from the first question (review questions included) and the bar never
 * goes back; a step left part-way keeps its place, shows as partly done in the section, and resumes there after
 * going to another step and reloading. Uses the synthetic "John tour (test)" badge (see exploreFixture.ts).
 */
test.setTimeout(240_000);
test.beforeEach(async ({ page }) => { await armExplore(page); });

const step = (s: string, k: string) => `/#/@explore/b/kth.e2e/s/${s}/${k}`;

test('the total never changes across a step, even after misses', async ({ page }) => {
  // Misses in the first step, so the next one mixes some back in.
  await page.goto(step('overview', 'one'));
  await expect(page.locator('.kth-explore-q')).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < 4; i++) await answerAndNext(page, false);
  await playAll(page);
  await expect(page.getByRole('heading', { name: 'Step done' })).toBeVisible({ timeout: 30_000 });

  await page.goto(step('overview', 'two'));
  await expect(page.locator('.kth-explore-q')).toBeVisible({ timeout: 30_000 });
  const first = await stepCounter(page);
  expect(first.n).toBe(1);
  let lastBar = -1;
  let lastN = 0;
  for (let i = 0; i < 80 && (await questionForm(page)); i++) {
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
  await page.locator('.explore-steprow__btn[data-step="one"]').click();
  await expect(page.locator('.kth-explore-q')).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < 3; i++) await answerAndNext(page);
  const left = await stepCounter(page);
  expect(left.n).toBe(4);

  // Next step from inside the step: no trip back to the section first.
  await page.getByRole('button', { name: /Next step/ }).click();
  await expect(page).toHaveURL(/\/s\/overview\/two$/);
  await expect(page.locator('.kth-explore-q')).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < 2; i++) await answerAndNext(page);

  // Browser Back from a step goes to the section that opened it (Next step replaced the entry).
  await page.goBack();
  await expect(page).toHaveURL(/\/s\/overview$/);
  await page.reload();
  const one = page.locator('.explore-steprow--inProgress', { has: page.locator('[data-step="one"]') });
  await expect(one.locator('.explore-steprow__part')).toHaveText(`3 of ${left.total} done`, { timeout: 30_000 });
  await expect(page.locator('.explore-steprow--inProgress [data-step="two"]')).toBeVisible();

  // The badge page shows the section in progress.
  await page.goto('/#/@explore/b/kth.e2e');
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.explore-sec__icon--inProgress').first()).toBeVisible();

  // Back in step one: the same place, with a way to start over.
  await page.goto(step('overview', 'one'));
  await expect(page.getByText('Picked up where you left off.')).toBeVisible({ timeout: 30_000 });
  expect(await stepCounter(page)).toMatchObject({ n: 4, total: left.total });
  // One tap to the section's steps and to the badge's sections.
  await page.locator('[data-fk="step-section"]').click();
  await expect(page).toHaveURL(/\/s\/overview$/);
  await page.goto(step('overview', 'one'));
  await expect(page.getByText('Picked up where you left off.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.locator('.explore-step__count')).toHaveText(/^1 of \d+$/, { timeout: 30_000 });
  await page.locator('[data-fk="step-badge"]').click();
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible({ timeout: 30_000 });
});

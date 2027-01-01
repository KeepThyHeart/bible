import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { answerQuestion, armExplore, currentQuestion, hashOf, openStep, playRecording, playStepToEnd, playUntil, settle, startStep, stepRoute } from '../exploreHelpers';
import type { Q } from '../exploreHelpers';

/**
 * Explore pages to look through, on the real server and bundle with the synthetic "John tour (test)" badge
 * (e2e/exploreFixture.ts): a badge, a section and a step can be looked at without anything starting; each step names its
 * own reading on its opening card with Read it here and Open in Bible (and the way back); the Study sheet keeps a
 * half-answered question as it was and, opened on a question, has it come back once; a finished step opens on its card
 * with Play again.
 */
test.setTimeout(240_000);
test.beforeEach(async ({ page }) => { await armExplore(page); });

const card = (page: Page) => page.locator('[data-fk="step-card"]');

test('browse before start: the tile opens the badge page; a section and a step open without anything starting', async ({ page }) => {
  await page.goto('/#/@explore');
  await expect(page.getByRole('heading', { name: 'Explore', level: 1 })).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-fk="b:kth.e2e"]').click();

  // The badge page, with its sections listed; no question anywhere.
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
  expect(hashOf(page.url())).toMatch(/@explore\/b\/kth\.e2e$/);
  for (const s of ['overview', 'word', 'disciples', 'born-again', 'well']) await expect(page.locator(`[data-fk="s:${s}"]`)).toHaveCount(1);
  await expect(page.locator('.kth-explore-q')).toHaveCount(0);
  // What earns the patch is said plainly.
  await expect(page.getByRole('heading', { name: 'To earn the patch' })).toBeVisible();
  await expect(page.getByTestId('next-choice')).toContainText('The overview');

  // The main button opens the first section's page, not its first step.
  await page.getByRole('button', { name: 'Start with Overview of John' }).click();
  await expect(page.getByRole('heading', { name: 'Overview of John', level: 1 })).toBeVisible();
  expect(hashOf(page.url())).toMatch(/\/s\/overview$/);
  await expect(page.locator('.explore-steprow')).toHaveCount(5);
  await expect(page.locator('.explore-section__needline')).toContainText('All 5 steps are needed. 0 of 5 done.');
  await expect(page.locator('.kth-explore-q')).toHaveCount(0);

  // Back to the badge, and look through another section: still nothing starts.
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
  await page.locator('[data-fk="s:well"]').click();
  await expect(page.getByRole('heading', { name: 'The woman at the well', level: 1 })).toBeVisible();
  await expect(page.locator('.explore-steprow')).toHaveCount(4);
  await expect(page.locator('.kth-explore-q')).toHaveCount(0);

  // A step opens on its card, not on a question.
  await page.locator('[data-step="a"]').click();
  await expect(card(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.kth-explore-q')).toHaveCount(0);
  await expect(card(page).locator('[data-fk="start-step"]')).toBeVisible();
});

test('the step shows its own reading with Read it here and an Open in Bible link', async ({ page }) => {
  await page.goto('/#/@explore/b/kth.e2e/s/word');
  await expect(page.getByRole('heading', { name: 'The Word', level: 1 })).toBeVisible({ timeout: 30_000 });

  // In the list: each step's own verses, the whole section for the outline and the Review, the key verses for the verses step.
  const ref = (step: string) => page.locator(`[data-step="${step}"] .explore-steprow__ref`);
  await expect(ref('a')).toHaveText('John 1:1-9');
  await expect(ref('b')).toHaveText('John 1:10-18');
  await expect(ref('order')).toHaveText('Whole section');
  await expect(ref('check')).toHaveText('Whole section');
  await expect(ref('verses')).toHaveText('Key verses: John 1:1; 1:12; 1:14');

  // The step itself: the card before the first question, with its purpose and what to read.
  await page.locator('[data-step="b"]').click();
  const reading = page.locator('[data-fk="step-reading"]');
  await expect(reading).toBeVisible({ timeout: 30_000 });
  await expect(reading).toContainText('Read John 1:10-18');
  await expect(card(page)).toContainText('Read this part closely.');
  await expect(page.locator('.kth-explore-q')).toHaveCount(0);
  const stepHash = hashOf(page.url());
  expect(stepHash).toMatch(/\/s\/word\/b$/);

  // Read it here opens the Study sheet on the passage, without leaving Explore.
  await reading.locator('[data-fk="read-here"]').click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('tab', { name: 'Passage', selected: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(hashOf(page.url())).toBe(stepHash);

  // Open in Bible leaves Explore for the Bible at that passage, as the section's own button does.
  await reading.locator('[data-fk="open-bible"]').click();
  await expect.poll(() => hashOf(page.url()).includes('@explore')).toBe(false);
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });

  // Back in Explore at the step, the card is still there before the first answer.
  await page.goto(`/${stepHash}`);
  await expect(page.locator('[data-fk="step-reading"]')).toContainText('Read John 1:10-18', { timeout: 30_000 });
});

// Open in Bible and back: the browser's Back lands on the same step or section, and the reader shows a way back.
async function openFromStep(page: Page) {
  await page.goto(stepRoute('word', 'b'));
  await expect(card(page)).toBeVisible({ timeout: 30_000 });
  await card(page).locator('[data-fk="open-bible"]').click();
  await expect.poll(() => hashOf(page.url()).includes('@explore')).toBe(false);
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  // At the step's own passage, also when Explore was the first thing loaded (the reader boots after the first move).
  await expect.poll(() => hashOf(page.url())).toMatch(/\/43\/1(\/|$)/);
}
async function openFromSection(page: Page) {
  await page.goto('/#/@explore/b/kth.e2e/s/word');
  await expect(page.getByRole('heading', { name: 'The Word', level: 1 })).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-fk="open-bible"]').first().click();
  await expect.poll(() => hashOf(page.url()).includes('@explore')).toBe(false);
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => hashOf(page.url())).toMatch(/\/43\/1(\/|$)/);
}
const backBar = (page: Page) => page.getByTestId('return-bar-back');

test('step -> Bible -> browser Back lands on the same step, with its card', async ({ page }) => {
  await openFromStep(page);
  await expect(backBar(page)).toContainText('Back to Explore');
  await page.goBack();
  await expect(card(page)).toBeVisible({ timeout: 30_000 });
  expect(hashOf(page.url())).toMatch(/@explore\/b\/kth\.e2e\/s\/word\/b$/);
  await expect(page.getByTestId('return-bar-back')).toHaveCount(0);
});

test('step -> Bible -> the return button, also after another chapter and a reload', async ({ page }) => {
  await openFromStep(page);
  await expect(backBar(page)).toBeVisible();
  // Another chapter, by the reader's own next-chapter button (phone or desktop).
  await page.locator('.bible-content__nav-btn, .bible-toolbar__chapter-nav button').last().click();
  await expect.poll(() => hashOf(page.url())).toMatch(/KJV\/43\/2/);
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  await expect(backBar(page)).toBeVisible();
  await page.reload();
  await expect(page.locator('.verse').first()).toBeVisible({ timeout: 30_000 });
  await expect(backBar(page)).toBeVisible();
  await backBar(page).click();
  await expect.poll(() => hashOf(page.url())).toMatch(/@explore\/b\/kth\.e2e\/s\/word\/b$/);
  await expect(card(page)).toBeVisible({ timeout: 30_000 });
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
  expect(hashOf(page.url())).toMatch(/@explore\/b\/kth\.e2e\/s\/word$/);

  await openFromSection(page);
  await backBar(page).click();
  await expect(page.getByRole('heading', { name: 'The Word', level: 1 })).toBeVisible({ timeout: 30_000 });
  expect(hashOf(page.url())).toMatch(/@explore\/b\/kth\.e2e\/s\/word$/);
  await expect(page.getByTestId('return-bar-back')).toHaveCount(0);
});

test('the step head at phone width: crumbs, a small ring with the names and Study, then one bar; no step-to-step row', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openStep(page, 'word', 'b');
  const crumbs = await page.locator('.explore-crumbs').boundingBox();
  const head = await page.locator('.explore-stephead').boundingBox();
  const bar = await page.locator('.explore-stepprogress').boundingBox();
  const q = await page.locator('.explore-player').boundingBox();
  expect(crumbs && head && bar && q).toBeTruthy();
  // Three compact rows, then the question.
  expect(bar!.y + bar!.height - crumbs!.y).toBeLessThan(170);
  expect(head!.y).toBeGreaterThanOrEqual(crumbs!.y + crumbs!.height - 1);
  expect(bar!.y).toBeGreaterThanOrEqual(head!.y + head!.height - 1);
  expect(q!.y).toBeGreaterThan(bar!.y);
  const study = await page.locator('[data-fk="study"]').boundingBox();
  expect(study!.height).toBeGreaterThanOrEqual(39.5);
  await expect(page.locator('.explore-stephead__section')).toHaveText('The Word');
  await expect(page.locator('.explore-stephead__step')).toHaveText('The Word among us');
  await expect(page.locator('.explore-stepprogress__count')).toHaveText(/^1 of \d+$/);
  // Nothing takes the person from step to step from inside one, and a step carries no old questions.
  await expect(page.locator('[data-fk="prev-step"], [data-fk="next-step"], [data-fk="step-badge"], [data-fk="step-section"]')).toHaveCount(0);
});

// ---- the Study sheet ----

const study = (page: Page) => page.getByRole('dialog');
const letterOf = (s: string) => s.trim().normalize('NFKD').toLowerCase()[0] ?? '';

/** Taps the first letter of a tap-blanks question that is right, and returns how many words are filled in now. */
async function tapOne(page: Page, q: Q): Promise<number> {
  const labels = (await page.locator('.kth-explore-q__letter').allInnerTexts()).map(letterOf);
  await page.locator('.kth-explore-q__letter').nth(labels.indexOf(letterOf(q.blanks![0]!))).click();
  return page.locator('.kth-explore-q__tw--filled').count();
}

test('Study opened on an open question keeps a half-filled question as it was, and the question comes back once', async ({ page }) => {
  await openStep(page, 'word', 'verses');
  const q = await playUntil(page, (x) => x.form === 'blanks' && !!x.letters?.length && x.blanks!.length >= 2);
  expect(q, 'a first-letter blanks question of two or more gaps').toBeTruthy();
  const filled = await tapOne(page, q!);
  expect(filled).toBe(1);

  await page.locator('[data-fk="study"]').click();
  await expect(study(page)).toBeVisible();
  await expect(study(page).getByText('This question will come back once.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(study(page)).toHaveCount(0);
  // As it was: the same question, the same word filled, the rest still open.
  expect((await currentQuestion(page))?.id).toBe(q!.id);
  await expect(page.locator('.kth-explore-q__tw--filled')).toHaveCount(filled);
  await expect(page.locator('[data-gap]')).toHaveCount(q!.blanks!.length - filled);

  // Finish it, and play the rest of the step: it is asked once more, and no more.
  const labels = (await page.locator('.kth-explore-q__letter').allInnerTexts()).map(letterOf);
  for (let i = filled; i < q!.blanks!.length; i++) await page.locator('.kth-explore-q__letter').nth(labels.indexOf(letterOf(q!.blanks![i]!))).click();
  await settle(page, q!.id, { skip: true });
  const rest = await playRecording(page);
  expect(rest.filter((id) => id === q!.id), 'the studied question comes back exactly once').toHaveLength(1);
  await expect(page.getByRole('heading', { name: 'Step done' })).toBeVisible({ timeout: 30_000 });
});

test('Study opened from the opening card flags nothing: no question comes back that was answered right', async ({ page }) => {
  await page.goto(stepRoute('word', 'verses'));
  await expect(card(page)).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-fk="study"]').click();
  await expect(study(page)).toBeVisible();
  await expect(study(page).getByText('This question will come back once.')).toHaveCount(0);
  // The tabs and the way to the Bible are there.
  for (const tab of ['Outline', 'Passage', 'Key verses']) await expect(study(page).getByRole('tab', { name: tab })).toBeVisible();
  await expect(study(page).locator('[data-fk="study-bible"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(study(page)).toHaveCount(0);
  await startStep(page);
  const seen = await playRecording(page);
  expect(seen.length).toBeGreaterThan(3);
  expect(new Set(seen).size, 'every question once: none was flagged').toBe(seen.length);
});

test('Study shows the nested outline and opens the verses of a line', async ({ page }) => {
  await page.goto('/#/@explore/b/kth.e2e/s/word');
  await expect(page.locator('.explore-section--steps')).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-fk="study"]').click();
  await expect(study(page)).toBeVisible();
  await expect(study(page).getByRole('heading', { name: 'Before all things' })).toBeVisible();
  await study(page).locator('[data-line="e01"]').click();
  await expect(study(page).locator('.explore-study__under').first()).toContainText('In the beginning');
  // Closing it returns to the section exactly as it was.
  await page.keyboard.press('Escape');
  await expect(study(page)).toHaveCount(0);
  expect(hashOf(page.url())).toMatch(/@explore\/b\/kth\.e2e\/s\/word$/);
});

test('a finished step opens on its card with its best score and Play again', async ({ page }) => {
  await openStep(page, 'disciples', 'a');
  const played = await playStepToEnd(page);
  expect(played).toBeGreaterThan(3);
  await expect(page.getByRole('heading', { name: 'Step done' })).toBeVisible();
  await expect(page.locator('[data-fk="play-again"]')).toBeVisible();

  // Opened again (a reload, from what was stored): the card, with no question and no Start, and Play again.
  await page.goto(stepRoute('disciples', 'a'));
  await page.reload();
  await expect(card(page)).toBeVisible({ timeout: 30_000 });
  await expect(card(page)).toContainText('Best score:');
  await expect(card(page).locator('[data-fk="play-again"]')).toBeVisible();
  await expect(card(page).locator('[data-fk="start-step"]')).toHaveCount(0);
  await expect(page.locator('.kth-explore-q')).toHaveCount(0);

  // Play again starts at once, says so, and the best score stays.
  await card(page).locator('[data-fk="play-again"]').click();
  await expect(page.locator('.kth-explore-q')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Playing again: your best score stays unless you beat it.')).toBeVisible();
  expect(hashOf(page.url())).toMatch(/\/s\/disciples\/a\/replay$/);
  const q = await currentQuestion(page);
  await answerQuestion(page, true);
  await settle(page, q!.id);
});

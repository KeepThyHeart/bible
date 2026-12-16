/**
 * The phone build on a "device" with no server: every pane answered by the on-device backend worker from modules
 * seeded into the sahpool (globalSetup seeds a persistent browser profile once; each test launches it fresh).
 *
 * Each test asserts what the pane shows AND that nothing asked `/api` (see `fixture.ts`).
 */
import { test, expect, type Guard, type Page } from './fixture';

async function openChapter(page: Page, hash: string, guard: Guard): Promise<void> {
  await page.goto(`/#/${hash}`);
  await page.waitForSelector('.verse', { timeout: 30_000 });
  // Boot (including the index.html prefetch) is over: from here on any /api request is a pane's own.
  guard.mark();
}

async function studyVerse(page: Page, index: number): Promise<void> {
  await page.locator('.verse').nth(index).click({ button: 'right' });
  await page.locator('.verse-context-menu__item', { hasText: 'Study' }).click();
  await expect(page.locator('.mobile-study-pane')).toBeVisible();
}

test.afterEach(async ({ device }, testInfo) => {
  // The boot and idle tests report their own /api requests (with the list); the pane tests fail here.
  if (/^(boot|background)/.test(testInfo.title)) return;
  const own = device.guard.api.slice(device.guard.booted);
  expect(own, 'requests to /api by this pane after boot').toEqual([]);
});

test('boot: the phone build asks no /api at start-up', async ({ device: { page, guard } }) => {
  await page.goto('/');
  await page.waitForSelector('.app');
  await page.waitForSelector('.verse', { timeout: 30_000 });
  await page.waitForTimeout(1500);
  expect(guard.api, 'requests to /api while booting').toEqual([]);
});

test('background: nothing asks /api after boot (paging, a reload, then 8 s idle)', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await page.locator('.bible-content__nav-btn').last().click();
  await expect(page.locator('.bible-content__chapter-title')).toContainText('John 4');
  await page.reload();
  await page.waitForSelector('.verse', { timeout: 30_000 });
  await page.waitForTimeout(8000);
  expect(guard.api.slice(guard.booted), 'requests to /api after boot').toEqual([]);
});

test('read: John 3, page to the next and previous chapter', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  expect(await page.locator('.verse').count()).toBe(36);
  await expect(page.locator('.verse', { hasText: 'For God so loved the world' }).first()).toBeVisible();
  await page.locator('.bible-content__nav-btn').last().click();
  await expect(page.locator('.bible-content__chapter-title')).toContainText('John 4');
  await page.locator('.bible-content__nav-btn').first().click();
  await expect(page.locator('.bible-content__chapter-title')).toContainText('John 3');
});

test('commentary: the Cmt view lists Barnes for John 3:16 and opens its text', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await studyVerse(page, 15);
  await page.locator('.mobile-nav__btn', { hasText: 'Cmt' }).click();
  const card = page.getByText('Barnes', { exact: true }).first();
  await expect(card).toBeVisible();
  await expect(page.getByText(/\d+ words/).first()).toBeVisible();
  await card.click();
  // The commentary text itself, not just the card: Barnes on John 3:16 is long.
  await expect.poll(async () => (await page.locator('body').innerText()).length, { timeout: 15_000 }).toBeGreaterThan(900);
});

test('cross references: the Study pane lists the TSK targets of John 3:16', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await studyVerse(page, 15);
  const refs = page.locator('.mobile-study-pane .study-crossrefs');
  await expect(refs).toContainText('For God so loved the world');
  await expect(refs).toContainText(/Ge 3:15/);
  await expect(refs).toContainText(/Ro 5:8/);
});

test('topical: the Study pane lists topics for John 3:16', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await studyVerse(page, 15);
  await expect(page.locator('.mobile-study-pane')).toContainText('Love of God');
  await expect(page.locator('.mobile-study-pane')).toContainText('Faith');
});

test('interlinear: the Study pane shows the original words of John 3:16', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await studyVerse(page, 15);
  await expect(page.locator('.mobile-study-pane')).toContainText('ηγαπησεν');
  await expect(page.locator('.mobile-study-pane')).toContainText('G25');
});

test("Strong's: tapping an interlinear word opens the popup with the lexicon entry", async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await studyVerse(page, 15);
  await page.locator('.mobile-study-pane button[class*="-original--clickable"]', { hasText: 'ηγαπησεν' }).first().click();
  const popup = page.locator('.strongs-popup');
  await expect(popup).toBeVisible();
  await expect(popup).toContainText('G25');
  await expect(popup).toContainText(/love/i);
});

test('word study: the Strong\'s popup opens the Word study view for the number', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await studyVerse(page, 15);
  await page.locator('.mobile-study-pane button[class*="-original--clickable"]', { hasText: 'ηγαπησεν' }).first().click();
  const open = page.getByTestId('strongs-popup-word-study');
  await expect(open).toBeVisible();
  await open.click();
  await expect(page.locator('[class*="word-study"]').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('body')).toContainText(/G25|agapao|love/i);
});

test('dictionary: look up a Bible-dictionary word', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await studyVerse(page, 15);
  await page.locator('.mobile-study-pane .mobile-study-section__browse-link', { hasText: /look up/i }).click();
  const input = page.locator('.mobile-dictionary__search-input');
  await expect(input).toBeVisible();
  await input.fill('Aaron');
  await expect(page.locator('.mobile-dictionary__suggestion').first()).toBeVisible({ timeout: 20_000 });
  await page.locator('.mobile-dictionary__suggestion').first().click();
  await expect(page.locator('.dictionary-pane__entry-word')).toBeVisible();
  await expect(page.locator('.dictionary-pane__entry-definition')).not.toBeEmpty();
});

test("dictionary: look up a Strong's number", async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await studyVerse(page, 15);
  await page.locator('.mobile-study-pane .mobile-study-section__browse-link', { hasText: /look up/i }).click();
  await page.locator('.mobile-dictionary__search-input').fill('G2316');
  await expect(page.locator('.mobile-dictionary__suggestion').first()).toBeVisible({ timeout: 20_000 });
  await page.locator('.mobile-dictionary__suggestion').first().click();
  await expect(page.locator('.dictionary-pane__entry-definition')).toContainText(/God/);
});

test('notes: a verse note survives a reload', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await page.locator('.verse').nth(15).click({ button: 'right' });
  await page.locator('.verse-context-menu__item', { hasText: 'Add or edit note' }).click();
  const dialog = page.locator('.kth-annot-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('textarea').fill('On-device note for John 3:16');
  await dialog.locator('button[type=submit]').click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await page.waitForSelector('.verse', { timeout: 30_000 });
  await page.locator('.verse').nth(15).click({ button: 'right' });
  await page.locator('.verse-context-menu__item', { hasText: 'Add or edit note' }).click();
  await expect(page.locator('.kth-annot-dialog textarea')).toHaveValue('On-device note for John 3:16', { timeout: 15_000 });
});

test('xref graph: "Show connections" opens the graph on John 3:16 with its TSK links', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await page.locator('.verse').nth(15).click({ button: 'right' });
  await page.locator('.verse-context-menu__item', { hasText: 'Show connections' }).click();
  const dialog = page.locator('.xref-graph-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.xref-graph-dialog__anchor')).toContainText('3:16');
  await expect(dialog.locator('.xref-graph-dialog__empty')).toHaveCount(0);
  // The fixture links John 3:16 to Ge 3:15, Ro 5:8 and 1 Jn 4:9 (and John 3:17 to 1 Jn 4:14).
  await expect(dialog.locator('.xref-graph-dialog__body')).toContainText(/Ro(m(ans)?)? 5:8|Rom 5:8|1 ?Jo?h?n 4:9|Ge(n(esis)?)? 3:15/, { timeout: 20_000 });
});

test('no other origin: nothing outside the app origin is requested while reading', async ({ device: { page, guard } }) => {
  await openChapter(page, 'KJV/43/3', guard);
  await page.waitForTimeout(1000);
  expect(guard.foreign, 'requests to other origins').toEqual([]);
});

import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { armExplore, openStep, playStepToEnd, STEPS, stepRoute } from '../exploreHelpers';

/**
 * Looking is not doing. With the testing switch off and signed out, opening the badge, every section, the About pages
 * and every step (leaving each on its opening card) writes no step, section or award row, and nothing shows as done. A
 * section row written by the older flow (no step rows under it) is shown as not started and is never deleted, also after
 * a first step is finished; a section with some steps done is not marked done and says how many. Uses the synthetic
 * "John tour (test)" badge (see exploreFixture.ts).
 */
test.setTimeout(300_000);
test.use({ viewport: { width: 360, height: 740 } });

const OWNER = 'app:explore';
/** Rows that would mean progress was recorded. */
const PROGRESS = ['steps', 'sections', 'awards', 'activities', 'stages'];
/** Anything on a badge, section or step page that marks something as finished. */
const DONE = [
  '.explore-mark[data-mark="done"]', '.explore-sec--done', '.explore-steprow--done', '.explore-steprow--skipped', '.explore-ok', '.explore-end',
].join(', ');

interface Row { collection: string; item_key: string; value?: string }

/** The Explore rows in the local user-data store (IndexedDB `kth-user-data`, store `user_data_item`). */
function exploreRows(page: Page): Promise<Row[]> {
  return page.evaluate(async (owner) => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const q = indexedDB.open('kth-user-data'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    try {
      if (!db.objectStoreNames.contains('user_data_item')) return [];
      const all = await new Promise<Row[]>((res, rej) => {
        const r = db.transaction('user_data_item', 'readonly').objectStore('user_data_item').getAll();
        r.onsuccess = () => res(r.result as Row[]); r.onerror = () => rej(r.error);
      });
      return all.filter((x) => (x as unknown as { owner_uuid: string }).owner_uuid === owner).map((x) => ({ collection: x.collection, item_key: x.item_key, value: x.value }));
    } finally { db.close(); }
  }, OWNER);
}

async function noProgressRows(page: Page): Promise<void> {
  await page.waitForTimeout(400); // writes are queued a moment after the change
  const rows = await exploreRows(page);
  expect(rows.filter((r) => PROGRESS.includes(r.collection)).map((r) => `${r.collection}:${r.item_key}`)).toEqual([]);
}

async function nothingDone(page: Page): Promise<void> {
  await expect(page.locator(DONE)).toHaveCount(0);
  await expect(page.getByText(/Every step is done\.|Step done|Section done/)).toHaveCount(0);
}

const go = async (page: Page, route: string) => {
  await page.goto(`/#/@explore/${route}`);
  await expect(page.locator('.explore-app')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(700);
};

test('looking without completing', async ({ page }) => {
  await go(page, 'b/kth.e2e');
  await expect(page.getByRole('heading', { name: 'John tour (test)', level: 1 })).toBeVisible();
  await nothingDone(page);

  for (const section of Object.keys(STEPS)) {
    await go(page, `b/kth.e2e/s/${section}`);
    await expect(page.locator('.explore-steprow')).toHaveCount(STEPS[section].length);
    await expect(page.locator('.explore-section__needline')).toContainText(`All ${STEPS[section].length} steps are needed. 0 of ${STEPS[section].length} done.`);
    await nothingDone(page);
    await go(page, `b/kth.e2e/s/${section}/about`);
    await go(page, `b/kth.e2e/about/${section}`);
    for (const step of STEPS[section]) {
      await go(page, `b/kth.e2e/s/${section}/${step}`);
      // Opened, not begun: the card, no question, nothing finished.
      await expect(page.locator('[data-fk="step-card"]')).toBeVisible();
      await expect(page.locator('.kth-explore-q')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Step done' })).toHaveCount(0);
    }
    await go(page, `b/kth.e2e/s/${section}`);
    await nothingDone(page);
    await expect(page.locator('.explore-steprow--inProgress')).toHaveCount(0); // opened, not answered: not partly done
  }
  await noProgressRows(page);

  // After a reload, from the stored rows alone, still nothing is done.
  await page.reload();
  await go(page, 'b/kth.e2e');
  await nothingDone(page);
  await expect(page.locator('.explore-sec--inProgress')).toHaveCount(0);
  for (const section of Object.keys(STEPS)) { await go(page, `b/kth.e2e/s/${section}`); await nothingDone(page); }
  await noProgressRows(page);
});

test('an old section row with no step rows shows as not started and is kept', async ({ page }) => {
  await go(page, 'b/kth.e2e'); // the app creates the store
  const at = new Date().toISOString();
  await page.evaluate(async ({ owner, at }) => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const q = indexedDB.open('kth-user-data'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    const now = at.replace('T', ' ').slice(0, 19);
    const tx = db.transaction('user_data_item', 'readwrite');
    tx.objectStore('user_data_item').put({
      item_id: 900001, owner_uuid: owner, collection: 'sections', item_key: 'kth.e2e/overview',
      value: JSON.stringify({ at, version: 1 }), value_type: 'json', sort_order: 0, created_date: now, modified_date: now, metadata: null,
    });
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    db.close();
  }, { owner: OWNER, at });
  await page.reload();

  await go(page, 'b/kth.e2e');
  await expect(page.locator('li.explore-sec--notStarted:has([data-fk="s:overview"])')).toHaveCount(1);
  await nothingDone(page);
  await go(page, 'b/kth.e2e/s/overview');
  await nothingDone(page);
  await expect(page.locator('.explore-steprow--inProgress')).toHaveCount(0);
  await page.reload();
  await go(page, 'b/kth.e2e');
  await nothingDone(page);

  await page.waitForTimeout(400);
  const rows = await exploreRows(page);
  const kept = rows.find((r) => r.collection === 'sections' && r.item_key === 'kth.e2e/overview');
  expect(kept?.value && JSON.parse(kept.value)).toEqual({ at, version: 1 });
  expect(rows.filter((r) => r.collection === 'steps')).toEqual([]);
});

/** Writes an old `sections` row for one section, dated `at`. */
async function putSectionRow(page: Page, section: string, at: string): Promise<void> {
  await page.evaluate(async ({ owner, section, at }) => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const q = indexedDB.open('kth-user-data'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    const now = at.replace('T', ' ').slice(0, 19);
    const tx = db.transaction('user_data_item', 'readwrite');
    tx.objectStore('user_data_item').put({
      item_id: 900002, owner_uuid: owner, collection: 'sections', item_key: `kth.e2e/${section}`,
      value: JSON.stringify({ at, version: 1 }), value_type: 'json', sort_order: 0, created_date: now, modified_date: now, metadata: null,
    });
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    db.close();
  }, { owner: OWNER, section, at });
}

/** What the badge page, the section page and the tile say about a section with some steps done. */
async function expectPartly(page: Page, section: string, done: number, total: number): Promise<void> {
  await go(page, 'b/kth.e2e');
  const li = page.locator('li.explore-sec', { has: page.locator(`[data-fk="s:${section}"]`) });
  await expect(li).toHaveClass(/explore-sec--inProgress/);
  await expect(li.locator('.explore-mark[data-mark="done"]')).toHaveCount(0);
  await expect(li.locator('.explore-mark[data-mark="partly"]')).toHaveCount(1);
  await expect(li).toContainText(`${done} of ${total} steps`);
  await go(page, `b/kth.e2e/s/${section}`);
  await expect(page.locator('.explore-section__needline')).toContainText(`All ${total} steps are needed. ${done} of ${total} done.`);
  await expect(page.locator('.explore-section--steps .explore-mark[data-mark="done"]')).toHaveCount(done);
  await expect(page.getByText('Every step is done.')).toHaveCount(0);
  await expect(page.locator('.explore-steprow--done')).toHaveCount(done);
}

test('a section with some steps done is not marked done and says how many of its steps are', async ({ page }) => {
  await armExplore(page);
  await openStep(page, 'disciples', 'a');
  await playStepToEnd(page);
  await expect(page.getByRole('heading', { name: 'Step done' })).toBeVisible();
  // Step done, the section is not: its mark is the partly one, its card says 1 of 3 steps.
  await expect(page.getByText('Section done')).toHaveCount(0);
  await expectPartly(page, 'disciples', 1, 3);
  // The Home tile says the badge is in progress, not done.
  await go(page, '');
  await expect(page.locator('[data-fk="b:kth.e2e"]')).toBeVisible();
  await expect(page.locator('.explore-tile--inProgress')).toHaveCount(1);
  await expect(page.locator('.explore-tile .explore-mark[data-mark="done"]')).toHaveCount(0);
});

test('an old section row does not turn a section green once one of its steps is finished', async ({ page }) => {
  await armExplore(page);
  await go(page, 'b/kth.e2e'); // the app creates the store
  // A row of the older, shorter flow, older than any step finished now.
  await putSectionRow(page, 'disciples', new Date(Date.now() - 86_400_000).toISOString());
  await page.reload();
  await go(page, 'b/kth.e2e');
  await expect(page.locator('li.explore-sec--notStarted:has([data-fk="s:disciples"])')).toHaveCount(1);

  await page.goto(stepRoute('disciples', 'a'));
  await expect(page.locator('[data-fk="step-card"]')).toBeVisible({ timeout: 30_000 });
  await openStep(page, 'disciples', 'a');
  await playStepToEnd(page);
  await expectPartly(page, 'disciples', 1, 3);
  await page.reload();
  await expectPartly(page, 'disciples', 1, 3);
});

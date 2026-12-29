import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { STEPS } from '../exploreHelpers';

/**
 * Explore round 3: looking is not doing. With the testing switch off and signed out, opening the badge, every
 * section, the About pages and every step (leaving each without an answer) writes no step, section or award row,
 * and no card shows as done. A section row written by the older flow (no step rows under it) is shown as not
 * started and is never deleted. Uses the synthetic "John tour (test)" badge (see exploreFixture.ts).
 */
test.setTimeout(240_000);
test.use({ viewport: { width: 360, height: 740 } });

const OWNER = 'app:explore';
/** Rows that would mean progress was recorded. */
const PROGRESS = ['steps', 'sections', 'awards', 'activities', 'stages'];
/** Anything on a badge or section page that marks something as finished. */
const DONE = [
  '.explore-sec--done', '.explore-sec__icon--done', '.explore-steprow--done', '.explore-stepmark--done',
  '.explore-steprow--skipped', '.explore-pathlist__done', '.explore-stage--passed', '.explore-section__done', '.explore-ok',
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
  await expect(page.getByText(/ is done\.|Step done/)).toHaveCount(0);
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
    await nothingDone(page);
    await go(page, `b/kth.e2e/s/${section}/about`);
    await go(page, `b/kth.e2e/about/${section}`);
    for (const step of STEPS[section]) {
      await go(page, `b/kth.e2e/s/${section}/${step}`);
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

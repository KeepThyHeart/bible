import type { CDPSession, Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { answerQuestion, armExplore, sequenceOrder } from '../exploreHelpers';

/**
 * Explore "put in order" questions at phone width: a row moves by dragging (mouse anywhere on the row, touch on its
 * handle), and the start order is shuffled, never the right order, and not the same each time the question is shown.
 * The questions come from the "order" step of the synthetic badge (e2e/exploreFixture.ts); the app's test probe
 * (`window.__exploreQ`) says what is asked. Rows carry the index of their item in the right order (`data-item`).
 */
test.use({ viewport: { width: 360, height: 740 } });
test.setTimeout(180_000);
test.beforeEach(async ({ page }) => { await armExplore(page); });

interface SeqQ { id: string; form: string; items: string[] }
const probe = (page: Page): Promise<SeqQ | null> =>
  page.evaluate(() => (document.querySelector('.kth-explore-q') ? ((window as unknown as { __exploreQ?: unknown }).__exploreQ as never) ?? null : null));

/** Opens the order step of a section and answers on (every answer right) until an ordering question is on screen. */
async function toSequence(page: Page, section = 'word'): Promise<SeqQ> {
  await page.goto(`/#/@explore/b/kth.e2e/s/${section}/order`);
  await expect(page.locator('.kth-explore-q')).toBeVisible({ timeout: 30_000 });
  for (let g = 0; g < 40; g++) {
    const q = await probe(page);
    if (q?.form === 'sequence') {
      await expect(page.locator('.kth-explore-q__seq-row')).toHaveCount(q.items.length);
      return q;
    }
    if (!q) { await page.waitForTimeout(300); continue; }
    await answerQuestion(page, true);
    await page.waitForTimeout(150);
    const next = page.getByRole('button', { name: /^Next$/ });
    if (await next.count()) await next.first().click();
    await page.waitForTimeout(150);
  }
  throw new Error('no ordering question in the order step');
}

type Pointer = { down(x: number, y: number): Promise<void>; move(x: number, y: number): Promise<void>; up(): Promise<void> };
const mouse = (page: Page): Pointer => ({
  down: async (x, y) => { await page.mouse.move(x, y); await page.mouse.down(); },
  move: (x, y) => page.mouse.move(x, y),
  up: () => page.mouse.up(),
});
const touch = (cdp: CDPSession): Pointer => {
  let at = { x: 0, y: 0 };
  return {
    down: async (x, y) => { at = { x, y }; await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); },
    move: async (x, y) => { at = { x, y }; await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] }); },
    up: async () => { void at; await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); },
  };
};

/** Drags the row at `from` to place `to` by its handle, in a few steps (a quick flick, not a slow crawl). */
async function dragRow(page: Page, p: Pointer, from: number, to: number): Promise<void> {
  const rows = page.locator('.kth-explore-q__seq-row');
  await rows.nth(Math.max(from, to)).scrollIntoViewIfNeeded();
  await rows.nth(Math.min(from, to)).scrollIntoViewIfNeeded();
  const handle = (await rows.nth(from).locator('.kth-explore-q__handle').boundingBox())!;
  const row = (await rows.nth(from).boundingBox())!;
  const target = (await rows.nth(to).boundingBox())!;
  const x = handle.x + handle.width / 2, y0 = handle.y + Math.min(handle.height / 2, 20);
  const grab = y0 - row.y;
  // The row lands where its top passes the middle of a row. Down: just past the target's middle (counted with the
  // dragged row taken out); up: just above the target's top.
  const y1 = to > from ? target.y - row.height + target.height / 2 + grab + 6 : target.y + grab - 4;
  await p.down(x, y0);
  for (let i = 1; i <= 4; i++) { await p.move(x, y0 + ((y1 - y0) * i) / 4); await page.waitForTimeout(40); }
  await page.waitForTimeout(80);
  await p.up();
  await page.waitForTimeout(250);
}

/** Puts the rows in the right order by drags only, checks the move, then presses Check and expects Right. */
async function sortByDrag(page: Page, p: Pointer, n: number): Promise<void> {
  // One drag down first, so both directions are covered: the first row to the end.
  const start = await sequenceOrder(page);
  await dragRow(page, p, 0, n - 1);
  expect(await sequenceOrder(page)).toEqual([...start.slice(1), start[0]]);
  await expect(page.locator('.kth-explore-q [aria-live]').filter({ hasText: `Moved to ${n} of ${n}` })).toHaveCount(1);
  for (let t = 0; t < n; t++) {
    const at = (await sequenceOrder(page)).indexOf(t);
    if (at !== t) await dragRow(page, p, at, t);
    expect((await sequenceOrder(page))[t]).toBe(t);
  }
  expect(await sequenceOrder(page)).toEqual([...Array(n).keys()]);
  await page.locator('.kth-explore-q__check').click();
  await expect(page.locator('.kth-explore-q__feedback--right')).toBeVisible();
}

test('drag by mouse puts the rows in order', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mouse drag runs on the desktop projects');
  const q = await toSequence(page);
  await sortByDrag(page, mouse(page), q.items.length);
});

test('drag by touch on the handle puts the rows in order', async ({ page, browserName, context }) => {
  test.skip(browserName !== 'chromium' || !(await page.evaluate(() => navigator.maxTouchPoints > 0)), 'touch runs on the Chromium touch projects (CDP touch events)');
  const q = await toSequence(page);
  const cdp = await context.newCDPSession(page);
  await sortByDrag(page, touch(cdp), q.items.length);
});

test('the start order is never the right order and changes between showings', async ({ page }) => {
  const seen = new Map<string, Set<string>>();
  for (let k = 0; k < 3; k++) {
    const q = await toSequence(page, k % 2 ? 'disciples' : 'word');
    // Open the same ordering question again and again (reloading before any answer shows the step's first question anew).
    for (let r = 0; r < 4; r++) {
      const now = await probe(page);
      if (now?.form === 'sequence') {
        const order = await sequenceOrder(page);
        expect(order, `${now.id} starts in the right order`).not.toEqual([...Array(now.items.length).keys()]);
        if (!seen.has(now.id)) seen.set(now.id, new Set());
        seen.get(now.id)!.add(order.join(','));
      }
      await page.reload();
      await expect(page.locator('.kth-explore-q')).toBeVisible({ timeout: 30_000 });
    }
    expect(q.items.length).toBeGreaterThan(1);
  }
  // The same question was shown again (the step resumes or restarts at it) and did not start the same way every time.
  expect(Math.max(...[...seen.values()].map((s) => s.size))).toBeGreaterThan(1);
});

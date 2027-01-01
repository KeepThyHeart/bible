import type { CDPSession, Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { answerQuestion, armExplore, openStep, sequenceOrder, startStep } from '../exploreHelpers';

/**
 * Explore "put in order" questions at phone width: a card moves by dragging (mouse anywhere on it, touch anywhere after a
 * short hold) or by its edges (up, down), the page still scrolls from a card, and the start order is shuffled, never the right order, and not the same each time the question is shown.
 * The questions come from the "order" step (the order of events) of the synthetic badge (e2e/exploreFixture.ts); the app's test probe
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
  await openStep(page, section, 'order');
  for (let g = 0; g < 40; g++) {
    const q = await probe(page);
    if (q?.form === 'sequence') {
      await expect(page.locator('.kth-explore-q__seq-row')).toHaveCount(q.items.length);
      return q;
    }
    if (!q) { await page.waitForTimeout(300); continue; }
    await answerQuestion(page, true);
    await page.waitForTimeout(150);
    const next = page.locator('button[data-fk=next]');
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

const row = (page: Page, k: number) => page.locator('.kth-explore-q__seq-row').nth(k);

/** Drags the card at `from` to place `to` by its words, in a few steps; `hold` ms of rest first (touch). */
async function dragRow(page: Page, p: Pointer, from: number, to: number, hold: number): Promise<void> {
  await row(page, Math.max(from, to)).scrollIntoViewIfNeeded();
  await row(page, Math.min(from, to)).scrollIntoViewIfNeeded();
  const words = (await row(page, from).locator('.kth-explore-q__seq-body').boundingBox())!;
  const card = (await row(page, from).boundingBox())!;
  const target = (await row(page, to).boundingBox())!;
  const x = words.x + words.width / 2, y0 = card.y + Math.min(card.height / 2, 20), grab = y0 - card.y;
  // The card lands where its top passes the middle of a card. Down: just past the target's middle (counted with the
  // dragged card taken out); up: just above the target's top.
  const y1 = to > from ? target.y - card.height + target.height / 2 + grab + 6 : target.y + grab - 4;
  await p.down(x, y0);
  if (hold) await page.waitForTimeout(hold);
  for (let i = 1; i <= 4; i++) { await p.move(x, y0 + ((y1 - y0) * i) / 4); await page.waitForTimeout(40); }
  await page.waitForTimeout(80);
  await p.up();
  await page.waitForTimeout(250);
}

/** Puts the rows in the right order by drags only, checks the move, then presses Check and expects Right. */
async function sortByDrag(page: Page, p: Pointer, n: number, hold = 0): Promise<void> {
  // One drag down first, so both directions are covered: the first row to the end.
  const start = await sequenceOrder(page);
  await dragRow(page, p, 0, n - 1, hold);
  expect(await sequenceOrder(page)).toEqual([...start.slice(1), start[0]]);
  await expect(page.locator('.kth-explore-q [aria-live]').filter({ hasText: `Moved to ${n} of ${n}` })).toHaveCount(1);
  for (let t = 0; t < n; t++) {
    const at = (await sequenceOrder(page)).indexOf(t);
    if (at !== t) await dragRow(page, p, at, t, hold);
    expect((await sequenceOrder(page))[t]).toBe(t);
  }
  expect(await sequenceOrder(page)).toEqual([...Array(n).keys()]);
  await page.locator('.kth-explore-q__check').click();
  await expect(page.getByTestId('right-check')).toBeVisible();
}

test('drag by mouse puts the rows in order', async ({ page, isMobile }) => {
  test.skip(isMobile, 'mouse drag runs on the desktop projects');
  const q = await toSequence(page);
  await sortByDrag(page, mouse(page), q.items.length);
});

const touchOnly = async (page: Page, browserName: string) =>
  test.skip(browserName !== 'chromium' || !(await page.evaluate(() => navigator.maxTouchPoints > 0)), 'touch runs on the Chromium touch projects (CDP touch events)');
/** How far the page with the question is scrolled. */
const scrolled = (page: Page) => page.evaluate(() => {
  for (let p = document.querySelector('.kth-explore-q__seq-list')?.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p.scrollTop;
  return window.scrollY;
});

test('hold a card anywhere and drag: the cards come in order and the page does not scroll along', async ({ page, browserName, context }) => {
  await touchOnly(page, browserName);
  const q = await toSequence(page);
  await sortByDrag(page, touch(await context.newCDPSession(page)), q.items.length, 320);
});

test.describe('a screen too low for the list', () => {
  test.use({ viewport: { width: 360, height: 420 } });

  test('a swipe that starts on a card scrolls the page and moves no card', async ({ page, browserName, context }) => {
    await touchOnly(page, browserName);
    await toSequence(page);
    const p = touch(await context.newCDPSession(page));
    const order = await sequenceOrder(page), from = await scrolled(page);
    const box = (await row(page, 1).boundingBox())!;
    const x = box.x + box.width / 2, y = Math.min(box.y + box.height / 2, 380);
    await p.down(x, y);
    for (let i = 1; i <= 8; i++) { await p.move(x, y - i * 20); await page.waitForTimeout(16); }
    await p.up();
    await page.waitForTimeout(400);
    expect(await scrolled(page), 'the page scrolled').toBeGreaterThan(from + 40);
    expect(await sequenceOrder(page)).toEqual(order);
  });

  test('a lifted card held near the bottom edge scrolls the list on and can be dropped last', async ({ page, browserName, context }) => {
    await touchOnly(page, browserName);
    const q = await toSequence(page);
    const n = q.items.length, p = touch(await context.newCDPSession(page));
    await row(page, 0).scrollIntoViewIfNeeded();
    const item = (await sequenceOrder(page))[0]!, from = await scrolled(page);
    const box = (await row(page, 0).boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await p.down(x, y);
    await page.waitForTimeout(320);
    await expect(page.locator('.kth-explore-q__seq-row--dragging')).toHaveCount(1);
    await p.move(x, y + 30);
    // Hold still near the edge of what scrolls (a bar may lie below it) until the card is last.
    const edge = await page.evaluate(() => { for (let e = document.querySelector('.kth-explore-q__seq-list')?.parentElement; e; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight) return Math.min(innerHeight, e.getBoundingClientRect().bottom); return innerHeight; });
    await p.move(x, edge - 12);
    await expect.poll(async () => (await sequenceOrder(page)).indexOf(item), { timeout: 8000 }).toBe(n - 1);
    expect(await scrolled(page)).toBeGreaterThan(from);
    // The page ends where it ended before: held on, the card does not pull it longer.
    await page.waitForTimeout(700);
    const held = await scrolled(page);
    await page.waitForTimeout(600);
    expect(await scrolled(page)).toBe(held);
    await expect(row(page, n - 2)).toBeInViewport();
    await p.up();
    await page.waitForTimeout(250);
    expect((await sequenceOrder(page)).indexOf(item)).toBe(n - 1);
  });
});

test('taps on one spot move the same card place after place', async ({ page, isMobile }) => {
  const q = await toSequence(page);
  const n = q.items.length;
  await row(page, 0).scrollIntoViewIfNeeded();
  const start = await sequenceOrder(page), item = start[n - 1]!;
  const up = (await row(page, n - 1).locator('.kth-explore-q__arrow--up').boundingBox())!;
  // The finger does not look for the card again: same point every time, a little unsteady.
  for (let k = 0; k < n - 1; k++) {
    const x = up.x + up.width / 2 + (k % 2 ? 5 : -4), y = up.y + up.height / 2 + (k % 2 ? -6 : 5);
    if (isMobile) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    await page.waitForTimeout(260);
  }
  expect(await sequenceOrder(page)).toEqual([item, ...start.slice(0, n - 1)]);
});

test('the up and down zones reach the edges of the card and are 48 px wide or more', async ({ page }) => {
  await toSequence(page);
  const card = (await row(page, 1).boundingBox())!;
  const up = (await row(page, 1).locator('.kth-explore-q__arrow--up').boundingBox())!, down = (await row(page, 1).locator('.kth-explore-q__arrow--down').boundingBox())!;
  for (const b of [up, down]) { expect(b.width).toBeGreaterThanOrEqual(48); expect(b.height).toBeGreaterThanOrEqual(card.height - 3); }
  expect(up.x - card.x).toBeLessThan(2);
  expect(card.x + card.width - (down.x + down.width)).toBeLessThan(2);
});

test('the start order is never the right order and changes between showings', async ({ page }) => {
  const seen = new Map<string, Set<string>>();
  for (let k = 0; k < 3; k++) {
    const q = await toSequence(page, k % 2 ? 'born-again' : 'word');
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
      await startStep(page);
    }
    expect(q.items.length).toBeGreaterThan(1);
  }
  // The same question was shown again (the step resumes or restarts at it) and did not start the same way every time.
  expect(Math.max(...[...seen.values()].map((s) => s.size))).toBeGreaterThan(1);
});

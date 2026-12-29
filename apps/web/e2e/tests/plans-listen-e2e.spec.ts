/**
 * Reading plans on the web with account sync, and "Listen to today's reading", in a real browser at phone width
 * (360 px): two "devices" (separate browser contexts) share one account on the accounts server (flags `localUserDb`,
 * `accounts`, `readingPlans` and `audio` on). Plan day 1 of the Psalms and Proverbs plan has two readings, and the
 * audio fixture records both (Psalms 1-8, Proverbs 1), so a whole day can be heard.
 *
 * Chromium only (worker DB + OPFS). The scenarios run in order and share the account.
 * Set PLANS_DEMO_DIR to also write screenshots there.
 */
import { mkdirSync } from 'fs';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { ACCOUNTS_URL } from '../ports';
import { closeDialog, openApp, signIn, signUp, sleep, syncNow as syncStudy, verificationLink } from '../accountsHelpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'Worker DB + OPFS: Chromium only');
});

const EMAIL = `plans-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;
const PHONE = { width: 360, height: 740 };
const SHOTS = process.env.PLANS_DEMO_DIR;

let ctxA: BrowserContext;
let ctxB: BrowserContext;
let a: Page;
let b: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(60000);
  ctxA = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  ctxB = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  a = await ctxA.newPage();
  b = await ctxB.newPage();
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
});
test.afterAll(async () => { await ctxA?.close(); await ctxB?.close(); });

/** Nothing on the page (a button, a sheet) is wider than the phone's screen. */
const expectFitsScreen = async (page: Page, where: string) => {
  const wide = await page.evaluate(() => {
    const w = window.innerWidth;
    const bad: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
      if (el.closest('[aria-hidden="true"]') || el.closest('.audio-hidden')) continue;
      if (el.closest('.header')) continue; // the app header (account badge) is not part of the plans screens
      if (r.right > w + 1 || r.left < -1) bad.push(`${el.tagName.toLowerCase()}.${el.className.toString().slice(0, 40)} ${Math.round(r.left)}..${Math.round(r.right)}`);
    }
    return { bad: bad.slice(0, 5), scroll: document.documentElement.scrollWidth, w };
  });
  expect(wide.bad, `${where}: elements outside the ${wide.w} px screen`).toEqual([]);
  expect(wide.scroll, `${where}: the page scrolls sideways`).toBeLessThanOrEqual(wide.w);
};
const shot = async (page: Page, name: string) => { await expectFitsScreen(page, name); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

async function openPlans(page: Page): Promise<void> {
  await page.evaluate(() => { location.hash = '#/@reading-plans'; });
  await expect(page.locator('.rp-list, [data-testid="reading-plans-empty"]').first()).toBeVisible({ timeout: 30000 });
}

/** The account badge is in the Study header: go there, sync, and come back to the plans. */
async function syncNow(page: Page): Promise<void> {
  await page.evaluate(() => { location.hash = '#/KJV/1/1'; });
  await page.waitForSelector('.verse', { timeout: 30000 });
  await syncStudy(page);
}

const boxes = (page: Page) => page.locator('.kth-rp-card .kth-rp-reading input[type=checkbox]');

test('sign up on A, start the plan, listen to a day, confirm at the end', async () => {
  test.setTimeout(240000);
  await openApp(a);
  await signUp(a, EMAIL);
  await expect.poll(() => verificationLink(), { timeout: 30000 }).not.toBeNull();
  const tab = await ctxA.newPage();
  await tab.goto(verificationLink()!);
  await tab.waitForSelector('.verse', { timeout: 60000 });
  await sleep(1500);
  await tab.close();
  await a.bringToFront();
  await closeDialog(a).catch(() => {});

  await openPlans(a);
  await expect(a.getByTestId('reading-plans-empty')).toBeVisible();
  await shot(a, '1-plans-empty-360');
  await a.getByRole('button', { name: /^\+/ }).click();
  await a.getByRole('button', { name: /Start .*Psalms/i }).first().click();
  await shot(a, '2-start-plan-360');
  await a.getByTestId('rp-start').click();
  await expect(boxes(a)).toHaveCount(2, { timeout: 15000 });
  await shot(a, '3-today-360');

  await a.getByRole('button', { name: "Listen to today's reading" }).click();
  await expect(a.getByTestId('audio-player-screen').or(a.getByTestId('audio-transport')).or(a.getByTestId('audio-popup')).first()).toBeVisible({ timeout: 30000 });
  await shot(a, '4-listening-360');
  await expect.poll(() => a.evaluate(() => {
    const raw = localStorage.getItem('kth.readingPlans.pendingListen');
    return raw ? JSON.parse(raw).endedAt ?? null : null;
  }), { timeout: 120000, intervals: [1000] }).not.toBeNull();
  const pending = await a.evaluate(() => JSON.parse(localStorage.getItem('kth.readingPlans.pendingListen')!));
  expect(pending.readings.map((r: { heard: boolean }) => r.heard)).toEqual([true, true]);

  await openPlans(a);
  const confirm = a.getByTestId('rp-listen-confirm');
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await shot(a, '5-confirm-360');
  expect(await a.evaluate(() => localStorage.getItem('kth.readingPlans.pendingListen'))).not.toBeNull(); // nothing ticked yet
  await confirm.getByRole('button', { name: 'Mark as done' }).click();
  await expect(confirm).toBeHidden();
  expect(await a.evaluate(() => localStorage.getItem('kth.readingPlans.pendingListen'))).toBeNull();
  await shot(a, '6-after-confirm-360');
  await syncNow(a);
});

test('B signs in and sees the day ticked on A; an untick on B shows on A', async () => {
  test.setTimeout(240000);
  await openApp(b);
  await signIn(b, EMAIL, true);
  await closeDialog(b);
  await expect.poll(async () => { await syncNow(b); await openPlans(b); return boxes(b).evaluateAll((els) => els.map((e) => (e as HTMLInputElement).checked)); },
    { timeout: 90000, intervals: [3000] }).toEqual([true, true]);
  await shot(b, '7-synced-on-second-device-360');
  await boxes(b).first().uncheck();
  await syncNow(b);
  await syncNow(a);
  await expect.poll(async () => { await openPlans(a); return boxes(a).first().isChecked(); }, { timeout: 60000, intervals: [3000] }).toBe(false);
});

test('offline on B: a tick made offline reaches A after B is back online', async () => {
  test.setTimeout(240000);
  await openPlans(b);
  await ctxB.setOffline(true);
  await boxes(b).first().check();
  await expect(boxes(b).first()).toBeChecked();
  await ctxB.setOffline(false);
  await syncNow(b);
  await syncNow(a);
  await expect.poll(async () => { await openPlans(a); return boxes(a).first().isChecked(); }, { timeout: 60000, intervals: [3000] }).toBe(true);
});

test('an untick made offline on A reaches B', async () => {
  test.setTimeout(240000);
  await openPlans(a);
  await ctxA.setOffline(true);
  await boxes(a).nth(1).uncheck();
  await expect(boxes(a).nth(1)).not.toBeChecked();
  await ctxA.setOffline(false);
  await syncNow(a);
  await syncNow(b);
  await expect.poll(async () => { await openPlans(b); return boxes(b).nth(1).isChecked().catch(() => true); }, { timeout: 60000, intervals: [3000] }).toBe(false);
});

test('the phone link opens the player on the day, signed out, and starts only on a tap', async ({ browser }) => {
  test.setTimeout(120000);
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  await p.goto(`${ACCOUNTS_URL}/#/@listen/1/KJV/ABMBABQB/1/7`);
  const banner = p.getByTestId('listen-link-banner');
  await expect(banner).toBeVisible({ timeout: 30000 });
  await expect(banner).toContainText('Listening only');
  expect(p.url()).not.toContain('@listen'); // taken out of the address bar
  await shot(p, '8-phone-link-360');
  const screen = p.getByTestId('audio-player-screen');
  await expect(screen.getByRole('button', { name: /^Pause/ })).toHaveCount(0); // nothing plays before a tap
  await p.getByTestId('audio-player-screen').getByRole('button', { name: /^Play$/ }).click();
  await expect(screen.getByRole('button', { name: /^Pause/ }).first()).toBeVisible({ timeout: 30000 });
  expect(await p.evaluate(() => localStorage.getItem('kth.readingPlans.pendingListen'))).toBeNull();
  await ctx.close();
});

test('no plans screen is wider than the phone', async () => {
  test.setTimeout(120000);
  await openPlans(a);
  await expectFitsScreen(a, 'today');
  await a.getByRole('button', { name: /Psalms and Proverbs/ }).first().click();
  await expect(a.getByTestId('rp-detail')).toBeVisible();
  await expectFitsScreen(a, 'plan detail');
  await a.getByTestId('rp-detail').getByRole('button').first().click(); // its back button
  await a.getByRole('button', { name: /^\+/ }).first().click();
  await expectFitsScreen(a, 'library');
  await a.getByRole('button', { name: /Start .*Gospels/i }).first().click();
  await expectFitsScreen(a, 'start sheet (long name)');
});

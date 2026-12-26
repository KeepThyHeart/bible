/**
 * Explore + accounts, in a real browser: progress earned signed out joins the account on sign-up and is there
 * on a second device after sign-in (separate browser contexts = separate OPFS). Runs on the accounts server
 * (flags `localUserDb` and `accounts` on, console mailer, throwaway master key; see playwright.config.ts).
 * Chromium only: the worker DB needs OPFS access handles.
 */
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { ACCOUNTS_URL } from '../ports';
import { closeDialog, mailerLogOffset, openApp, signIn, signUp, sleep, syncNow, unlockIfLocked, verificationLinkSince, withMailerLock } from '../accountsHelpers';
import { finishSection, johnVerses, playQuestion } from '../exploreHelpers';

test.describe.configure({ mode: 'serial' });
test.beforeAll(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'Worker DB + OPFS: desktop Chromium only');
});

const EMAIL = `explore-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;
let ctxA: BrowserContext;
let ctxB: BrowserContext;
let a: Page;
let b: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(60000);
  ctxA = await browser.newContext({ viewport: { width: 420, height: 800 } });
  ctxB = await browser.newContext({ viewport: { width: 420, height: 800 } });
  a = await ctxA.newPage();
  b = await ctxB.newPage();
});
test.afterAll(async () => { await ctxA?.close(); await ctxB?.close(); });

const earned = (page: Page) => page.locator('section', { has: page.getByRole('heading', { name: 'Earned' }) }).getByText('John tour (test)');

test('progress earned signed out joins the account on sign-up, and a second device sees it after sign-in', async ({ request }) => {
  test.setTimeout(240000);
  const vs = await johnVerses(request, ACCOUNTS_URL);

  // Signed out: earn the whole patch (required section, one from each group, final review).
  await a.goto(`${ACCOUNTS_URL}/#/@explore`);
  await a.getByRole('button', { name: 'Work on John tour (test)' }).click();
  for (const key of ['overview', 'word', 'born-again']) await finishSection(a, vs, key, ACCOUNTS_URL);
  await a.goto(`${ACCOUNTS_URL}/#/@explore/b/kth.e2e`);
  await a.getByRole('button', { name: /Start final review/ }).click();
  for (let q = 0; q < 4; q++) await playQuestion(a, vs);
  await expect(a.getByRole('heading', { name: 'Patch earned' })).toBeVisible();
  // Accounts are available here and nobody is signed in: the award offers to keep the patch.
  await expect(a.getByRole('button', { name: 'Sign in to keep this badge' })).toBeVisible();

  // Sign up: nothing is lost.
  await openApp(a);
  await withMailerLock(async () => {
    const offset = mailerLogOffset();
    await signUp(a, EMAIL);
    await expect.poll(() => verificationLinkSince(offset), { timeout: 30000 }).not.toBeNull();
    const tab = await ctxA.newPage();
    await tab.goto(verificationLinkSince(offset)!);
    await tab.waitForSelector('.verse, .kth-app-rail', { timeout: 60000 });
    await sleep(2000);
    await tab.close();
  });
  await a.bringToFront();
  await closeDialog(a).catch(() => {});
  await syncNow(a);
  await a.goto(`${ACCOUNTS_URL}/#/@explore`);
  await unlockIfLocked(a);
  await expect(earned(a)).toBeVisible({ timeout: 30000 });

  // Second device: sign in and see the same progress.
  await openApp(b);
  await signIn(b, EMAIL, true);
  await closeDialog(b);
  await sleep(4000);
  await b.goto(`${ACCOUNTS_URL}/#/@explore`);
  await unlockIfLocked(b);
  await expect(earned(b)).toBeVisible({ timeout: 60000 });
});

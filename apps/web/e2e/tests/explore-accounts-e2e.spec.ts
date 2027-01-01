/**
 * Explore + accounts, in a real browser: progress earned signed out joins the account on sign-up and is there
 * on a second device after sign-in (separate browser contexts = separate OPFS). Runs on the accounts server
 * (flags `localUserDb` and `accounts` on, console mailer, throwaway master key; see playwright.config.ts).
 * Chromium only: the worker DB needs OPFS access handles.
 */
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { ACCOUNTS_URL } from '../ports';
import { closeDialog, mailerLogOffset, openAccount, openApp, signIn, signUp, sleep, syncNow, unlockIfLocked, verificationLinkSince, withMailerLock } from '../accountsHelpers';
import { armExplore, finishSection, playReviews } from '../exploreHelpers';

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
  await armExplore(a);
  await armExplore(b);
});
test.afterAll(async () => { await ctxA?.close(); await ctxB?.close(); });

const earned = (page: Page) => page.locator('section', { has: page.getByRole('heading', { name: 'Earned' }) }).getByText('John tour (test)');

test('progress earned signed out joins the account on sign-up, and a second device sees it after sign-in', async () => {
  test.setTimeout(900000);

  // Signed out: earn the whole patch (required section, one from each group, section reviews, badge review).
  await a.goto(`${ACCOUNTS_URL}/#/@explore`);
  await expect(a.locator('[data-fk="b:kth.e2e"]')).toBeVisible({ timeout: 30000 });
  for (const key of ['overview', 'word', 'born-again']) await finishSection(a, key, ACCOUNTS_URL);
  await playReviews(a, ACCOUNTS_URL);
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

test('Clear while signed in says it reaches every device, clears here, and sync still works', async () => {
  test.setTimeout(180000);
  await a.goto(`${ACCOUNTS_URL}/#/@explore/b/kth.e2e`);
  await unlockIfLocked(a);
  const open = a.getByText('Clear progress and start again');
  await expect(open).toBeVisible({ timeout: 30000 });
  await open.click();
  const dlg = a.getByRole('alertdialog');
  await expect(dlg.getByText('On every device you are signed in on. It cannot be undone.')).toBeVisible();
  // The patch is not removed unless asked: the box starts unchecked.
  await expect(dlg.getByRole('checkbox', { name: 'Remove my patch and stars too' })).not.toBeChecked();
  await dlg.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(dlg).toHaveCount(0, { timeout: 30000 });
  // The patch stays, so the link may remain; the dialog now counts nothing left to clear.
  await a.getByText('Clear progress and start again').click();
  await expect(dlg.getByText('0 finished steps in 0 sections')).toBeVisible();
  await dlg.getByRole('button', { name: 'Keep my progress' }).click();
  await expect(dlg).toHaveCount(0);

  // A clear of many rows trips the sync mass-delete brake: a sync pauses and the Account dialog asks before it
  // deletes on the server (the clear dialog says so). The confirmation itself is not exercised here.
  await openApp(a);
  await unlockIfLocked(a);
  const acct = await openAccount(a);
  await acct.getByRole('button', { name: 'Sync now' }).click();
  await expect(acct.getByText('Sync paused: many deletions')).toBeVisible({ timeout: 30000 });
  await expect(acct.getByRole('button', { name: 'Continue' })).toBeVisible();
  await closeDialog(a);
  await a.goto(`${ACCOUNTS_URL}/#/@explore`);
  await unlockIfLocked(a);
  await expect(earned(a)).toBeVisible({ timeout: 30000 });
});

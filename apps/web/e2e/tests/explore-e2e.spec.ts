import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect } from '../fixtures';

/**
 * Explore, end to end on the real server and the real built bundle: signed out, at phone width, earn the
 * patch of the synthetic "John tour (test)" badge (built by e2e/exploreFixture.ts over John 1-4 of the Bible
 * fixture): work on it, finish the required section and one section from each group, pass the final review,
 * see the award, reload and still have it, then Stop and Undo. Questions are solved from the Bible text the
 * server holds, so no answer key is baked in.
 */
test.use({ viewport: { width: 360, height: 740 } });

interface V { chapter: number; verse: number; text: string }
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

async function johnVerses(request: APIRequestContext): Promise<V[]> {
  const all: V[] = [];
  for (let c = 1; c <= 4; c++) {
    const res = await request.get(`/api/bible/KJV/43/${c}`);
    all.push(...((await res.json()) as { verses: V[] }).verses);
  }
  return all;
}

const lineTexts = (page: Page) => page.$$eval('.kth-practice__slot-row .kth-practice__line-text', (e) => e.map((x) => x.textContent ?? ''));

async function solveOrder(page: Page, vs: V[]) {
  const rows = await lineTexts(page);
  const rank = rows.map((t) => {
    const n = squash(t.replace(/…$/, ''));
    const i = vs.findIndex((v) => squash(v.text).startsWith(n));
    expect(i, `verse for "${n}"`).toBeGreaterThanOrEqual(0);
    return i;
  });
  const want = [...rows.keys()].sort((a, b) => rank[a] - rank[b]).map((i) => rows[i]);
  for (let target = 0; target < want.length; target++) {
    for (;;) {
      const at = (await lineTexts(page)).indexOf(want[target]);
      if (at <= target) break;
      await page.getByRole('button', { name: `Move up: ${want[target]}`, exact: true }).click();
    }
  }
  await page.getByRole('button', { name: 'Submit' }).click();
}

async function solveBlanks(page: Page, vs: V[]) {
  const m = (await page.locator('#explore-prompt').textContent())!.match(/(\d+):(\d+)\s*$/)!;
  const verse = vs.find((v) => v.chapter === +m[1] && v.verse === +m[2])!;
  const words = verse.text.match(/[\p{L}\p{N}'’]+/gu)!;
  const parts = await page.$$eval('.kth-practice__verse-text > span', (els) => els.map((e) => ({ blank: e.classList.contains('kth-practice__blank'), t: e.textContent ?? '' })));
  let wi = 0;
  const need: string[] = [];
  for (const s of parts) {
    if (s.blank) { need.push(words[wi]); wi++; } else wi += (s.t.match(/[\p{L}\p{N}'’]+/gu) ?? []).length;
  }
  for (const w of need) await page.locator('.kth-practice__bank .kth-practice__word', { hasText: new RegExp(`^${w}$`, 'i') }).first().click();
}

/** The odd one is the option whose verse is farthest from the other three. */
async function solveOdd(page: Page, vs: V[]) {
  const opts = await page.$$eval('.kth-practice__option', (e) => e.map((x) => (x.textContent ?? '').replace(/\s+/g, ' ').trim()));
  const keys = opts.map((t) => {
    const v = vs.find((x) => squash(x.text) === t.replace(/\s*John \d+:\d+$/, ''));
    expect(v, `verse for option "${t}"`).toBeTruthy();
    return v!.chapter * 1000 + v!.verse;
  });
  const score = keys.map((k, i) => Math.min(...keys.filter((_, j) => j !== i).map((o) => Math.abs(o - k))));
  await page.locator('.kth-practice__option').nth(score.indexOf(Math.max(...score))).click();
}

/** Plays the one question on screen (it is the only player), then continues. */
async function playQuestion(page: Page, vs: V[], wrongFirst = false) {
  const order = page.locator('.kth-practice__order');
  const blanks = page.locator('.kth-practice__blanks');
  const odd = page.locator('.kth-practice__odd');
  await expect(order.or(blanks).or(odd)).toBeVisible({ timeout: 30_000 });
  if (await order.count()) {
    if (wrongFirst) {
      await page.getByRole('button', { name: 'Submit' }).click();
    }
    await solveOrder(page, vs);
  } else if (await blanks.count()) await solveBlanks(page, vs);
  else await solveOdd(page, vs);
  await page.getByRole('button', { name: /^(Next|Continue)$/ }).click();
}

async function finishSection(page: Page, vs: V[], key: string) {
  await page.goto(`/#/@explore/b/kth.e2e/s/${key}`);
  for (let i = 0; i < 4; i++) {
    const player = page.locator('.explore-player');
    if (i > 0 && !(await player.first().isVisible().catch(() => false))) {
      await page.waitForTimeout(300);
      if (!(await player.first().isVisible().catch(() => false))) break;
    }
    await playQuestion(page, vs, i === 0 && key === 'overview');
  }
  await expect(page.getByText(/ is done\./)).toBeVisible();
}

test('earn the patch signed out at phone width, keep it over a reload, Stop and Undo', async ({ page, request }) => {
  const vs = await johnVerses(request);
  await page.goto('/#/@explore');
  await expect(page.getByRole('heading', { name: 'Explore', level: 1 })).toBeVisible({ timeout: 30_000 });

  // Work on it: the card moves to "Working on".
  await page.getByRole('button', { name: 'Work on John tour (test)' }).click();
  await expect(page.getByRole('button', { name: 'Stop working on John tour (test)' })).toBeVisible();

  // The required section and one elective from each group.
  await finishSection(page, vs, 'overview');
  await finishSection(page, vs, 'word');
  await finishSection(page, vs, 'born-again');

  // The badge page offers the final review once the patch is within reach.
  await page.goto('/#/@explore/b/kth.e2e');
  await page.getByRole('button', { name: /Start final review/ }).click();
  await expect(page.getByText(/Question 1 of 4/)).toBeVisible();
  for (let q = 0; q < 4; q++) {
    await expect(page.getByText(`Question ${q + 1} of 4`)).toBeVisible();
    await playQuestion(page, vs);
  }
  await expect(page.getByRole('heading', { name: 'Patch earned' })).toBeVisible();
  // Signed out with no sign-in available here: nothing nags.
  await expect(page.getByText('Sign in to keep this badge')).toHaveCount(0);

  // It is kept in this browser.
  // A reload can sit on the boot splash now and then in the headless browsers (it happens with the Games app
  // too, and with Explore switched off); ask again rather than let that decide this test.
  await page.goto('/#/@explore');
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.reload();
    if (await page.getByRole('heading', { name: 'Earned' }).waitFor({ timeout: 10_000 }).then(() => true, () => false)) break;
  }
  const earned = page.locator('section', { has: page.getByRole('heading', { name: 'Earned' }) });
  await expect(earned.getByText('John tour (test)')).toBeVisible({ timeout: 30_000 });

  // Work on it again for the silver star, then Stop and Undo.
  await earned.getByRole('button', { name: 'Work on John tour (test)' }).click();
  await page.getByRole('button', { name: 'Stop working on John tour (test)' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Stopped working on' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Stop working on John tour (test)' })).toBeVisible();
});

import type { APIRequestContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';

/** Solvers shared by the Explore e2e specs: questions are answered from the Bible text the server holds. */
export interface V { chapter: number; verse: number; text: string }
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

export async function johnVerses(request: APIRequestContext, base = ''): Promise<V[]> {
  const all: V[] = [];
  for (let c = 1; c <= 4; c++) {
    const res = await request.get(`${base}/api/bible/KJV/43/${c}`);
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
  await page.getByRole('button', { name: 'Check' }).click();
}

async function solveBlanks(page: Page, vs: V[]) {
  // The heading no longer names the verse (the reference shows after the answer), so find it by its visible words.
  const parts = await page.$$eval('.kth-practice__verse-text > span', (els) => els.map((e) => ({ blank: e.classList.contains('kth-practice__blank'), t: e.textContent ?? '' })));
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${parts.map((s) => (s.blank ? "[\\p{L}'’]+" : esc(s.t))).join('')}$`, 'u');
  const verse = vs.find((v) => re.test(squash(v.text)));
  expect(verse, 'verse for the blanks question').toBeTruthy();
  const words = verse!.text.match(/[\p{L}\p{N}'’]+/gu)!;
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
export async function playQuestion(page: Page, vs: V[], wrongFirst = false) {
  const order = page.locator('.kth-practice__order');
  const blanks = page.locator('.kth-practice__blanks');
  const odd = page.locator('.kth-practice__odd');
  await expect(order.or(blanks).or(odd)).toBeVisible({ timeout: 30_000 });
  if (await order.count()) {
    if (wrongFirst) {
      await page.getByRole('button', { name: 'Check' }).click();
    }
    await solveOrder(page, vs);
  } else if (await blanks.count()) await solveBlanks(page, vs);
  else await solveOdd(page, vs);
  await page.getByRole('button', { name: /^(Next|Continue)$/ }).click();
}


export async function finishSection(page: Page, vs: V[], key: string, base = '') {
  await page.goto(`${base}/#/@explore/b/kth.e2e/s/${key}`);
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


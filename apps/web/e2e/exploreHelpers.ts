import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

/**
 * Drivers shared by the Explore e2e specs. The app exposes the question being asked as `window.__exploreQ` when
 * `window.__exploreProbe` is set and the testing switch (local storage `kth.explore.testing` = '1') is on, so a spec
 * answers what the engine made without a baked-in answer key. Call `armExplore(page)` before the first navigation.
 */
export async function armExplore(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __exploreProbe: boolean }).__exploreProbe = true;
    try { localStorage.setItem('kth.explore.testing', '1'); } catch { /* storage may be blocked */ }
  });
}

/** The probe's view of a question (only the fields the solver reads). */
interface Q {
  form: string; mode?: string; correct?: number; choices?: string[]; typed?: string[]; options?: string[];
  items?: string[]; blanks?: string[]; help?: string;
}

const currentQuestion = (page: Page): Promise<Q | null> =>
  page.evaluate(() => (document.querySelector('.kth-explore-q') ? ((window as unknown as { __exploreQ?: unknown }).__exploreQ as never) ?? null : null));

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Answers the question on screen (right, or wrong when `right` is false). Returns its form, or null when none. */
export async function answerQuestion(page: Page, right = true): Promise<string | null> {
  const q = await currentQuestion(page);
  if (!q) return null;
  if (q.form === 'choice') {
    if (q.mode === 'typed') {
      await page.locator('.kth-explore-q input').first().fill(right ? q.typed![0] : 'zzzz');
      await page.keyboard.press('Enter');
    } else {
      const n = q.choices!.length;
      await page.locator('.kth-explore-q__option').nth(right ? q.correct! : (q.correct! + 1) % n).click();
    }
  } else if (q.form === 'odd') {
    const n = q.options!.length;
    await page.locator('.kth-explore-q__option').nth(right ? q.correct! : (q.correct! + 1) % n).click();
  } else if (q.form === 'sequence') {
    const want = right ? q.items! : [...q.items!].reverse();
    const sq = (s: string) => s.replace(/\s+/g, '');
    const rows = () => page.$$eval('.kth-explore-q__seq-text', (e) => e.map((x) => x.textContent ?? ''));
    for (let t = 0; t < want.length; t++) {
      for (let g = 0; g < 12; g++) {
        const at = (await rows()).findIndex((x) => sq(x) === sq(want[t]));
        if (at <= t) break;
        await page.locator('.kth-explore-q__seq-row').nth(at).locator('button').first().click();
      }
    }
    await page.locator('.kth-explore-q__check').click();
  } else if (q.form === 'blanks') {
    if (q.help === 'bank') {
      for (const w of right ? q.blanks! : [...q.blanks!].reverse()) {
        await page.locator('.kth-explore-q__bank .kth-explore-q__chip', { hasText: new RegExp(`^${esc(w)}$`, 'i') }).first().click();
      }
      await page.locator('.kth-explore-q__check').click();
    } else {
      for (const w of q.blanks!) {
        await page.locator('.kth-explore-q__input:visible').first().fill(right ? w : 'zzzz');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(60);
      }
    }
  } else {
    throw new Error(`unknown question form ${q.form}`);
  }
  return q.form;
}

/** Answers every question until none is on screen (steps and review stages), pressing Next after each. */
export async function playAll(page: Page, opts: { miss?: number; stop?: number } = {}): Promise<number> {
  let n = 0, wrong = 0;
  for (let g = 0; g < 400; g++) {
    if (!(await currentQuestion(page))) {
      await page.waitForTimeout(350);
      if (!(await currentQuestion(page))) break;
      continue;
    }
    if (opts.stop !== undefined && n >= opts.stop) break;
    const right = !(wrong < (opts.miss ?? 0) && (wrong++, true));
    await answerQuestion(page, right);
    n++;
    await page.waitForTimeout(150);
    const next = page.getByRole('button', { name: /^Next$/ });
    if (await next.count()) await next.first().click();
    await page.waitForTimeout(100);
  }
  return n;
}

/** The steps of each synthetic section, in order (see fixtures/explore/content.ts). */
export const STEPS: Record<string, string[]> = {
  overview: ['one', 'two', 'three', 'four', 'order', 'keys', 'check'],
  word: ['a', 'b', 'order', 'keys', 'check'],
  disciples: ['a', 'b', 'order', 'keys', 'check'],
  'born-again': ['a', 'b', 'order', 'keys', 'check'],
  well: ['a', 'b', 'order', 'keys', 'check'],
};

/**
 * Plays every step of one section by its route, every answer right. (A wrong answer to a word-bank blanks question
 * crashes the page at the moment: see the report of task 0288, so no spec answers wrong on purpose.)
 */
export async function finishSection(page: Page, key: string, base = ''): Promise<void> {
  for (const step of STEPS[key]) {
    await page.goto(`${base}/#/@explore/b/kth.e2e/s/${key}/${step}`);
    await expect(page.locator('.kth-explore-q')).toBeVisible({ timeout: 30_000 });
    const done = page.getByRole('heading', { name: 'Step done' });
    let played = await playAll(page);
    // A slow page can look finished between two questions: play on until the end heading shows.
    for (let again = 0; again < 5 && !(await done.isVisible().catch(() => false)); again++) { await page.waitForTimeout(1500); played += await playAll(page); }
    expect(played).toBeGreaterThan(0);
    await expect(done).toBeVisible();
  }
  await page.goto(`${base}/#/@explore/b/kth.e2e/s/${key}`);
  await expect(page.getByText(/ is done\./)).toBeVisible({ timeout: 30_000 });
}

/**
 * Plays what the badge asks for until the award shows (or gives up): the badge review parts when they are open,
 * else the due section reviews from the Review page (the testing switch has waits off, so they are due at once).
 */
export async function playReviews(page: Page, base = ''): Promise<void> {
  const award = page.getByRole('heading', { name: 'Patch earned' });
  for (let i = 0; i < 40; i++) {
    await page.goto(`${base}/#/@explore/b/kth.e2e`);
    await page.waitForTimeout(1200);
    const part = page.getByRole('button', { name: /^(Start final review|Start part|Carry on)/ }).first();
    const go = (await part.count()) ? part : null;
    if (go) {
      await go.click();
    } else {
      await page.goto(`${base}/#/@explore/review`);
      await page.waitForTimeout(1200);
      const start = page.getByRole('button', { name: /^(Start|Carry on)/ }).first();
      if (!(await start.count())) break;
      await start.click();
    }
    await page.waitForTimeout(1200);
    const start = page.getByRole('button', { name: /^(Start|Carry on)/ });
    if (!(await page.locator('.kth-explore-q').count()) && (await start.count())) { await start.first().click(); await page.waitForTimeout(1200); }
    await playAll(page);
    if (await award.count()) return;
  }
}

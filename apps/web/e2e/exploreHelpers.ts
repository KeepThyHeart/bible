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
export interface Q {
  id: string; form: string; kind?: string; maker?: string; explain?: boolean; why?: string; mode?: string; correct?: number; choices?: string[]; choiceRefs?: string[];
  topic?: string; typed?: string[]; options?: Array<{ text: string; ref: string }>; items?: string[]; itemsShort?: Array<Array<{ t: string }> | null>;
  blanks?: string[]; help?: string; letters?: string[]; ref?: string; slips?: string[]; pairs?: Array<[string, string]>; bins?: string[]; of?: number[];
}

export const currentQuestion = (page: Page): Promise<Q | null> =>
  page.evaluate(() => (document.querySelector('.kth-explore-q') ? ((window as unknown as { __exploreQ?: unknown }).__exploreQ as never) ?? null : null));

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** First letter without case and accent (how the letter buttons are told apart). */
const first = (s: string) => s.trim().normalize('NFKD').toLowerCase()[0] ?? '';
const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** Taps the letters of a first-letter blanks question: every gap right, or (not right) a wrong letter first. */
async function answerLetters(page: Page, q: Q, right: boolean): Promise<void> {
  for (let i = 0; i < q.blanks!.length; i++) {
    const buttons = page.locator('.kth-explore-q__letter');
    const texts = (await buttons.allInnerTexts()).map((t) => t.trim());
    if (!right && i === 0) {
      const wrong = texts.findIndex((t) => first(t) !== first(q.blanks![0]!));
      if (wrong < 0) throw new Error('every letter button is right for the first gap');
      await buttons.nth(wrong).click();
    }
    await buttons.nth(texts.findIndex((t) => first(t) === first(q.blanks![i]!))).click();
  }
}

/** Puts the slips in order (or reversed) one tap each, then presses Check. */
async function answerSlips(page: Page, q: Q, right: boolean): Promise<void> {
  const board = page.locator('[data-testid=slip-board] [data-slip]');
  await expect(board).toHaveCount(q.slips!.length);
  const want = right ? q.slips! : [...q.slips!].reverse();
  for (const w of want) {
    const texts = (await board.allInnerTexts()).map(squash);
    await board.nth(texts.findIndex((t) => t === squash(w))).click();
    await page.waitForTimeout(80);
  }
  await page.locator('.kth-explore-q__check').click();
}

/** Picks the right chip for each row of a matching question (or a neighbour's, when not right), then Check. */
async function answerMatch(page: Page, q: Q, right: boolean): Promise<void> {
  const n = q.pairs!.length;
  for (let r = 0; r < n; r++) {
    const left = squash(await page.locator('.kth-explore-q__row').nth(r).locator('.kth-explore-q__row-left').innerText());
    const at = q.pairs!.findIndex((x) => squash(x[0]) === left);
    const pair = q.pairs![right ? at : (at + 1) % n]!;
    const chips = page.locator('.kth-explore-q__chips .kth-explore-q__chip');
    const texts = (await chips.allInnerTexts()).map(squash);
    await chips.nth(texts.findIndex((t) => t.endsWith(squash(pair[1])))).click();
  }
  await page.locator('.kth-explore-q__check').click();
}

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
    // Rows carry the index of their item in the right order (data-item); a long one may show a short form.
    const want = q.items!.map((_, i) => i);
    if (!right) want.reverse();
    const rows = () => sequenceOrder(page);
    for (let t = 0; t < want.length; t++) {
      for (let g = 0; g < 12; g++) {
        const at = (await rows()).indexOf(want[t]!);
        if (at <= t) break;
        await page.locator('.kth-explore-q__seq-row').nth(at).locator('.kth-explore-q__arrow').first().click();
      }
    }
    await page.locator('.kth-explore-q__check').click();
  } else if (q.form === 'blanks') {
    if (q.letters?.length) {
      await answerLetters(page, q, right);
    } else if (q.help === 'bank') {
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
  } else if (q.form === 'slips') {
    await answerSlips(page, q, right);
  } else if (q.form === 'sort') {
    for (let i = 0; i < q.items!.length; i++) await page.locator(`[data-bin="${right ? q.of![i]! : (q.of![i]! + 1) % q.bins!.length}"]`).click();
    await page.locator('.kth-explore-q__check').click();
  } else if (q.form === 'match') {
    await answerMatch(page, q, right);
  } else {
    throw new Error(`unknown question form ${q.form}`);
  }
  return q.form;
}

// The step page's Next carries data-fk; the sticky bar of a review has the same label.
const nextButton = (page: Page) => page.locator('button[data-fk=next], .explore-review button:text-is("Next")');
const keepGoing = (page: Page) => page.getByRole('button', { name: /^Keep going$/ });

/**
 * After an answer: a right first try moves on by itself after a pause (no Next), a wrong one, a right one after a miss
 * (amber), an `explain` question or reduced motion stops with Next. Waits for whichever comes and returns it: 'auto' (the question changed or the step
 * ended on its own), or 'next' (Next was pressed, `pressNext` false leaves it unpressed).
 */
export async function settle(page: Page, id: string, opts: { pressNext?: boolean; timeout?: number; skip?: boolean } = {}): Promise<'auto' | 'next'> {
  const until = Date.now() + (opts.timeout ?? 9000);
  while (Date.now() < until) {
    if (await nextButton(page).count()) {
      if (opts.pressNext !== false) { await nextButton(page).first().click(); await page.waitForTimeout(100); }
      return 'next';
    }
    // A review stage rests between its blocks of questions.
    if (await keepGoing(page).count()) { await keepGoing(page).first().click(); await page.waitForTimeout(100); return 'auto'; }
    const q = await currentQuestion(page);
    if (!q || q.id !== id || await page.locator('[data-step-end]').count()) return 'auto';
    // A tap on the confirmation skips the pause, as a person in a hurry does.
    if (opts.skip) await page.locator('.kth-explore-q__feedback').first().click({ timeout: 500 }).catch(() => undefined);
    await page.waitForTimeout(80);
  }
  throw new Error(`question ${id}: neither Next nor the next question came`);
}

/** The rows of the ordering question on screen, as the indexes of their items in the right order. */
export async function sequenceOrder(page: Page): Promise<number[]> {
  return page.$$eval('.kth-explore-q__seq-row', (e) => e.map((x) => Number((x as HTMLElement).dataset.item)));
}

/**
 * Answers every question until none is on screen (steps and review stages): a right answer waits for the page to move
 * on by itself, a wrong one (`miss` of them at the start) presses Next. `stop` ends after that many questions.
 */
export async function playAll(page: Page, opts: { miss?: number; stop?: number } = {}): Promise<number> {
  let n = 0, wrong = 0;
  for (let g = 0; g < 400; g++) {
    const q = await currentQuestion(page);
    if (!q) {
      await page.waitForTimeout(350);
      if (!(await currentQuestion(page))) break;
      continue;
    }
    if (opts.stop !== undefined && n >= opts.stop) break;
    const right = !(wrong < (opts.miss ?? 0) && (wrong++, true));
    await answerQuestion(page, right);
    n++;
    await settle(page, q.id, { skip: true });
  }
  return n;
}

/** The steps of each synthetic section, in order (see fixtures/explore/content.ts). The last one is the Review. */
export const STEPS: Record<string, string[]> = {
  overview: ['order', 'a', 'b', 'verses', 'check'],
  word: ['order', 'a', 'b', 'verses', 'check'],
  disciples: ['a', 'verses', 'check'],
  'born-again': ['order', 'a', 'b', 'verses', 'check'],
  well: ['a', 'elsewhere', 'verses', 'check'],
};

/** The hash of a URL, decoded. */
export const hashOf = (url: string): string => decodeURIComponent(new URL(url).hash);

export const stepRoute = (section: string, step: string, base = ''): string => `${base}/#/@explore/b/kth.e2e/s/${section}/${step}`;

const startButton = (page: Page) => page.locator('[data-fk="start-step"]');
const questionOnScreen = (page: Page) => page.locator('.kth-explore-q');

/**
 * A step page just opened: waits for its opening card or its first question (a resumed step has no card) and
 * presses Start when the card is there. Returns false when neither came (a step left out goes on by itself).
 */
export async function startStep(page: Page): Promise<boolean> {
  const first = startButton(page).or(questionOnScreen(page)).first();
  try { await first.waitFor({ state: 'visible', timeout: 30_000 }); } catch { return false; }
  if (await startButton(page).count()) await startButton(page).click();
  await expect(questionOnScreen(page)).toBeVisible({ timeout: 30_000 });
  return true;
}

/** Opens a step by its route, presses Start on its card and waits for the first question. */
export async function openStep(page: Page, section: string, step: string, base = ''): Promise<void> {
  await page.goto(stepRoute(section, step, base));
  await expect(startButton(page).or(questionOnScreen(page)).first()).toBeVisible({ timeout: 30_000 });
  await startStep(page);
}

/** Plays the open step to its end, the message on the section page (every answer right). Returns the number of questions answered. */
export async function playStepToEnd(page: Page): Promise<number> {
  const done = page.getByRole('heading', { name: /^(Step done|Played again)$/ });
  let played = await playAll(page);
  // A slow page can look finished between two questions: play on until the end heading shows.
  for (let again = 0; again < 5 && !(await done.isVisible().catch(() => false)); again++) { await page.waitForTimeout(1500); played += await playAll(page); }
  return played;
}

/**
 * Plays every step of one section from its page, every answer right: Continue, Start, the questions, the message on the section page, until
 * the section has nothing left to continue. A step left out (too few questions in this version) goes on by itself.
 */
export async function finishSection(page: Page, key: string, base = ''): Promise<void> {
  for (let guard = 0; guard < 14; guard++) {
    await page.goto(`${base}/#/@explore/b/kth.e2e/s/${key}`);
    await expect(page.locator('.explore-section--steps')).toBeVisible({ timeout: 30_000 });
    // After a step its message on top has the way on, in place of the bar.
    const go = page.locator('[data-fk="continue"], [data-fk="next-step"]');
    if (!(await go.count())) break;
    await go.click();
    if (!(await startStep(page))) continue;
    const played = await playStepToEnd(page);
    expect(played).toBeGreaterThan(0);
    await expect(page.getByRole('heading', { name: /^Step done$/ })).toBeVisible();
  }
  await page.goto(`${base}/#/@explore/b/kth.e2e/s/${key}`);
  await expect(page.getByText('Every step is done.')).toBeVisible({ timeout: 30_000 });
}

/**
 * Plays what the badge asks for until the award shows (or gives up): the badge review when it is open, else the due
 * section reviews from the Review page (the testing switch has waits off, so they are due at once).
 */
export async function playReviews(page: Page, base = ''): Promise<void> {
  const award = page.getByRole('heading', { name: 'Patch earned' });
  for (let i = 0; i < 40; i++) {
    await page.goto(`${base}/#/@explore/b/kth.e2e`);
    await page.waitForTimeout(1200);
    const part = page.getByRole('button', { name: /^Start part/ }).first();
    if (await part.count()) {
      await part.click();
    } else {
      await page.goto(`${base}/#/@explore/review`);
      await page.waitForTimeout(1200);
      const start = page.getByRole('button', { name: /^(Start|Carry on)$/ }).first();
      if (!(await start.count())) break;
      await start.click();
    }
    await page.waitForTimeout(1200);
    const start = page.getByRole('button', { name: /^(Start|Carry on)$/ });
    if (!(await questionOnScreen(page).count()) && (await start.count())) { await start.first().click(); await page.waitForTimeout(1200); }
    await playAll(page);
    if (await award.count()) return;
  }
}

/** The form of the question on screen ('choice', 'blanks', ...), or null when none. */
export async function questionForm(page: Page): Promise<string | null> {
  return (await currentQuestion(page))?.form ?? null;
}

/** The step head's counter ("4 of 12") as numbers, and the progress bar's value. */
export async function stepCounter(page: Page): Promise<{ n: number; total: number; bar: number }> {
  const text = (await page.locator('.explore-stepprogress__count').textContent()) ?? '';
  const m = /(\d+)\D+(\d+)/.exec(text);
  const bar = Number(await page.locator('.explore-stepbar').getAttribute('aria-valuenow'));
  return { n: Number(m?.[1] ?? NaN), total: Number(m?.[2] ?? NaN), bar };
}

/** Answers one question (wrong only when it is a choice: other forms are answered right) and moves on (waits or Next). */
export async function answerAndNext(page: Page, right = true): Promise<void> {
  const q = await currentQuestion(page);
  if (!q) return;
  const wrongOk = q.form === 'choice' || q.form === 'odd';
  await answerQuestion(page, right || !wrongOk);
  await settle(page, q.id);
}

/** Plays right through a step's questions until one matches `want` (or the step ends); returns it, unanswered. */
export async function playUntil(page: Page, want: (q: Q) => boolean, max = 40): Promise<Q | null> {
  for (let i = 0; i < max; i++) {
    const q = await currentQuestion(page);
    if (!q) { await page.waitForTimeout(300); if (!(await currentQuestion(page))) return null; continue; }
    if (want(q)) return q;
    await answerQuestion(page, true);
    await settle(page, q.id);
  }
  return null;
}

/** The ids of the questions asked, in order, while playing a step to its end: `miss` decides per question whether it is answered wrong (choice and odd only). */
export async function playRecording(page: Page, miss: (q: Q, seenBefore: number) => boolean = () => false, max = 60): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < max; i++) {
    const q = await currentQuestion(page);
    if (!q) { await page.waitForTimeout(400); if (!(await currentQuestion(page))) break; continue; }
    const before = seen.filter((x) => x === q.id).length;
    seen.push(q.id);
    const wrong = (q.form === 'choice' || q.form === 'odd') && miss(q, before);
    await answerQuestion(page, !wrong);
    await settle(page, q.id, { skip: true });
  }
  return seen;
}

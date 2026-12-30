import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { answerQuestion, armExplore, currentQuestion, openStep, playAll, playUntil, settle } from '../exploreHelpers';
import type { Q } from '../exploreHelpers';

/**
 * Explore question kinds on the real server and bundle: first-letter blanks (one button per letter, a wrong letter is a
 * miss), the right first try that moves on by itself (and the tap that skips the pause), the `explain` stop, slips of
 * paper, topic references, "furthest" with no references until a wrong answer, blanks that stay on the KJV, and an old
 * half-done step (made of question kinds that are gone) that opens as a fresh one. The synthetic badge's sections "word"
 * and "born-again" carry blanks marks, topics, hand-made slips and a match set (see fixtures/explore/content.ts).
 * Runs at each project's own screen size.
 */
test.setTimeout(240_000);
test.beforeEach(async ({ page }) => { await armExplore(page); });

const next = (page: Page) => page.locator('button[data-fk=next]');
const placed = (page: Page) => page.locator('[data-testid=slip-line] [data-placed]');
const loose = (page: Page) => page.locator('[data-testid=slip-board] [data-slip]');
const texts = async (l: ReturnType<typeof placed>) => (await l.allInnerTexts()).map((t) => t.trim());
const letterOf = (s: string) => s.trim().normalize('NFKD').toLowerCase()[0] ?? '';
const must = <T>(v: T | null | undefined, what: string): T => { if (v === null || v === undefined) throw new Error(`no ${what} in the step`); return v; };

test.describe('first-letter blanks', () => {
  test('one button per letter; a wrong letter stops the page with Next, and the question comes back later', async ({ page }) => {
    await openStep(page, 'word', 'a');
    // Prefer a verse where two or more gaps start with one letter (the fixture has "Word" three times in John 1:1).
    const shared = (q: Q) => q.form === 'blanks' && !!q.letters?.length && new Set(q.blanks!.map(letterOf)).size < q.blanks!.length;
    const q = must(await playUntil(page, shared), 'blanks question with two gaps of one letter');

    // One button per distinct letter, none used up, more than the gaps' letters at most by the extras.
    const buttons = page.locator('.kth-explore-q__letter');
    const labels = (await buttons.allInnerTexts()).map(letterOf);
    expect(new Set(labels).size, 'distinct letters on the buttons').toBe(labels.length);
    expect(labels.length).toBe(q.letters!.length);
    await expect(page.locator('[data-gap]')).toHaveCount(q.blanks!.length);
    for (const w of q.blanks!) expect(labels, `a button for "${w}"`).toContain(letterOf(w));
    await expect(page.locator('.kth-explore-q__verse-ref')).toContainText(/, KJV\)/);

    // A wrong letter first: a hint shows, nothing is filled, the gap waits.
    const wrong = labels.findIndex((l) => l !== letterOf(q.blanks![0]!));
    await buttons.nth(wrong).click();
    await expect(page.locator('[data-testid=wrong-letter]')).toBeVisible();
    await expect(next(page)).toHaveCount(0);
    // Then every gap right (a letter serves every gap that starts with it).
    for (const w of q.blanks!) await buttons.nth(labels.indexOf(letterOf(w))).click();

    // The page stops: details and Next, and it stays (the pause of a right first try is at most 3 seconds).
    await expect(next(page)).toBeVisible();
    await expect(page.locator('.kth-explore-q__feedback--wrong')).toBeVisible();
    await page.waitForTimeout(3600);
    expect((await currentQuestion(page))?.id).toBe(q.id);
    await next(page).click();
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 10_000 }).not.toBe(q.id);

    // It was a miss: the same question returns later in the step.
    const again = await playUntil(page, (x) => x.id === q.id, 30);
    expect(again?.id, 'the missed blanks question comes back').toBe(q.id);
  });
});

test.describe('after an answer', () => {
  test('a right first try moves on by itself after a pause, with no Next', async ({ page }) => {
    await openStep(page, 'word', 'a');
    const q = must(await playUntil(page, (x) => x.form === 'choice' && !x.explain), 'plain choice question');
    await answerQuestion(page, true);
    const t0 = Date.now();
    await expect(page.locator('.kth-explore-q__feedback--right')).toBeVisible();
    await expect(next(page)).toHaveCount(0);
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 8000 }).not.toBe(q.id);
    const took = Date.now() - t0;
    expect(took, 'a pause, not at once').toBeGreaterThan(800);
    expect(took, 'and not long').toBeLessThan(6000);
    await expect(next(page)).toHaveCount(0);
  });

  test('a tap during the pause moves on at once and does not answer the next question', async ({ page }) => {
    await openStep(page, 'word', 'a');
    const q = must(await playUntil(page, (x) => x.form === 'choice' && !x.explain), 'plain choice question');
    await answerQuestion(page, true);
    await expect(page.locator('.kth-explore-q__feedback--right')).toBeVisible();
    const t0 = Date.now();
    // The tap lands where the right choice was.
    // The choices are disabled now (aria-disabled), but a tap still reaches the page.
    await page.locator('.kth-explore-q__option').nth(q.correct!).click({ force: true });
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 8000 }).not.toBe(q.id);
    expect(Date.now() - t0, 'at once, not after the pause').toBeLessThan(1100);
    // The new question is untouched: no feedback, no Next, and it stays open.
    await page.waitForTimeout(500);
    await expect(page.locator('.kth-explore-q__feedback')).toHaveCount(0);
    await expect(next(page)).toHaveCount(0);
    const now = await currentQuestion(page);
    expect(now?.id).not.toBe(q.id);
  });

  test('Enter during the pause also moves on, once', async ({ page }) => {
    await openStep(page, 'word', 'a');
    const q = must(await playUntil(page, (x) => x.form === 'choice' && !x.explain), 'plain choice question');
    await answerQuestion(page, true);
    await expect(page.locator('.kth-explore-q__feedback--right')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 3000 }).not.toBe(q.id);
    await page.waitForTimeout(500);
    await expect(page.locator('.kth-explore-q__feedback')).toHaveCount(0);
  });

  test('a question marked explain stops after a right answer, with its reason and Next', async ({ page }) => {
    await openStep(page, 'word', 'a');
    const q = must(await playUntil(page, (x) => x.id === 'q001'), 'the explain question');
    expect(q.explain).toBe(true);
    await answerQuestion(page, true);
    await expect(next(page)).toBeVisible();
    await expect(page.getByText('John was sent to bear witness of the light.')).toBeVisible();
    await page.waitForTimeout(3600);
    expect((await currentQuestion(page))?.id).toBe(q.id);
    await next(page).click();
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 8000 }).not.toBe(q.id);
  });

  test('a wrong answer stops with the right answer and Next; the matching set works both ways', async ({ page }) => {
    await openStep(page, 'word', 'b');
    const m = must(await playUntil(page, (x) => x.form === 'match'), 'match question');
    await answerQuestion(page, false);
    await expect(next(page)).toBeVisible();
    await expect(page.locator('.kth-explore-q__feedback--wrong')).toBeVisible();
    await page.waitForTimeout(3600);
    expect((await currentQuestion(page))?.id).toBe(m.id);
    await next(page).click();
    // It comes back; right now, so the page moves on by itself.
    const again = must(await playUntil(page, (x) => x.id === m.id, 30), 'the matching question again');
    await answerQuestion(page, true);
    await expect(next(page)).toHaveCount(0);
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 8000 }).not.toBe(again.id);
  });
});

test.describe('slips of paper', () => {
  const toSlips = async (page: Page): Promise<Q> => {
    await openStep(page, 'word', 'keys');
    const q = must(await playUntil(page, (x) => x.form === 'slips' && x.slips!.length >= 6), 'slips question of six or more');
    await expect(loose(page)).toHaveCount(q.slips!.length);
    return q;
  };

  test('tap to place, select, move later, take back, scatter again', async ({ page }) => {
    const q = await toSlips(page);
    const n = q.slips!.length;
    const first = await texts(loose(page).filter({ hasText: /./ }));
    for (let i = 0; i < 4; i++) { await loose(page).first().click(); await page.waitForTimeout(220); }
    await expect(placed(page)).toHaveCount(4);
    await expect(loose(page)).toHaveCount(n - 4);
    const line = await texts(placed(page));
    expect(line, 'slips go to the line in the order tapped').toEqual(first.slice(0, 4));

    // Select a placed slip: tools show; later moves it one place.
    await placed(page).nth(0).click();
    const tools = page.locator('[data-testid=slip-tools] button');
    await expect(tools).toHaveCount(3);
    await tools.nth(1).click();
    await expect.poll(() => texts(placed(page))).toEqual([line[1], line[0], line[2], line[3]]);
    // Take it back: it returns to the board.
    await tools.nth(2).click();
    await expect(placed(page)).toHaveCount(3);
    await expect(loose(page)).toHaveCount(n - 3);

    // Scatter again: the line is empty and every slip is loose.
    await page.getByRole('button', { name: 'Scatter again' }).click();
    await expect(placed(page)).toHaveCount(0);
    await expect(loose(page)).toHaveCount(n);
  });

  test('keyboard: Enter places, an arrow moves, Delete takes back', async ({ page }) => {
    const q = await toSlips(page);
    const n = q.slips!.length;
    await loose(page).first().focus();
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(250); }
    await expect(placed(page)).toHaveCount(3);
    const line = await texts(placed(page));
    await placed(page).nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => texts(placed(page))).toEqual([line[1], line[0], line[2]]);
    await page.keyboard.press('Delete');
    await expect(placed(page)).toHaveCount(2);
    await expect(loose(page)).toHaveCount(n - 2);
  });

  test('right order moves on by itself; the reverse stops with the whole verse and Next', async ({ page }) => {
    const q = await toSlips(page);
    await answerQuestion(page, false);
    await expect(next(page)).toBeVisible();
    await expect(page.locator('.kth-explore-q__feedback--wrong')).toBeVisible();
    await page.waitForTimeout(3600);
    expect((await currentQuestion(page))?.id).toBe(q.id);
    await next(page).click();
    const again = must(await playUntil(page, (x) => x.id === q.id, 30), 'the slips question again');
    await answerQuestion(page, true);
    await expect(next(page)).toHaveCount(0);
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 8000 }).not.toBe(again.id);
  });

  test('reduced motion: slips lie on the board at once, and a right answer shows Next instead of moving on', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const q = await toSlips(page);
    await answerQuestion(page, true);
    await expect(next(page)).toBeVisible();
    await page.waitForTimeout(3600);
    expect((await currentQuestion(page))?.id).toBe(q.id);
    await next(page).click();
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 8000 }).not.toBe(q.id);
  });
});

test.describe('topic and furthest', () => {
  test('topic: the topic line and four whole verses, each with its reference and version', async ({ page }) => {
    await openStep(page, 'word', 'a');
    const q = must(await playUntil(page, (x) => x.id.startsWith('topic.')), 'topic question');
    expect(q.choiceRefs).toHaveLength(4);
    await expect(page.locator('.kth-explore-q__topic')).toContainText(q.topic!);
    const refs = page.locator('.kth-explore-q__option-ref');
    await expect(refs).toHaveCount(4);
    for (const r of await refs.allInnerTexts()) expect(r.trim()).toMatch(/^\(John \d+:\d+, KJV\)$/);
    // Whole verses, not short phrases.
    for (const c of q.choices!) expect(c.split(/\s+/).length).toBeGreaterThan(5);
  });

  test('furthest: no references until a wrong answer, then every verse shows its own', async ({ page }) => {
    await openStep(page, 'word', 'order');
    const q = must(await playUntil(page, (x) => x.id.startsWith('furthest.')), 'furthest question');
    expect(q.options).toHaveLength(4);
    await expect(page.locator('.kth-explore-q__option-ref')).toHaveCount(0);
    await expect(page.locator('.kth-explore-q__option-sub')).toHaveCount(0);
    await answerQuestion(page, true);
    // A right answer reveals nothing either.
    await expect(page.locator('.kth-explore-q__feedback--right')).toBeVisible();
    await expect(page.locator('.kth-explore-q__option-sub')).toHaveCount(0);
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 8000 }).not.toBe(q.id);

    await openStep(page, 'word', 'b');
    const w = must(await playUntil(page, (x) => x.id.startsWith('furthest.')), 'a second furthest question');
    await expect(page.locator('.kth-explore-q__option-sub')).toHaveCount(0);
    await answerQuestion(page, false);
    const subs = page.locator('.kth-explore-q__option-sub');
    await expect(subs).toHaveCount(4);
    for (const s of await subs.allInnerTexts()) expect(s).toMatch(/John \d+:\d+/);
    await expect(next(page)).toBeVisible();
    await next(page).click();
    // The missed question may be asked again at once when it was the last one: the page is fresh either way.
    await expect(page.locator('.kth-explore-q__feedback')).toHaveCount(0);
  });
});

test.describe('the open Bible version', () => {
  test('blanks stay on the KJV with its label while ASV is open; the others follow the open version', async ({ page }) => {
    await page.goto('/#/@explore/b/kth.e2e/s/word');
    const picker = page.locator('.explore-version__select').first();
    await expect(picker).toBeVisible({ timeout: 30_000 });
    await picker.selectOption('ASV');
    await expect(picker).toHaveValue('ASV');

    await openStep(page, 'word', 'a');
    const b = must(await playUntil(page, (x) => x.form === 'blanks'), 'blanks question');
    expect(b.ref).toMatch(/, KJV$/);
    await expect(page.locator('.kth-explore-q__verse-ref')).toContainText(b.ref!);
    await answerQuestion(page, true);
    await settle(page, b.id);

    const t = must(await playUntil(page, (x) => x.id.startsWith('topic.')), 'topic question');
    for (const r of t.choiceRefs!) expect(r).toMatch(/, ASV$/);
  });
});

/** Writes a progress row of the Explore app into the local user-data store (the way the other specs seed progress). */
async function putRow(page: Page, collection: string, itemKey: string, value: unknown, itemId: number): Promise<void> {
  await page.evaluate(async ({ collection, itemKey, value, itemId }) => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const q = indexedDB.open('kth-user-data'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const tx = db.transaction('user_data_item', 'readwrite');
    tx.objectStore('user_data_item').put({
      item_id: itemId, owner_uuid: 'app:explore', collection, item_key: itemKey,
      value: JSON.stringify(value), value_type: 'json', sort_order: 0, created_date: now, modified_date: now, metadata: null,
    });
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    db.close();
  }, { collection, itemKey, value, itemId });
}

test.describe('old progress', () => {
  test('a half-done step of removed question kinds opens fresh; finished steps stay finished', async ({ page }) => {
    // Finish step a of the Word section for real.
    await openStep(page, 'word', 'a');
    await playAll(page);
    await expect(page.getByRole('heading', { name: 'Step done' })).toBeVisible({ timeout: 30_000 });

    // An old resume row of step b: ids of kinds that no longer exist.
    await page.goto('/#/@explore/b/kth.e2e/s/word');
    await expect(page.locator('.explore-steprow').first()).toBeVisible({ timeout: 30_000 });
    await putRow(page, 'resume', 'kth.e2e/word/b', {
      at: new Date().toISOString(), step: 'b', seed: 7, revision: 1, bible: 'KJV',
      done: [['tells.e01', 1], ['next.43001012', 0]], ids: ['tells.e01', 'next.43001012', 'after.43001014', 'order.e04-e05-e06'], carry: [], total: 9,
    }, 900101);
    await page.reload();

    // Step a is still done.
    await expect(page.locator('.explore-steprow--done [data-step="a"]')).toHaveCount(1, { timeout: 30_000 });
    // Step b starts from the first question: no "picked up", counter at 1, and it plays.
    await openStep(page, 'word', 'b');
    await expect(page.getByText('Picked up where you left off.')).toHaveCount(0);
    await expect(page.locator('.explore-step__count')).toHaveText(/^1 of \d+$/);
    const ids = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const q = must(await currentQuestion(page), 'question');
      ids.add(q.id);
      await answerQuestion(page, true);
      await settle(page, q.id);
    }
    for (const id of ids) expect(id).not.toMatch(/^(tells|next|after|before|first|last|pieces|name|odd|which_verse)\./);
    await page.goto('/#/@explore/b/kth.e2e/s/word');
    await expect(page.locator('.explore-steprow--done [data-step="a"]')).toHaveCount(1, { timeout: 30_000 });
  });
});

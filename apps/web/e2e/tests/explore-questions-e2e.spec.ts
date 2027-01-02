import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { answerQuestion, armExplore, currentQuestion, openStep, playRecording, playStepToEnd, playUntil, settle, startStep, stepRoute } from '../exploreHelpers';
import type { Q } from '../exploreHelpers';

/**
 * Explore question kinds on the real server and bundle: first-letter blanks (one button per letter, a wrong letter is a
 * miss, a finish after a miss is "Correct" in amber and never "Not quite", nothing in the verse moves while letters are
 * tapped, big letter buttons), the bold green check of a right answer (inside a small screen), the right first try that
 * moves on by itself (and the tap that skips the pause), the `explain` stop, slips of paper, topic references,
 * "furthest" with no references until a wrong answer, a missed question that comes back in the step and again in the
 * Review, blanks that stay on the KJV, and an old half-done step (made of question kinds that are gone) that opens as a
 * fresh one. The synthetic badge's sections "word" and "born-again" carry blanks marks, topics, hand-made slips and a
 * match set (see fixtures/explore/content.ts). Runs at each project's own screen size unless a test sets one.
 */
test.setTimeout(240_000);
test.beforeEach(async ({ page }) => { await armExplore(page); });

const next = (page: Page) => page.locator('button[data-fk=next]');
const placed = (page: Page) => page.locator('[data-testid=slip-line] [data-placed]');
const loose = (page: Page) => page.locator('[data-testid=slip-board] [data-slip]');
const texts = async (l: ReturnType<typeof placed>) => (await l.allInnerTexts()).map((t) => t.trim());
const letterOf = (s: string) => s.trim().normalize('NFKD').toLowerCase()[0] ?? '';
const must = <T>(v: T | null | undefined, what: string): T => { if (v === null || v === undefined) throw new Error(`no ${what} in the step`); return v; };

const rightCheck = (page: Page) => page.getByTestId('right-check');
const amberCheck = (page: Page) => page.getByTestId('amber-check');
const letterButtons = (page: Page) => page.locator('.kth-explore-q__letter');
const labelsOf = async (page: Page) => (await letterButtons(page).allInnerTexts()).map(letterOf);

/** The first first-letter blanks question of the step (three gaps or more; with `many`, five or more letter buttons if the step has one), unanswered. */
const toLetters = async (page: Page, many = false, section = 'word', step = 'verses'): Promise<Q> => {
  const isLetters = (q: Q) => q.form === 'blanks' && !!q.letters?.length && q.blanks!.length >= 3;
  await openStep(page, section, step);
  if (many) {
    const wide = await playUntil(page, (q) => isLetters(q) && q.letters!.length >= 5, 60);
    if (wide) return wide;
    await openStep(page, section, step);
  }
  return must(await playUntil(page, isLetters), 'first-letter blanks question of three gaps or more');
};

test.describe('first-letter blanks', () => {
  test('one button per letter; a wrong letter shows a hint; right after a miss is "Correct" in amber, never "Not quite"; it comes back later', async ({ page }) => {
    const q = await toLetters(page);

    // One button per distinct letter, none used up, and a button for each gap's letter.
    const labels = await labelsOf(page);
    expect(new Set(labels).size, 'distinct letters on the buttons').toBe(labels.length);
    expect(labels.length).toBe(q.letters!.length);
    await expect(page.locator('[data-gap]')).toHaveCount(q.blanks!.length);
    for (const w of q.blanks!) expect(labels, `a button for "${w}"`).toContain(letterOf(w));
    await expect(page.locator('.kth-explore-q__verse-ref')).toContainText(/, KJV\)/);

    // A wrong letter first: a hint shows, nothing is filled, the gap waits.
    const wrong = labels.findIndex((l) => l !== letterOf(q.blanks![0]!));
    await letterButtons(page).nth(wrong).click();
    await expect(page.locator('[data-testid=wrong-letter]')).toBeVisible();
    await expect(next(page)).toHaveCount(0);
    await expect(page.locator('.kth-explore-q__tw--filled')).toHaveCount(0);
    // Then every gap right (a letter serves every gap that starts with it).
    for (const w of q.blanks!) await letterButtons(page).nth(labels.indexOf(letterOf(w))).click();

    // The question was finished right, after a miss: amber "Correct" with the missed word marked, and Next. Never "Not quite".
    await expect(amberCheck(page)).toBeVisible();
    await expect(amberCheck(page)).toContainText('Correct');
    await expect(rightCheck(page)).toHaveCount(0);
    await expect(page.getByText('Not quite')).toHaveCount(0);
    await expect(page.locator('.kth-explore-q__feedback--wrong')).toHaveCount(0);
    await expect(page.locator('.kth-explore-q__tw--miss')).toHaveCount(1);
    await expect(page.locator('.kth-explore-q__tw--miss')).toHaveText(new RegExp(`^${q.blanks![0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    await expect(next(page)).toBeVisible();

    // The page stays until Next (the pause of a right first try is at most 3 seconds).
    await page.waitForTimeout(3600);
    expect((await currentQuestion(page))?.id).toBe(q.id);
    await next(page).click();
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 10_000 }).not.toBe(q.id);

    // It was a miss: the same question returns later in the step.
    const again = await playUntil(page, (x) => x.id === q.id, 30);
    expect(again?.id, 'the missed blanks question comes back').toBe(q.id);
  });

  test('at 360 px the verse and every word stay where they are while letters are tapped; the letters are big; a finish after a miss is amber', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    // Many letter buttons take the most room: the hardest case for a phone.
    const q = await toLetters(page, true);
    const verse = page.getByTestId('verse');
    const boxes = async () => ({
      verse: await verse.boundingBox(),
      words: await page.locator('.kth-explore-q__tw').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + window.scrollY, w: r.width, h: r.height }; })),
    });
    const same = (a: Awaited<ReturnType<typeof boxes>>, b: Awaited<ReturnType<typeof boxes>>) => {
      expect(b.words.length).toBe(a.words.length);
      expect(b.verse!.width).toBeCloseTo(a.verse!.width, 0);
      expect(b.verse!.height).toBeCloseTo(a.verse!.height, 0);
      b.words.forEach((w, i) => {
        expect(w.x, `word ${i} x`).toBeCloseTo(a.words[i]!.x, 0);
        expect(w.y, `word ${i} y`).toBeCloseTo(a.words[i]!.y, 0);
        expect(w.w, `word ${i} width`).toBeCloseTo(a.words[i]!.w, 0);
        expect(w.h, `word ${i} height`).toBeCloseTo(a.words[i]!.h, 0);
      });
    };

    // The letters use the width: at least 56 px high, and touching size across.
    const btns = letterButtons(page);
    for (let i = 0; i < (await btns.count()); i++) {
      const b = (await btns.nth(i).boundingBox())!;
      expect(b.height, `letter ${i} height`).toBeGreaterThanOrEqual(56);
      expect(b.width, `letter ${i} width`).toBeGreaterThanOrEqual(56);
    }

    // A gap is not readable to a screen reader: it is a labelled image, its word hidden.
    await expect(page.locator('[data-gap]').first()).toHaveAttribute('aria-label', 'Blank');
    await expect(page.locator('[data-gap] [aria-hidden="true"]').first()).toBeAttached();

    // The question lies inside the screen (and the card), not wider than the phone.
    const vw = page.viewportSize()!.width;
    const whole = (await page.locator('.kth-explore-q').boundingBox())!;
    const cardBox = (await page.locator('.explore-player').boundingBox())!;
    expect(whole.x + whole.width, 'right edge of the question').toBeLessThanOrEqual(Math.min(vw, cardBox.x + cardBox.width) + 0.5);
    const start = await boxes();
    const labels = await labelsOf(page);
    // A wrong letter first, then every gap but the last: nothing moves at any tap.
    const wrong = labels.findIndex((l) => l !== letterOf(q.blanks![0]!));
    await btns.nth(wrong).click();
    await expect(page.locator('[data-testid=wrong-letter]')).toBeVisible();
    same(start, await boxes());
    for (let i = 0; i < q.blanks!.length - 1; i++) {
      await btns.nth(labels.indexOf(letterOf(q.blanks![i]!))).click();
      await expect(page.locator('.kth-explore-q__tw--filled')).toHaveCount(i + 1);
      same(start, await boxes());
    }
    await btns.nth(labels.indexOf(letterOf(q.blanks![q.blanks!.length - 1]!))).click();
    await expect(amberCheck(page)).toBeVisible();
    await expect(page.getByText('Not quite')).toHaveCount(0);
    // The finished verse has not moved either.
    same(start, await boxes());
  });
});

test.describe('the right check', () => {
  test('a right answer shows a bold green check at the bottom that stays inside a 360 x 640 screen, also after a long choice question', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await openStep(page, 'word', 'a');
    const q = must(await playUntil(page, (x) => x.id.startsWith('topic.')), 'topic question (four whole verses)');
    await answerQuestion(page, true);
    const check = rightCheck(page);
    await expect(check).toBeVisible();
    await expect(check).toContainText('Correct');
    await expect(check.locator('.kth-explore-q__right-disc')).toBeVisible();
    const box = (await check.boundingBox())!;
    const vh = page.viewportSize()!.height;
    expect(box.y, 'top of the check').toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, 'bottom of the check').toBeLessThanOrEqual(vh + 0.5);
    // It is a big mark, not a thin border: the disc is at least 40 px.
    // (Its own size, not the box now: the disc pops in at a smaller scale at first.)
    const disc = await check.locator('.kth-explore-q__right-disc').evaluate((e) => Number.parseFloat(getComputedStyle(e).inlineSize));
    expect(disc).toBeGreaterThanOrEqual(40);
    // The screen reader hears it once, in the question's own live region.
    await expect(page.locator('.kth-explore-q [role="status"]').filter({ hasText: /Right|Correct/ }).first()).toBeAttached();
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 8000 }).not.toBe(q.id);
    await expect(rightCheck(page)).toHaveCount(0);
  });

  test('reduced motion: the check still shows, and the page waits for Next', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openStep(page, 'word', 'a');
    const q = must(await playUntil(page, (x) => x.form === 'choice' && !x.explain), 'plain choice question');
    await answerQuestion(page, true);
    await expect(rightCheck(page)).toBeVisible();
    await expect(next(page)).toBeVisible();
    await page.waitForTimeout(3300);
    expect((await currentQuestion(page))?.id).toBe(q.id);
    await expect(rightCheck(page)).toBeVisible();
  });
});

test.describe('after an answer', () => {
  test('a right first try moves on by itself after a pause, with no Next', async ({ page }) => {
    await openStep(page, 'word', 'a');
    const q = must(await playUntil(page, (x) => x.form === 'choice' && !x.explain), 'plain choice question');
    await answerQuestion(page, true);
    const t0 = Date.now();
    await expect(rightCheck(page)).toBeVisible();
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
    await expect(rightCheck(page)).toContainText('John was sent to bear witness of the light.');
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
    await expect(page.locator('.kth-explore-q__feedback--wrong .kth-explore-q__verdict')).toHaveText('Not quite');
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
    await openStep(page, 'word', 'verses');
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

  test('the board lies still while slips are tapped; Tidy up closes the gaps', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    const q = await toSlips(page);
    await page.waitForTimeout(700);
    // Measured from the top of the question, so scrolling the page does not count.
    const spots = () => page.$$eval('[data-testid=slip-board] [data-slip]', (e) => Object.fromEntries(e.map((x) => { const b = x.getBoundingClientRect(), q = x.closest('.kth-explore-q')!.getBoundingClientRect(); return [(x as HTMLElement).dataset.slip!, [Math.round(b.x - q.x), Math.round(b.y - q.y)]]; })));
    const before = await spots();
    const ids = Object.keys(before);
    // Every other slip first, then the rest: whatever is taken, the others lie where they lay.
    const turn = [...ids.filter((_, i) => i % 2 === 0), ...ids.filter((_, i) => i % 2)];
    for (const id of turn.slice(0, -1)) {
      await page.locator(`[data-testid=slip-board] [data-slip="${id}"]`).click();
      await page.waitForTimeout(260);
      for (const [k, v] of Object.entries(await spots())) { expect(Math.abs(v[0]! - before[k]![0]!), `slip ${k} after ${id}`).toBeLessThanOrEqual(1); expect(Math.abs(v[1]! - before[k]![1]!), `slip ${k} after ${id}`).toBeLessThanOrEqual(1); }
    }
    await page.getByRole('button', { name: 'Scatter again' }).click();
    await page.waitForTimeout(700);
    await loose(page).first().click();
    await page.getByTestId('tidy').click();
    await expect(page.locator('[data-testid=slip-board] [data-gap]')).toHaveCount(0);
    await expect(loose(page)).toHaveCount(q.slips!.length - 1);
    await expect(page.getByTestId('tidy')).toHaveCount(0);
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

test.describe('sorting', () => {
  test('cards go under their parts one tap each, the buttons stay in place, a wrong one is named and the question returns', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    await openStep(page, 'word', 'b');
    const q = must(await playUntil(page, (x) => x.id.startsWith('sort.c01.')), 'sorting question');
    const at = async () => (await page.locator('[data-bin="0"]').boundingBox())!.y;
    const y = await at();
    for (let i = 0; i < q.items!.length - 1; i++) {
      await expect(page.locator('[data-testid=sort-card] [data-card]')).toHaveText(q.items![i]!);
      await page.locator(`[data-bin="${i === 0 ? (q.of![0]! + 1) % q.bins!.length : q.of![i]!}"]`).click();
      if (i < q.items!.length - 2) expect(Math.abs((await at()) - y)).toBeLessThanOrEqual(1);
    }
    await page.locator(`[data-bin="${q.of![q.items!.length - 1]!}"]`).click();
    await page.locator('.kth-explore-q__check').click();
    await expect(page.locator('.kth-explore-q__pairs li')).toHaveText([`${q.bins![q.of![0]!]}: ${q.items![0]}`]);
    await next(page).click();
    const again = must(await playUntil(page, (x) => x.id === q.id, 30), 'the sorting question again');
    await answerQuestion(page, true);
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 8000 }).not.toBe(again.id);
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

  test('topic: how the verse bears on it is told after a right and after a wrong answer', async ({ page }) => {
    for (const right of [true, false]) {
      await openStep(page, 'word', 'a');
      const q = must(await playUntil(page, (x) => x.id.startsWith('topic.')), 'topic question');
      expect(q.why).toBeTruthy();
      await expect(page.locator('.kth-explore-q__why')).toHaveCount(0);
      await page.locator('.kth-explore-q__option').nth(right ? q.correct! : (q.correct! + 1) % 4).click();
      await expect(page.locator('.kth-explore-q__why')).toHaveText(q.why!);
      await expect(page.locator('.kth-explore-q__why')).toBeInViewport();
    }
  });

  test('furthest: no references until a wrong answer, then every verse shows its own', async ({ page }) => {
    await openStep(page, 'well', 'elsewhere');
    const q = must(await playUntil(page, (x) => x.id.startsWith('furthest.')), 'furthest question');
    expect(q.options).toHaveLength(4);
    await expect(page.locator('.kth-explore-q__option-ref')).toHaveCount(0);
    await expect(page.locator('.kth-explore-q__option-sub')).toHaveCount(0);
    await answerQuestion(page, true);
    // A right answer reveals nothing either.
    await expect(page.locator('.kth-explore-q__feedback--right')).toBeVisible();
    await expect(page.locator('.kth-explore-q__option-sub')).toHaveCount(0);
    await expect.poll(async () => (await currentQuestion(page))?.id, { timeout: 8000 }).not.toBe(q.id);

    await openStep(page, 'well', 'elsewhere');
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
    await page.goto('/#/@explore');
    const picker = page.locator('.explore-version__select').first();
    await expect(picker).toBeVisible({ timeout: 30_000 });
    await picker.selectOption('ASV');
    await expect(picker).toHaveValue('ASV');

    await openStep(page, 'word', 'verses');
    const b = must(await playUntil(page, (x) => x.form === 'blanks'), 'blanks question');
    expect(b.ref).toMatch(/, KJV$/);
    await expect(page.locator('.kth-explore-q__verse-ref')).toContainText(b.ref!);

    await openStep(page, 'word', 'a');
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
    await playStepToEnd(page);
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
    // Step b starts from its card and the first question: no "picked up", counter at 1, and it plays.
    await page.goto(stepRoute('word', 'b'));
    await expect(page.locator('[data-fk="step-card"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Picked up where you left off.')).toHaveCount(0);
    await startStep(page);
    await expect(page.locator('.explore-stepprogress__count')).toHaveText(/^1 of \d+$/);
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

test.describe('missed questions', () => {
  test('a missed question returns in the step, and again in the Review (the last step)', async ({ page }) => {
    test.setTimeout(420_000);
    // The section "disciples": the closer look (with written questions), the key verses, the Review.
    await openStep(page, 'disciples', 'a');
    let target = '';
    const seen = await playRecording(page, (q, before) => {
      if (!target && q.form === 'choice' && q.mode !== 'typed') target = q.id;
      return q.id === target && before === 0;
    });
    expect(target, 'a choice question was missed').not.toBe('');
    expect(seen.filter((id) => id === target).length, 'it came back in its own step').toBeGreaterThanOrEqual(2);
    await expect(page.getByRole('heading', { name: 'Step done' })).toBeVisible({ timeout: 30_000 });

    // The key verses step in between.
    await openStep(page, 'disciples', 'verses');
    await playStepToEnd(page);

    // The Review asks it again (misses first), and the step ends when it is right.
    await openStep(page, 'disciples', 'check');
    const review = await playRecording(page);
    expect(review, 'the missed question is in the Review').toContain(target);
    expect(review.indexOf(target), 'misses come first').toBeLessThan(3);
    await expect(page.getByRole('heading', { name: 'Step done' })).toBeVisible({ timeout: 30_000 });
    // Nothing else of the section is asked again just for being there: the sample is light.
    expect(review.length).toBeLessThanOrEqual(12);
  });
});

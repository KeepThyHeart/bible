/**
 * A reading plan opened by the link the desktop app shows ("Listen on phone"), and listened to. Only John 3 (KJV)
 * is recorded in the fixture, so a day that also reads John 4 shows what happens to a reading the recording lacks:
 * a voice on the device reads it when the site has an engine, and otherwise it is skipped and named.
 */
import { ReadingPlans } from '@bible/core/browser';
import { test, expect, expectConsoleProblems } from '../fixtures';
import type { Page } from '../fixtures';
import { FIXTURE_ENGINE } from '../audioFixture';

const verses = (chapter: number, from: number, to: number): ReadingPlans.Reading =>
  ({ start: ReadingPlans.vid(43, chapter, from), end: ReadingPlans.vid(43, chapter, to) });

/** John 3:35-36 (recorded), John 4:1-2 (not recorded), John 3:1-2 (recorded); day 2 is John 3:3. */
function phoneLink(): string {
  const plan: ReadingPlans.PlanDefinition = {
    key: 'user:e2e', version: 1, name: 'John by ear', description: '',
    days: [{ readings: [verses(3, 35, 36), verses(4, 1, 2), verses(3, 1, 2)] }, { readings: [verses(3, 3, 3)] }],
  } as ReadingPlans.PlanDefinition;
  const built = ReadingPlans.buildPlanLink({
    base: '', plan, name: plan.name, day: 1, today: 1,
    enrollment: { id: '0000abcd-e2e0', planKey: plan.key, pacing: 'flexible', readingDays: [0, 1, 2, 3, 4, 5, 6] } as never,
  });
  if (!built) throw new Error('the plan does not fit in a link');
  return built.url;
}

/** The site with a speech engine: its config names one, everything else is served as it is. */
async function withEngine(page: Page): Promise<void> {
  // All optional, and asked for with a 404 when absent: an engine's index and checksums, and pronunciations.
  expectConsoleProblems('the fixture engine publishes no index.json, .sha256 files or pronunciations (404)');
  await page.route('**/api/config', async (route) => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, audio: { ...config.audio, engines: [FIXTURE_ENGINE] } } });
  });
}

async function openPlan(page: Page): Promise<void> {
  await page.goto(phoneLink());
  await expect(page.getByTestId('rp-day')).toContainText('Day 1', { timeout: 20000 });
  // Read once, then replaced: a reload must not apply the link again.
  await expect(page).not.toHaveURL(/#\/@plans\/c\//);
  await page.getByTestId('rp-listen').click();
}

const readings = (page: Page) => page.evaluate(() => Object.values(localStorage).find((v) => v.includes('John by ear')) ?? '');
const strip = (page: Page) => page.getByTestId('rp-strip');

test.describe('a reading plan from a phone link', () => {
  test('a reading the recording lacks is read by the device voice, in its place', async ({ page }) => {
    await withEngine(page);
    const read: string[] = [];
    await page.exposeFunction('e2eVerse', (id: string) => { if (read.at(-1) !== id) read.push(id); });
    await page.addInitScript(() => {
      new MutationObserver(() => {
        const id = document.querySelector('.verse--playing')?.getAttribute('data-verse-id');
        if (id) void (window as unknown as { e2eVerse(id: string): void }).e2eVerse(id);
      }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    });
    await openPlan(page);

    // Asked before anything is heard, since the phone may be locked by the time the voice is needed.
    const gate = page.getByTestId('audio-gate');
    await expect(gate).toBeVisible({ timeout: 20000 });
    await expect(gate).toContainText('Some of these passages have no recording in KJV');
    expect(read).toEqual([]);
    await page.getByTestId('audio-gate-confirm').click();

    await expect(strip(page)).toContainText('Day 1 listened', { timeout: 25000 });
    const order = read.map(Number);
    for (const [a, b] of [[43003035, 43004001], [43004001, 43004002], [43004002, 43003001]]) {
      expect(order, 'the voice reads John 4 between the two recorded readings').toContain(a);
      expect(order.indexOf(a)).toBeLessThan(order.indexOf(b));
    }
    expect(await readings(page)).toMatch(/"done":\{"1":\[0,1,2\]/);
  });

  test('declining the voice skips that reading, plays the rest, and names it', async ({ page }) => {
    await withEngine(page);
    await openPlan(page);
    await page.getByTestId('audio-gate-decline').click({ timeout: 20000 });
    await expect(strip(page)).toContainText('KJV has no audio for John 4:1-2', { timeout: 25000 });
    expect(await readings(page)).toMatch(/"done":\{"1":\[0,2\]/);
  });

  test('a site without a speech engine skips it without asking, and names it', async ({ page }) => {
    await openPlan(page);
    await expect(strip(page)).toContainText('KJV has no audio for John 4:1-2', { timeout: 25000 });
    await expect(page.getByTestId('audio-gate')).toHaveCount(0);
    expect(await readings(page)).toMatch(/"done":\{"1":\[0,2\]/);
  });
});

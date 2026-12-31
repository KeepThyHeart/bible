/**
 * Find in page (Ctrl+F) across several open panes.
 *
 * Marks are CSS custom highlights, which jsdom lacks, so what is really painted can only be checked
 * here. The regression: panes showing different text shared one list of word positions, so each
 * marked words that belonged to another.
 */
import { test, expect, Page } from '../fixtures/electron.fixture';

/** Every marked piece of text, with the kind of pane it is in. */
async function marks(window: Page): Promise<Array<{ text: string; pane: string }>> {
  return window.evaluate(() =>
    ['find-match', 'find-match-current'].flatMap((name) =>
      [...(CSS.highlights.get(name) ?? [])].map((r) => ({
        text: (r as Range).toString(),
        pane: r.startContainer.parentElement?.closest('[class*="pane-content-"]')?.className.match(/pane-content-(\w+)/)?.[1] ?? '',
      })),
    ),
  );
}

test('find marks only real matches, in every visible pane', async ({ window }, testInfo) => {
  test.slow();
  const bibles = window.locator('.pane-content-bible');
  await expect(bibles.first()).toContainText('Nicodemus', { timeout: 30000 });

  // A second Bible pane beside the first, comparing two translations.
  await window.getByRole('button', { name: 'New Tab' }).first().click();
  const tab = window.locator('.dv-active-group .dv-active-tab').first();
  await tab.locator('> *').first().click({ button: 'right' });
  await window.getByText('Split Right', { exact: true }).click();
  await window.locator('.dv-active-group').getByRole('button', { name: /Bible$/ }).click();
  await expect(bibles).toHaveCount(2, { timeout: 15000 });
  const second = window.locator('[data-testid="bible-pane"]').last();
  const toggle = second.getByTestId('parallel-toggle');
  if (await toggle.isVisible()) await toggle.click();
  else {
    await second.getByTestId('toolbar-more').click();
    await window.getByTestId('more-parallel').click();
  }
  await window.getByTestId('parallel-add').click();
  await window.getByTestId('parallel-option-ASV').click();
  await window.getByTestId('parallel-compare').click();
  await expect(window.locator('[data-testid="parallel-verse-1"]')).toBeVisible({ timeout: 15000 });

  await window.evaluate(() => globalThis.dispatchEvent(new CustomEvent('command:search:openFindBar')));
  const input = window.locator('[role="search"] input[type="text"]').first();

  // A phrase, which spans several word elements.
  await input.fill('the son');
  await expect.poll(async () => (await marks(window)).length).toBeGreaterThan(3);
  const found = await marks(window);
  expect(found.every((m) => m.text.replace(/\s+/g, ' ').toLowerCase() === 'the son')).toBe(true);
  await expect(window.locator('#find-bar-match-count')).toHaveText(new RegExp(`/ ${found.length}$`));
  await window.screenshot({ path: testInfo.outputPath('find-panes.png') });

  // Both Bible panes have marks.
  const marked = await window.evaluate(() => {
    const all = [...(CSS.highlights.get('find-match') ?? []), ...(CSS.highlights.get('find-match-current') ?? [])];
    return [...document.querySelectorAll('.pane-content-bible')].map((p) => all.some((r) => p.contains(r.startContainer)));
  });
  expect(marked).toEqual([true, true]);

  // Clearing the box and closing the bar both leave nothing painted.
  await input.fill('');
  await expect.poll(async () => (await marks(window)).length).toBe(0);
  await input.fill('God');
  await expect.poll(async () => (await marks(window)).length).toBeGreaterThan(0);
  await window.getByRole('button', { name: 'Close (Escape)' }).click();
  await expect.poll(async () => (await marks(window)).length).toBe(0);
});

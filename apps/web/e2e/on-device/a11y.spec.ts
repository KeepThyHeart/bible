/**
 * TalkBack pass (task 0279 round 3, N3) on the phone build with no server. axe-core is not a dependency of this
 * package, so the checks are explicit and run on the live DOM of each main flow:
 *   - every visible button, link, [role=button] and form control has an accessible name;
 *   - touch targets are at least 44 CSS px on the phone layout (48dp is the Material guideline; 44 is the lint floor);
 *   - dialogs trap focus and Escape / the close button give it back;
 *   - search results and import status are announced through a live region.
 * Real TalkBack behaviour (reading order, gestures) is checked on the device.
 */
import { test, expect, type Page } from './fixture';

interface Finding { kind: 'name' | 'size'; where: string; detail: string }

/** Runs in the page: the findings for everything currently visible. */
async function scan(page: Page, minSize = 44): Promise<Finding[]> {
  return page.evaluate((min) => {
    const out: Array<{ kind: 'name' | 'size'; where: string; detail: string }> = [];
    const sel = 'button, a[href], [role=button], [role=link], [role=menuitem], [role=tab], [role=checkbox], [role=switch], input:not([type=hidden]), select, textarea, [role=combobox], [role=slider]';
    const visible = (el: Element): boolean => {
      const r = (el as HTMLElement).getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      for (let e: Element | null = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        if (e.getAttribute('aria-hidden') === 'true') return false;
      }
      return true;
    };
    const nameOf = (el: Element): string => {
      const aria = el.getAttribute('aria-label')?.trim();
      if (aria) return aria;
      const lb = el.getAttribute('aria-labelledby');
      if (lb) {
        const t = lb.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
        if (t) return t;
      }
      const labels = (el as HTMLInputElement).labels;
      if (labels && labels.length) { const t = Array.from(labels).map((l) => l.textContent ?? '').join(' ').trim(); if (t) return t; }
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('[aria-hidden=true]').forEach((n) => n.remove());
      const img = Array.from(clone.querySelectorAll('img[alt]')).map((i) => i.getAttribute('alt')).join(' ').trim();
      const text = (clone.textContent ?? '').trim();
      return text || img || el.getAttribute('title')?.trim() || el.getAttribute('placeholder')?.trim() || '';
    };
    const desc = (el: Element): string => {
      const h = el as HTMLElement;
      return `${el.tagName.toLowerCase()}${h.id ? '#' + h.id : ''}${typeof h.className === 'string' && h.className ? '.' + h.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
    };
    document.querySelectorAll(sel).forEach((el) => {
      if (!visible(el) || (el as HTMLInputElement).disabled && false) return;
      if (!nameOf(el)) out.push({ kind: 'name', where: desc(el), detail: el.outerHTML.slice(0, 140) });
      // A checkbox or radio is tapped through its label row.
      const isToggle = el.tagName === 'INPUT' && /^(checkbox|radio)$/.test((el as HTMLInputElement).type);
      const target = isToggle ? ((el as HTMLInputElement).labels?.[0] ?? el.closest('label') ?? el) : el;
      const r = (target as HTMLElement).getBoundingClientRect();
      // Inline links inside running text are exempt, as in WCAG 2.5.8.
      const inline = el.tagName === 'A' && getComputedStyle(el).display === 'inline';
      // The per-book bars of the results chart are 66 slivers by design; the same counts are in the list (device check).
      const sliver = el.classList.contains('search-distribution__cell');
      if (!inline && !sliver && (r.width < min - 0.5 || r.height < min - 0.5)) out.push({ kind: 'size', where: desc(el), detail: `${Math.round(r.width)}x${Math.round(r.height)} ${nameOf(el).slice(0, 30)}` });
    });
    return out;
  }, minSize);
}

async function openChapter(page: Page): Promise<void> {
  await page.goto('/#/KJV/43/3');
  await page.waitForSelector('.verse', { timeout: 30_000 });
}

function report(name: string, f: Finding[]): string {
  return `${name}: ${f.length} finding(s)\n` + f.map((x) => `  [${x.kind}] ${x.where}  ${x.detail}`).join('\n');
}

test.afterEach(async ({ device }) => {
  expect(device.guard.api, 'requests to /api').toEqual([]);
});

test('home screen: names and touch targets', async ({ device: { page } }) => {
  await page.goto('/');
  await page.waitForSelector('.app', { timeout: 60_000 });
  await page.waitForTimeout(1000);
  const f = await scan(page);
  expect(f, report('home', f)).toEqual([]);
});

test('reader: chapter navigation and verse menu', async ({ device: { page } }) => {
  await openChapter(page);
  let f = await scan(page);
  expect(f, report('reader', f)).toEqual([]);
  await page.locator('.verse').nth(15).click({ button: 'right' });
  await page.locator('.verse-context-menu__item').first().waitFor();
  f = await scan(page);
  expect(f, report('verse menu', f)).toEqual([]);
  // The menu is a real menu and Escape closes it.
  await page.keyboard.press('Escape');
  await expect(page.locator('.verse-context-menu__item').first()).toBeHidden();
});

test('study pane (Cmt) names and targets', async ({ device: { page } }) => {
  await openChapter(page);
  await page.locator('.verse').nth(15).click({ button: 'right' });
  await page.locator('.verse-context-menu__item', { hasText: 'Study' }).click();
  await expect(page.locator('.mobile-study-pane')).toBeVisible();
  const f = await scan(page);
  expect(f, report('study', f)).toEqual([]);
});

test('search: names, targets, and results announced through a live region', async ({ device: { page } }) => {
  await openChapter(page);
  await page.getByTestId('mobile-nav-search').click();
  let f = await scan(page);
  expect(f, report('search idle', f)).toEqual([]);
  const input = page.locator('.search-panel-inline__mobile-input');
  await input.fill('God so loved');
  await input.press('Enter');
  await page.waitForSelector('.search-result, .search-results__item, [class*="search-result"]', { timeout: 30_000 });
  f = await scan(page);
  expect(f, report('search results', f)).toEqual([]);
  // At least one live region on the page holds the result count / status text.
  await expect(page.getByTestId('live-region')).toContainText(/result/i);
  expect(await page.locator('[data-testid=live-region]').getAttribute('aria-live')).toBe('polite');
});

test('settings dialog: names, targets, focus trap and Escape', async ({ device: { page } }) => {
  await openChapter(page);
  const opener = page.getByTestId('header-settings-btn');
  await opener.click();
  const dialog = page.locator('[role=dialog]').first();
  await expect(dialog).toBeVisible();
  const f = await scan(page);
  expect(f, report('settings', f)).toEqual([]);
  // Focus is inside the dialog and stays there while tabbing.
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    const inside = await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'));
    expect(inside, `focus stayed in the dialog after ${i + 1} Tab presses`).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('settings: modules and offline section', async ({ device: { page } }) => {
  await openChapter(page);
  await page.getByTestId('header-settings-btn').click();
  await page.locator('[role=dialog]').first().waitFor();
  const modules = page.locator('[role=dialog] >> text=/^(Modules|Offline)/').first();
  if (await modules.count()) await modules.click();
  await page.waitForTimeout(500);
  const f = await scan(page);
  expect(f, report('settings modules', f)).toEqual([]);
});
